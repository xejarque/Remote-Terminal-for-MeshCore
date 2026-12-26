"""Tests for waiting on the operating system's BLE pairing."""

from contextlib import contextmanager
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app import ble_pairing

NOT_PAIRED = RuntimeError('Code=15 "Encryption is insufficient."')


@contextmanager
def fake_radio(notify_results, *, found=True):
    """Each client refuses a second start_notify, as bleak does after a failed one."""
    results = iter(notify_results)
    clients: list[MagicMock] = []

    def new_client(_device):
        client = MagicMock()
        client.connect = AsyncMock()
        client.stop_notify = AsyncMock()
        client.disconnect = AsyncMock()

        async def start_notify(*_args):
            if client.start_notify.await_count > 1:
                raise ValueError("Characteristic notifications already started")
            result = next(results)
            if result:
                raise result

        client.start_notify = AsyncMock(side_effect=start_notify)
        clients.append(client)
        return client

    device = MagicMock() if found else None
    with (
        patch.object(ble_pairing, "BleakClient", side_effect=new_client),
        patch.object(
            ble_pairing.BleakScanner, "find_device_by_address", AsyncMock(return_value=device)
        ),
        patch.object(ble_pairing, "RETRY_SECONDS", 0),
    ):
        yield clients


@pytest.mark.asyncio
async def test_keeps_trying_until_the_pin_is_typed():
    with fake_radio([NOT_PAIRED, NOT_PAIRED, None]) as clients:
        await ble_pairing.wait_for_pairing("AA")

    assert len(clients) == 3
    assert all(client.disconnect.await_count == 1 for client in clients)


@pytest.mark.asyncio
async def test_reports_each_step():
    stages: list[str] = []
    with fake_radio([NOT_PAIRED, None]):
        await ble_pairing.wait_for_pairing("AA", on_stage=stages.append)

    assert stages == ["searching", "connecting", "pairing", "pairing"]


@pytest.mark.asyncio
async def test_says_what_to_do_when_the_pin_is_never_typed():
    with (
        fake_radio([NOT_PAIRED]) as clients,
        patch.object(ble_pairing, "PAIRING_TIMEOUT_SECONDS", 0),
        pytest.raises(RuntimeError, match="Type its PIN"),
    ):
        await ble_pairing.wait_for_pairing("AA")

    clients[0].disconnect.assert_awaited_once()


@pytest.mark.asyncio
async def test_other_errors_are_not_retried():
    with fake_radio([RuntimeError("boom")]), pytest.raises(RuntimeError, match="boom"):
        await ble_pairing.wait_for_pairing("AA")


@pytest.mark.asyncio
async def test_leaves_a_silent_radio_to_the_normal_connect():
    with fake_radio([], found=False) as clients:
        await ble_pairing.wait_for_pairing("AA")

    assert clients == []
