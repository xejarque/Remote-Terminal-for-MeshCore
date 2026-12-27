"""Read-only client for a CoreScope analyzer's public HTTP API."""

import asyncio
import logging
import time
from typing import Any

import httpx

logger = logging.getLogger(__name__)

# CoreScope rejects larger batches with "too many hashes (max 200)"
MAX_BATCH_HASHES = 200
_TIMEOUT = 20.0
_MAX_CONCURRENT = 4
_MAX_CACHE_ENTRIES = 500

_cache: dict[str, tuple[float, Any]] = {}
_semaphore = asyncio.Semaphore(_MAX_CONCURRENT)


class AnalyzerError(Exception):
    """The analyzer could not be reached or answered with something unusable."""


def clear_cache() -> None:
    _cache.clear()


def _new_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=_TIMEOUT, follow_redirects=True)


def _remember(key: str, ttl: float, value: Any) -> Any:
    if ttl > 0:
        if len(_cache) >= _MAX_CACHE_ENTRIES:
            _cache.pop(next(iter(_cache)))
        _cache[key] = (time.monotonic() + ttl, value)
    return value


async def _request(method: str, url: str, **kwargs: Any) -> Any:
    async with _semaphore:
        try:
            async with _new_client() as client:
                response = await client.request(method, url, **kwargs)
            if response.status_code == 404:
                return None
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise AnalyzerError(f"Analyzer request failed: {exc}") from exc


async def get(base_url: str, path: str, *, ttl: float = 0, params: dict | None = None) -> Any:
    """GET a JSON document. Returns None on 404."""
    key = f"{base_url}{path}?{sorted((params or {}).items())}"
    cached = _cache.get(key)
    if cached and cached[0] > time.monotonic():
        return cached[1]
    value = await _request("GET", f"{base_url}{path}", params=params)
    return _remember(key, ttl, value)


async def observations(base_url: str, hashes: list[str]) -> dict[str, list[dict]]:
    """Return every observation of each hash (hashes the analyzer lacks are absent)."""
    result: dict[str, list[dict]] = {}
    for start in range(0, len(hashes), MAX_BATCH_HASHES):
        chunk = hashes[start : start + MAX_BATCH_HASHES]
        payload = await _request(
            "POST", f"{base_url}/api/packets/observations", json={"hashes": chunk}
        )
        if not isinstance(payload, dict):
            raise AnalyzerError("Analyzer returned no observation batch")
        for packet_hash, rows in (payload.get("results") or {}).items():
            if rows:
                result[packet_hash.lower()] = rows
    return result
