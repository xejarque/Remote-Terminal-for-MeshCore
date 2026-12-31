"""Choose which radio the server connects to."""

import asyncio
import ipaddress
import logging
import platform
import socket
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, ValidationError, model_validator

from app.browser_link import BrowserProtocol
from app.connection import ConnectionConfig, ConnectionType, RadioProtocol, save_connection
from app.services import browser_radio, radio_discovery
from app.services.radio_runtime import radio_runtime as radio_manager
from app.websocket import broadcast_health

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/radio", tags=["radio"])

ConnectProgress = Literal["searching", "connecting", "pairing", "syncing"]


class ConnectionRequest(BaseModel):
    # A browser's radio is not chosen here: the browser brings it over its own socket.
    type: Literal["serial", "tcp", "ble"]
    serial_port: str = Field(default="", description="Empty means auto-detect")
    tcp_host: str = ""
    tcp_port: int = Field(default=5000, ge=1, le=65535)
    ble_address: str = ""
    ble_pin: str = Field(default="", description="Empty keeps the PIN saved for this address")
    protocol: RadioProtocol = "auto"

    @model_validator(mode="after")
    def validate_target(self) -> "ConnectionRequest":
        self.serial_port = self.serial_port.strip()
        self.tcp_host = self.tcp_host.strip()
        self.ble_address = self.ble_address.strip()
        if self.type == "tcp" and not self.tcp_host:
            raise ValueError("tcp_host is required for a network connection")
        if self.type == "ble" and not self.ble_address:
            raise ValueError("ble_address is required for a Bluetooth connection")
        return self


class ConnectionResponse(BaseModel):
    source: Literal["server", "saved", "browser"] = Field(
        description="'server' uses the MESHCORE_* variables; 'saved' was chosen in the UI; "
        "'browser' is a radio held by a web browser"
    )
    type: ConnectionType
    serial_port: str
    tcp_host: str
    tcp_port: int
    ble_address: str
    has_ble_pin: bool
    protocol: RadioProtocol
    system_pairing: bool = Field(
        default=False, description="The server's system asks for the BLE PIN itself"
    )
    progress: ConnectProgress | None = Field(
        default=None, description="Step of the connection attempt in progress"
    )


class ConnectionChangeResponse(BaseModel):
    connection: ConnectionResponse
    connected: bool
    error: str | None = None


class DiscoverRequest(BaseModel):
    kind: Literal["usb", "ble", "tcp"]
    subnet: str | None = Field(default=None, description="Network to scan, for kind 'tcp'")


def _system_pairing() -> bool:
    return platform.system() == "Darwin"


async def _require_local_host(host: str) -> None:
    """Refuse a radio outside the local network.

    The API accepts any origin, so without this a web page could point the server
    at a radio on the internet. ``MESHCORE_TCP_HOST`` is not limited.
    """
    try:
        found = await asyncio.to_thread(socket.getaddrinfo, host, None)
    except (OSError, UnicodeError) as exc:
        raise HTTPException(status_code=422, detail=f"Could not resolve {host}") from exc
    for entry in found:
        address = ipaddress.ip_address(str(entry[4][0]).split("%")[0])
        if not (address.is_private or address in radio_discovery.SHARED_NETWORK):
            raise HTTPException(
                status_code=422,
                detail="Only radios on a private network can be chosen here. "
                "Use MESHCORE_TCP_HOST for any other.",
            )


def _progress() -> ConnectProgress | None:
    if radio_manager.is_setup_in_progress:
        return "syncing"
    return radio_manager.connect_stage if radio_manager.is_reconnecting else None


def _current_connection() -> ConnectionResponse:
    config = radio_manager.connection_config
    source: Literal["server", "saved", "browser"] = "server"
    if config.type == "browser":
        source = "browser"
    elif radio_manager.connection_override:
        source = "saved"
    return ConnectionResponse(
        source=source,
        type=config.type,
        serial_port=config.serial_port,
        tcp_host=config.tcp_host,
        tcp_port=config.tcp_port,
        ble_address=config.ble_address,
        has_ble_pin=bool(config.ble_pin),
        protocol=config.protocol,
        system_pairing=_system_pairing(),
        progress=_progress(),
    )


async def _switch(config: ConnectionConfig | None) -> ConnectionChangeResponse:
    """Save ``config``, drop the current link and dial the new one."""
    # An earlier attempt may still be waiting on a radio that will not answer.
    radio_manager.abort_connect()
    async with browser_radio.switch_lock:
        await browser_radio.release("Another radio was chosen")
        await save_connection(config)
        await radio_manager.set_connection_override(config)
        radio_manager.resume_connection()
        broadcast_health(False, None)

        error = None
        try:
            # The connection monitor may have got there first.
            connected = (radio_manager.is_connected and radio_manager.is_setup_complete) or (
                await radio_manager.reconnect_and_prepare(broadcast_on_success=True)
            )
            if not connected:
                error = radio_manager.last_connect_error or "Could not connect to the radio."
        except Exception as exc:
            logger.exception("Post-connect setup failed after changing the connection")
            connected = False
            error = f"Radio connected but setup failed: {exc}"

        if not connected:
            broadcast_health(radio_manager.is_connected, radio_manager.connection_info)
        return ConnectionChangeResponse(
            connection=_current_connection(), connected=connected, error=error
        )


@router.get("/connection", response_model=ConnectionResponse)
async def get_connection() -> ConnectionResponse:
    """Return the radio connection in use."""
    return _current_connection()


@router.put("/connection", response_model=ConnectionChangeResponse)
async def set_connection(request: ConnectionRequest) -> ConnectionChangeResponse:
    """Switch to another radio and remember the choice.

    The choice is kept even when the radio does not answer.
    """
    if request.type == "tcp":
        await _require_local_host(request.tcp_host)
    pin = request.ble_pin if request.type == "ble" else ""
    if request.type == "ble":
        current = radio_manager.connection_config
        if not pin and current.ble_address == request.ble_address:
            pin = current.ble_pin
        if not pin and request.protocol != "meshtastic" and not _system_pairing():
            raise HTTPException(status_code=422, detail="A PIN is required for MeshCore over BLE")

    logger.info("Radio connection changed from the web UI (%s)", request.type)
    return await _switch(
        ConnectionConfig(
            type=request.type,
            serial_port=request.serial_port if request.type == "serial" else "",
            tcp_host=request.tcp_host if request.type == "tcp" else "",
            tcp_port=request.tcp_port,
            ble_address=request.ble_address if request.type == "ble" else "",
            ble_pin=pin,
            protocol=request.protocol,
        )
    )


@router.delete("/connection", response_model=ConnectionChangeResponse)
async def reset_connection() -> ConnectionChangeResponse:
    """Forget the saved choice and return to the server's configuration."""
    logger.info("Radio connection reset to the server configuration")
    return await _switch(None)


@router.post("/connection/scan", response_model=radio_discovery.DiscoveryResult)
async def discover_radios(request: DiscoverRequest) -> radio_discovery.DiscoveryResult:
    """Look for radios reachable from the server (not from the browser)."""
    info = radio_manager.connection_info if radio_manager.is_connected else None
    if request.kind == "usb":
        return await asyncio.to_thread(radio_discovery.list_usb_radios, info)
    if request.kind == "ble":
        return await radio_discovery.scan_ble_radios(info)
    try:
        return await radio_discovery.scan_network_radios(request.subnet, info)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class BrowserHello(BaseModel):
    """The first message of a browser that brings its radio."""

    type: Literal["hello"]
    protocol: BrowserProtocol
    name: str = Field(default="radio", max_length=100)
    session: str = Field(
        min_length=1, max_length=64, description="Kept while the browser holds one radio"
    )


class BrowserStop(BaseModel):
    session: str = Field(min_length=1, max_length=64)


HELLO_TIMEOUT_SECONDS = 10.0


def _same_origin(websocket: WebSocket) -> bool:
    """Whether the page opening the socket is one this server served.

    Without this, any web page its user visits could pose as their radio. Only
    host names are compared, so a proxy changing ports does not get in the way.
    """
    origin = websocket.headers.get("origin")
    if not origin:
        return True  # Not a browser.
    hosts = [websocket.headers.get("host", "")]
    hosts += websocket.headers.get("x-forwarded-host", "").split(",")
    names = {urlsplit(f"//{host.strip()}").hostname for host in hosts if host.strip()}
    return urlsplit(origin).hostname in names


@router.websocket("/connection/browser")
async def browser_radio_socket(websocket: WebSocket) -> None:
    """Use the radio a browser holds over Web Bluetooth.

    The browser sends ``hello``, then one binary message per frame from the radio
    and receives one per frame for it. A dropped socket is waited for; a session
    that was stopped or replaced is refused when it comes back.
    """
    await websocket.accept()
    if not _same_origin(websocket):
        await websocket.close(code=4003, reason="Open RemoteTerm from its own address")
        return
    try:
        hello = BrowserHello.model_validate(
            await asyncio.wait_for(websocket.receive_json(), HELLO_TIMEOUT_SECONDS)
        )
    except WebSocketDisconnect:
        return
    except (TimeoutError, ValueError, KeyError, ValidationError):
        await websocket.close(code=1002, reason="Expected a hello message")
        return

    if not browser_radio.may_attach(hello.session):
        await websocket.close(code=browser_radio.RELEASED_CODE, reason="Another radio was chosen")
        return
    link = await browser_radio.attach(websocket, hello.protocol, hello.name, hello.session)
    browser_radio.start_connect(link)
    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break
            if message.get("bytes") is not None:
                link.feed(message["bytes"])
    except (WebSocketDisconnect, RuntimeError):
        pass  # Closed from this side while reading.
    finally:
        browser_radio.detach(link)


@router.post("/connection/browser/stop", status_code=204)
async def stop_browser_radio(request: BrowserStop) -> None:
    """Stop using a browser's radio and return to the server's at once.

    Separate from the socket, which is down while the browser looks for its radio.
    """
    await browser_radio.stop(request.session)
