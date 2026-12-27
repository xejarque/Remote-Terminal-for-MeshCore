"""Listen to a community broker and record who else heard each packet.

The publishing account is usually write-only, so the subscription can carry its
own credentials.
"""

import asyncio
import logging
import ssl
from typing import Any

import aiomqtt

from app.keystore import get_private_key, get_public_key
from app.services.network import observations
from app.services.network.live import live_traffic

logger = logging.getLogger(__name__)

_BACKOFF_MIN = 5
_BACKOFF_MAX = 600


def subscription_topic(template: str) -> str:
    return template.format(IATA="+", PUBLIC_KEY="+")


class NetworkSubscriber:
    def __init__(self, config: dict, *, name: str) -> None:
        self.config = config
        self.name = name
        self.connected = False
        self.received = 0
        self.error: str | None = None
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        observations.sources.add(self)
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        observations.sources.discard(self)
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None
        self.connected = False

    def client_kwargs(self) -> dict[str, Any]:
        config = self.config
        host = config.get("broker_host", "")
        transport = config.get("transport", "websockets")
        tls: ssl.SSLContext | None = None
        if config.get("use_tls", True):
            tls = ssl.create_default_context()
            if not config.get("tls_verify", True):
                tls.check_hostname = False
                tls.verify_mode = ssl.CERT_NONE
        kwargs: dict[str, Any] = {
            "hostname": host,
            "port": config.get("broker_port", 443),
            "transport": transport,
            "tls_context": tls,
        }
        if transport == "websockets":
            kwargs["websocket_path"] = str(config.get("websocket_path") or "/")

        if config.get("subscribe_username"):
            kwargs["username"] = config["subscribe_username"]
            kwargs["password"] = config.get("subscribe_password") or None
        elif config.get("auth_mode", "token") == "password":
            kwargs["username"] = config.get("username") or None
            kwargs["password"] = config.get("password") or None
        elif config.get("auth_mode", "token") == "token":
            from app.fanout.community_mqtt import _generate_jwt_token

            private_key, public_key = get_private_key(), get_public_key()
            if private_key is None or public_key is None:
                raise RuntimeError("Waiting for the radio's key to authenticate")
            audience = str(config.get("token_audience") or "").strip() or host
            kwargs["username"] = f"v1_{public_key.hex().upper()}"
            kwargs["password"] = _generate_jwt_token(private_key, public_key, audience=audience)
        return kwargs

    async def _run(self) -> None:
        backoff = _BACKOFF_MIN
        topic = subscription_topic(
            str(self.config.get("topic_template") or "meshcore/{IATA}/{PUBLIC_KEY}/packets")
        )
        while True:
            try:
                async with aiomqtt.Client(**self.client_kwargs()) as client:
                    granted = await client.subscribe(topic)
                    if any(getattr(code, "value", code) >= 128 for code in granted):
                        raise RuntimeError(f"The broker refused the subscription to {topic}")
                    self.connected, self.error, backoff = True, None, _BACKOFF_MIN
                    logger.info("%s: receiving network observations on %s", self.name, topic)
                    async for message in client.messages:
                        await self.handle(str(message.topic), message.payload)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.error = str(exc) or type(exc).__name__
                logger.warning("%s: network subscription failed: %s", self.name, self.error)
            self.connected = False
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, _BACKOFF_MAX)

    async def handle(self, topic: str, payload: Any) -> None:
        if not isinstance(payload, bytes | bytearray | str):
            return
        observation = observations.parse_mqtt_packet(
            topic, payload.encode() if isinstance(payload, str) else bytes(payload)
        )
        if observation is None:
            return
        self.received += 1
        await observations.add(observation)
        await live_traffic.publish(observation)
