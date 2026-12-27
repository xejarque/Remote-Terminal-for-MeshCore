"""Assemble what the network knows about packets, messages and nodes."""

import json
import logging
from math import asin, cos, radians, sin, sqrt

from app.keystore import get_public_key
from app.models import Message
from app.repository import ContactRepository, MessageRepository
from app.services.network import corescope, observations
from app.services.network.config import load_network_settings
from app.services.network.directory import NodeDirectory
from app.services.network.hashes import hashes_for_message
from app.services.network.models import (
    CommonRoute,
    CommonRoutes,
    CoverageLink,
    MessageReach,
    NetworkNode,
    NetworkObservation,
    NetworkPacket,
    NetworkSettings,
    NodeCoverage,
    ReachResponse,
)
from app.services.network.observations import RawObservation
from app.services.radio_runtime import radio_runtime

logger = logging.getLogger(__name__)

_NODE_TTL = 120
_OBSERVERS_TTL = 600

DISABLED_REASON = (
    "The network view is off. Enable the analyzer in Settings, or turn on "
    "network observations in a Community MQTT integration."
)


def _json_list(value: object) -> list:
    if isinstance(value, list):
        return value
    if isinstance(value, str) and value:
        try:
            parsed = json.loads(value)
        except ValueError:
            return []
        return parsed if isinstance(parsed, list) else []
    return []


def from_analyzer_row(packet_hash: str, row: dict) -> RawObservation:
    return RawObservation(
        packet_hash=packet_hash,
        observer_id=str(row.get("observer_id") or "").upper(),
        observer_name=observations.text_or_none(row.get("observer_name")),
        iata=observations.text_or_none(row.get("observer_iata")),
        path=[str(hop).lower() for hop in _json_list(row.get("path_json"))],
        resolved_path=[
            key if isinstance(key, str) else None for key in _json_list(row.get("resolved_path"))
        ],
        snr=observations.number_or_none(row.get("snr")),
        rssi=observations.number_or_none(row.get("rssi")),
        heard_at=observations.parse_timestamp(row.get("timestamp")),
        source="analyzer",
    )


async def _collect(
    config: NetworkSettings, hashes: list[str]
) -> tuple[list[RawObservation], str | None]:
    """Merge both sources. An analyzer failure is reported, not raised."""
    await observations.register_interest(hashes)
    merged: dict[tuple[str, str, str], RawObservation] = {}
    error: str | None = None
    if config.enabled and hashes:
        try:
            batch = await corescope.observations(config.analyzer_url, hashes)
        except corescope.AnalyzerError as exc:
            error = str(exc)
        else:
            for packet_hash, rows in batch.items():
                for row in rows:
                    item = from_analyzer_row(packet_hash, row)
                    merged[(packet_hash, item.observer_id, ",".join(item.path))] = item
    for item in await observations.get(hashes):
        merged.setdefault((item.packet_hash, item.observer_id, ",".join(item.path)), item)
    return sorted(merged.values(), key=lambda item: item.heard_at), error


async def _observer_nodes(config: NetworkSettings, directory: NodeDirectory) -> dict:
    """Observer locations, which the analyzer keeps separately from nodes."""
    if not config.enabled:
        return {}
    try:
        payload = await corescope.get(config.analyzer_url, "/api/observers", ttl=_OBSERVERS_TTL)
    except corescope.AnalyzerError:
        return {}
    nodes: dict[str, NetworkNode] = {}
    for row in (payload or {}).get("observers") or []:
        observer_id = str(row.get("id") or "").upper()
        lat, lon = row.get("lat"), row.get("lon")
        if observer_id and lat is not None and lon is not None and (lat or lon):
            nodes[observer_id] = NetworkNode(
                public_key=observer_id.lower(), name=row.get("name"), lat=lat, lon=lon
            )
    return nodes


def _own_observer_id() -> str | None:
    """How this radio appears as an observer: it publishes what it hears."""
    public_key = get_public_key()
    if public_key is not None:
        return public_key.hex().upper()
    meshcore = radio_runtime.meshcore
    info = meshcore.self_info if meshcore else None
    return str((info or {}).get("public_key") or "").upper() or None


def _observer_node(
    item: RawObservation, located: dict, directory: NodeDirectory
) -> NetworkNode | None:
    if item.observer_id in located:
        return located[item.observer_id]
    if len(item.observer_id) != 64:
        return None
    node = directory.by_key(item.observer_id)
    return node.model_copy(update={"name": node.name or item.observer_name})


async def build_packet(
    hashes: list[str], *, origin: NetworkNode | None = None, config: NetworkSettings | None = None
) -> NetworkPacket:
    config = config or await load_network_settings()
    hashes = [h.lower() for h in hashes]
    if not config.enabled and not observations.has_sources():
        return NetworkPacket(
            hash=hashes[0] if hashes else None, unavailable_reason=DISABLED_REASON, origin=origin
        )

    items, error = await _collect(config, hashes)
    directory = await NodeDirectory.load(config)
    located = await _observer_nodes(config, directory)
    first = items[0].heard_at if items else None
    own_id = _own_observer_id()

    rows: list[NetworkObservation] = []
    for item in items:
        resolved = item.resolved_path if len(item.resolved_path) == len(item.path) else []
        rows.append(
            NetworkObservation(
                observer_id=item.observer_id,
                observer_name=(
                    f"{item.observer_name or 'This radio'} (you)"
                    if item.observer_id == own_id
                    else item.observer_name
                ),
                iata=item.iata,
                snr=item.snr,
                rssi=item.rssi,
                heard_at=item.heard_at,
                delay=round(item.heard_at - (first or item.heard_at), 3),
                hops=[
                    directory.hop(prefix, resolved[index] if resolved else None)
                    for index, prefix in enumerate(item.path)
                ],
                observer=_observer_node(item, located, directory),
                source=item.source,
            )
        )

    packet_hash = items[0].packet_hash if items else (hashes[0] if hashes else None)
    links = config.enabled and packet_hash is not None
    return NetworkPacket(
        hash=packet_hash,
        found=bool(rows),
        observations=rows,
        observer_count=len({row.observer_id for row in rows} - {own_id}),
        max_hops=max((len(row.hops) for row in rows), default=0),
        first_heard_at=first,
        origin=origin,
        analyzer_url=f"{config.analyzer_url}/#/packets/{packet_hash}" if links else None,
        analyzer_map_url=f"{config.analyzer_url}/#/map?packet={packet_hash}" if links else None,
        sources=sorted({row.source for row in rows}),
        error=error,
    )


def _self_node() -> NetworkNode | None:
    meshcore = radio_runtime.meshcore
    info = meshcore.self_info if meshcore else None
    if not info:
        return None
    lat, lon = info.get("adv_lat"), info.get("adv_lon")
    if not lat and not lon:
        lat = lon = None
    return NetworkNode(
        public_key=str(info.get("public_key") or "").lower() or None,
        name=info.get("name"),
        lat=lat,
        lon=lon,
    )


async def message_origin(message: Message, config: NetworkSettings) -> NetworkNode | None:
    """Where the message was sent from, when that is known."""
    if message.outgoing:
        return _self_node()
    key = message.conversation_key if message.type == "PRIV" else message.sender_key
    if not key or len(key) != 64:
        return NetworkNode(name=message.sender_name) if message.sender_name else None
    directory = await NodeDirectory.load(config)
    node = directory.by_key(key)
    return node.model_copy(update={"name": node.name or message.sender_name})


async def build_message_packet(message: Message) -> NetworkPacket:
    config = await load_network_settings()
    hashes, reason = await hashes_for_message(message)
    origin = await message_origin(message, config)
    if not hashes:
        return NetworkPacket(unavailable_reason=reason, origin=origin)
    return await build_packet(hashes, origin=origin, config=config)


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1, lat2, lon2 = map(radians, (*a, *b))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * asin(sqrt(h))


async def messages_reach(message_ids: list[int]) -> ReachResponse:
    config = await load_network_settings()
    if not config.enabled and not observations.has_sources():
        return ReachResponse(
            results=[
                MessageReach(message_id=i, available=False, reason=DISABLED_REASON)
                for i in message_ids
            ]
        )

    by_message: dict[int, Message] = {}
    hashes_of: dict[int, list[str]] = {}
    results: dict[int, MessageReach] = {}
    for message_id in message_ids:
        message = await MessageRepository.get_by_id(message_id)
        if message is None:
            continue
        hashes, reason = await hashes_for_message(message)
        if not hashes:
            results[message_id] = MessageReach(
                message_id=message_id, available=False, reason=reason
            )
            continue
        by_message[message_id] = message
        hashes_of[message_id] = hashes

    items, error = await _collect(config, sorted({h for hs in hashes_of.values() for h in hs}))
    by_hash: dict[str, list[RawObservation]] = {}
    for item in items:
        by_hash.setdefault(item.packet_hash, []).append(item)

    located: dict[str, NetworkNode] = {}
    if any(m.type == "PRIV" and m.outgoing for m in by_message.values()):
        located = await _observer_nodes(config, NodeDirectory())

    own_id = _own_observer_id()
    for message_id, hashes in hashes_of.items():
        message = by_message[message_id]
        heard = [item for h in hashes for item in by_hash.get(h, []) if item.observer_id != own_id]
        nearest: float | None = None
        if message.type == "PRIV" and message.outgoing and len(message.conversation_key) == 64:
            contact = await ContactRepository.get_by_key(message.conversation_key)
            if contact and contact.lat and contact.lon:
                distances = [
                    distance_km(
                        (contact.lat, contact.lon),
                        (located[i.observer_id].lat, located[i.observer_id].lon),  # type: ignore[arg-type]
                    )
                    for i in heard
                    if i.observer_id in located
                ]
                nearest = round(min(distances), 1) if distances else None
        results[message_id] = MessageReach(
            message_id=message_id,
            observer_count=len({i.observer_id for i in heard}),
            observation_count=len(heard),
            max_hops=max((len(i.path) for i in heard), default=0),
            nearest_to_recipient_km=nearest,
        )
    return ReachResponse(results=list(results.values()), error=error)


async def node_coverage(config: NetworkSettings, public_key: str) -> NodeCoverage:
    base = f"{config.analyzer_url}/api/nodes/{public_key.lower()}"
    node = await corescope.get(base, "", ttl=_NODE_TTL)
    if not node:
        return NodeCoverage(found=False)
    reach = await corescope.get(base, "/reach", ttl=_NODE_TTL) or {}
    neighbors = await corescope.get(base, "/neighbors", ttl=_NODE_TTL) or {}
    directory = await NodeDirectory.load(config)

    links: dict[str, CoverageLink] = {}
    for row in neighbors.get("neighbors") or []:
        key = str(row.get("pubkey") or "").lower()
        if len(key) != 64:
            continue
        links[key] = CoverageLink(
            # The row's "prefix" is the queried node's, not the neighbour's
            node=directory.by_key(key),
            avg_snr=row.get("avg_snr"),
            distance_km=row.get("distance_km"),
            last_seen=row.get("last_seen"),
        )
    for row in reach.get("links") or []:
        key = str(row.get("pubkey") or "").lower()
        if len(key) != 64:
            continue
        link = links.setdefault(key, CoverageLink(node=directory.by_key(key)))
        link.we_hear = row.get("we_hear") or 0
        link.they_hear = row.get("they_hear") or 0
        link.bidirectional = bool(row.get("bidir"))
        link.distance_km = row.get("distance_km") or link.distance_km

    importance = reach.get("importance") or {}
    details = node.get("node") or {}
    return NodeCoverage(
        found=True,
        window_days=(reach.get("window") or {}).get("days"),
        neighbor_degree=importance.get("neighbor_degree"),
        bidirectional_links=importance.get("bidirectional_links"),
        direct_observers=importance.get("direct_observers"),
        relay_count_24h=details.get("relay_count_24h"),
        last_heard=details.get("last_heard"),
        links=sorted(
            links.values(),
            key=lambda link: (link.bidirectional, link.we_hear + link.they_hear),
            reverse=True,
        ),
    )


async def common_routes(config: NetworkSettings, public_key: str, limit: int = 5) -> CommonRoutes:
    key = public_key.lower()
    payload = await corescope.get(config.analyzer_url, f"/api/nodes/{key}/paths", ttl=_NODE_TTL)
    if not payload:
        return CommonRoutes()
    directory = await NodeDirectory.load(config)
    ranked = sorted(payload.get("paths") or [], key=lambda p: p.get("count") or 0, reverse=True)
    routes = [
        CommonRoute(
            hops=[
                directory.hop(str(hop.get("prefix") or ""), hop.get("pubkey"))
                for hop in path.get("hops") or []
            ],
            count=path.get("count") or 0,
            last_seen=path.get("lastSeen"),
        )
        for path in ranked[:limit]
    ]
    return CommonRoutes(total=payload.get("totalPaths") or 0, routes=routes)
