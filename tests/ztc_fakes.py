"""A small stand-in for a ZephtaCore companion, shared by the fork's tests."""

from contextlib import asynccontextmanager
from hashlib import sha256
from unittest.mock import AsyncMock, MagicMock

from meshcore import EventType
from meshcore.events import Event


def slot_secret(name: str) -> bytes:
    return sha256(name.encode("utf-8")).digest()[:16]


def ok() -> Event:
    return Event(EventType.OK, {})


class FakeCompanion:
    """Keeps a channel table and records every write, like the firmware would."""

    def __init__(self, channels: dict[int, str] | None = None, size: int = 8):
        self.size = size
        self.slots: dict[int, tuple[str, bytes]] = {
            idx: (name, slot_secret(name)) for idx, name in (channels or {}).items()
        }
        self.writes: list[tuple[int, str]] = []
        self.sent: list[tuple[int, str]] = []
        self.mc = MagicMock()
        self.mc.is_connected = True
        self.mc.self_info = {"name": "Me", "public_key": "11" * 32}
        commands = self.mc.commands
        commands.get_channel = AsyncMock(side_effect=self._get_channel)
        commands.set_channel = AsyncMock(side_effect=self._set_channel)
        commands.send_chan_msg = AsyncMock(side_effect=self._send_chan_msg)
        commands.add_contact = AsyncMock(return_value=ok())
        commands.remove_contact = AsyncMock(return_value=ok())
        commands.reset_path = AsyncMock(return_value=ok())
        commands.send_msg = AsyncMock(return_value=Event(EventType.MSG_SENT, {}))
        commands.set_flood_scope = AsyncMock(return_value=ok())
        commands.set_path_hash_mode = AsyncMock(return_value=ok())
        self.mc.get_contact_by_key_prefix = MagicMock(return_value=None)

        # The CLI frames the library does not know about.
        self.cli_lines: list[str] = []
        self.cli_replies: dict[str, str] = {}
        self.mc._reader.handle_rx = AsyncMock()
        commands.send = AsyncMock(side_effect=self._send_frame)
        commands.send_appstart = AsyncMock(return_value=ok())
        self.mc.stop_auto_message_fetching = AsyncMock()
        self.mc.start_auto_message_fetching = AsyncMock()

    async def _send_frame(self, frame: bytes, *_args, **_kwargs):
        if frame[0] != 0x42:
            return ok()
        tag, _, line = frame[1:].decode().partition("|")
        self.cli_lines.append(line)
        reply = self._run_cli(line)
        await self.mc._reader.handle_rx(bytearray(b"\x1d" + f"{tag}|{reply}".encode()))
        return ok()

    def _run_cli(self, line: str) -> str:
        if line in self.cli_replies:
            return self.cli_replies[line]
        verb, _, args = line.partition(" ")
        if verb == "mt.channel.add":
            name = f"#mt-{args.split()[0].lower()}"
            free = next((i for i in range(self.size) if not self.slots.get(i, ("",))[0]), None)
            if free is None:
                return "Error: bad name or key"
            self.slots[free] = (name, slot_secret(name))
            return "OK"
        if verb == "mt.channel.remove":
            for idx, (name, _secret) in list(self.slots.items()):
                if name == f"#mt-{args.lower()}":
                    del self.slots[idx]
                    return "OK"
            return "Error: no such channel"
        return "OK"

    async def _get_channel(self, idx: int) -> Event:
        name, secret = self.slots.get(idx, ("", bytes(16)))
        return Event(
            EventType.CHANNEL_INFO,
            {"channel_idx": idx, "channel_name": name, "channel_secret": secret},
        )

    async def _set_channel(self, channel_idx: int, channel_name: str, channel_secret: bytes):
        self.writes.append((channel_idx, channel_name))
        if channel_name.startswith("#mt-"):
            return Event(EventType.ERROR, {"error_code": 6})
        self.slots[channel_idx] = (channel_name, channel_secret)
        return ok()

    async def _send_chan_msg(self, chan: int, msg: str, timestamp: bytes):
        self.sent.append((chan, msg))
        return Event(EventType.MSG_SENT, {})


@asynccontextmanager
async def zephtacore_radio(companion: FakeCompanion, *, tcp: bool = False):
    """Point the process-global radio manager at ``companion``."""
    from app.radio import radio_manager

    saved = dict(radio_manager.__dict__)
    radio_manager._meshcore = companion.mc
    radio_manager._operation_lock = None
    radio_manager._connection_info = "TCP: test:5000" if tcp else "Serial: test"
    radio_manager.max_channels = companion.size
    radio_manager.max_contacts = 100
    radio_manager.firmware_version = "1.19.1-ztc.2"
    radio_manager.firmware_ver_code = 14
    radio_manager._channel_slot_by_key = type(radio_manager._channel_slot_by_key)()
    radio_manager._channel_key_by_slot = {}
    radio_manager._pinned_slot_by_key = {}
    radio_manager._pending_message_channel_key_by_slot = {}
    try:
        yield radio_manager
    finally:
        radio_manager.__dict__.clear()
        radio_manager.__dict__.update(saved)
