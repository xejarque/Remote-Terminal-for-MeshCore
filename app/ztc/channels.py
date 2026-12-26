"""Meshtastic channels on a ZephtaCore companion.

ZephtaCore shows each Meshtastic channel to the app as a slot named
``#mt-<name>`` and keeps the real Meshtastic key itself (ZephtaCore ADR 0015).
Emptying or rewriting such a slot deletes the channel and its key, and the
firmware refuses to create one over the companion protocol. So those slots are
"pinned": imported into the database, never cleared, evicted or overwritten.
"""

import logging

from fastapi import HTTPException
from meshcore import EventType

logger = logging.getLogger(__name__)

MT_SLOT_PREFIX = "#mt-"


def is_mt_channel_name(name: object) -> bool:
    """Return whether a channel name is a bridged Meshtastic channel slot."""
    return isinstance(name, str) and name.lower().startswith(MT_SLOT_PREFIX)


def _secret_hex(payload: dict) -> str:
    secret = payload.get("channel_secret", b"")
    raw = secret if isinstance(secret, bytes) else bytes(secret)
    return raw.hex().upper()


async def scan_mt_slots(mc, radio_manager) -> int:
    """Re-read every slot and pin the Meshtastic ones. Returns how many are pinned.

    Used after anything that can change the radio's channel table behind our
    back, such as an ``mt.channel.add`` typed in the console.
    """
    from app.radio_sync import (
        get_radio_channel_limit,
        mark_channels_off_radio,
        upsert_channel_from_radio_slot,
    )

    found: dict[str, int] = {}
    complete = True
    for slot in range(get_radio_channel_limit()):
        result = await mc.commands.get_channel(slot)
        if result.type != EventType.CHANNEL_INFO:
            complete = False
            continue
        if not is_mt_channel_name(result.payload.get("channel_name")):
            continue
        key_hex = await upsert_channel_from_radio_slot(result.payload, on_radio=True)
        if key_hex:
            found[key_hex] = slot
    radio_manager.replace_pinned_channel_slots(found, complete=complete)
    if complete:
        await mark_channels_off_radio(found, only=is_mt_channel_name)
    return len(found)


async def plan_safe_send_slot(
    mc,
    radio_manager,
    *,
    channel_name: str,
    channel_key: str,
    preferred_slot: int,
) -> tuple[int, bool, str | None]:
    """``plan_channel_send_slot`` that can never overwrite a Meshtastic slot.

    A pinned channel is sent from its own slot. On ZephtaCore the target slot is
    read before it is overwritten, in case a Meshtastic channel appeared there
    since the last scan.
    """
    if radio_manager.firmware_kind == "meshtacore":
        # Meshtacore channels are the node's own configuration; never write one.
        pinned = radio_manager.pinned_channel_slot(channel_key)
        if pinned is None:
            raise HTTPException(
                status_code=422, detail=f"{channel_name} is not configured on this node"
            )
        return pinned, False, None

    from app.keep_radio import find_slot, keep_radio_state

    zephtacore = radio_manager.firmware_kind == "zephtacore"

    resident = radio_manager.pinned_channel_slot(channel_key)
    if resident is None and keep_radio_state():
        resident = radio_manager.get_cached_channel_slot(channel_key)
    if resident is not None:
        # Another client may have put a different channel there since it was read.
        current = await mc.commands.get_channel(resident)
        if current.type != EventType.CHANNEL_INFO:
            raise HTTPException(
                status_code=422, detail=f"Could not read radio channel slot {resident}"
            )
        if _secret_hex(current.payload) == channel_key.upper():
            return resident, False, None
        logger.info("Slot %d no longer holds %s; looking for it", resident, channel_name)
        radio_manager.unpin_channel_slot(channel_key)

    if zephtacore and is_mt_channel_name(channel_name):
        await scan_mt_slots(mc, radio_manager)
        slot = radio_manager.pinned_channel_slot(channel_key)
        if slot is None:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"{channel_name} is not a Meshtastic channel on this radio. "
                    "Add it with 'mt.channel.add' from the firmware settings."
                ),
            )
        return slot, False, None

    if keep_radio_state():
        slot, needs_configure = await find_slot(mc, radio_manager, channel_key, channel_name)
        return slot, needs_configure, None

    for _ in range(radio_manager.max_channels + 1):
        slot, needs_configure, evicted = radio_manager.plan_channel_send_slot(
            channel_key,
            preferred_slot=preferred_slot,
        )
        if not needs_configure or not zephtacore:
            return slot, needs_configure, evicted

        current = await mc.commands.get_channel(slot)
        if current.type != EventType.CHANNEL_INFO:
            raise HTTPException(
                status_code=422,
                detail=f"Could not read radio channel slot {slot} before overwriting it",
            )
        if not is_mt_channel_name(current.payload.get("channel_name")):
            return slot, needs_configure, evicted

        logger.info("Slot %d holds a Meshtastic channel; pinning it", slot)
        radio_manager.pin_channel_slot(_secret_hex(current.payload), slot)

    raise HTTPException(status_code=422, detail="No radio channel slot is free for sending")
