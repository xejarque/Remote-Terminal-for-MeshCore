"""MESHCORE_KEEP_RADIO_STATE: the radio stays usable from other clients."""

from unittest.mock import patch

import pytest
from fastapi import HTTPException
from meshcore import EventType
from meshcore.events import Event

import app.radio_sync as radio_sync
from app.config import Settings, settings
from app.repository import ChannelRepository, MessageRepository
from app.routers.channels import CreateChannelRequest, create_channel, delete_channel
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
