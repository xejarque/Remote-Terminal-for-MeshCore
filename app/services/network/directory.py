"""Turn hop prefixes and public keys into named, located nodes.

Local contacts win; the analyzer fills in nodes this radio has never heard of.
"""

import logging
from dataclasses import dataclass, field

from app.repository import ContactRepository
from app.services.network import corescope
from app.services.network.models import NetworkNode, NetworkSettings

logger = logging.getLogger(__name__)

# Contact types that forward packets: repeaters and room servers
_RELAY_TYPES = {2, 3}
_RELAY_ROLES = {"repeater", "room"}
_NODES_TTL = 600
_CONTACT_PAGE = 100000


def _located(lat: float | None, lon: float | None) -> tuple[float | None, float | None]:
    if lat is None or lon is None or (lat == 0 and lon == 0):
        return None, None
    return lat, lon


@dataclass
class _Entry:
    public_key: str
    name: str | None
    lat: float | None
    lon: float | None
    relay: bool


@dataclass
class NodeDirectory:
    local: dict[str, _Entry] = field(default_factory=dict)
    remote: dict[str, _Entry] = field(default_factory=dict)

    @classmethod
    async def load(cls, config: NetworkSettings) -> "NodeDirectory":
        directory = cls()
        for contact in await ContactRepository.get_all(limit=_CONTACT_PAGE):
            key = contact.public_key.lower()
            if len(key) != 64:
                continue
            lat, lon = _located(contact.lat, contact.lon)
            directory.local[key] = _Entry(key, contact.name, lat, lon, contact.type in _RELAY_TYPES)
        if not config.enabled:
            return directory
        try:
            payload = await corescope.get(
                config.analyzer_url, "/api/nodes", ttl=_NODES_TTL, params={"limit": 10000}
            )
        except corescope.AnalyzerError as exc:
            logger.debug("Node names unavailable from the analyzer: %s", exc)
            return directory
        for node in (payload or {}).get("nodes") or []:
            key = str(node.get("public_key") or "").lower()
            if len(key) != 64:
                continue
            lat, lon = _located(node.get("lat"), node.get("lon"))
            directory.remote[key] = _Entry(
                key, node.get("name"), lat, lon, node.get("role") in _RELAY_ROLES
            )
        return directory

    def by_key(self, public_key: str, prefix: str = "") -> NetworkNode:
        key = public_key.lower()
        local, remote = self.local.get(key), self.remote.get(key)
        entry = local or remote
        if entry is None:
            return NetworkNode(prefix=prefix, public_key=key)
        lat, lon = entry.lat, entry.lon
        if lat is None and remote is not None:
            lat, lon = remote.lat, remote.lon
        name = entry.name or (remote.name if remote else None)
        return NetworkNode(prefix=prefix, public_key=key, name=name, lat=lat, lon=lon)

    def by_prefix(self, prefix: str) -> NetworkNode:
        prefix = prefix.lower()
        matches = {
            key
            for entries in (self.local, self.remote)
            for key, entry in entries.items()
            if entry.relay and key.startswith(prefix)
        }
        if len(matches) == 1:
            return self.by_key(matches.pop(), prefix)
        return NetworkNode(prefix=prefix, ambiguous=len(matches) > 1)

    def hop(self, prefix: str, public_key: str | None) -> NetworkNode:
        return self.by_key(public_key, prefix.lower()) if public_key else self.by_prefix(prefix)
