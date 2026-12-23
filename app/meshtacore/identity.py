"""How Meshtacore nodes and channels become RemoteTerm contacts and channels."""

from dataclasses import dataclass
from hashlib import sha256

from app.channel_constants import PUBLIC_CHANNEL_KEY, PUBLIC_CHANNEL_NAME
from app.meshtacore.codec import CHANNEL_DISABLED, ChannelEntry, LoRa, Node

#: Meshtacore gives MeshCore contacts node numbers with this top byte.
MESHCORE_NODE_PREFIX = 0x4D
#: Marks the 64-hex keys made up for Meshtastic nodes; the node number follows.
SYNTHETIC_PREFIX = "6d74"


def synthetic_key(num: int) -> str:
    """A stable, reversible stand-in public key for a Meshtastic node."""
    head = f"{SYNTHETIC_PREFIX}{num:08x}"
    return head + sha256(f"meshtastic-node:{num:08x}".encode()).hexdigest()[: 64 - len(head)]


def num_from_key(public_key: str) -> int | None:
    key = public_key.lower()
    if len(key) == 64 and key.startswith(SYNTHETIC_PREFIX):
        num = int(key[4:12], 16)
        if key == synthetic_key(num):
            return num
    return None


def is_meshcore_node(node: Node) -> bool:
    return node.num >> 24 == MESHCORE_NODE_PREFIX and len(node.public_key) == 32


def contact_key(node: Node) -> str | None:
    """The contact's key, or None for a node that is not a contact."""
    if is_meshcore_node(node):
        return node.public_key.hex()
    if node.num >> 24 == MESHCORE_NODE_PREFIX:
        # A stand-in the firmware made up to name the sender of a channel text.
        return None
    return synthetic_key(node.num)


@dataclass(frozen=True)
class BridgedChannel:
    index: int
    name: str
    key: str
    is_hashtag: bool
    meshcore: bool


def bridge_channel(channel: ChannelEntry, lora: LoRa) -> BridgedChannel | None:
    """``MC:`` channels keep their real MeshCore key; Meshtastic ones get ``#mt-``."""
    if channel.role == CHANNEL_DISABLED:
        return None
    if channel.name.startswith("MC:"):
        psk = channel.psk
        if len(psk) == 32 and not any(psk[16:]):
            psk = psk[:16]
        if len(psk) != 16:
            return None  # RemoteTerm only handles 128-bit MeshCore channel keys
        name = channel.name[3:]
        key = psk.hex().upper()
        if key == PUBLIC_CHANNEL_KEY:
            name = PUBLIC_CHANNEL_NAME
        return BridgedChannel(channel.index, name, key, name.startswith("#"), True)
    name = f"#mt-{channel.name or lora.preset_name}"
    # Several Meshtastic channels share the public PSK, so the name is part of the key.
    digest = sha256(b"meshtastic-channel:" + name.encode() + b"\0" + channel.psk).digest()
    return BridgedChannel(channel.index, name, digest[:16].hex().upper(), False, False)
