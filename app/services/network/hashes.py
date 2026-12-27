"""Packet hashes of stored messages, as the network knows them.

A message keeps its linked raw packets only while they are retained, and an
outgoing message nobody echoed has none at all. Both channel and direct payloads
are deterministic, so they are rebuilt from the stored message instead.
"""

import hashlib
import hmac
import logging

from Crypto.Cipher import AES

from app.decoder import PayloadType, derive_shared_secret
from app.keystore import get_private_key, get_public_key
from app.models import Message
from app.path_utils import calculate_packet_hash
from app.repository import RawPacketRepository
from app.services.network import observations

logger = logging.getLogger(__name__)

# Firmware sends up to four attempts of a DM, each with its own attempt number
_DM_ATTEMPTS = 4

NO_PRIVATE_KEY = (
    "Direct messages need the radio's private key to be identified, and this "
    "radio has not exported it."
)


def payload_hash(payload_type: int, payload: bytes) -> str:
    return hashlib.sha256(bytes([payload_type]) + payload).hexdigest()[:16]


def _seal(key: bytes, secret: bytes, plaintext: bytes) -> bytes:
    """MeshCore encrypt-then-MAC: AES-128-ECB, zero padded, 2-byte HMAC prefix."""
    padded = plaintext + bytes(-len(plaintext) % 16)
    ciphertext = AES.new(key, AES.MODE_ECB).encrypt(padded)
    return hmac.new(secret, ciphertext, hashlib.sha256).digest()[:2] + ciphertext


def channel_payload(channel_key: bytes, timestamp: int, text: str, flags: int = 0) -> bytes:
    plaintext = timestamp.to_bytes(4, "little") + bytes([flags]) + text.encode("utf-8")
    return hashlib.sha256(channel_key).digest()[:1] + _seal(
        channel_key, channel_key + bytes(16), plaintext
    )


def dm_payload(
    shared_secret: bytes,
    dest_hash: int,
    src_hash: int,
    timestamp: int,
    text: str,
    attempt: int = 0,
) -> bytes:
    plaintext = timestamp.to_bytes(4, "little") + bytes([attempt & 3]) + text.encode("utf-8")
    return bytes([dest_hash, src_hash]) + _seal(shared_secret[:16], shared_secret, plaintext)


def _rebuilt_hashes(message: Message) -> tuple[list[str], str | None]:
    if message.sender_timestamp is None:
        return [], "This message has no sender timestamp."

    if message.type == "CHAN":
        try:
            key = bytes.fromhex(message.conversation_key)
        except ValueError:
            return [], "This channel key is not valid."
        payload = channel_payload(
            key, message.sender_timestamp, message.text, message.txt_type << 2
        )
        return [payload_hash(PayloadType.GROUP_TEXT, payload)], None

    private_key, public_key = get_private_key(), get_public_key()
    if private_key is None or public_key is None:
        return [], NO_PRIVATE_KEY
    if len(message.conversation_key) != 64:
        return [], "The full public key of this contact is not known yet."
    try:
        their_key = bytes.fromhex(message.conversation_key)
        secret = derive_shared_secret(private_key, their_key)
    except Exception:
        return [], "Could not derive the shared secret for this contact."

    dest, src = (their_key, public_key) if message.outgoing else (public_key, their_key)
    return [
        payload_hash(
            PayloadType.TEXT_MESSAGE,
            dm_payload(secret, dest[0], src[0], message.sender_timestamp, message.text, attempt),
        )
        for attempt in range(_DM_ATTEMPTS if message.outgoing else 1)
    ], None


async def track_message(message: Message) -> None:
    """Keep what MQTT hears about a message we just sent. Never fails a send."""
    if not observations.has_sources():
        return
    try:
        hashes, _ = await hashes_for_message(message)
        await observations.register_interest(hashes)
    except Exception:
        logger.debug("Could not track message %d in the network view", message.id, exc_info=True)


async def hashes_for_message(message: Message) -> tuple[list[str], str | None]:
    """Return the candidate hashes of a message, or the reason there are none."""
    hashes = [
        calculate_packet_hash(data).lower()
        for data in await RawPacketRepository.get_data_for_message(message.id)
    ]
    # Room-server posts wrap the text in an envelope that cannot be rebuilt
    if message.outgoing or not hashes:
        rebuilt, reason = _rebuilt_hashes(message)
        hashes += rebuilt
        if not hashes:
            return [], reason
    return list(dict.fromkeys(h for h in hashes if h != "0" * 16)), None
