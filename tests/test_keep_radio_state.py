"""MESHCORE_KEEP_RADIO_STATE: the radio stays usable from other clients."""

from unittest.mock import patch

import pytest
from fastapi import BackgroundTasks, HTTPException, Response
from meshcore import EventType
from meshcore.events import Event

import app.radio_sync as radio_sync
from app.config import Settings, settings
from app.repository import ChannelRepository, MessageRepository
from app.routers.channels import (
    BulkCreateHashtagChannelsRequest,
    CreateChannelRequest,
    bulk_create_hashtag_channels,
    create_channel,
    delete_channel,
)
from app.ztc.channels import plan_safe_send_slot
from app.ztc.mt_ingest import on_mt_channel_message
from tests.ztc_fakes import FakeCompanion, slot_secret, zephtacore_radio


@pytest.fixture(autouse=True)
def keep(monkeypatch):
    monkeypatch.setattr(settings, "keep_radio_state", True)


def test_this_fork_keeps_the_radio_state_by_default(monkeypatch):
    monkeypatch.delenv("MESHCORE_KEEP_RADIO_STATE", raising=False)
    assert Settings().keep_radio_state is True


def key_of(name: str) -> str:
    return slot_secret(name).hex().upper()


async def plan(companion, manager, name: str):
    return await plan_safe_send_slot(
        companion.mc, manager, channel_name=name, channel_key=key_of(name), preferred_slot=0
    )


async def test_connecting_leaves_every_channel_on_the_radio(test_db):
    companion = FakeCompanion({0: "Public", 1: "#mt-sfnarrow", 2: "#cat"})
    async with zephtacore_radio(companion):
        result = await radio_sync.sync_and_offload_channels(companion.mc)

    assert companion.writes == []
    assert result["cleared"] == 0
    stored = await ChannelRepository.get_by_key(key_of("#cat"))
    assert stored is not None and stored.on_radio


async def test_contacts_are_neither_reconciled_nor_reloaded(test_db):
    companion = FakeCompanion()

    async def snapshot(_mc):
        return {"synced": 0, "radio_contacts": {}}

    with (
        patch.object(radio_sync, "sync_contacts_from_radio", snapshot),
        patch.object(radio_sync, "start_background_contact_reconciliation") as reconcile,
    ):
        async with zephtacore_radio(companion):
            await radio_sync.sync_and_offload_all(companion.mc)
            assert await radio_sync.should_run_full_periodic_sync(companion.mc) is False

    reconcile.assert_not_called()


@pytest.mark.parametrize("tcp", [False, True])
async def test_sending_reuses_the_slot_or_takes_an_empty_one(test_db, tcp):
    # A channel another client added after the last scan sits in slot 0.
    companion = FakeCompanion({0: "#phone", 1: "#cat"}, size=3)
    async with zephtacore_radio(companion, tcp=tcp) as manager:
        assert await plan(companion, manager, "#cat") == (1, False, None)
        assert await plan(companion, manager, "#new") == (2, True, None)


@pytest.mark.parametrize("tcp", [False, True])
async def test_a_slot_changed_by_another_client_is_not_used(test_db, tcp):
    companion = FakeCompanion({0: "Public", 1: "#ops"}, size=4)
    async with zephtacore_radio(companion, tcp=tcp) as manager:
        await radio_sync.sync_and_offload_channels(companion.mc)
        companion.slots[1] = ("#other", slot_secret("#other"))
        companion.slots[2] = ("#ops", slot_secret("#ops"))
        assert await plan(companion, manager, "#ops") == (2, False, None)


async def test_the_hourly_audit_finds_channels_of_other_clients(test_db, monkeypatch):
    monkeypatch.setattr(radio_sync, "_last_channel_rescan", float("-inf"))
    companion = FakeCompanion({0: "Public"}, size=4)
    async with zephtacore_radio(companion) as manager:
        await radio_sync.sync_and_offload_channels(companion.mc)
        companion.slots[1] = ("#phone", slot_secret("#phone"))
        await radio_sync.rescan_resident_channels(companion.mc)
        assert manager.pinned_channel_slot(key_of("#phone")) == 1
        reads = companion.mc.commands.get_channel.await_count
        await radio_sync.rescan_resident_channels(companion.mc)
        assert companion.mc.commands.get_channel.await_count == reads
    assert companion.writes == []


async def test_bulk_channels_reach_the_radio_until_it_is_full(test_db):
    companion = FakeCompanion({0: "Public"}, size=2)
    async with zephtacore_radio(companion):
        result = await bulk_create_hashtag_channels(
            BulkCreateHashtagChannelsRequest(channel_names=["cat", "bcn"]),
            BackgroundTasks(),
            Response(),
        )
    assert companion.writes == [(1, "#cat")]
    assert [c.on_radio for c in result.created_channels] == [True, False]


async def test_a_full_radio_refuses_instead_of_overwriting(test_db):
    companion = FakeCompanion({0: "Public", 1: "#cat"}, size=2)
    async with zephtacore_radio(companion) as manager:
        with pytest.raises(HTTPException) as error:
            await plan(companion, manager, "#new")

    assert error.value.status_code == 422
    assert companion.writes == []


async def test_creating_and_deleting_a_channel_reaches_the_radio(test_db):
    companion = FakeCompanion({0: "Public"}, size=4)
    async with zephtacore_radio(companion):
        created = await create_channel(CreateChannelRequest(name="#cat"))
        assert created.on_radio
        assert companion.writes == [(1, "#cat")]

        await delete_channel(created.key)

    assert companion.writes == [(1, "#cat"), (1, "")]
    assert await ChannelRepository.get_by_key(created.key) is None


async def test_a_meshtastic_channel_is_still_not_deleted_by_the_app(test_db):
    companion = FakeCompanion({1: "#mt-sfnarrow"})
    async with zephtacore_radio(companion):
        await radio_sync.sync_and_offload_channels(companion.mc)
        with pytest.raises(HTTPException) as error:
            await delete_channel(key_of("#mt-sfnarrow"))

    assert error.value.status_code == 409
    assert companion.writes == []


async def test_a_kept_meshcore_slot_is_not_ingested_twice(test_db):
    companion = FakeCompanion({1: "#cat"})
    async with zephtacore_radio(companion):
        await radio_sync.sync_and_offload_channels(companion.mc)
        await on_mt_channel_message(
            Event(EventType.CHANNEL_MSG_RECV, {"channel_idx": 1, "text": "Anna: hi"})
        )

    assert not await MessageRepository.get_all(conversation_key=key_of("#cat"))


async def test_a_channel_on_the_radio_is_not_deleted_while_disconnected(test_db):
    companion = FakeCompanion({1: "#cat"})
    async with zephtacore_radio(companion):
        await radio_sync.sync_and_offload_channels(companion.mc)

    with patch("app.routers.channels.radio_manager") as manager:
        manager.is_connected = False
        manager.pinned_channel_slot.return_value = None
        with pytest.raises(HTTPException) as error:
            await delete_channel(key_of("#cat"))

    assert error.value.status_code == 409
    assert await ChannelRepository.get_by_key(key_of("#cat")) is not None


async def test_a_channel_removed_by_another_client_is_noticed(test_db, monkeypatch):
    monkeypatch.setattr(radio_sync, "_last_channel_rescan", float("-inf"))
    companion = FakeCompanion({0: "Public", 1: "#cat"}, size=4)
    async with zephtacore_radio(companion):
        await radio_sync.sync_and_offload_channels(companion.mc)
        del companion.slots[1]
        with patch.object(radio_sync, "broadcast_event") as broadcast:
            await radio_sync.rescan_resident_channels(companion.mc)

    stored = await ChannelRepository.get_by_key(key_of("#cat"))
    assert stored is not None and not stored.on_radio
    broadcast.assert_called_once_with("channel", stored.model_dump())
