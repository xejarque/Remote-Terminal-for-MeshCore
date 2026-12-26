"""Live channel texts that only arrive as companion channel messages.

MeshCore channel messages reach RemoteTerm through the RF log, but ZephtaCore
does not log the Meshtastic frames it bridges: their text only arrives as a
companion channel message. This handles exactly the pinned slots, so MeshCore
channels keep their single ingest path. A Meshtacore node pins every channel.
"""

import logging
import time

from app.repository import ChannelRepository
from app.services.messages import create_fallback_channel_message
from app.services.radio_runtime import radio_runtime as radio_manager
from app.websocket import broadcast_event
from app.ztc.channels import is_mt_channel_name

logger = logging.getLogger(__name__)


async def on_mt_channel_message(event) -> None:
    """Store a CHANNEL_MSG_RECV event that belongs to a pinned Meshtastic slot."""
    from app.radio_sync import _split_channel_sender_and_text

    payload = event.payload or {}
    slot = payload.get("channel_idx")
    if not isinstance(slot, int):
        return
    channel_key = radio_manager.pinned_channel_key_for_slot(slot)
    if not isinstance(channel_key, str):
        return

    channel = await ChannelRepository.get_by_key(channel_key)
    # A kept MeshCore slot is pinned too, but its text already arrives by the RF log.
    if radio_manager.firmware_kind != "meshtacore" and not is_mt_channel_name(
        channel.name if channel else None
    ):
        return

    received_at = int(time.time())
    sender_timestamp = payload.get("sender_timestamp")
    sender_name, message_text = _split_channel_sender_and_text(payload.get("text", ""))
    # The frame gives the hop count but not the hops: an empty path keeps the count.
    path_len = payload.get("path_len")
    path = "" if isinstance(path_len, int) and 0 <= path_len < 64 else None

    await create_fallback_channel_message(
        conversation_key=channel_key,
        message_text=message_text,
        sender_timestamp=sender_timestamp if sender_timestamp is not None else received_at,
        received_at=received_at,
        path=path,
        path_len=path_len if path is not None else None,
        txt_type=payload.get("txt_type", 0),
        sender_name=sender_name,
        channel_name=channel.name if channel else None,
        broadcast_fn=broadcast_event,
    )
