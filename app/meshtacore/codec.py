"""The Meshtastic client messages RemoteTerm reads and writes."""

from dataclasses import dataclass, field

from app.meshtacore import protobuf as pb

BROADCAST = 0xFFFFFFFF

PORT_TEXT = 1
PORT_POSITION = 3
PORT_NODEINFO = 4
PORT_ROUTING = 5

CHANNEL_DISABLED = 0

RAW_MAGIC = b"JRAW"

# modem_preset -> (name, bandwidth kHz, spreading factor, coding rate)
PRESETS: dict[int, tuple[str, float, int, int]] = {
    0: ("LongFast", 250, 11, 5),
    1: ("LongSlow", 125, 12, 8),
    3: ("MediumSlow", 250, 10, 5),
    4: ("MediumFast", 250, 9, 5),
    5: ("ShortSlow", 250, 8, 5),
    6: ("ShortFast", 250, 7, 5),
    7: ("LongMod", 125, 11, 8),
    8: ("ShortTurbo", 500, 7, 5),
    9: ("LongTurbo", 500, 11, 8),
    10: ("LiteFast", 125, 9, 5),
    11: ("LiteSlow", 125, 10, 5),
    12: ("NarrowFast", 62.5, 7, 6),
    13: ("NarrowSlow", 62.5, 8, 6),
    14: ("TinyFast", 15.6, 7, 5),
    15: ("TinySlow", 15.6, 8, 6),
    16: ("MediumTurbo", 500, 9, 5),
}


@dataclass
class Packet:
    sender: int = 0
    to: int = 0
    channel: int = 0
    id: int = 0
    rx_time: int = 0
    rx_snr: float = 0.0
    rx_rssi: int = 0
    hop_limit: int = 0
    hop_start: int = 0
    portnum: int | None = None
    payload: bytes = b""
    request_id: int = 0
    encrypted: bytes = b""

    @property
    def hops(self) -> int | None:
        if self.hop_start <= 0 or self.hop_limit > self.hop_start:
            return None
        return self.hop_start - self.hop_limit


@dataclass
class Node:
    num: int
    long_name: str = ""
    short_name: str = ""
    public_key: bytes = b""
    role: int = 0
    lat: float | None = None
    lon: float | None = None
    last_heard: int = 0
    hops_away: int | None = None

    @property
    def display_name(self) -> str:
        return self.long_name or self.short_name or f"!{self.num:08x}"


@dataclass
class ChannelEntry:
    index: int
    name: str
    psk: bytes
    role: int


@dataclass
class LoRa:
    use_preset: bool = True
    preset: int = 0
    bandwidth: int = 0
    spread_factor: int = 0
    coding_rate: int = 0
    tx_power: int = 0
    frequency: float = 0.0

    @property
    def preset_name(self) -> str:
        return PRESETS.get(self.preset, PRESETS[0])[0] if self.use_preset else "Custom"

    @property
    def modulation(self) -> tuple[float, int, int]:
        """Bandwidth (kHz), spreading factor and coding rate in use."""
        if self.use_preset:
            _, bw, sf, cr = PRESETS.get(self.preset, PRESETS[0])
            return bw, sf, cr
        return float(self.bandwidth), self.spread_factor, self.coding_rate


@dataclass
class FromRadio:
    my_node_num: int | None = None
    pio_env: str = ""
    node: Node | None = None
    channel: ChannelEntry | None = None
    lora: LoRa | None = None
    firmware_version: str | None = None
    packet: Packet | None = None
    config_complete_id: int | None = None
    rebooted: bool = False
    extra: dict = field(default_factory=dict)


def parse_user(data: bytes, node: Node) -> Node:
    user = pb.decode(data)
    node.long_name = pb.get_str(user, 2)
    node.short_name = pb.get_str(user, 3)
    node.role = pb.get_int(user, 7)
    node.public_key = pb.get_bytes(user, 8)
    return node


def parse_position(data: bytes, node: Node) -> Node:
    position = pb.decode(data)
    if 1 in position and 2 in position:
        lat = pb.signed(pb.get_int(position, 1)) * 1e-7
        lon = pb.signed(pb.get_int(position, 2)) * 1e-7
        if lat or lon:
            node.lat, node.lon = lat, lon
    return node


def parse_node_info(data: bytes) -> Node:
    info = pb.decode(data)
    node = Node(num=pb.get_int(info, 1), last_heard=pb.get_int(info, 5))
    if 2 in info:
        parse_user(pb.get_bytes(info, 2), node)
    if 3 in info:
        parse_position(pb.get_bytes(info, 3), node)
    if 9 in info:
        node.hops_away = pb.get_int(info, 9)
    return node


def parse_packet(data: bytes) -> Packet:
    fields = pb.decode(data)
    packet = Packet(
        sender=pb.get_int(fields, 1),
        to=pb.get_int(fields, 2),
        channel=pb.get_int(fields, 3),
        id=pb.get_int(fields, 6),
        rx_time=pb.get_int(fields, 7),
        rx_snr=pb.get_float(fields, 8),
        hop_limit=pb.get_int(fields, 9),
        rx_rssi=pb.signed(pb.get_int(fields, 12)),
        hop_start=pb.get_int(fields, 15),
        encrypted=pb.get_bytes(fields, 5),
    )
    if 4 in fields:
        decoded = pb.decode(pb.get_bytes(fields, 4))
        packet.portnum = pb.get_int(decoded, 1)
        packet.payload = pb.get_bytes(decoded, 2)
        packet.request_id = pb.get_int(decoded, 6)
    return packet


def parse_channel(data: bytes) -> ChannelEntry:
    fields = pb.decode(data)
    settings = pb.decode(pb.get_bytes(fields, 2))
    return ChannelEntry(
        index=pb.get_int(fields, 1),
        name=pb.get_str(settings, 3),
        psk=pb.get_bytes(settings, 2),
        role=pb.get_int(fields, 3),
    )


def parse_lora(data: bytes) -> LoRa:
    fields = pb.decode(data)
    return LoRa(
        use_preset=bool(pb.get_int(fields, 1)),
        preset=pb.get_int(fields, 2),
        bandwidth=pb.get_int(fields, 3),
        spread_factor=pb.get_int(fields, 4),
        coding_rate=pb.get_int(fields, 5),
        tx_power=pb.signed(pb.get_int(fields, 10)),
        frequency=pb.get_float(fields, 14),
    )


def parse_from_radio(data: bytes) -> FromRadio:
    fields = pb.decode(data)
    message = FromRadio()
    if 2 in fields:
        message.packet = parse_packet(pb.get_bytes(fields, 2))
    if 3 in fields:
        info = pb.decode(pb.get_bytes(fields, 3))
        message.my_node_num = pb.get_int(info, 1)
        message.pio_env = pb.get_str(info, 13)
    if 4 in fields:
        message.node = parse_node_info(pb.get_bytes(fields, 4))
    if 5 in fields:
        config = pb.decode(pb.get_bytes(fields, 5))
        if 6 in config:
            message.lora = parse_lora(pb.get_bytes(config, 6))
    if 7 in fields:
        message.config_complete_id = pb.get_int(fields, 7)
    if 8 in fields:
        message.rebooted = bool(pb.get_int(fields, 8))
    if 10 in fields:
        message.channel = parse_channel(pb.get_bytes(fields, 10))
    if 13 in fields:
        message.firmware_version = pb.get_str(pb.decode(pb.get_bytes(fields, 13)), 1)
    return message


def want_config(nonce: int) -> bytes:
    return pb.uint(3, nonce)


def heartbeat() -> bytes:
    return pb.blob(7, b"")


def disconnect() -> bytes:
    return pb.uint(4, 1)


def text_packet(
    *, to: int, channel: int, text: str, packet_id: int, want_ack: bool, pki: bool = False
) -> bytes:
    data = pb.uint(1, PORT_TEXT) + pb.blob(2, text.encode("utf-8"))
    packet = pb.fixed32(2, to) + pb.uint(3, channel) + pb.blob(4, data) + pb.fixed32(6, packet_id)
    if want_ack:
        packet += pb.uint(10, 1)
    if pki:
        packet += pb.uint(17, 1)
    return pb.blob(1, packet)


def routing_error(payload: bytes) -> int | None:
    """The error_reason of a Routing message; 0 means delivered."""
    fields = pb.decode(payload)
    return pb.get_int(fields, 3) if 3 in fields else None


class RawReassembler:
    """Rebuild MeshCore frames tunnelled in JRAW chunks (Meshtacore raw-tunnel)."""

    CHUNK = 247

    def __init__(self) -> None:
        self._sequence: int | None = None
        self._chunks: list[bytes] = []

    def feed(self, payload: bytes) -> bytes | None:
        """Return the MeshCore frame once ``payload`` completes one."""
        if len(payload) < 10 or payload[:4] != RAW_MAGIC or payload[4] != 1 or payload[5] != 1:
            return None
        sequence, index, count = payload[6], payload[7], payload[8]
        chunk = payload[9:]
        if not 1 <= count <= 2 or index >= count or len(chunk) > self.CHUNK:
            return None
        if index == 0:
            self._sequence, self._chunks = sequence, [chunk]
        elif sequence != self._sequence or index != len(self._chunks):
            self._sequence, self._chunks = None, []
            return None
        else:
            self._chunks.append(chunk)
        if len(self._chunks) < count:
            return None
        frame = b"".join(self._chunks)
        self._sequence, self._chunks = None, []
        return frame if len(frame) <= 255 else None
