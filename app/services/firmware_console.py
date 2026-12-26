"""Run firmware commands on the local radio and keep RemoteTerm in step."""

import logging

from fastapi import HTTPException

from app.config import settings
from app.firmware_catalog import catalog_for, classify, normalize_line
from app.firmware_profile import CAP_LOCAL_CLI
from app.meshtacore.panels import classify as classify_meshtacore
from app.meshtacore.panels import load_panels
from app.repository import ChannelRepository
from app.services.radio_runtime import radio_runtime as radio_manager
from app.websocket import broadcast_event
from app.ztc.channels import is_mt_channel_name, scan_mt_slots
from app.ztc.cli import CliUnavailableError, run_companion_cli

logger = logging.getLogger(__name__)


def require_local_cli() -> None:
    radio_manager.require_connected()
    if CAP_LOCAL_CLI not in radio_manager.firmware_capabilities:
        raise HTTPException(status_code=409, detail="This radio's firmware has no local CLI")


def _check_line(line: str, *, confirm: bool) -> tuple[str, bool]:
    """Validate a command line; returns it normalized with its secrecy flag."""
    text = normalize_line(line)
    if not text or any(ord(c) < 32 for c in text):
        raise HTTPException(status_code=422, detail="The command must be a single non-empty line")
    if (
        " ".join(text.split()).startswith("get prv.key")
        and not settings.enable_local_private_key_export
    ):
        raise HTTPException(
            status_code=403,
            detail="Private key export is disabled (MESHCORE_ENABLE_LOCAL_PRIVATE_KEY_EXPORT)",
        )
    if radio_manager.firmware_kind == "meshtacore":
        risk, secret = classify_meshtacore(text, load_panels()[0])
    else:
        risk, secret = classify(text, catalog_for(radio_manager.firmware_kind))
    if risk == "danger" and not confirm:
        raise HTTPException(status_code=409, detail="This command needs explicit confirmation")
    return text, secret


async def _execute(mc, line: str) -> str:
    try:
        if radio_manager.firmware_kind == "meshtacore":
            return await mc.run_console_command(line)
        return await run_companion_cli(mc, line)
    except (CliUnavailableError, ConnectionError) as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _changes_channels(line: str) -> bool:
    head = line.split(" ", 1)
    return head[0] in ("mt.channel.add", "mt.channel.remove")


async def _release_cached_channel_slots(mc) -> None:
    """Free the slots the send cache filled, so the firmware can place a channel."""
    if settings.keep_radio_state:
        return  # Those slots are the radio's channels now.
    for _key, slot in radio_manager.get_channel_send_cache_snapshot():
        await mc.commands.set_channel(channel_idx=slot, channel_name="", channel_secret=bytes(16))
    radio_manager.reset_channel_send_cache()


async def _refresh_channels(mc) -> None:
    await scan_mt_slots(mc, radio_manager)
    for channel in await ChannelRepository.get_all():
        if not is_mt_channel_name(channel.name):
            continue
        on_radio = radio_manager.pinned_channel_slot(channel.key) is not None
        if channel.on_radio != on_radio:
            await ChannelRepository.upsert(
                key=channel.key,
                name=channel.name,
                is_hashtag=channel.is_hashtag,
                on_radio=on_radio,
            )
        broadcast_event("channel", {**channel.model_dump(), "on_radio": on_radio})


async def run_commands(lines: list[str], *, confirm: bool = False) -> list[str]:
    """Run commands in order under one radio operation and return their replies."""
    require_local_cli()
    checked = [_check_line(line, confirm=confirm) for line in lines]

    async with radio_manager.radio_operation(
        "firmware_console", pause_polling=True, suspend_auto_fetch=True
    ) as mc:
        replies: list[str] = []
        for text, secret in checked:
            # Arguments may hold keys or passwords: log the command word only.
            logger.info("Firmware command: %s", text.split(" ", 1)[0] if secret else text)
            zephtacore = radio_manager.firmware_kind == "zephtacore"
            if zephtacore and _changes_channels(text):
                await _release_cached_channel_slots(mc)
            replies.append(await _execute(mc, text))
            if zephtacore and _changes_channels(text):
                await _refresh_channels(mc)
            if text.startswith("set ") and radio_manager.firmware_kind != "meshtacore":
                await mc.commands.send_appstart()
        return replies
