"""The link to a radio held by a web browser over Web Bluetooth.

The browser only moves bytes: each binary WebSocket message is one BLE frame, so
both protocols talk to it as they would to a radio on the server's Bluetooth.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any, Literal

logger = logging.getLogger(__name__)

BrowserProtocol = Literal["meshcore", "meshtastic"]

_tasks: set[asyncio.Task] = set()


def _spawn(coroutine: Awaitable) -> None:
    task = asyncio.ensure_future(coroutine)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


class BrowserLink:
    """One browser's WebSocket, carrying the frames of the radio it holds."""

    def __init__(self, websocket: Any, protocol: BrowserProtocol, name: str) -> None:
        self.websocket = websocket
        self.protocol: BrowserProtocol = protocol
        self.name = name
        self.is_open = True
        self.on_frame: Callable[[bytes], None] | None = None
        self.on_lost: Callable[[], Awaitable] | None = None
        self._send_lock = asyncio.Lock()

    @property
    def connection_info(self) -> str:
        return f"Browser Bluetooth: {self.name}"

    async def send(self, data: bytes) -> None:
        """Hand a frame to the browser for it to write to the radio."""
        if not self.is_open:
            raise ConnectionError("The browser is not connected")
        async with self._send_lock:
            await self.websocket.send_bytes(bytes(data))

    async def send_status(self, connected: bool, error: str | None) -> None:
        if not self.is_open:
            return
        async with self._send_lock:
            await self.websocket.send_json(
                {"type": "status", "connected": connected, "error": error}
            )

    def feed(self, data: bytes) -> None:
        """A frame from the radio. Dropped while nothing is listening."""
        if self.on_frame is None:
            return
        try:
            self.on_frame(data)
        except Exception:
            logger.exception("Failed to handle a frame from the browser's radio")

    def mark_lost(self) -> None:
        if not self.is_open:
            return
        self.is_open = False
        self.on_frame = None
        if self.on_lost is not None:
            _spawn(self.on_lost())


_current: BrowserLink | None = None


def current_link() -> BrowserLink | None:
    """The browser holding a radio right now, if any."""
    return _current


def set_current_link(link: BrowserLink | None) -> None:
    global _current
    _current = link


class BrowserConnection:
    """A ``meshcore`` library connection over a browser link."""

    def __init__(self, link: BrowserLink) -> None:
        self.link = link
        self.reader: Any = None
        self._disconnect_callback: Callable[[str], Awaitable] | None = None

    async def connect(self) -> str | None:
        if not self.link.is_open:
            return None
        self.link.on_frame = self._receive
        self.link.on_lost = self._lost
        return self.link.name

    async def disconnect(self) -> None:
        # The browser keeps its link: the server may connect over it again.
        self.link.on_frame = None
        self.link.on_lost = None

    async def send(self, data: bytes) -> bool:
        try:
            await self.link.send(data)
        except Exception as exc:
            logger.warning("Write to the browser's radio failed: %s", exc)
            await self._lost()
            return False
        return True

    def set_reader(self, reader: Any) -> None:
        self.reader = reader

    def set_disconnect_callback(self, callback: Callable[[str], Awaitable]) -> None:
        self._disconnect_callback = callback

    def _receive(self, data: bytes) -> None:
        if self.reader is not None:
            _spawn(self.reader.handle_rx(bytearray(data)))

    async def _lost(self) -> None:
        if self._disconnect_callback is not None:
            await self._disconnect_callback("browser_disconnect")


class BrowserTransport:
    """A Meshtastic-protocol transport over a browser link."""

    def __init__(self, link: BrowserLink) -> None:
        self.link = link
        self.on_frame: Callable[[bytes], None] = lambda _: None
        self._open = False

    @property
    def is_connected(self) -> bool:
        return self._open and self.link.is_open

    async def connect(self) -> None:
        if not self.link.is_open:
            raise ConnectionError("The browser is not connected")
        self._open = True
        # Looked up on every frame: the driver sets on_frame after building us.
        self.link.on_frame = lambda data: self.on_frame(data)
        self.link.on_lost = None

    async def send(self, payload: bytes) -> None:
        if not self._open:
            raise ConnectionError("Not connected")
        await self.link.send(payload)

    async def close(self) -> None:
        if self._open:
            self._open = False
            self.link.on_frame = None
