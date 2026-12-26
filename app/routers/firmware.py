"""Firmware console, typed settings and Meshtastic channels of the local radio."""

import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.firmware_catalog import (
    Command,
    catalog_for,
    is_failure_reply,
    render_write,
    reply_value,
)
from app.meshtacore.panels import load_panels
from app.services.firmware_console import require_local_cli, run_commands
from app.services.radio_runtime import radio_runtime as radio_manager

router = APIRouter(prefix="/firmware", tags=["firmware"])


class CatalogResponse(BaseModel):
    firmware: str
    commands: list[Command]


class CliRequest(BaseModel):
    command: str = Field(min_length=1, max_length=200)
    confirm: bool = Field(default=False, description="Required for dangerous commands")


class CliResponse(BaseModel):
    command: str
    reply: str
    ok: bool


class SettingsReadRequest(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=40)


class SettingValue(BaseModel):
    value: str | None = None
    error: str | None = None


class SettingsReadResponse(BaseModel):
    values: dict[str, SettingValue]


class SettingWriteRequest(BaseModel):
    id: str
    values: dict[str, str | int | float | bool] = Field(default_factory=dict)
    confirm: bool = False


class MtChannel(BaseModel):
    name: str
    key_kind: str


class MtChannelAddRequest(BaseModel):
    name: str = Field(min_length=1, max_length=11, pattern=r"^\S+$")
    key: str | None = Field(default=None, pattern=r"^[A-Za-z0-9+/]+={0,2}$", max_length=44)


def _catalog() -> dict[str, Command]:
    return {c.id: c for c in catalog_for(radio_manager.firmware_kind)}


def _command_or_404(command_id: str) -> Command:
    command = _catalog().get(command_id)
    if command is None:
        raise HTTPException(status_code=404, detail=f"Unknown firmware command: {command_id}")
    return command


@router.get("/catalog", response_model=CatalogResponse)
async def get_catalog() -> CatalogResponse:
    require_local_cli()
    kind = radio_manager.firmware_kind
    # Meshtacore has its own panels; the typed catalog describes the MeshCore CLI.
    commands = [] if kind == "meshtacore" else list(_catalog().values())
    return CatalogResponse(firmware=kind, commands=commands)


class MeshtacorePanelsResponse(BaseModel):
    configured: bool
    panels: list[dict]
    commands: list[dict]


@router.get("/meshtacore/panels", response_model=MeshtacorePanelsResponse)
async def get_meshtacore_panels() -> MeshtacorePanelsResponse:
    require_local_cli()
    if radio_manager.firmware_kind != "meshtacore":
        raise HTTPException(status_code=409, detail="The radio is not a Meshtacore node")
    panels, commands = load_panels()
    return MeshtacorePanelsResponse(configured=bool(panels), panels=panels, commands=commands)


@router.get("/catalog/remote", response_model=CatalogResponse)
async def get_remote_catalog() -> CatalogResponse:
    """Commands a ZephtaCore repeater or room server takes over the air."""
    return CatalogResponse(firmware="zephtacore", commands=catalog_for("zephtacore", "repeater"))


class RenderRequest(BaseModel):
    id: str
    values: dict[str, str | int | float | bool] = Field(default_factory=dict)


class RenderResponse(BaseModel):
    command: str


@router.post("/render", response_model=RenderResponse)
async def render_remote_command(request: RenderRequest) -> RenderResponse:
    """Validate parameters and build the line to send to a remote repeater."""
    command = next((c for c in catalog_for("zephtacore", "repeater") if c.id == request.id), None)
    if command is None:
        raise HTTPException(status_code=404, detail=f"Unknown firmware command: {request.id}")
    try:
        return RenderResponse(command=render_write(command, dict(request.values)))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/cli", response_model=CliResponse)
async def run_cli(request: CliRequest) -> CliResponse:
    reply = (await run_commands([request.command], confirm=request.confirm))[0]
    return CliResponse(command=request.command, reply=reply, ok=not is_failure_reply(reply))


@router.post("/settings/read", response_model=SettingsReadResponse)
async def read_settings(request: SettingsReadRequest) -> SettingsReadResponse:
    require_local_cli()
    commands = [_command_or_404(i) for i in request.ids]
    readable = [c for c in commands if c.read]
    if not readable:
        return SettingsReadResponse(values={})
    replies = await run_commands([c.read for c in readable if c.read])
    values = {
        command.id: (
            SettingValue(error=reply.strip())
            if is_failure_reply(reply)
            else SettingValue(value=reply_value(reply, command.read))
        )
        for command, reply in zip(readable, replies, strict=True)
    }
    return SettingsReadResponse(values=values)


@router.post("/settings/write", response_model=CliResponse)
async def write_setting(request: SettingWriteRequest) -> CliResponse:
    require_local_cli()
    command = _command_or_404(request.id)
    try:
        line = render_write(command, dict(request.values))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    reply = (await run_commands([line], confirm=request.confirm))[0]
    # Echo back only the command word when the line carried a secret.
    shown = command.id if command.secret else line
    return CliResponse(command=shown, reply=reply, ok=not is_failure_reply(reply))


def _require_mt_channels() -> None:
    require_local_cli()
    if "mt_channels" not in radio_manager.firmware_capabilities:
        raise HTTPException(status_code=409, detail="This radio has no Meshtastic channels")


def parse_mt_channels(reply: str) -> list[MtChannel]:
    """Parse the companion's ``> SFNarrow=1 Mine=key`` channel list."""
    return [
        MtChannel(name=name, key_kind=kind)
        for name, kind in re.findall(r"(\S+)=(\d+|key)(?=\s|$)", reply_value(reply))
    ]


@router.get("/mt-channels", response_model=list[MtChannel])
async def list_mt_channels() -> list[MtChannel]:
    _require_mt_channels()
    reply = (await run_commands(["mt.channel"]))[0]
    if is_failure_reply(reply):
        raise HTTPException(status_code=422, detail=reply.strip())
    return parse_mt_channels(reply)


@router.post("/mt-channels", response_model=CliResponse)
async def add_mt_channel(request: MtChannelAddRequest) -> CliResponse:
    _require_mt_channels()
    line = f"mt.channel.add {request.name}" + (f" {request.key}" if request.key else "")
    reply = (await run_commands([line]))[0]
    if is_failure_reply(reply):
        raise HTTPException(status_code=422, detail=reply.strip())
    return CliResponse(command="mt.channel.add", reply=reply, ok=True)


@router.delete("/mt-channels/{name}", response_model=CliResponse)
async def remove_mt_channel(name: str) -> CliResponse:
    _require_mt_channels()
    if not re.fullmatch(r"\S{1,11}", name):
        raise HTTPException(status_code=422, detail="Invalid channel name")
    # Deleting is the confirmation: the panel asks before calling.
    reply = (await run_commands([f"mt.channel.remove {name}"], confirm=True))[0]
    if is_failure_reply(reply):
        raise HTTPException(status_code=422, detail=reply.strip())
    return CliResponse(command="mt.channel.remove", reply=reply, ok=True)
