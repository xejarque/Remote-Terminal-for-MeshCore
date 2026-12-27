"""Periodic jobs: warn when the network loses a node, and prune old observations."""

import asyncio
import logging
import time

from app.push.manager import push_manager
from app.repository import ContactRepository
from app.services.network import corescope, observations
from app.services.network.config import load_network_settings, set_alerts_down

logger = logging.getLogger(__name__)

_CHECK_SECONDS = 300
_PRUNE_SECONDS = 3600


class NetworkMonitor:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None
        self._pruned_at = 0.0

    async def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None

    async def _run(self) -> None:
        while True:
            await asyncio.sleep(_CHECK_SECONDS)
            try:
                await self.check()
                if time.monotonic() - self._pruned_at > _PRUNE_SECONDS:
                    await observations.prune()
                    self._pruned_at = time.monotonic()
            except Exception:
                logger.warning("Network monitor check failed", exc_info=True)

    async def check(self) -> None:
        config = await load_network_settings()
        if not config.enabled:
            return
        down = set(config.alerts_down) & {alert.public_key for alert in config.alerts}
        for alert in config.alerts:
            try:
                payload = await corescope.get(config.analyzer_url, f"/api/nodes/{alert.public_key}")
            except corescope.AnalyzerError as exc:
                # An unreachable analyzer says nothing about the node
                logger.debug("Network alert check skipped: %s", exc)
                continue
            node = (payload or {}).get("node") or {}
            seen = [node.get(k) for k in ("last_heard", "last_seen", "last_relayed")]
            times = [observations.parse_timestamp(value) for value in seen if value]
            if not times:
                continue
            silent_hours = (time.time() - max(times)) / 3600
            is_down = silent_hours >= alert.hours
            if is_down == (alert.public_key in down):
                continue
            contact = await ContactRepository.get_by_key(alert.public_key)
            name = (contact.name if contact else None) or node.get("name") or alert.public_key[:12]
            if is_down:
                down.add(alert.public_key)
                await notify(
                    f"{name} is not being heard",
                    f"No observer has heard it for {int(silent_hours)} h.",
                )
            else:
                down.discard(alert.public_key)
                await notify(f"{name} is back", "The network is hearing it again.")
        if down != set(config.alerts_down):
            await set_alerts_down(sorted(down))


async def notify(title: str, body: str) -> None:
    """Deliver through every configured Apprise integration and Web Push."""
    from app.fanout.apprise_mod import AppriseModule, _send_sync
    from app.fanout.manager import fanout_manager
    from app.websocket import broadcast_success

    broadcast_success(title, body)
    for module in fanout_manager.modules_of_type(AppriseModule):
        try:
            await asyncio.to_thread(
                _send_sync,
                module.config.get("urls", ""),
                f"{title}\n{body}",
                preserve_identity=bool(module.config.get("preserve_identity", True)),
                markdown=False,
            )
        except Exception:
            logger.warning("Network alert via Apprise failed", exc_info=True)
    try:
        await push_manager.send_notification(title, body, tag="meshcore-network-alert")
    except Exception:
        logger.warning("Network alert via Web Push failed", exc_info=True)


network_monitor = NetworkMonitor()
