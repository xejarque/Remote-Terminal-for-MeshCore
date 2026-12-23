"""BBS lines stay out of the chat and are never stored."""

from unittest.mock import patch

from app.repository import MessageRepository
from app.services import bbs
from app.services.dm_ingest import ingest_fallback_direct_message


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
