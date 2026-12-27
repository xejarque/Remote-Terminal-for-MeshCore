"""Network view: what the rest of the mesh heard."""

from fastapi import APIRouter, HTTPException, Response, status

from app.path_utils import calculate_packet_hash
from app.repository import ChannelRepository, MessageRepository, RawPacketRepository
from app.services.network import corescope, observations, service
from app.services.network.backfill import backfill_channel
from app.services.network.config import load_network_settings, update_network_settings
from app.services.network.live import live_traffic
from app.services.network.models import (
    BackfillRequest,
    BackfillResult,
    CommonRoutes,
    MqttSourceStatus,
    NetworkPacket,
    NetworkSettings,
    NetworkSettingsUpdate,
    NetworkStatus,
    NodeCoverage,
    ReachRequest,
    ReachResponse,
)

router = APIRouter(prefix="/network", tags=["network"])


def _public_key(value: str) -> str:
    try:
        if len(value) != 64:
            raise ValueError
        bytes.fromhex(value)
    except ValueError:
        raise HTTPException(status_code=400, detail="A full public key is required") from None
    return value.lower()


async def _analyzer_settings() -> NetworkSettings:
    config = await load_network_settings()
    if not config.enabled:
        raise HTTPException(status_code=409, detail="Enable the analyzer in Settings first")
    return config


@router.get("/settings", response_model=NetworkSettings)
async def get_settings() -> NetworkSettings:
    return await load_network_settings()


@router.patch("/settings", response_model=NetworkSettings)
async def patch_settings(update: NetworkSettingsUpdate) -> NetworkSettings:
    try:
        result = await update_network_settings(update)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    corescope.clear_cache()
    await live_traffic.stop()
    return result


@router.get("/status", response_model=NetworkStatus)
async def get_status() -> NetworkStatus:
    config = await load_network_settings()
    reachable: bool | None = None
    if config.enabled:
        try:
            reachable = bool(await corescope.get(config.analyzer_url, "/api/healthz", ttl=30))
        except corescope.AnalyzerError:
            reachable = False
    return NetworkStatus(
        enabled=config.enabled,
        analyzer_url=config.analyzer_url,
        analyzer_reachable=reachable,
        mqtt_sources=[
            MqttSourceStatus(
                name=source.name,
                connected=source.connected,
                received=source.received,
                error=source.error,
            )
            for source in observations.sources
        ],
    )


@router.get("/packets/{packet_hash}", response_model=NetworkPacket)
async def get_packet(packet_hash: str) -> NetworkPacket:
    try:
        if len(packet_hash) != 16:
            raise ValueError
        bytes.fromhex(packet_hash)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid packet hash") from None
    return await service.build_packet([packet_hash])


@router.get("/raw-packets/{packet_id}", response_model=NetworkPacket)
async def get_stored_packet(packet_id: int) -> NetworkPacket:
    row = await RawPacketRepository.get_by_id(packet_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Raw packet not found")
    _, data, _, message_id = row
    if message_id is not None:
        message = await MessageRepository.get_by_id(message_id)
        if message is not None:
            return await service.build_message_packet(message)
    return await service.build_packet([calculate_packet_hash(data).lower()])


@router.get("/messages/{message_id}", response_model=NetworkPacket)
async def get_message(message_id: int) -> NetworkPacket:
    message = await MessageRepository.get_by_id(message_id)
    if message is None:
        raise HTTPException(status_code=404, detail="Message not found")
    return await service.build_message_packet(message)


@router.post("/reach", response_model=ReachResponse)
async def get_reach(request: ReachRequest) -> ReachResponse:
    return await service.messages_reach(request.message_ids)


@router.post("/channels/{channel_key}/backfill", response_model=BackfillResult)
async def backfill(channel_key: str, request: BackfillRequest) -> BackfillResult:
    config = await _analyzer_settings()
    channel = await ChannelRepository.get_by_key(channel_key.upper())
    if channel is None:
        raise HTTPException(status_code=404, detail="Channel not found")
    try:
        return await backfill_channel(config, channel.key, request.hours)
    except corescope.AnalyzerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/nodes/{public_key}/coverage", response_model=NodeCoverage)
async def get_coverage(public_key: str) -> NodeCoverage:
    key = _public_key(public_key)
    config = await _analyzer_settings()
    try:
        return await service.node_coverage(config, key)
    except corescope.AnalyzerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/nodes/{public_key}/routes", response_model=CommonRoutes)
async def get_routes(public_key: str) -> CommonRoutes:
    key = _public_key(public_key)
    config = await _analyzer_settings()
    try:
        return await service.common_routes(config, key)
    except corescope.AnalyzerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/live/watch", status_code=status.HTTP_204_NO_CONTENT)
async def watch_live() -> Response:
    """Keep the mesh-wide feed on for another minute."""
    await live_traffic.watch()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
