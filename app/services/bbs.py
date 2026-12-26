"""BBS traffic (``@B1:`` lines) kept out of the chat.

A BBS client talks to a BBS node in direct messages. Those lines are a protocol,
not conversation: they are handed to the BBS view over the WebSocket and never
stored, pushed, sent to bots or published.
"""

import itertools
import logging
import time
import uuid
from collections import OrderedDict

from app.websocket import broadcast_event

logger = logging.getLogger(__name__)

PREFIX = "@B1:"
#: A MeshCore text is at most 160 bytes.
MAX_LINE_BYTES = 160

# The same reply can arrive decrypted from the air and as a companion message.
_DUPLICATE_SECONDS = 30
_SEEN_LIMIT = 256
_seen: OrderedDict[tuple[str, str], float] = OrderedDict()

# One live client session per BBS: a newer one (another tab) replaces the older.
_sessions: dict[str, str] = {}
_session_numbers = itertools.count()


def open_session(public_key: str) -> tuple[str, int]:
    """Start a session; returns its id and the first sequence number to use."""
    session = uuid.uuid4().hex
    _sessions[public_key.lower()] = session
    # Distinct blocks so a late reply to an older session matches no request.
    return session, (next(_session_numbers) % 900) * 1000 + 1


def is_current_session(public_key: str, session: str) -> bool:
    return _sessions.get(public_key.lower()) == session


def divert_bbs_line(public_key: str, text: str, *, live: bool = True) -> bool:
    """Return True when ``text`` is BBS traffic and must not be stored.

    Only a ``live`` line, received just now, is handed to the BBS view: not our
    own, nor one found again while decrypting old packets.
    """
    if not text.startswith(PREFIX):
        return False
    if not live:
        return True
    key = (public_key.lower(), text)
    now = time.monotonic()
    if now - _seen.get(key, float("-inf")) < _DUPLICATE_SECONDS:
        return True
    _seen[key] = now
    _seen.move_to_end(key)
    while len(_seen) > _SEEN_LIMIT:
        _seen.popitem(last=False)
    broadcast_event("bbs_line", {"public_key": key[0], "line": text})
    return True


def reset_state() -> None:
    _seen.clear()
    _sessions.clear()
