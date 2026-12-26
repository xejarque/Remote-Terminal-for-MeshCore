"""Send BBS protocol lines to a BBS node, without storing or retrying them."""

import time

from fastapi import APIRouter, HTTPException
from meshcore import EventType
from pydantic import BaseModel, Field

from app.radio_sync import send_advertisement
from app.repository import AmbiguousPublicKeyPrefixError, ContactRepository
from app.services import bbs
from app.services.radio_runtime import radio_runtime as radio_manager

router = APIRouter(prefix="/bbs", tags=["bbs"])


_last_timestamp = 0


def _next_timestamp() -> int:
    """Strictly increasing, so two equal lines are not taken for one packet."""
    global _last_timestamp
    _last_timestamp = max(int(time.time()), _last_timestamp + 1)
    return _last_timestamp


# Time for our advert to get on air before the BBS receives the first line.
_SETTLE_DIRECT_SECONDS = 3
_SETTLE_ROUTED_SECONDS = 6


class BbsSessionResponse(BaseModel):
    session: str
    first_sequence: int
    settle_seconds: int


class BbsLineRequest(BaseModel):
    session: str
    line: str = Field(min_length=len(bbs.PREFIX), max_length=bbs.MAX_LINE_BYTES)


class BbsLineResponse(BaseModel):
    status: str = "sent"


async def _bbs_contact(public_key: str):
    try:
        contact = await ContactRepository.get_by_key_or_prefix(public_key)
    except AmbiguousPublicKeyPrefixError as exc:
        raise HTTPException(status_code=409, detail="Ambiguous contact key prefix") from exc
    if contact is None:
        raise HTTPException(status_code=404, detail="Contact not found")
    if len(contact.public_key) < 64 or contact.is_meshtastic:
        raise HTTPException(status_code=422, detail="This contact cannot be a BBS")
    return contact


@router.post("/{public_key}/session", response_model=BbsSessionResponse)
async def open_bbs_session(public_key: str) -> BbsSessionResponse:
    """Start a session and announce ourselves.

    A BBS answers only to nodes whose advert it has heard since it booted; anyone
    else gets neither a reply nor an ACK.
    """
    radio_manager.require_connected()
    contact = await _bbs_contact(public_key)
    direct = contact.direct_path_len == 0
    async with radio_manager.radio_operation("bbs_advert") as mc:
        if not await send_advertisement(mc, force=True, mode="zero_hop" if direct else "flood"):
            raise HTTPException(status_code=422, detail="The radio could not send its advert")
    session, first = bbs.open_session(contact.public_key)
    return BbsSessionResponse(
        session=session,
        first_sequence=first,
        settle_seconds=_SETTLE_DIRECT_SECONDS if direct else _SETTLE_ROUTED_SECONDS,
    )


@router.post("/{public_key}/send", response_model=BbsLineResponse)
async def send_bbs_line(public_key: str, request: BbsLineRequest) -> BbsLineResponse:
    radio_manager.require_connected()
    contact = await _bbs_contact(public_key)
    if not bbs.is_current_session(contact.public_key, request.session):
        raise HTTPException(status_code=409, detail="This BBS is open in another window")
    line = request.line
    if not line.startswith(bbs.PREFIX) or any(ord(c) < 32 for c in line):
        raise HTTPException(status_code=422, detail="Not a BBS protocol line")
    if len(line.encode("utf-8")) > bbs.MAX_LINE_BYTES:
        raise HTTPException(status_code=422, detail="The line is too long for one message")

    async with radio_manager.radio_operation("bbs_send") as mc:
        added = await mc.commands.add_contact(contact.to_radio_dict())
        if added.type == EventType.ERROR:
            raise HTTPException(status_code=422, detail="The radio rejected the BBS contact")
        target = mc.get_contact_by_key_prefix(contact.public_key[:12]) or contact.to_radio_dict()
        # Never retried here: a repeated post or delete would run twice on the BBS.
        result = await mc.commands.send_msg(dst=target, msg=line, timestamp=_next_timestamp())
    if result is None or result.type == EventType.ERROR:
        raise HTTPException(
            status_code=422, detail="The radio did not confirm the line; it may have been sent"
        )
    return BbsLineResponse()
