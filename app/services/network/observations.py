"""Observations received from MQTT subscriptions.

The community firehose is far larger than what this radio cares about, so
everything lands in a bounded memory buffer and only packets this instance has
heard, sent or looked up are written to the database.
"""

import json
import logging
import math
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from app.path_utils import calculate_packet_hash, parse_packet_envelope, split_path_hex
from app.repository.network import NetworkObservationRepository

logger = logging.getLogger(__name__)

_BUFFER_HASHES = 5000
_INTEREST_HASHES = 20000
_ROWS_PER_HASH = 200
_MAX_NAME = 64
RETENTION_SECONDS = 7 * 86400


@dataclass
class RawObservation:
    """One observer hearing one packet, before hop names are resolved."""

    packet_hash: str
    observer_id: str
    observer_name: str | None
    iata: str | None
    path: list[str] = field(default_factory=list)
    resolved_path: list[str | None] = field(default_factory=list)
    snr: float | None = None
    rssi: float | None = None
    heard_at: float = 0.0
    source: str = "mqtt"


class MqttSource(Protocol):
    name: str
    connected: bool
    received: int
    error: str | None


_buffer: OrderedDict[str, list[RawObservation]] = OrderedDict()
_interest: OrderedDict[str, None] = OrderedDict()
sources: set[MqttSource] = set()


def reset() -> None:
    _buffer.clear()
    _interest.clear()
    sources.clear()


def has_sources() -> bool:
    return bool(sources)


def parse_timestamp(value: object) -> float:
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except ValueError:
            pass
    return time.time()


def number_or_none(value: object) -> float | None:
    """A finite number, whatever the publisher sent."""
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def text_or_none(value: object) -> str | None:
    """A short printable string; anything else from the outside is dropped."""
    if not isinstance(value, str):
        return None
    cleaned = "".join(c for c in value[:_MAX_NAME] if c.isprintable())
    return cleaned or None


def parse_mqtt_packet(topic: str, payload: bytes) -> RawObservation | None:
    """Parse a meshcore-packet-capture message; None for anything else."""
    try:
        data = json.loads(payload)
        raw = bytes.fromhex(data["raw"])
    except (ValueError, KeyError, TypeError):
        return None
    envelope = parse_packet_envelope(raw)
    if envelope is None:
        return None
    parts = topic.split("/")
    observer_id = text_or_none(data.get("origin_id") or (parts[2] if len(parts) > 2 else ""))
    if not observer_id:
        return None
    heard_at = parse_timestamp(data.get("timestamp"))
    # Publishers with a wrong clock or a local zone would sort out of order
    now = time.time()
    if abs(heard_at - now) > 300:
        heard_at = now
    return RawObservation(
        packet_hash=calculate_packet_hash(raw).lower(),
        observer_id=observer_id.upper(),
        observer_name=text_or_none(data.get("origin")),
        iata=text_or_none(parts[1]) if len(parts) > 1 else None,
        path=[hop.lower() for hop in split_path_hex(envelope.path.hex(), envelope.hop_count)],
        snr=number_or_none(data.get("SNR")),
        rssi=number_or_none(data.get("RSSI")),
        heard_at=heard_at,
    )


async def add(observation: RawObservation) -> None:
    rows = _buffer.setdefault(observation.packet_hash, [])
    if len(rows) >= _ROWS_PER_HASH:
        return
    rows.append(observation)
    _buffer.move_to_end(observation.packet_hash)
    while len(_buffer) > _BUFFER_HASHES:
        _buffer.popitem(last=False)
    if observation.packet_hash in _interest:
        await NetworkObservationRepository.add([observation])


async def register_interest(hashes: list[str]) -> None:
    """Keep what is heard about these packets, including what already arrived.

    Called while ingesting and sending, so a failure here is only logged.
    """
    if not sources:
        return
    pending: list[RawObservation] = []
    for packet_hash in hashes:
        packet_hash = packet_hash.lower()
        if packet_hash not in _interest:
            pending.extend(_buffer.get(packet_hash, []))
        _interest[packet_hash] = None
        _interest.move_to_end(packet_hash)
    while len(_interest) > _INTEREST_HASHES:
        _interest.popitem(last=False)
    if pending:
        try:
            await NetworkObservationRepository.add(pending)
        except Exception:
            logger.warning("Could not store network observations", exc_info=True)


async def get(hashes: list[str]) -> list[RawObservation]:
    """Stored plus buffered observations of these packets, without duplicates."""
    found: dict[tuple[str, str, str], RawObservation] = {}
    for row in await NetworkObservationRepository.get(hashes):
        found[(row.packet_hash, row.observer_id, ",".join(row.path))] = row
    for packet_hash in hashes:
        for row in _buffer.get(packet_hash, []):
            found.setdefault((row.packet_hash, row.observer_id, ",".join(row.path)), row)
    return list(found.values())


async def prune() -> None:
    await NetworkObservationRepository.prune(time.time() - RETENTION_SECONDS)
