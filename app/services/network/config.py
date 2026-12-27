"""Persisted network-view settings (one JSON column in app_settings)."""

import asyncio
import json
import logging

from app.repository.settings import AppSettingsRepository
from app.services.network.models import NetworkSettings, NetworkSettingsUpdate

logger = logging.getLogger(__name__)

# Both writers replace the whole JSON document
_write_lock = asyncio.Lock()


async def load_network_settings() -> NetworkSettings:
    raw = await AppSettingsRepository.get_network_view()
    if not raw:
        return NetworkSettings()
    try:
        return NetworkSettings.model_validate(json.loads(raw))
    except ValueError:
        logger.warning("Ignoring unreadable network view settings")
        return NetworkSettings()


async def update_network_settings(update: NetworkSettingsUpdate) -> NetworkSettings:
    async with _write_lock:
        current = (await load_network_settings()).model_dump()
        current.update(update.model_dump(exclude_none=True))
        merged = NetworkSettings.model_validate(current)
        await AppSettingsRepository.set_network_view(merged.model_dump_json())
    return merged


async def set_alerts_down(public_keys: list[str]) -> None:
    async with _write_lock:
        current = await load_network_settings()
        current.alerts_down = public_keys
        await AppSettingsRepository.set_network_view(current.model_dump_json())
