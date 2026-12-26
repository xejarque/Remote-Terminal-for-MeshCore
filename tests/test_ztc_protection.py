"""RemoteTerm must not destroy Meshtastic channels or contacts on ZephtaCore."""

import asyncio
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from meshcore import EventType
from meshcore.events import Event

import app.radio_sync as radio_sync
from app.firmware_profile import detect_firmware_kind, firmware_capabilities
from app.models import ContactUpsert
from app.radio import radio_manager
from app.repository import ChannelRepository, ContactRepository, MessageRepository
from app.routers.channels import CreateChannelRequest, create_channel, delete_channel
from app.services.message_send import (
    send_channel_message_to_channel,
    send_direct_message_to_contact,
)
from app.ztc.contacts import mark_meshtastic
from app.ztc.mt_ingest import on_mt_channel_message
from tests.ztc_fakes import FakeCompanion, slot_secret, zephtacore_radio

MT = "#mt-sfnarrow"
MT_KEY = slot_secret(MT).hex().upper()
CAT_KEY = slot_secret("#cat").hex().upper()


def _send(channel, key, slot=0):
    return send_channel_message_to_channel(
        channel=channel,
        channel_key_upper=key,
        key_bytes=bytes.fromhex(key),
        text="hola",
        radio_manager=radio_manager,
        broadcast_fn=lambda *a, **k: None,
        error_broadcast_fn=lambda *a, **k: None,
        now_fn=lambda: 1_800_000_000,
        temp_radio_slot=slot,
    )


async def _channel(name: str):
    key = slot_secret(name).hex().upper()
    await ChannelRepository.upsert(key=key, name=name, is_hashtag=True, on_radio=False)
    return await ChannelRepository.get_by_key(key)


def test_firmware_detection():
    assert detect_firmware_kind("v1.19.1-ztc.2") == "zephtacore"
    assert detect_firmware_kind("v1.9.0") == "meshcore"
    assert detect_firmware_kind(None) == "meshcore"
    assert "local_cli" in firmware_capabilities("zephtacore", 14)
    assert "local_cli" not in firmware_capabilities("zephtacore", 13)
    assert firmware_capabilities("meshcore", 9) == []


@pytest.mark.parametrize("tcp", [False, True])
async def test_offload_keeps_meshtastic_slots(test_db, tcp):
    radio = FakeCompanion({0: MT, 1: "#cat"})
    async with zephtacore_radio(radio, tcp=tcp) as manager:
        await radio_sync.sync_and_offload_channels(radio.mc)

        assert radio.slots[0][0] == MT
        assert radio.slots[1][0] == ""
        assert [idx for idx, _ in radio.writes] == [1]
        assert manager.pinned_channel_slot(MT_KEY) == 0
    stored = await ChannelRepository.get_by_key(MT_KEY)
    assert stored is not None and stored.on_radio


async def test_unreadable_slot_does_not_unpin(test_db):
    radio = FakeCompanion({0: MT})
    async with zephtacore_radio(radio) as manager:
        await radio_sync.sync_and_offload_channels(radio.mc)

        async def failing(idx):
            return Event(EventType.ERROR, {})

        radio.mc.commands.get_channel.side_effect = failing
        await radio_sync.sync_and_offload_channels(radio.mc)
        assert manager.pinned_channel_slot(MT_KEY) == 0


@pytest.mark.parametrize("tcp", [False, True])
async def test_sending_never_overwrites_a_pinned_slot(test_db, tcp):
    radio = FakeCompanion({0: MT})
    async with zephtacore_radio(radio, tcp=tcp):
        await radio_sync.sync_and_offload_channels(radio.mc)

        await _send(await _channel("#cat"), CAT_KEY)
        await _send(await ChannelRepository.get_by_key(MT_KEY), MT_KEY)

    assert radio.slots[0][0] == MT
    assert radio.writes == [(1, "#cat")]
    assert radio.sent == [(1, "hola"), (0, "hola")]


async def test_send_notices_a_slot_added_since_the_scan(test_db):
    radio = FakeCompanion({})
    async with zephtacore_radio(radio) as manager:
        radio.slots[0] = (MT, slot_secret(MT))  # mt.channel.add after connecting
        await _send(await _channel("#cat"), CAT_KEY)
        assert manager.pinned_channel_slot(MT_KEY) == 0

    assert radio.slots[0][0] == MT
    assert radio.sent == [(1, "hola")]


async def test_unknown_meshtastic_channel_is_refused(test_db):
    radio = FakeCompanion({})
    async with zephtacore_radio(radio):
        channel = await _channel("#mt-nope")
        with pytest.raises(HTTPException) as err:
            await _send(channel, channel.key)
    assert err.value.status_code == 422
    assert radio.writes == []


async def test_meshtastic_channel_cannot_be_created_or_deleted_by_the_app(test_db):
    radio = FakeCompanion({0: MT})
    async with zephtacore_radio(radio):
        await radio_sync.sync_and_offload_channels(radio.mc)
        with pytest.raises(HTTPException) as deleted:
            await delete_channel(MT_KEY)
        with pytest.raises(HTTPException) as created:
            await create_channel(CreateChannelRequest(name="#mt-new"))
    assert deleted.value.status_code == 409
    assert created.value.status_code == 422


async def test_live_meshtastic_text_is_stored_once(test_db):
    radio = FakeCompanion({0: MT})
    event = SimpleNamespace(
        payload={"channel_idx": 0, "text": "Pep: bon dia", "sender_timestamp": 1_800_000_000}
    )
    async with zephtacore_radio(radio):
        await radio_sync.sync_and_offload_channels(radio.mc)
        with patch("app.ztc.mt_ingest.broadcast_event"):
            await on_mt_channel_message(event)
            await on_mt_channel_message(event)
        # A MeshCore slot is not ours to ingest: the RF log covers it.
        await on_mt_channel_message(
            SimpleNamespace(payload={"channel_idx": 3, "text": "x: y", "sender_timestamp": 1})
        )

    messages = await MessageRepository.get_all(limit=10)
    assert [(m.text, m.conversation_key) for m in messages] == [("Pep: bon dia", MT_KEY)]


def _radio_contact(key: str, name: str) -> dict:
    return {"public_key": key, "adv_name": name, "type": 1, "flags": 0, "out_path_len": -1}


async def test_meshtastic_contacts_are_never_loaded_or_evicted(test_db):
    mt_key, mc_key = "aa" * 32, "bb" * 32
    radio = FakeCompanion()
    contacts = {mt_key: _radio_contact(mt_key, "Pep (MT)"), mc_key: _radio_contact(mc_key, "Old")}

    async def get_contacts(timeout=10):
        return Event(EventType.CONTACTS, contacts)

    radio.mc.commands.get_contacts.side_effect = get_contacts
    async with zephtacore_radio(radio):
        with patch("app.radio_sync.asyncio.create_task", side_effect=lambda c: c.close()):
            await radio_sync.sync_contacts_from_radio(radio.mc)
        stored = await ContactRepository.get_by_key(mt_key)
        assert stored.is_meshtastic
        assert not (await ContactRepository.get_by_key(mc_key)).is_meshtastic

        selected = await radio_sync.get_contacts_selected_for_radio_sync()
        assert mt_key not in {c.public_key for c in selected}

        async with asyncio.timeout(5):
            await radio_sync._reconcile_radio_contacts_in_background(
                initial_radio_contacts=contacts, expected_mc=radio.mc
            )

    removed = [c.args[0]["public_key"] for c in radio.mc.commands.remove_contact.call_args_list]
    added = [c.args[0]["public_key"] for c in radio.mc.commands.add_contact.call_args_list]
    assert mt_key not in removed
    assert mt_key not in added


async def test_only_meshtastic_contacts_on_the_radio_take_room(test_db):
    for i in range(150):
        await ContactRepository.upsert(
            {"public_key": f"{i:064x}", "name": f"{i} (MT)", "type": 1, "is_meshtastic": True}
        )
    favorites = [f"{i:02x}" * 32 for i in range(0xA0, 0xA5)]
    for key in favorites:
        await ContactRepository.upsert({"public_key": key, "name": key[:4], "type": 1})
        await ContactRepository.set_favorite(key, True)

    async with zephtacore_radio(FakeCompanion()):
        selected = await radio_sync.get_contacts_selected_for_radio_sync([])
        crowded = await radio_sync.get_contacts_selected_for_radio_sync(
            [f"{i:064x}" for i in range(98)]
        )
    assert {c.public_key for c in selected} == set(favorites)
    assert len(crowded) == 2


async def test_telemetry_never_rewrites_a_meshtastic_contact(test_db):
    await ContactRepository.upsert(
        {"public_key": "aa" * 32, "name": "Pep (MT)", "type": 1, "is_meshtastic": True}
    )
    contact = await ContactRepository.get_by_key("aa" * 32)
    radio = FakeCompanion()
    assert await radio_sync._collect_contact_telemetry(radio.mc, contact) is False
    radio.mc.commands.add_contact.assert_not_called()


async def test_direct_message_to_meshtastic_contact_never_rewrites_it(test_db):
    await ContactRepository.upsert(
        {"public_key": "aa" * 32, "name": "Pep (MT)", "type": 1, "is_meshtastic": True}
    )
    contact = await ContactRepository.get_by_key("aa" * 32)
    radio = FakeCompanion()
    radio.mc.commands.send_msg.return_value = Event(
        EventType.MSG_SENT, {"expected_ack": "01020304", "suggested_timeout": 1}
    )
    retries = []

    async def no_sleep(_seconds):
        return None

    async with zephtacore_radio(radio):
        await send_direct_message_to_contact(
            contact=contact,
            text="hola",
            radio_manager=radio_manager,
            broadcast_fn=lambda *a, **k: None,
            track_pending_ack_fn=lambda *a: False,
            now_fn=lambda: 1_800_000_000,
            retry_task_scheduler=retries.append,
            retry_sleep_fn=no_sleep,
        )
        await retries[0]

    radio.mc.commands.add_contact.assert_not_called()
    radio.mc.commands.reset_path.assert_not_called()
    assert radio.mc.commands.send_msg.call_count == 3


@pytest.mark.parametrize(
    ("name", "contact_type", "path_len", "expected"),
    [
        ("Pep (MT)", 1, -1, True),
        ("MT:Pep", 1, -1, True),
        ("Turó (MT)", 2, -1, False),
        ("Anna (MT)", 1, 2, False),
    ],
)
def test_only_what_the_firmware_creates_counts_as_meshtastic(
    name, contact_type, path_len, expected
):
    upsert = ContactUpsert(
        public_key="ab" * 32, name=name, type=contact_type, direct_path_len=path_len
    )
    assert bool(mark_meshtastic(upsert, "zephtacore").is_meshtastic) is expected
