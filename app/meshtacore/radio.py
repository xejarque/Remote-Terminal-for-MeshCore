"""A Meshtacore node behind the part of the ``MeshCore`` interface RemoteTerm uses.

Operations the Meshtastic client protocol cannot express return an ERROR event,
which the rest of the app already reports as "the radio rejected the command".
"""

import asyncio
import contextlib
import logging
import re
import secrets
import time
from collections import OrderedDict, deque
from collections.abc import Callable

from meshcore import EventType
from meshcore.events import Event

from app.meshtacore import codec
from app.meshtacore.identity import (
    BridgedChannel,
    bridge_channel,
    contact_key,
    num_from_key,
    synthetic_key,
)

logger = logging.getLogger(__name__)

CONFIG_TIMEOUT = 30.0
HEARTBEAT_SECONDS = 300
DM_ACK_TIMEOUT_MS = 90_000
_PENDING_LIMIT = 64
#: Packets kept from connecting until the app is ready to store them.
_HELD_LIMIT = 512
#: With the raw tunnel on, a frame's raw copy arrives just before its text. None
#: for this long means the tunnel is off, whoever turned it off.
RAW_RECENT_SECONDS = 60

# Silence that ends a console reply, for one message and for a paged one.
_QUIET_SINGLE = 0.8
_QUIET_PAGED = 2.5
_CONSOLE_TIMEOUT = 20.0
# Other nodes answer over the mesh, so their replies take far longer.
_REMOTE_QUIET_SINGLE = 10.0
_REMOTE_QUIET_PAGED = 15.0
_REMOTE_TIMEOUT = 60.0
#: The firmware ignores broadcast commands sent closer together than this.
GROUP_COMMAND_INTERVAL = 5.0

_DEVICE_COMMAND = re.compile(r"^/(?:mt|mc|mtc)-device\s+!([0-9a-f]{8})\s+\S", re.I)
_RAW_OFF_COMMAND = re.compile(r"\bFEATURES\s+RAW\s+OFF\b", re.I)
_GROUP_COMMAND = re.compile(r"^/(?:mt|mc|mtc)-group\s+\S+\s+\S", re.I)


def _is_command_reply(text: str) -> bool:
    """Tell a command reply from ordinary chatter a node forwards."""
    return "MESHTACORE" in text or bool(re.match(r"^P\d+: |^[🔴🟠🟢🔒]\s", text))


#: Accepted and ignored: the firmware keeps these itself, or they have no meaning here.
_NOOP_COMMANDS = frozenset(
    {"add_contact", "remove_contact", "reset_path", "set_flood_scope", "send_appstart"}
)


def _error(reason: str) -> Event:
    return Event(EventType.ERROR, {"reason": reason})


class _Subscription:
    def __init__(self, owner: "MeshtacoreRadio", event_type, callback) -> None:
        self._owner = owner
        self.event_type = event_type
        self.callback = callback

    def unsubscribe(self) -> None:
        with contextlib.suppress(ValueError):
            self._owner._subscriptions.remove(self)


class _Commands:
    def __init__(self, radio: "MeshtacoreRadio") -> None:
        self._radio = radio

    def __getattr__(self, name: str) -> Callable:
        async def unsupported(*_args, **_kwargs) -> Event:
            if name in _NOOP_COMMANDS:
                return Event(EventType.OK, {})
            return _error(f"{name} is not supported on Meshtacore radios")

        return unsupported

    async def get_msg(self, *_args, **_kwargs) -> Event:
        return Event(EventType.NO_MORE_MSGS, {})

    async def get_time(self) -> Event:
        return Event(EventType.CURRENT_TIME, {"time": int(time.time())})

    async def get_channel(self, channel_idx: int) -> Event:
        channel = self._radio.bridged_channels.get(channel_idx)
        return Event(
            EventType.CHANNEL_INFO,
            {
                "channel_idx": channel_idx,
                "channel_name": channel.name if channel else "",
                "channel_secret": bytes.fromhex(channel.key) if channel else bytes(16),
            },
        )

    async def get_contacts(self, *_args, **_kwargs) -> Event:
        return Event(EventType.CONTACTS, dict(self._radio._contacts))

    async def send_chan_msg(self, chan: int, msg: str, timestamp: bytes | int | None = None):
        sent_at = (
            int.from_bytes(timestamp, "little")
            if isinstance(timestamp, bytes)
            else int(timestamp or time.time())
        )
        channel = self._radio.bridged_channels.get(chan)
        if channel is None:
            return _error("This channel is not configured on the node")
        packet_id = self._radio.new_packet_id()
        self._radio._remember(
            self._radio._pending_channel, packet_id, (chan, msg, sent_at, channel.meshcore)
        )
        await self._radio.send_text(codec.BROADCAST, msg, channel=chan, packet_id=packet_id)
        return Event(EventType.MSG_SENT, {})

    async def send_msg(self, dst, msg: str, timestamp=None, attempt: int = 0) -> Event:
        public_key = dst.get("public_key", "") if isinstance(dst, dict) else str(dst)
        num = self._radio.node_num_for_key(public_key)
        if num is None:
            return _error("The node does not know this contact yet; wait for its advert")
        packet_id = self._radio.new_packet_id()
        code = packet_id.to_bytes(4, "big")
        self._radio._remember(self._radio._pending_direct, packet_id, num)
        await self._radio.send_text(num, msg, channel=0, packet_id=packet_id)
        return Event(
            EventType.MSG_SENT, {"expected_ack": code, "suggested_timeout": DM_ACK_TIMEOUT_MS}
        )


class MeshtacoreRadio:
    protocol = "meshtastic"

    def __init__(self, transport) -> None:
        self.transport = transport
        self.commands = _Commands(self)
        self.my_node_num = 0
        self.pio_env = ""
        self.firmware_version: str | None = None
        self.lora = codec.LoRa()
        self.nodes: dict[int, codec.Node] = {}
        self.channels: dict[int, codec.ChannelEntry] = {}
        self.self_info: dict = {}
        #: Set once MeshCore frames arrive through the raw tunnel.
        self.raw_seen_at = float("-inf")
        self.on_node_update: Callable[[codec.Node], None] | None = None
        self.on_delivery_failed: Callable[[str], None] | None = None
        #: The node's channels, or the modem settings some are named after, changed.
        self.on_channels_changed: Callable[[], None] | None = None

        self._contacts: dict[str, dict] = {}
        self._subscriptions: list[_Subscription] = []
        self._tasks: set[asyncio.Task] = set()
        # The node hands over its queued packets right after its configuration,
        # before anyone listens. None when they are not being held.
        self._held: deque[codec.Packet] | None = None
        self._config_nonce = 0
        self._config_done = asyncio.Event()
        self._heartbeat: asyncio.Task | None = None
        self._raw = codec.RawReassembler()
        self._pending_direct: OrderedDict[int, int] = OrderedDict()
        self._pending_channel: OrderedDict[int, tuple[int, str, int, bool]] = OrderedDict()
        self._console_replies: asyncio.Queue[str] | None = None
        # Whose replies the pending command waits for: a node, or 0 for a group.
        self._console_target: int | None = None
        self._last_group_command = 0.0
        self._console_lock = asyncio.Lock()
        transport.on_frame = self.handle_frame

    # ------------------------------------------------------------ lifecycle

    @property
    def is_connected(self) -> bool:
        return self.transport.is_connected

    async def connect(self, timeout: float = CONFIG_TIMEOUT) -> None:
        """Open the link and wait for the node to dump its configuration."""
        try:
            # Inside: a link that opens only halfway has to be closed too.
            await self.transport.connect()
            self._held = deque(maxlen=_HELD_LIMIT)
            self._config_nonce = secrets.randbelow(0xFFFFFF) + 1
            self._config_done.clear()
            await self.transport.send(codec.want_config(self._config_nonce))
            await asyncio.wait_for(self._config_done.wait(), timeout)
            if not self.my_node_num:
                raise ConnectionError("The node did not report its number")
        except BaseException:
            await self.transport.close()
            raise
        self._heartbeat = asyncio.create_task(self._heartbeat_loop())

    def release_held_packets(self) -> None:
        """Deliver what arrived before the app was listening, in order."""
        held, self._held = self._held, None
        for packet in held or ():
            try:
                self._handle_packet(packet)
            except ValueError as exc:
                logger.warning("Ignoring a malformed packet from the node: %s", exc)

    async def _heartbeat_loop(self) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            try:
                await self.transport.send(codec.heartbeat())
            except Exception as exc:
                logger.debug("Heartbeat failed: %s", exc)

    async def disconnect(self) -> None:
        if self._heartbeat is not None:
            self._heartbeat.cancel()
            self._heartbeat = None
        if self.transport.is_connected:
            with contextlib.suppress(Exception):
                await self.transport.send(codec.disconnect())
        await self.transport.close()

    async def start_auto_message_fetching(self) -> None:
        """Messages are pushed by the node; nothing to fetch."""

    async def stop_auto_message_fetching(self) -> None:
        """See ``start_auto_message_fetching``."""

    # --------------------------------------------------------------- events

    def subscribe(self, event_type, callback, attribute_filters=None) -> _Subscription:
        subscription = _Subscription(self, event_type, callback)
        self._subscriptions.append(subscription)
        return subscription

    def emit(self, event_type, payload: dict) -> None:
        event = Event(event_type, payload)
        for subscription in list(self._subscriptions):
            if subscription.event_type == event_type:
                result = subscription.callback(event)
                if asyncio.iscoroutine(result):
                    self._spawn(result)

    def _spawn(self, coroutine) -> None:
        task = asyncio.create_task(coroutine)
        self._tasks.add(task)
        task.add_done_callback(self._finished)

    def _finished(self, task: asyncio.Task) -> None:
        self._tasks.discard(task)
        if not task.cancelled() and task.exception() is not None:
            logger.error("Meshtacore event handler failed", exc_info=task.exception())

    async def wait_for_event(self, event_type, attribute_filters=None, timeout: float = 5.0):
        found: asyncio.Future[Event] = asyncio.get_running_loop().create_future()

        def resolve(event: Event) -> None:
            wanted = attribute_filters or {}
            if not found.done() and all(event.payload.get(k) == v for k, v in wanted.items()):
                found.set_result(event)

        subscription = self.subscribe(event_type, resolve)
        try:
            return await asyncio.wait_for(found, timeout)
        except TimeoutError:
            return None
        finally:
            subscription.unsubscribe()

    # ------------------------------------------------------------- contacts

    @property
    def raw_tunnel_active(self) -> bool:
        return time.monotonic() - self.raw_seen_at < RAW_RECENT_SECONDS

    def node_num_for_key(self, public_key: str) -> int | None:
        num = num_from_key(public_key)
        if num is not None:
            return num
        key = public_key.lower()
        return next(
            (n.num for n in self.nodes.values() if key and contact_key(n) == key),
            None,
        )

    def get_contact_by_key_prefix(self, prefix: str) -> dict | None:
        prefix = prefix.lower()
        return next((c for k, c in self._contacts.items() if k.startswith(prefix)), None)

    @property
    def bridged_channels(self) -> dict[int, BridgedChannel]:
        bridged = (bridge_channel(c, self.lora) for c in self.channels.values())
        return {c.index: c for c in bridged if c is not None}

    def _store_node(self, node: codec.Node) -> None:
        self.nodes[node.num] = node
        if node.num == self.my_node_num:
            self._update_self_info()
            return
        key = contact_key(node)
        if key is None:
            return
        self._contacts[key] = {
            "public_key": key,
            "adv_name": node.display_name,
            "type": 1,
            "flags": 0,
            "out_path_len": -1,
            "adv_lat": node.lat,
            "adv_lon": node.lon,
            "last_advert": node.last_heard or None,
        }
        if self.on_node_update is not None:
            self.on_node_update(node)

    def _update_self_info(self) -> None:
        me = self.nodes.get(self.my_node_num) or codec.Node(self.my_node_num)
        bw, sf, cr = self.lora.modulation
        self.self_info = {
            "name": me.display_name,
            "public_key": synthetic_key(self.my_node_num),
            "adv_lat": me.lat or 0.0,
            "adv_lon": me.lon or 0.0,
            "adv_loc_policy": 0,
            "tx_power": self.lora.tx_power,
            "max_tx_power": self.lora.tx_power,
            "radio_freq": round(self.lora.frequency, 3),
            "radio_bw": bw,
            "radio_sf": sf,
            "radio_cr": cr,
        }

    # -------------------------------------------------------------- receive

    def handle_frame(self, data: bytes) -> None:
        try:
            message = codec.parse_from_radio(data)
            self._handle(message)
        except ValueError as exc:
            logger.warning("Ignoring a malformed frame from the node: %s", exc)

    def _handle(self, message: codec.FromRadio) -> None:
        if message.my_node_num is not None:
            self.my_node_num = message.my_node_num
            self.pio_env = message.pio_env
        if message.firmware_version:
            self.firmware_version = message.firmware_version
        bridged = self.bridged_channels if message.lora or message.channel else None
        if message.lora is not None:
            self.lora = message.lora
        if message.channel is not None:
            self.channels[message.channel.index] = message.channel
        if bridged is not None and bridged != self.bridged_channels and self.on_channels_changed:
            self.on_channels_changed()
        if message.node is not None:
            self._store_node(message.node)
        if message.config_complete_id == self._config_nonce and self._config_nonce:
            self._update_self_info()
            self._config_done.set()
        if message.rebooted:
            # Its raw tunnel may be off now; the next raw frame says otherwise.
            self.raw_seen_at = float("-inf")
            # The node forgot this session: ask for its configuration again.
            self._spawn(self.transport.send(codec.want_config(self._config_nonce)))
        if message.packet is not None:
            self._handle_packet(message.packet)

    def _handle_packet(self, packet: codec.Packet) -> None:
        # Not while a command runs: its replies are awaited already.
        if self._held is not None and self._console_replies is None:
            self._held.append(packet)
            return
        if packet.encrypted.startswith(codec.RAW_MAGIC):
            raw = self._raw.feed(packet.encrypted)
            if raw is not None:
                self.raw_seen_at = time.monotonic()
                self.emit(
                    EventType.RX_LOG_DATA,
                    {"payload": raw.hex(), "snr": packet.rx_snr, "rssi": packet.rx_rssi},
                )
            return
        if packet.portnum == codec.PORT_TEXT:
            self._handle_text(packet)
        elif packet.portnum == codec.PORT_ROUTING and packet.request_id:
            self._handle_routing(packet)
        elif packet.portnum in (codec.PORT_NODEINFO, codec.PORT_POSITION):
            if packet.sender == self.my_node_num:
                return
            node = self.nodes.get(packet.sender) or codec.Node(packet.sender)
            parse = (
                codec.parse_user if packet.portnum == codec.PORT_NODEINFO else codec.parse_position
            )
            node = parse(packet.payload, node)
            node.last_heard = packet.rx_time or int(time.time())
            self._store_node(node)

    def _handle_text(self, packet: codec.Packet) -> None:
        text = packet.payload.decode("utf-8", "replace")
        if packet.sender == self.my_node_num or not packet.sender:
            if self._console_replies is not None and self._console_target is None:
                self._console_replies.put_nowait(text)
            return
        if self._take_remote_reply(packet.sender, text):
            return
        received_at = packet.rx_time or int(time.time())
        node = self.nodes.get(packet.sender) or codec.Node(packet.sender)
        if packet.to == self.my_node_num:
            key = contact_key(node)
            if key is None:
                return
            self.emit(
                EventType.CONTACT_MSG_RECV,
                {
                    "pubkey_prefix": key[:12],
                    "public_key": key,
                    "text": text,
                    "txt_type": 0,
                    "sender_timestamp": received_at,
                    "path": "" if packet.hops is not None else None,
                    "path_len": packet.hops,
                },
            )
            return
        channel = self.bridged_channels.get(packet.channel)
        if channel is None or (channel.meshcore and self.raw_tunnel_active):
            # With the raw tunnel on, MeshCore texts arrive as packets instead.
            return
        # The firmware's generic "MeshCore" sender carries texts without a name prefix.
        anonymous = channel.meshcore and packet.sender == 0x4D430001
        self.emit(
            EventType.CHANNEL_MSG_RECV,
            {
                "channel_idx": packet.channel,
                "text": text if anonymous else f"{node.display_name}: {text}",
                "sender_timestamp": received_at,
                "path_len": packet.hops,
            },
        )

    def _take_remote_reply(self, sender: int, text: str) -> bool:
        """Hand a reply from the node(s) being administered to the pending command."""
        target = self._console_target
        if self._console_replies is None or target is None or not _is_command_reply(text):
            return False
        if target and sender != target:
            return False
        if not target:
            node = self.nodes.get(sender) or codec.Node(sender)
            text = f"{node.display_name}: {text}"
        self._console_replies.put_nowait(text)
        return True

    def _handle_routing(self, packet: codec.Packet) -> None:
        error = codec.routing_error(packet.payload)
        direct = self._pending_direct.get(packet.request_id)
        if direct is not None:
            if error:
                self._pending_direct.pop(packet.request_id, None)
                self._report_failure(f"Direct message not delivered (error {error})")
            elif packet.sender == direct:
                # An ACK from our own node only says a repeater was heard.
                self._pending_direct.pop(packet.request_id, None)
                self.emit(EventType.ACK, {"code": packet.request_id.to_bytes(4, "big").hex()})
            return
        channel = self._pending_channel.pop(packet.request_id, None)
        if channel is None:
            return
        index, text, sent_at, meshcore = channel
        if error:
            self._report_failure(f"Channel message not heard by any repeater (error {error})")
        elif not (meshcore and self.raw_tunnel_active):
            # Count it like an echo of our own text heard on the air.
            self.emit(
                EventType.CHANNEL_MSG_RECV,
                {
                    "channel_idx": index,
                    "text": f"{self.self_info.get('name', '')}: {text}",
                    "sender_timestamp": sent_at,
                },
            )

    def _report_failure(self, detail: str) -> None:
        logger.warning(detail)
        if self.on_delivery_failed is not None:
            self.on_delivery_failed(detail)

    # ----------------------------------------------------------------- send

    @staticmethod
    def _remember(store: OrderedDict, key: int, value) -> None:
        store[key] = value
        while len(store) > _PENDING_LIMIT:
            store.popitem(last=False)

    def new_packet_id(self) -> int:
        return secrets.randbelow(0xFFFFFFFE) + 1

    async def send_text(
        self, to: int, text: str, *, channel: int, packet_id: int, pki: bool = False
    ) -> None:
        await self.transport.send(
            codec.text_packet(
                to=to,
                channel=channel,
                text=text,
                packet_id=packet_id,
                want_ack=True,
                pki=pki,
            )
        )

    async def run_console_command(self, line: str) -> str:
        """Run a command and collect its (paged) reply.

        ``/mtcl`` commands go to this node; ``/mtc-device !id`` to another node by
        direct message and ``/mtc-group name`` to a group on the primary channel.
        """
        command = line.strip()
        if not command.startswith("/"):
            command = f"/mtcl {command}"
        device = _DEVICE_COMMAND.match(command)
        group = _GROUP_COMMAND.match(command)
        async with self._console_lock:
            loop = asyncio.get_running_loop()
            to, pki, target = self.my_node_num, False, None
            quiet_single, quiet_paged, timeout = _QUIET_SINGLE, _QUIET_PAGED, _CONSOLE_TIMEOUT
            if device:
                to = target = int(device.group(1), 16)
                pki = True
            elif group:
                to, target = codec.BROADCAST, 0
                wait_for = self._last_group_command + GROUP_COMMAND_INTERVAL - loop.time()
                if wait_for > 0:
                    await asyncio.sleep(wait_for)
                self._last_group_command = loop.time()
            if target is not None:
                quiet_single, quiet_paged = _REMOTE_QUIET_SINGLE, _REMOTE_QUIET_PAGED
                timeout = _REMOTE_TIMEOUT

            replies: asyncio.Queue[str] = asyncio.Queue()
            self._console_replies, self._console_target = replies, target
            try:
                await self.send_text(
                    to, command, channel=0, packet_id=self.new_packet_id(), pki=pki
                )
                chunks: list[str] = []
                paged = False
                deadline = loop.time() + timeout
                while (remaining := deadline - loop.time()) > 0:
                    quiet = quiet_paged if paged else quiet_single
                    # Before the first reply, allow twice as long as between pages.
                    wait = min(remaining, quiet if chunks else quiet_paged * 2)
                    try:
                        chunk = await asyncio.wait_for(replies.get(), wait)
                    except TimeoutError:
                        break
                    chunks.append(chunk)
                    paged = paged or "Paging" in chunk or bool(re.match(r"^P\d+: ", chunk))
                if not chunks:
                    raise ConnectionError("No reply from the node")
                if target is None and _RAW_OFF_COMMAND.search(command):
                    # MeshCore texts come as plain texts again.
                    self.raw_seen_at = float("-inf")
                return "\n".join(chunks)
            finally:
                self._console_replies, self._console_target = None, None
