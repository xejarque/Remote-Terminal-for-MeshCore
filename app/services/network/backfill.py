"""Recover channel messages the radio missed, from the analyzer's archive.

Packets are decrypted here, so channel keys never leave this machine. Recovered
messages are stored quietly: no bots, fanout or push, and no raw packet rows,
which would skew this radio's RF statistics.
"""

import hashlib
import logging
import time
from datetime import UTC, datetime

from app.decoder import PayloadType, decrypt_group_text, parse_packet
from app.region_resolver import resolve_region
from app.repository import AppSettingsRepository, ContactRepository, MessageRepository
from app.services.network import corescope
from app.services.network.models import BackfillResult, NetworkSettings
from app.services.network.observations import parse_timestamp
from app.services.radio_runtime import radio_runtime

logger = logging.getLogger(__name__)

_PAGE = 5000
_MAX_PAGES = 40


async def _own_name() -> str | None:
    """The radio's name, or the one last sent under when it is not connected."""
    meshcore = radio_runtime.meshcore
    info = meshcore.self_info if meshcore else None
    return (info or {}).get("name") or await MessageRepository.get_last_own_sender_name()


async def backfill_channel(config: NetworkSettings, channel_key: str, hours: int) -> BackfillResult:
    key = bytes.fromhex(channel_key)
    channel_byte = hashlib.sha256(key).digest()[0]
    since = datetime.fromtimestamp(time.time() - hours * 3600, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    known_regions = (await AppSettingsRepository.get()).known_regions
    own_name = await _own_name()
    scanned = matched = added = offset = 0
    truncated = True

    for _ in range(_MAX_PAGES):
        payload = await corescope.get(
            config.analyzer_url,
            "/api/packets",
            params={
                "type": int(PayloadType.GROUP_TEXT),
                "since": since,
                "limit": _PAGE,
                "offset": offset,
            },
        )
        packets = (payload or {}).get("packets") or []
        for row in packets:
            scanned += 1
            try:
                raw = bytes.fromhex(row.get("raw_hex") or "")
            except ValueError:
                continue
            info = parse_packet(raw)
            if info is None or info.payload_type != PayloadType.GROUP_TEXT:
                continue
            if not info.payload or info.payload[0] != channel_byte:
                continue
            decrypted = decrypt_group_text(info.payload, key)
            if decrypted is None:
                continue
            matched += 1

            sender = decrypted.sender
            text = f"{sender}: {decrypted.message}" if sender else decrypted.message
            sender_key = None
            if sender:
                candidates = await ContactRepository.get_by_name(sender)
                if len(candidates) == 1:
                    sender_key = candidates[0].public_key
            transport_code = info.transport_codes[0] if info.transport_codes else None
            region = (
                resolve_region(int(info.payload_type), info.payload, transport_code, known_regions)
                if transport_code is not None
                else None
            )
            message_id = await MessageRepository.create(
                msg_type="CHAN",
                text=text,
                conversation_key=channel_key.upper(),
                sender_timestamp=decrypted.timestamp,
                received_at=int(parse_timestamp(row.get("first_seen") or row.get("timestamp"))),
                sender_name=sender,
                sender_key=sender_key,
                outgoing=bool(own_name) and sender == own_name,
                transport_code=transport_code,
                region=region,
                from_network=True,
            )
            if message_id is not None:
                added += 1
        # An analyzer may cap the page below what was asked, so trust its total
        offset += len(packets)
        total = (payload or {}).get("total")
        done = offset >= total if isinstance(total, int) else len(packets) < _PAGE
        if not packets or done:
            truncated = False
            break

    logger.info(
        "Network backfill of channel %s: scanned=%d matched=%d added=%d",
        channel_key[:8],
        scanned,
        matched,
        added,
    )
    return BackfillResult(scanned=scanned, matched=matched, added=added, truncated=truncated)
