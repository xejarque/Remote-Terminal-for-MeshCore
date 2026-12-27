"""Forward mesh-wide traffic to the map, only while someone is watching."""

import asyncio
import json
import logging
import time

import websockets

from app.services.network.config import load_network_settings
from app.services.network.directory import NodeDirectory
from app.services.network.models import NetworkNode
from app.services.network.observations import RawObservation
from app.websocket import broadcast_event

logger = logging.getLogger(__name__)

_LEASE_SECONDS = 60
_MAX_PER_SECOND = 10
_DIRECTORY_SECONDS = 120
_RECONNECT_SECONDS = 5


class LiveTraffic:
    def __init__(self) -> None:
        self._watch_until = 0.0
        self._task: asyncio.Task | None = None
        self._directory: NodeDirectory | None = None
        self._directory_at = 0.0
        self._window = 0
        self._sent_in_window = 0

    @property
    def watched(self) -> bool:
        return time.monotonic() < self._watch_until

    async def watch(self) -> None:
        """Renew the lease; the listener stops by itself once it expires."""
        self._watch_until = time.monotonic() + _LEASE_SECONDS
        config = await load_network_settings()
        if config.enabled and (self._task is None or self._task.done()):
            self._task = asyncio.create_task(self._listen(config.analyzer_url))

    async def stop(self) -> None:
        self._watch_until = 0.0
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None

    async def _listen(self, base_url: str) -> None:
        url = "ws" + base_url.removeprefix("http") + "/"
        while self.watched:
            try:
                async with websockets.connect(url) as socket:
                    while self.watched:
                        try:
                            frame = await asyncio.wait_for(socket.recv(), timeout=5)
                        except TimeoutError:
                            continue
                        observation = self._parse(frame)
                        if observation:
                            await self.publish(observation)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.debug("Live traffic feed dropped: %s", exc)
                await asyncio.sleep(_RECONNECT_SECONDS)

    @staticmethod
    def _parse(frame: str | bytes) -> RawObservation | None:
        from app.services.network.service import from_analyzer_row

        try:
            message = json.loads(frame)
            if message.get("type") != "packet":
                return None
            data = message["data"]
            return from_analyzer_row(str(data["hash"]).lower(), data)
        except (ValueError, KeyError, TypeError, AttributeError):
            return None

    async def publish(self, observation: RawObservation) -> None:
        """Send one observation to the browser, rate limited."""
        if not self.watched:
            return
        second = int(time.monotonic())
        if second != self._window:
            self._window, self._sent_in_window = second, 0
        if self._sent_in_window >= _MAX_PER_SECOND:
            return

        if self._directory is None or time.monotonic() - self._directory_at > _DIRECTORY_SECONDS:
            self._directory = await NodeDirectory.load(await load_network_settings())
            self._directory_at = time.monotonic()
        directory = self._directory
        resolved = observation.resolved_path
        if len(resolved) != len(observation.path):
            resolved = []
        nodes: list[NetworkNode] = [
            directory.hop(prefix, resolved[i] if resolved else None)
            for i, prefix in enumerate(observation.path)
        ]
        if len(observation.observer_id) == 64:
            nodes.append(directory.by_key(observation.observer_id))
        points = [[n.lat, n.lon] for n in nodes if n.lat is not None and n.lon is not None]
        if len(points) < 2:
            return
        self._sent_in_window += 1
        broadcast_event(
            "network_packet",
            {"hash": observation.packet_hash, "points": points},
            realtime=False,
        )


live_traffic = LiveTraffic()
