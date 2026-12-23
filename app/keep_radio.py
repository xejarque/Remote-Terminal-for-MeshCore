"""Use the radio as a normal client would: its channels and contacts stay on it.

Upstream RemoteTerm moves every channel and contact into its database and manages
the radio's slots itself. With ``MESHCORE_KEEP_RADIO_STATE`` the radio keeps what
it has: nothing is cleared or evicted, a channel is only ever written into an
empty slot, and adding or deleting a channel here does the same on the radio.
"""

import logging

from fastapi import HTTPException
from meshcore import EventType

from app.config import settings
from app.services.radio_runtime import radio_runtime as radio_manager
from app.ztc.channels import is_mt_channel_name

logger = logging.getLogger(__name__)


def keep_radio_state() -> bool:
    return settings.keep_radio_state


def _secret_hex(payload: dict) -> str:
    secret = payload.get("channel_secret", b"")
    return (secret if isinstance(secret, bytes) else bytes(secret)).hex().upper()


async def find_slot(mc, manager, channel_key: str, name: str) -> tuple[int, bool]:
    """Return ``(slot, needs_configure)`` for a channel without overwriting another.

    Every slot is read, so a channel added by another client is found (and reused)
    or left alone.
    """
    from app.radio_sync import get_radio_channel_limit

    empty: int | None = None
    for slot in range(get_radio_channel_limit()):
        current = await mc.commands.get_channel(slot)
        if current.type != EventType.CHANNEL_INFO:
            continue
        if not current.payload.get("channel_name"):
            empty = slot if empty is None else empty
        elif _secret_hex(current.payload) == channel_key.upper():
            manager.pin_channel_slot(channel_key, slot)
            return slot, False
    if empty is None:
        raise HTTPException(
            status_code=422,
            detail=f"The radio has no free channel slot for {name}. Delete a channel first.",
        )
    return empty, True


def _writable(name: str) -> bool:
    """Whether the app may write this channel to the radio itself."""
    return (
        keep_radio_state()
        and radio_manager.is_connected
        # Meshtacore channels are node configuration; Meshtastic ones need the CLI.
        and radio_manager.firmware_kind != "meshtacore"
        and not is_mt_channel_name(name)
    )


async def store_channel_on_radio(channel_key: str, name: str) -> bool:
    """Write a new channel into a free slot, so other clients see it too."""
    if not _writable(name):
        return False
    try:
        async with radio_manager.radio_operation("store_channel_on_radio") as mc:
            slot, needs_configure = await find_slot(mc, radio_manager, channel_key, name)
            if needs_configure:
                result = await mc.commands.set_channel(
                    channel_idx=slot,
                    channel_name=name,
                    channel_secret=bytes.fromhex(channel_key),
                )
                if result.type != EventType.OK:
                    logger.warning("The radio refused channel %s: %s", name, result.payload)
                    return False
                radio_manager.pin_channel_slot(channel_key, slot)
    except HTTPException as exc:
        # No free slot: the channel lives in the database, as it would upstream.
        logger.warning("%s", exc.detail)
        return False
    return True


async def remove_channel_from_radio(channel_key: str, name: str) -> bool:
    """Empty the slot of a channel being deleted. False if the radio still has it."""
    if not _writable(name):
        return False
    async with radio_manager.radio_operation("remove_channel_from_radio") as mc:
        slot, absent = await _locate(mc, channel_key)
        if slot is None:
            return absent
        result = await mc.commands.set_channel(
            channel_idx=slot, channel_name="", channel_secret=bytes(16)
        )
        if result.type != EventType.OK:
            return False
    radio_manager.unpin_channel_slot(channel_key)
    return True


async def _locate(mc, channel_key: str) -> tuple[int | None, bool]:
    """Return the slot holding a key, and whether the whole table could be read."""
    from app.radio_sync import get_radio_channel_limit

    complete = True
    for slot in range(get_radio_channel_limit()):
        current = await mc.commands.get_channel(slot)
        if current.type != EventType.CHANNEL_INFO:
            complete = False
        elif current.payload.get("channel_name") and _secret_hex(current.payload) == (
            channel_key.upper()
        ):
            return slot, True
    return None, complete
