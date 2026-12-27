"""Network view: message hashes, observation merging, backfill, alerts and API."""

import json
import time
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.decoder import (
    PayloadType,
    decrypt_direct_message,
    decrypt_group_text,
    derive_public_key,
    derive_shared_secret,
)
from app.path_utils import calculate_packet_hash
from app.repository import (
    ChannelRepository,
    ContactRepository,
    MessageRepository,
    RawPacketRepository,
)
from app.services.network import corescope, observations
from app.services.network.alerts import NetworkMonitor
from app.services.network.backfill import backfill_channel
from app.services.network.config import load_network_settings, update_network_settings
from app.services.network.hashes import (
    channel_payload,
    dm_payload,
    hashes_for_message,
    payload_hash,
)
from app.services.network.models import NetworkAlert, NetworkSettings, NetworkSettingsUpdate
from app.services.network.service import build_message_packet, build_packet, messages_reach

CHANNEL_KEY = "AB" * 16
OBSERVER = "C" * 64
NODE = "d" * 64


def group_packet(payload: bytes, path: bytes = b"") -> bytes:
    """A flood GroupText packet with 1-byte hops."""
    return bytes([(PayloadType.GROUP_TEXT << 2) | 1, len(path)]) + path + payload


@pytest.fixture(autouse=True)
def clean_network_state():
    observations.reset()
    corescope.clear_cache()
    yield
    observations.reset()
    corescope.clear_cache()


async def enable_analyzer(**extra):
    return await update_network_settings(NetworkSettingsUpdate(enabled=True, **extra))


async def add_channel_message(text="Alice: hi", **overrides) -> int:
    values = {
        "msg_type": "CHAN",
        "text": text,
        "conversation_key": CHANNEL_KEY,
        "sender_timestamp": 1700000000,
        "received_at": 1700000001,
        "outgoing": True,
    }
    message_id = await MessageRepository.create(**{**values, **overrides})
    assert message_id is not None
    return message_id


def analyzer(batch=None, **documents):
    """Patch the analyzer: `batch` answers hash lookups, `documents` GET paths."""

    async def get(base_url, path, **kwargs):
        return documents.get(path)

    async def lookup(base_url, hashes):
        return {h: rows for h, rows in (batch or {}).items() if h in hashes}

    return patch.multiple(corescope, get=get, observations=lookup)


class TestHashes:
    def test_channel_payload_round_trips(self):
        key = bytes.fromhex(CHANNEL_KEY)
        payload = channel_payload(key, 1700000000, "Alice: hi there")

        decrypted = decrypt_group_text(payload, key)

        assert decrypted is not None
        assert (decrypted.sender, decrypted.message) == ("Alice", "hi there")
        assert decrypted.timestamp == 1700000000

    def test_direct_payload_round_trips(self):
        ours, theirs = bytes(range(1, 65)), bytes(range(65, 129))
        secret = derive_shared_secret(ours, derive_public_key(theirs))
        payload = dm_payload(secret, 0x11, 0x22, 1700000000, "hello", attempt=2)

        decrypted = decrypt_direct_message(payload, secret)

        assert decrypted is not None
        assert (decrypted.message, decrypted.dest_hash, decrypted.src_hash) == (
            "hello",
            "11",
            "22",
        )

    def test_payload_hash_matches_the_packet_hash(self):
        payload = channel_payload(bytes.fromhex(CHANNEL_KEY), 1, "a: b")

        assert (
            payload_hash(PayloadType.GROUP_TEXT, payload)
            == calculate_packet_hash(group_packet(payload, b"\x01\x02")).lower()
        )

    async def test_unechoed_channel_message_is_still_identified(self, test_db):
        message = await MessageRepository.get_by_id(await add_channel_message())

        hashes, reason = await hashes_for_message(message)

        expected = channel_payload(bytes.fromhex(CHANNEL_KEY), 1700000000, "Alice: hi")
        assert (hashes, reason) == ([payload_hash(5, expected)], None)

    async def test_direct_message_without_private_key_explains_itself(self, test_db):
        message_id = await MessageRepository.create(
            msg_type="PRIV",
            text="hi",
            conversation_key=NODE,
            sender_timestamp=1,
            received_at=2,
            outgoing=True,
        )
        message = await MessageRepository.get_by_id(message_id)

        with patch("app.services.network.hashes.get_private_key", return_value=None):
            hashes, reason = await hashes_for_message(message)

        assert hashes == []
        assert "private key" in reason

    async def test_sent_direct_message_has_one_hash_per_attempt(self, test_db):
        private, theirs = bytes(range(1, 65)), derive_public_key(bytes(range(65, 129)))
        message_id = await MessageRepository.create(
            msg_type="PRIV",
            text="hi",
            conversation_key=theirs.hex(),
            sender_timestamp=1,
            received_at=2,
            outgoing=True,
        )
        message = await MessageRepository.get_by_id(message_id)

        with (
            patch("app.services.network.hashes.get_private_key", return_value=private),
            patch(
                "app.services.network.hashes.get_public_key",
                return_value=derive_public_key(private),
            ),
        ):
            hashes, _ = await hashes_for_message(message)

        assert len(set(hashes)) == 4


class TestObservations:
    def message(self, raw: bytes) -> bytes:
        return json.dumps({"origin": "Obs", "origin_id": OBSERVER, "raw": raw.hex()}).encode()

    def test_parses_a_published_packet(self):
        raw = group_packet(b"\x01" * 19, b"\xaa\xbb")

        parsed = observations.parse_mqtt_packet("meshcore/BCN/x/packets", self.message(raw))

        assert parsed is not None
        assert parsed.path == ["aa", "bb"]
        assert parsed.iata == "BCN"
        assert parsed.packet_hash == calculate_packet_hash(raw).lower()

    def test_ignores_other_messages(self):
        assert observations.parse_mqtt_packet("a/b/c", b'{"status": "online"}') is None

    async def test_keeps_only_packets_of_interest(self, test_db):
        observations.sources.add(object())
        raw = group_packet(b"\x02" * 19)
        early = observations.parse_mqtt_packet("meshcore/BCN/x/packets", self.message(raw))
        await observations.add(early)
        from app.repository.network import NetworkObservationRepository

        assert await NetworkObservationRepository.get([early.packet_hash]) == []

        await observations.register_interest([early.packet_hash])

        assert len(await NetworkObservationRepository.get([early.packet_hash])) == 1
        assert len(await observations.get([early.packet_hash])) == 1


class TestCoreScopeClient:
    async def test_batches_hashes_below_the_server_limit(self):
        sizes = []

        def handler(request):
            sizes.append(len(json.loads(request.content)["hashes"]))
            return httpx.Response(200, json={"results": {}})

        with patch.object(
            corescope,
            "_new_client",
            lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        ):
            await corescope.observations("http://a", [f"{i:016x}" for i in range(450)])

        assert sizes == [200, 200, 50]

    async def test_server_errors_become_analyzer_errors(self):
        with patch.object(
            corescope,
            "_new_client",
            lambda: httpx.AsyncClient(
                transport=httpx.MockTransport(lambda request: httpx.Response(500))
            ),
        ):
            with pytest.raises(corescope.AnalyzerError):
                await corescope.get("http://a", "/api/nodes")


class TestPackets:
    ROW = {
        "observer_id": OBSERVER,
        "observer_name": "Obs",
        "observer_iata": "BCN",
        "path_json": '["DDDD"]',
        "resolved_path": [NODE],
        "snr": 4,
        "rssi": -90,
        "timestamp": "2026-01-01T00:00:00Z",
    }

    async def test_off_by_default(self, test_db):
        result = await build_packet(["0" * 16])

        assert not result.found
        assert result.unavailable_reason

    async def test_resolves_hops_from_local_contacts(self, test_db):
        await enable_analyzer()
        await ContactRepository.upsert(
            {"public_key": NODE, "name": "Hill", "type": 2, "lat": 41.5, "lon": 2.1}
        )

        with analyzer({"a" * 16: [self.ROW]}):
            result = await build_packet(["A" * 16])

        assert (result.found, result.observer_count, result.max_hops) == (True, 1, 1)
        hop = result.observations[0].hops[0]
        assert (hop.name, hop.lat) == ("Hill", 41.5)
        assert result.analyzer_url.endswith("#/packets/" + "a" * 16)

    async def test_analyzer_failure_is_reported_not_raised(self, test_db):
        await enable_analyzer()

        with patch.object(
            corescope, "_request", AsyncMock(side_effect=corescope.AnalyzerError("down"))
        ):
            result = await build_packet(["a" * 16])

        assert (result.found, result.error) == (False, "down")

    async def test_reach_counts_observers_of_sent_messages(self, test_db):
        await enable_analyzer()
        message_id = await add_channel_message()
        message = await MessageRepository.get_by_id(message_id)
        (packet_hash,), _ = await hashes_for_message(message)

        with analyzer({packet_hash: [self.ROW, {**self.ROW, "observer_id": "E" * 64}]}):
            reach = await messages_reach([message_id, 999999])
            detail = await build_message_packet(message)

        assert [(r.message_id, r.observer_count, r.max_hops) for r in reach.results] == [
            (message_id, 2, 1)
        ]
        assert detail.observer_count == 2


class TestBackfill:
    async def test_recovers_missed_messages_quietly(self, test_db):
        await ChannelRepository.upsert(key=CHANNEL_KEY, name="#x")
        config = await enable_analyzer()
        payload = channel_payload(bytes.fromhex(CHANNEL_KEY), 1700000000, "Bob: missed you")
        other = channel_payload(bytes(16), 1700000000, "Eve: not ours")
        rows = [
            {"raw_hex": group_packet(p).hex(), "first_seen": "2026-01-01T00:00:00Z"}
            for p in (payload, payload, other)
        ]

        with (
            analyzer(**{"/api/packets": {"packets": rows}}),
            patch("app.websocket.broadcast_event") as broadcast,
        ):
            result = await backfill_channel(config, CHANNEL_KEY, 24)

        assert (result.scanned, result.matched, result.added) == (3, 2, 1)
        (message,) = await MessageRepository.get_all(msg_type="CHAN")
        assert (message.text, message.from_network, message.paths) == (
            "Bob: missed you",
            True,
            None,
        )
        assert await RawPacketRepository.get_data_for_message(message.id) == []
        broadcast.assert_not_called()


class TestAlerts:
    async def test_notifies_once_per_outage_and_on_recovery(self, test_db):
        await enable_analyzer(alerts=[NetworkAlert(public_key=NODE, hours=2)])
        monitor = NetworkMonitor()
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        stale = {f"/api/nodes/{NODE}": {"node": {"last_heard": "2020-01-01T00:00:00Z"}}}
        fresh = {f"/api/nodes/{NODE}": {"node": {"last_heard": now}}}

        with patch("app.services.network.alerts.notify", AsyncMock()) as notify:
            for documents in (stale, stale, fresh, fresh):
                with analyzer(**documents):
                    await monitor.check()

        assert [c.args[0].split()[-1] for c in notify.await_args_list] == ["heard", "back"]

    async def test_analyzer_outage_is_not_a_node_outage(self, test_db):
        await enable_analyzer(alerts=[NetworkAlert(public_key=NODE, hours=2)])

        with (
            patch.object(corescope, "get", AsyncMock(side_effect=corescope.AnalyzerError("x"))),
            patch("app.services.network.alerts.notify", AsyncMock()) as notify,
        ):
            await NetworkMonitor().check()

        notify.assert_not_awaited()


class TestSettings:
    async def test_round_trip_and_partial_update(self, test_db):
        assert await load_network_settings() == NetworkSettings()

        await enable_analyzer(analyzer_url="http://scope.local/")
        saved = await update_network_settings(NetworkSettingsUpdate(enabled=False))

        assert (saved.enabled, saved.analyzer_url) == (False, "http://scope.local")

    def test_rejects_non_http_urls(self):
        with pytest.raises(ValueError):
            NetworkSettings(analyzer_url="file:///etc/passwd")


class TestSubscriber:
    def test_read_credentials_replace_the_publishing_ones(self):
        from app.fanout.network_subscriber import NetworkSubscriber, subscription_topic

        config = {
            "broker_host": "broker",
            "broker_port": 1883,
            "transport": "tcp",
            "use_tls": False,
            "auth_mode": "password",
            "username": "writer",
            "password": "w",
            "subscribe_username": "reader",
            "subscribe_password": "r",
        }

        kwargs = NetworkSubscriber(config, name="n").client_kwargs()

        assert (kwargs["username"], kwargs["password"]) == ("reader", "r")
        assert subscription_topic("meshcore/{IATA}/{PUBLIC_KEY}/packets") == "meshcore/+/+/packets"

    async def test_received_packets_reach_the_packet_view(self, test_db):
        from app.fanout.network_subscriber import NetworkSubscriber

        subscriber = NetworkSubscriber({}, name="n")
        observations.sources.add(subscriber)
        raw = group_packet(b"\x03" * 19, b"\xaa")
        body = json.dumps({"origin": "Obs", "origin_id": OBSERVER, "raw": raw.hex()}).encode()

        await subscriber.handle("meshcore/BCN/x/packets", body)
        result = await build_packet([calculate_packet_hash(raw)])

        assert (subscriber.received, result.found, result.sources) == (1, True, ["mqtt"])
        assert result.analyzer_url is None


class TestUntrustedInput:
    def message(self, raw: bytes, **fields) -> bytes:
        return json.dumps({"origin_id": OBSERVER, "raw": raw.hex(), **fields}).encode()

    def test_hostile_fields_are_dropped(self):
        parsed = observations.parse_mqtt_packet(
            "meshcore/BCN/x/packets",
            self.message(group_packet(b"\x04" * 19), origin={}, SNR="inf", RSSI=[]),
        )

        assert (parsed.observer_name, parsed.snr, parsed.rssi) == (None, None, None)

    async def test_a_storage_failure_never_reaches_ingest(self, test_db):
        from app.repository.network import NetworkObservationRepository

        observations.sources.add(object())
        parsed = observations.parse_mqtt_packet(
            "meshcore/BCN/x/packets", self.message(group_packet(b"\x05" * 19))
        )
        await observations.add(parsed)

        with patch.object(
            NetworkObservationRepository, "add", AsyncMock(side_effect=RuntimeError("db"))
        ):
            await observations.register_interest([parsed.packet_hash])


class TestOwnRadio:
    async def test_is_not_counted_as_the_network(self, test_db):
        await enable_analyzer()
        message_id = await add_channel_message()
        message = await MessageRepository.get_by_id(message_id)
        (packet_hash,), _ = await hashes_for_message(message)
        row = {**TestPackets.ROW, "observer_id": OBSERVER}

        with (
            analyzer({packet_hash: [row]}),
            patch(
                "app.services.network.service.get_public_key",
                return_value=bytes.fromhex(OBSERVER),
            ),
        ):
            reach = await messages_reach([message_id])
            detail = await build_packet([packet_hash])

        assert reach.results[0].observer_count == 0
        assert detail.observer_count == 0
        assert detail.observations[0].observer_name == "Obs (you)"


class TestRecoveredThenHeard:
    async def receive(self, received_at: int, realtime: bool = True):
        from app.services.messages import create_message_from_decrypted

        broadcasts = []
        await create_message_from_decrypted(
            packet_id=None,
            channel_key=CHANNEL_KEY,
            sender="Bob",
            message_text="hi",
            timestamp=1700000000,
            received_at=received_at,
            path="aa",
            path_len=1,
            realtime=realtime,
            broadcast_fn=lambda event, data, **kwargs: broadcasts.append((event, data)),
        )
        return broadcasts

    async def recovered(self) -> int:
        return await add_channel_message(
            "Bob: hi", outgoing=False, received_at=1700000001, from_network=True
        )

    async def test_the_radio_copy_clears_the_mark_and_notifies(self, test_db):
        message_id = await self.recovered()

        broadcasts = await self.receive(1700000003)

        assert not (await MessageRepository.get_by_id(message_id)).from_network
        assert [data["id"] for event, data in broadcasts if event == "message"] == [message_id]

    async def test_a_much_later_copy_only_clears_the_mark(self, test_db):
        message_id = await self.recovered()

        broadcasts = await self.receive(1700090000)

        assert not (await MessageRepository.get_by_id(message_id)).from_network
        assert [event for event, _ in broadcasts if event == "message"] == []


class TestBackfillPaging:
    async def test_follows_a_smaller_page_than_requested(self, test_db):
        await ChannelRepository.upsert(key=CHANNEL_KEY, name="#x")
        config = await enable_analyzer()
        key = bytes.fromhex(CHANNEL_KEY)
        rows = [
            {"raw_hex": group_packet(channel_payload(key, 1700000000 + i, "Bob: n")).hex()}
            for i in range(3)
        ]

        async def get(base_url, path, **kwargs):
            offset = kwargs["params"]["offset"]
            return {"packets": rows[offset : offset + 1], "total": len(rows)}

        with patch.object(corescope, "get", get):
            result = await backfill_channel(config, CHANNEL_KEY, 24)

        assert (result.added, result.truncated) == (3, False)

    async def test_knows_our_name_without_the_radio(self, test_db):
        await ChannelRepository.upsert(key=CHANNEL_KEY, name="#x")
        config = await enable_analyzer()
        await add_channel_message("Me: earlier", sender_name="Me", sender_timestamp=1)
        payload = channel_payload(bytes.fromhex(CHANNEL_KEY), 1700000000, "Me: from my phone")
        rows = [{"raw_hex": group_packet(payload).hex()}]

        with analyzer(**{"/api/packets": {"packets": rows}}):
            await backfill_channel(config, CHANNEL_KEY, 24)

        messages = await MessageRepository.get_all(msg_type="CHAN")
        assert all(message.outgoing for message in messages)
