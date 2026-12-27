"""Request/response models for the network view."""

from pydantic import BaseModel, Field, field_validator

DEFAULT_ANALYZER_URL = "https://analyzer.meshcore.cat"


class NetworkAlert(BaseModel):
    """Notify when the network stops hearing a node."""

    public_key: str = Field(min_length=64, max_length=64)
    hours: int = Field(default=6, ge=1, le=168)

    @field_validator("public_key")
    @classmethod
    def _lower_hex(cls, value: str) -> str:
        value = value.lower()
        bytes.fromhex(value)
        return value


class NetworkSettings(BaseModel):
    enabled: bool = Field(default=False, description="Allow queries to the analyzer")
    analyzer_url: str = Field(default=DEFAULT_ANALYZER_URL, description="CoreScope base URL")
    alerts: list[NetworkAlert] = Field(default_factory=list, max_length=20)
    alerts_down: list[str] = Field(
        default_factory=list,
        description="Nodes already reported as silent, so a restart does not repeat it",
    )

    @field_validator("analyzer_url")
    @classmethod
    def _http_url(cls, value: str) -> str:
        value = value.strip().rstrip("/")
        if not value:
            return DEFAULT_ANALYZER_URL
        if not value.startswith(("http://", "https://")):
            raise ValueError("Analyzer URL must start with http:// or https://")
        return value


class NetworkSettingsUpdate(BaseModel):
    enabled: bool | None = None
    analyzer_url: str | None = None
    alerts: list[NetworkAlert] | None = None


class MqttSourceStatus(BaseModel):
    name: str
    connected: bool
    received: int
    error: str | None = None


class NetworkStatus(BaseModel):
    enabled: bool
    analyzer_url: str
    analyzer_reachable: bool | None = Field(
        default=None, description="None when the analyzer is disabled"
    )
    mqtt_sources: list[MqttSourceStatus] = Field(default_factory=list)


class NetworkNode(BaseModel):
    """A hop, observer or origin, resolved as far as known data allows."""

    prefix: str = ""
    public_key: str | None = None
    name: str | None = None
    lat: float | None = None
    lon: float | None = None
    ambiguous: bool = False


class NetworkObservation(BaseModel):
    observer_id: str
    observer_name: str | None = None
    iata: str | None = None
    snr: float | None = None
    rssi: float | None = None
    heard_at: float
    delay: float = 0.0
    hops: list[NetworkNode] = Field(default_factory=list)
    observer: NetworkNode | None = None
    source: str


class NetworkPacket(BaseModel):
    hash: str | None = None
    found: bool = False
    observations: list[NetworkObservation] = Field(default_factory=list)
    observer_count: int = 0
    max_hops: int = 0
    first_heard_at: float | None = None
    origin: NetworkNode | None = None
    analyzer_url: str | None = None
    analyzer_map_url: str | None = None
    sources: list[str] = Field(default_factory=list)
    error: str | None = None
    unavailable_reason: str | None = None


class ReachRequest(BaseModel):
    message_ids: list[int] = Field(max_length=100)


class MessageReach(BaseModel):
    message_id: int
    available: bool = True
    reason: str | None = None
    observer_count: int = 0
    observation_count: int = 0
    max_hops: int = 0
    nearest_to_recipient_km: float | None = None


class ReachResponse(BaseModel):
    results: list[MessageReach] = Field(default_factory=list)
    error: str | None = None


class BackfillRequest(BaseModel):
    hours: int = Field(default=24, ge=1, le=168)


class BackfillResult(BaseModel):
    scanned: int
    matched: int
    added: int
    truncated: bool = False


class CoverageLink(BaseModel):
    node: NetworkNode
    we_hear: int = 0
    they_hear: int = 0
    bidirectional: bool = False
    avg_snr: float | None = None
    distance_km: float | None = None
    last_seen: str | None = None


class NodeCoverage(BaseModel):
    found: bool
    window_days: int | None = None
    neighbor_degree: int | None = None
    bidirectional_links: int | None = None
    direct_observers: int | None = None
    relay_count_24h: int | None = None
    last_heard: str | None = None
    links: list[CoverageLink] = Field(default_factory=list)


class CommonRoute(BaseModel):
    hops: list[NetworkNode]
    count: int
    last_seen: str | None = None


class CommonRoutes(BaseModel):
    total: int = 0
    routes: list[CommonRoute] = Field(default_factory=list)
