"""Tests for choosing the radio connection from the web UI."""

import asyncio
import json
import subprocess
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.ble_pairing import PAIRING_TIMEOUT_SECONDS
from app.config import Settings
from app.connection import ConnectionConfig, load_saved_connection, save_connection
from app.radio import (
    RadioManager,
    _format_reconnect_failure,
    create_or_discard,
    radio_manager,
)
from app.services import radio_discovery


@pytest.fixture
def clean_manager(monkeypatch):
    """Leave the process-global radio manager as it was."""
    monkeypatch.setattr(radio_manager, "connection_override", None)
    monkeypatch.setattr(radio_manager, "_connection_desired", True)
    monkeypatch.setattr(radio_manager, "_reconnect_lock", None)
    monkeypatch.setattr(radio_manager, "last_connect_error", None)
    return radio_manager


class TestConnectionConfig:
    def test_environment_is_the_default(self):
        with patch("app.radio.settings", Settings(tcp_host="10.0.0.5", tcp_port=4000)):
            config = RadioManager().connection_config

        assert (config.type, config.tcp_host, config.tcp_port) == ("tcp", "10.0.0.5", 4000)

    @pytest.mark.asyncio
    async def test_override_is_used_to_connect(self):
        manager = RadioManager()
        manager.connection_override = ConnectionConfig(type="tcp", tcp_host="10.0.0.9")
        mc = MagicMock()

        with (
            patch("app.radio.settings", Settings(serial_port="/dev/ttyUSB0")),
            patch("app.radio.MeshCore") as meshcore,
        ):
            meshcore.create_tcp = AsyncMock(return_value=mc)
            await manager.connect()

        assert manager.connection_info == "TCP: 10.0.0.9:5000"

    @pytest.mark.asyncio
    async def test_ble_pin_is_left_to_the_system_on_macos(self):
        manager = RadioManager()
        manager.connection_override = ConnectionConfig(type="ble", ble_address="AA", ble_pin="1")

        with (
            patch("app.radio.platform.system", return_value="Darwin"),
            patch("app.radio.MeshCore") as meshcore,
            patch("app.radio.wait_for_pairing", new_callable=AsyncMock) as pairing,
        ):
            meshcore.create_ble = AsyncMock(return_value=MagicMock())
            await manager.connect()

        assert pairing.await_args.args == ("AA",)
        assert meshcore.create_ble.await_args.kwargs["pin"] is None

    @pytest.mark.asyncio
    async def test_changing_it_drops_the_current_link(self):
        manager = RadioManager()
        mc = MagicMock()
        mc.disconnect = AsyncMock()
        mc.connection_manager = None
        manager._meshcore = mc
        manager._connection_info = "Serial: /dev/ttyUSB0"
        config = ConnectionConfig(type="tcp", tcp_host="10.0.0.9")

        await manager.set_connection_override(config)

        mc.disconnect.assert_awaited_once()
        assert manager.meshcore is None
        assert manager.connection_info is None
        assert manager.connection_config is config

    @pytest.mark.asyncio
    async def test_saved_choice_round_trips(self, test_db):
        assert await load_saved_connection() is None
        config = ConnectionConfig(type="ble", ble_address="AA:BB", ble_pin="123456")

        await save_connection(config)
        assert await load_saved_connection() == config

        await save_connection(None)
        assert await load_saved_connection() is None


def test_stale_ble_pairing_says_what_to_do():
    error = RuntimeError('failed to connect: "Peer removed pairing information"')

    _, detail, traceback = _format_reconnect_failure(error, ConnectionConfig(type="ble"))

    assert "forget" in detail
    assert traceback is False


class TestStuckConnection:
    @staticmethod
    def _stuck_manager() -> RadioManager:
        manager = RadioManager()

        async def never_returns():
            await asyncio.Event().wait()

        manager.connect = never_returns
        return manager

    @pytest.mark.asyncio
    async def test_attempt_is_given_up_after_a_timeout(self):
        manager = self._stuck_manager()

        with (
            patch("app.radio.CONNECT_TIMEOUT_SECONDS", 0.01),
            patch("app.websocket.broadcast_error"),
        ):
            assert await manager.reconnect(broadcast_on_success=False) is False

        assert "did not answer" in manager.last_connect_error

    @pytest.mark.asyncio
    async def test_disconnect_stops_the_attempt(self):
        manager = self._stuck_manager()
        attempt = asyncio.create_task(manager.reconnect(broadcast_on_success=False))
        await asyncio.sleep(0.01)

        await manager.pause_connection()

        assert await asyncio.wait_for(attempt, 1) is False

    @pytest.mark.asyncio
    async def test_abandoned_library_connect_is_closed_when_it_finishes(self):
        release = asyncio.Event()
        mc = MagicMock(connection_manager=None)
        mc.disconnect = AsyncMock()

        async def slow_create():
            await release.wait()
            return mc

        attempt = asyncio.create_task(create_or_discard(slow_create()))
        await asyncio.sleep(0.01)
        attempt.cancel()
        with pytest.raises(asyncio.CancelledError):
            await attempt
        release.set()
        await asyncio.sleep(0.01)

        mc.disconnect.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_a_dead_link_does_not_block_the_switch(self):
        manager = RadioManager()
        mc = MagicMock(connection_manager=None)
        mc.disconnect = AsyncMock(side_effect=OSError("unplugged"))
        manager._meshcore = mc
        config = ConnectionConfig(type="tcp", tcp_host="10.0.0.9")

        await manager.set_connection_override(config)

        assert manager.meshcore is None
        assert manager.connection_config is config

    def test_waiting_for_a_pin_does_not_eat_into_the_connect_limit(self):
        manager = RadioManager()
        manager.connection_override = ConnectionConfig(type="ble", ble_address="AA")

        with patch("app.radio.platform.system", return_value="Linux"):
            usual = manager._attempt_timeout()
        with patch("app.radio.platform.system", return_value="Darwin"):
            assert manager._attempt_timeout() >= usual + PAIRING_TIMEOUT_SECONDS

    @pytest.mark.asyncio
    async def test_choosing_another_radio_does_not_wait_for_it(self):
        manager = self._stuck_manager()
        attempt = asyncio.create_task(manager.reconnect(broadcast_on_success=False))
        await asyncio.sleep(0.01)

        config = ConnectionConfig(type="tcp", tcp_host="10.0.0.9")
        await asyncio.wait_for(manager.set_connection_override(config), 1)

        assert await attempt is False
        assert manager.connection_config is config


class TestConnectionApi:
    @pytest.mark.asyncio
    async def test_reports_the_step_of_the_attempt_in_progress(self, client, clean_manager):
        clean_manager._reconnect_lock = asyncio.Lock()
        with patch.object(clean_manager, "connect_stage", "pairing"):
            idle = await client.get("/api/radio/connection")
            async with clean_manager._reconnect_lock:
                busy = await client.get("/api/radio/connection")

        assert idle.json()["progress"] is None
        assert busy.json()["progress"] == "pairing"

    @pytest.mark.asyncio
    async def test_switch_keeps_the_choice_when_the_radio_is_silent(
        self, test_db, client, clean_manager
    ):
        with patch.object(clean_manager, "reconnect", AsyncMock(return_value=False)):
            response = await client.put(
                "/api/radio/connection", json={"type": "tcp", "tcp_host": "10.0.0.9"}
            )

        body = response.json()
        assert response.status_code == 200
        assert body["connected"] is False
        assert body["error"]
        assert body["connection"]["source"] == "saved"
        assert (await load_saved_connection()).tcp_host == "10.0.0.9"

    @pytest.mark.asyncio
    async def test_ble_pin_is_kept_and_never_returned(self, test_db, client, clean_manager):
        request = {"type": "ble", "ble_address": "AA:BB", "ble_pin": "987654"}
        with patch.object(clean_manager, "reconnect", AsyncMock(return_value=False)):
            await client.put("/api/radio/connection", json=request)
            again = await client.put("/api/radio/connection", json={**request, "ble_pin": ""})

        assert again.status_code == 200
        assert (await load_saved_connection()).ble_pin == "987654"
        current = await client.get("/api/radio/connection")
        assert current.json()["has_ble_pin"] is True
        assert "987654" not in current.text + again.text

    @pytest.mark.asyncio
    async def test_meshcore_ble_needs_a_pin(self, test_db, client, clean_manager):
        with patch("app.routers.connection.platform.system", return_value="Linux"):
            response = await client.put(
                "/api/radio/connection", json={"type": "ble", "ble_address": "AA:BB"}
            )

        assert response.status_code == 422
        assert await load_saved_connection() is None

    @pytest.mark.asyncio
    async def test_macos_asks_for_the_pin_itself(self, test_db, client, clean_manager):
        with (
            patch("app.routers.connection.platform.system", return_value="Darwin"),
            patch.object(clean_manager, "reconnect", AsyncMock(return_value=False)),
        ):
            response = await client.put(
                "/api/radio/connection", json={"type": "ble", "ble_address": "AA:BB"}
            )

        assert response.status_code == 200
        assert response.json()["connection"]["system_pairing"] is True

    @pytest.mark.asyncio
    async def test_refuses_a_radio_outside_the_local_network(self, test_db, client, clean_manager):
        response = await client.put(
            "/api/radio/connection", json={"type": "tcp", "tcp_host": "8.8.8.8"}
        )

        assert response.status_code == 422
        assert await load_saved_connection() is None

    @pytest.mark.asyncio
    async def test_reset_returns_to_the_environment(self, test_db, client, clean_manager):
        await save_connection(ConnectionConfig(type="tcp", tcp_host="10.0.0.9"))
        clean_manager.connection_override = await load_saved_connection()

        with patch.object(clean_manager, "reconnect", AsyncMock(return_value=False)):
            response = await client.delete("/api/radio/connection")

        assert response.json()["connection"]["source"] == "server"
        assert await load_saved_connection() is None

    @pytest.mark.asyncio
    async def test_refuses_to_scan_a_public_network(self, client, clean_manager):
        response = await client.post(
            "/api/radio/connection/scan", json={"kind": "tcp", "subnet": "8.8.8.0/24"}
        )

        assert response.status_code == 400


class TestDiscovery:
    @pytest.mark.parametrize("value", ["192.168.1.0/24", "10.0.0.7", "100.100.1.0/24"])
    def test_private_networks_are_allowed(self, value):
        assert radio_discovery.parse_subnet(value)

    @pytest.mark.parametrize("value", ["8.8.8.8", "10.0.0.0/16", "radio.local", "::1"])
    def test_other_targets_are_rejected(self, value):
        with pytest.raises(ValueError):
            radio_discovery.parse_subnet(value)

    def test_usb_lists_ports_with_their_description(self):
        port = MagicMock(device="/dev/cu.usbmodem1", description="T-Echo", vid=0x239A)
        with (
            patch.object(radio_discovery.list_ports, "comports", return_value=[port]),
            patch.object(radio_discovery, "detect_serial_devices", return_value=[port.device]),
        ):
            result = radio_discovery.list_usb_radios("Serial: /dev/cu.usbmodem1")

        [radio] = result.devices
        assert (radio.label, radio.serial_port, radio.current) == ("T-Echo", port.device, True)

    @pytest.mark.asyncio
    async def test_network_scan_confirms_meshcore_and_skips_the_live_link(self):
        open_ports = {("192.168.1.10", 5000), ("192.168.1.11", 5000), ("192.168.1.12", 4403)}
        tried = []

        async def port_open(host, port, _limit):
            tried.append(host)
            return (host, port) in open_ports

        async def probe(host, _port):
            # .11 stands for an unrelated service on port 5000.
            return "Base" if host == "192.168.1.10" else None

        with (
            patch.object(radio_discovery, "_port_open", port_open),
            patch.object(radio_discovery, "_probe_meshcore", probe),
        ):
            result = await radio_discovery.scan_network_radios(
                "192.168.1.0/24", "TCP: 192.168.1.20:5000"
            )

        assert "192.168.1.20" not in tried
        assert [(r.tcp_host, r.protocol, r.current) for r in result.devices] == [
            ("192.168.1.20", "auto", True),
            ("192.168.1.10", "meshcore", False),
            ("192.168.1.12", "meshtastic", False),
        ]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("returncode", "stdout"), [(-6, ""), (0, json.dumps({"error": "no adapter"}))]
    )
    async def test_bluetooth_failure_is_reported_not_raised(self, returncode, stdout):
        finished = subprocess.CompletedProcess([], returncode, stdout, "")
        with patch.object(radio_discovery, "_run_ble_scan", return_value=finished):
            result = await radio_discovery.scan_ble_radios(None)

        assert result.available is False
        assert result.reason
