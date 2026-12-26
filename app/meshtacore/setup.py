"""Post-connect setup for a Meshtacore node: import, never offload or erase."""

import asyncio
import logging

from app.meshtacore.codec import Node
from app.meshtacore.identity import contact_key, is_meshcore_node
from app.meshtacore.radio import MeshtacoreRadio
from app.models import Contact, ContactUpsert
from app.repository import AppSettingsRepository, ChannelRepository, ContactRepository
from app.services.contact_reconciliation import (
    promote_prefix_contacts_for_contact,
    record_contact_name_and_reconcile,
)
from app.websocket import broadcast_error, broadcast_event

logger = logging.getLogger(__name__)

_tasks: set[asyncio.Task] = set()


async def import_node(node: Node) -> None:
    """Upsert the contact a node stands for and tell the clients."""
    key = contact_key(node)
    if key is None:
        return
    existing = await ContactRepository.get_by_key(key)
    if existing is None:
        app_settings = await AppSettingsRepository.get()
        if 1 in app_settings.discovery_blocked_types:
            return
    meshcore = is_meshcore_node(node)
    await ContactRepository.upsert(
        ContactUpsert(
            public_key=key,
            name=node.display_name,
            type=existing.type if existing else 1,
            lat=node.lat,
            lon=node.lon,
            last_seen=node.last_heard or None,
            is_meshtastic=not meshcore,
        )
    )
    promoted = await promote_prefix_contacts_for_contact(public_key=key, log=logger)
    await record_contact_name_and_reconcile(
        public_key=key,
        contact_name=node.display_name,
        timestamp=node.last_heard or 0,
        log=logger,
    )
    stored: Contact | None = await ContactRepository.get_by_key(key)
    if stored is None:
        return
    broadcast_event("contact", stored.model_dump())
    for old_key in promoted:
        broadcast_event(
            "contact_resolved", {"previous_public_key": old_key, "contact": stored.model_dump()}
        )


async def import_channels(mc: MeshtacoreRadio, radio_manager) -> None:
    """Mirror the node's channels and pin them: their slots are the node's to manage."""
    slots: dict[str, int] = {}
    for channel in mc.bridged_channels.values():
        existing = await ChannelRepository.get_by_key(channel.key)
        await ChannelRepository.upsert(
            key=channel.key,
            name=existing.name if existing else channel.name,
            is_hashtag=channel.is_hashtag,
            on_radio=True,
        )
        slots[channel.key] = channel.index
    for stored in await ChannelRepository.get_all():
        if stored.on_radio and stored.key not in slots:
            await ChannelRepository.upsert(
                key=stored.key, name=stored.name, is_hashtag=stored.is_hashtag, on_radio=False
            )
    radio_manager.replace_pinned_channel_slots(slots, complete=True)


class _ChannelRefresh:
    """Import the channels again after the node changes them, one import at a time."""

    def __init__(self, mc: MeshtacoreRadio, radio_manager) -> None:
        self._mc = mc
        self._radio_manager = radio_manager
        self._pending = False
        self._running = False

    def __call__(self) -> None:
        self._pending = True
        if not self._running:
            self._running = True
            task = asyncio.create_task(self._run())
            _tasks.add(task)
            task.add_done_callback(_tasks.discard)

    async def _run(self) -> None:
        try:
            while self._pending:
                self._pending = False
                if self._radio_manager.meshcore is not self._mc:
                    return
                await import_channels(self._mc, self._radio_manager)
                for channel in await ChannelRepository.get_all():
                    broadcast_event("channel", channel.model_dump())
        finally:
            self._running = False


def _import_in_background(node: Node) -> None:
    task = asyncio.create_task(import_node(node))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def run_meshtacore_setup(radio_manager) -> None:
    from app.event_handlers import register_event_handlers
    from app.keystore import clear_keys

    radio_manager._setup_in_progress = True
    radio_manager._setup_complete = False
    try:
        async with radio_manager.radio_operation("meshtacore_setup") as mc:
            # No private key over this protocol: never decrypt with a previous radio's.
            clear_keys()
            radio_manager.firmware_kind_override = "meshtacore"
            radio_manager.firmware_version = mc.firmware_version
            radio_manager.firmware_build = mc.firmware_version
            radio_manager.device_model = mc.pio_env or None
            radio_manager.max_channels = 8
            radio_manager.max_contacts = None
            radio_manager.path_hash_mode_supported = False
            radio_manager.device_info_loaded = True

            register_event_handlers(mc)
            mc.on_delivery_failed = lambda detail: broadcast_error("Message not delivered", detail)
            mc.on_channels_changed = _ChannelRefresh(mc, radio_manager)
            await import_channels(mc, radio_manager)
            # Catch updates from here on, then import what the node already knows.
            mc.on_node_update = _import_in_background
            for node in list(mc.nodes.values()):
                if node.num != mc.my_node_num:
                    await import_node(node)
            mc.release_held_packets()
        radio_manager._setup_complete = True
        logger.info("Meshtacore setup complete: %d nodes", len(mc.nodes))
    finally:
        radio_manager._setup_in_progress = False
