"""Builders for the frames a Meshtacore node sends, and a node that answers them."""

import struct

from app.meshtacore import protobuf as pb
from app.meshtacore.radio import MeshtacoreRadio

MY_NUM = 0x0A0B0C0D
MT_NUM = 0x11223344
MC_NUM = 0x4D123456
MC_PUBKEY = bytes(range(32))
CAT_PSK = bytes.fromhex("00112233445566778899aabbccddeeff")


def _float(field: int, value: float) -> bytes:
    return pb.fixed32(field, struct.unpack("<I", struct.pack("<f", value))[0])


def node_info(num: int, name: str, public_key: bytes = b"", lat: float | None = None) -> bytes:
    user = pb.blob(2, name.encode()) + pb.blob(3, name[:4].encode())
    if public_key:
        user += pb.blob(8, public_key)
    info = pb.uint(1, num) + pb.blob(2, user) + pb.fixed32(5, 1_800_000_000)
    if lat is not None:
        info += pb.blob(3, pb.fixed32(1, int(lat * 1e7)) + pb.fixed32(2, int(-lat * 1e7)))
    return pb.blob(4, info)


def channel(index: int, name: str, psk: bytes, role: int = 2) -> bytes:
    settings = pb.blob(2, psk) + pb.blob(3, name.encode())
    return pb.blob(10, pb.uint(1, index) + pb.blob(2, settings) + pb.uint(3, role))


def packet(
    *,
    sender: int,
    to: int,
    port: int = 0,
    payload: bytes = b"",
    channel_index: int = 0,
    request_id: int = 0,
    encrypted: bytes = b"",
    hop_start: int = 3,
    hop_limit: int = 1,
) -> bytes:
    body = pb.fixed32(1, sender) + pb.fixed32(2, to) + pb.uint(3, channel_index)
    if encrypted:
        body += pb.blob(5, encrypted)
    else:
        data = pb.uint(1, port) + pb.blob(2, payload)
        if request_id:
            data += pb.fixed32(6, request_id)
        body += pb.blob(4, data)
    body += pb.fixed32(7, 1_800_000_000) + _float(8, 5.5) + pb.uint(9, hop_limit)
    body += pb.uint(12, -90) + pb.uint(15, hop_start)
    return pb.blob(2, body)


def text(sender: int, to: int, message: str, channel_index: int = 0) -> bytes:
    return packet(
        sender=sender, to=to, port=1, payload=message.encode(), channel_index=channel_index
    )


def routing(sender: int, request_id: int, error: int = 0) -> bytes:
    return packet(
        sender=sender, to=MY_NUM, port=5, payload=pb.uint(3, error), request_id=request_id
    )


class FakeNode:
    """A transport that answers ``want_config`` like a node and records what is sent."""

    def __init__(self) -> None:
        self.on_frame = lambda _: None
        self.is_connected = False
        self.sent: list[pb.Fields] = []
        self.replies: list[bytes] = []
        self.config = [
            pb.blob(3, pb.uint(1, MY_NUM) + pb.blob(13, b"heltec-v3")),
            node_info(MY_NUM, "Me", lat=41.5),
            node_info(MT_NUM, "Pep", bytes(32)),
            node_info(MC_NUM, "Anna", MC_PUBKEY),
            node_info(0x4D430001, "MeshCore"),
            channel(0, "", b"\x01", role=1),
            channel(1, "MC:#cat", CAT_PSK),
            channel(2, "off", b"\x01", role=0),
            pb.blob(5, pb.blob(6, pb.uint(1, 1) + pb.uint(2, 12) + pb.uint(10, 22))),
            pb.blob(13, pb.blob(1, b"2.8.303.abc")),
        ]

    async def connect(self) -> None:
        self.is_connected = True

    async def close(self) -> None:
        self.is_connected = False

    async def send(self, payload: bytes) -> None:
        message = pb.decode(payload)
        self.sent.append(message)
        if 3 in message:
            for item in self.config:
                self.on_frame(item)
            self.on_frame(pb.uint(7, pb.get_int(message, 3)))
        elif 1 in message:
            for item in self.replies:
                self.on_frame(item)
            self.replies = []

    def sent_packets(self) -> list[pb.Fields]:
        return [pb.decode(pb.get_bytes(m, 1)) for m in self.sent if 1 in m]


async def connected_radio() -> tuple[MeshtacoreRadio, FakeNode]:
    node = FakeNode()
    radio = MeshtacoreRadio(node)
    await radio.connect(timeout=1)
    return radio, node
