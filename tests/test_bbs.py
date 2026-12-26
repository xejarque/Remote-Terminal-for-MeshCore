"""BBS lines stay out of the chat and are never stored."""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.repository import MessageRepository
from app.routers.bbs import open_bbs_session
from app.services import bbs
from app.services.dm_ingest import (
    ingest_decrypted_direct_message,
    ingest_fallback_direct_message,
)


async def test_bbs_reply_is_broadcast_once_and_not_stored(test_db):
    bbs.reset_state()
    with patch("app.services.bbs.broadcast_event") as broadcast:
        for _ in range(2):
            stored = await ingest_fallback_direct_message(
                conversation_key="ab" * 32,
                text="@B1:OK:1:1/1:v=1",
                sender_timestamp=1,
                received_at=1,
                path=None,
                path_len=None,
                txt_type=0,
                signature=None,
                sender_name="BBS",
                sender_key="ab" * 32,
                broadcast_fn=lambda *a, **k: None,
            )
            assert stored is None
    broadcast.assert_called_once()
    assert await MessageRepository.get_all(limit=5) == []


def test_newer_session_replaces_the_older():
    bbs.reset_state()
    first, first_seq = bbs.open_session("AB" * 32)
    second, second_seq = bbs.open_session("ab" * 32)
    assert not bbs.is_current_session("ab" * 32, first)
    assert bbs.is_current_session("ab" * 32, second)
    assert first_seq != second_seq


@pytest.mark.parametrize(("path_len", "mode"), [(0, "zero_hop"), (2, "flood"), (-1, "flood")])
async def test_session_announces_us_first(path_len, mode):
    """A BBS answers only to nodes whose advert it has heard."""
    bbs.reset_state()

    @asynccontextmanager
    async def operation(_name):
        yield "mc"

    contact = SimpleNamespace(public_key="ab" * 32, direct_path_len=path_len)
    radio = MagicMock(radio_operation=operation)
    with (
        patch("app.routers.bbs.radio_manager", radio),
        patch("app.routers.bbs._bbs_contact", AsyncMock(return_value=contact)),
        patch("app.routers.bbs.send_advertisement", AsyncMock(return_value=True)) as advert,
    ):
        opened = await open_bbs_session(contact.public_key)
    advert.assert_awaited_once_with("mc", force=True, mode=mode)
    assert opened.settle_seconds > 0
    assert bbs.is_current_session(contact.public_key, opened.session)


async def test_old_packets_decrypted_later_do_not_reach_the_view_again(test_db):
    bbs.reset_state()
    with patch("app.services.bbs.broadcast_event") as broadcast:
        stored = await ingest_decrypted_direct_message(
            packet_id=1,
            decrypted=SimpleNamespace(message="@B1:OK:1:1/1:v=1"),
            their_public_key="ab" * 32,
            realtime=False,
            broadcast_fn=lambda *a, **k: None,
        )
    assert stored is None
    broadcast.assert_not_called()
