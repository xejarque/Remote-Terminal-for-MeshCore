"""Serial, TCP and BLE links to a Meshtastic-protocol node."""

import asyncio
import contextlib
import logging
from collections.abc import Callable

logger = logging.getLogger(__name__)

START = b"\x94\xc3"
MAX_FRAME = 512
TCP_PORT = 4403

BLE_SERVICE = "6ba1b218-15a8-461f-9fa8-5dcae273eafd"
BLE_TO_RADIO = "f75c76d2-129e-4dad-a1dd-7866124401e7"
BLE_FROM_RADIO = "2c55e69e-4993-11ed-b878-0242ac120002"
BLE_FROM_NUM = "ed9da18c-a800-4f66-a670-aa7547e34453"

OnFrame = Callable[[bytes], None]


def frame(payload: bytes) -> bytes:
    return START + len(payload).to_bytes(2, "big") + payload


class FrameParser:
    """Pick frames out of a byte stream that may also carry the node's debug log."""

    def __init__(self) -> None:
        self._buffer = bytearray()

    def feed(self, data: bytes) -> list[bytes]:
        self._buffer += data
        frames: list[bytes] = []
        while True:
            start = self._buffer.find(START)
            if start < 0:
                # Keep a trailing first magic byte for the next read.
                del self._buffer[: -1 if self._buffer.endswith(START[:1]) else len(self._buffer)]
                return frames
            del self._buffer[:start]
            if len(self._buffer) < 4:
                return frames
            length = int.from_bytes(self._buffer[2:4], "big")
            if length > MAX_FRAME:
                del self._buffer[:2]
                continue
            if len(self._buffer) < 4 + length:
                return frames
            frames.append(bytes(self._buffer[4 : 4 + length]))
            del self._buffer[: 4 + length]


class StreamTransport:
    """The framed stream used on serial and TCP."""

    def __init__(self) -> None:
        self.on_frame: OnFrame = lambda _: None
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._task: asyncio.Task | None = None
        self._write_lock = asyncio.Lock()

    async def _open(self) -> tuple[asyncio.StreamReader, asyncio.StreamWriter]:
        raise NotImplementedError

    @property
    def is_connected(self) -> bool:
        return self._task is not None and not self._task.done()

    async def connect(self) -> None:
        self._reader, self._writer = await self._open()
        self._task = asyncio.create_task(self._read_loop(self._reader))

    async def _read_loop(self, reader: asyncio.StreamReader) -> None:
        parser = FrameParser()
        try:
            while data := await reader.read(1024):
                for payload in parser.feed(data):
                    self.on_frame(payload)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Meshtacore link lost: %s", exc)

    async def send(self, payload: bytes) -> None:
        if self._writer is None:
            raise ConnectionError("Not connected")
        async with self._write_lock:
            self._writer.write(frame(payload))
            await self._writer.drain()

    async def close(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None
        if self._writer is not None:
            self._writer.close()
            with contextlib.suppress(Exception):
                await self._writer.wait_closed()
            self._writer = None


class TcpTransport(StreamTransport):
    def __init__(self, host: str, port: int = TCP_PORT) -> None:
        super().__init__()
        self.host, self.port = host, port

    async def _open(self):
        return await asyncio.open_connection(self.host, self.port)


class SerialTransport(StreamTransport):
    def __init__(self, port: str, baudrate: int = 115200) -> None:
        super().__init__()
        self.port, self.baudrate = port, baudrate

    async def _open(self):
        import serial_asyncio_fast

        reader, writer = await serial_asyncio_fast.open_serial_connection(
            url=self.port, baudrate=self.baudrate
        )
        # A run of the second magic byte wakes a sleeping node and resyncs its parser.
        writer.write(START[1:] * 32)
        await writer.drain()
        return reader, writer


class BleTransport:
    """GATT link: frames are unframed characteristic values."""

    def __init__(self, address: str, pin: str = "") -> None:
        self.address, self.pin = address, pin
        self.on_frame: OnFrame = lambda _: None
        self._client = None
        self._drain_lock = asyncio.Lock()
        self._tasks: set[asyncio.Task] = set()

    @property
    def is_connected(self) -> bool:
        return self._client is not None and self._client.is_connected

    async def connect(self) -> None:
        from bleak import BleakClient

        client = BleakClient(self.address)
        await client.connect()
        if self.pin:
            # Some platforms pair on first access instead; that is fine too.
            with contextlib.suppress(Exception):
                await client.pair()
        self._client = client
        await client.start_notify(BLE_FROM_NUM, lambda *_: self._schedule_drain())

    def _schedule_drain(self) -> None:
        task = asyncio.create_task(self._drain())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _drain(self) -> None:
        async with self._drain_lock:
            try:
                while self.is_connected and self._client is not None:
                    value = bytes(await self._client.read_gatt_char(BLE_FROM_RADIO))
                    if not value:
                        return
                    self.on_frame(value)
            except Exception as exc:
                logger.warning("Meshtacore BLE read failed: %s", exc)

    async def send(self, payload: bytes) -> None:
        if self._client is None:
            raise ConnectionError("Not connected")
        await self._client.write_gatt_char(BLE_TO_RADIO, payload, response=True)
        self._schedule_drain()

    async def close(self) -> None:
        for task in self._tasks:
            task.cancel()
        if self._client is not None:
            with contextlib.suppress(Exception):
                await self._client.disconnect()
            self._client = None
