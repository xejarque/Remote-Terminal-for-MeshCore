"""Find radios the server can reach over USB, Bluetooth or the local network."""

import asyncio
import ipaddress
import json
import logging
import os
import socket
import subprocess
import sys
from pathlib import Path
from typing import Literal

from meshcore import MeshCore
from pydantic import BaseModel, Field
from serial.tools import list_ports

from app.meshtacore.transport import TCP_PORT as MESHTASTIC_TCP_PORT
from app.radio import create_or_discard, detect_serial_devices

logger = logging.getLogger(__name__)

MESHCORE_TCP_PORT = 5000
BLE_SCAN_TIMEOUT_SECONDS = 20.0
PORT_TIMEOUT_SECONDS = 0.8
PROBE_TIMEOUT_SECONDS = 5.0
_PROJECT_ROOT = Path(__file__).resolve().parents[2]
# Carrier-grade NAT range, used by VPNs such as Tailscale.
SHARED_NETWORK = ipaddress.IPv4Network("100.64.0.0/10")


class DiscoveredRadio(BaseModel):
    type: Literal["serial", "tcp", "ble"]
    label: str
    detail: str = ""
    protocol: Literal["auto", "meshcore", "meshtastic"] = "auto"
    serial_port: str = ""
    tcp_host: str = ""
    tcp_port: int = MESHCORE_TCP_PORT
    ble_address: str = ""
    rssi: int | None = None
    current: bool = False


class DiscoveryResult(BaseModel):
    available: bool = True
    reason: str | None = None
    subnet: str | None = None
    devices: list[DiscoveredRadio] = Field(default_factory=list)


def _in_container() -> bool:
    return Path("/.dockerenv").exists()


def list_usb_radios(connection_info: str | None) -> DiscoveryResult:
    """List serial ports without opening them (opening can reset a board)."""
    try:
        ports = {os.path.realpath(p.device): p for p in list_ports.comports()}
    except Exception as exc:
        logger.debug("Could not read serial port details: %s", exc)
        ports = {}

    paths = detect_serial_devices()
    listed = {os.path.realpath(path) for path in paths}
    paths += sorted(p.device for real, p in ports.items() if p.vid and real not in listed)

    devices = []
    for path in paths:
        port = ports.get(os.path.realpath(path))
        description = port.description if port else None
        devices.append(
            DiscoveredRadio(
                type="serial",
                label=description if description and description != "n/a" else Path(path).name,
                detail=path,
                serial_port=path,
                current=connection_info == f"Serial: {path}",
            )
        )

    reason = None
    if not devices:
        reason = "No USB serial devices are visible to the server."
        if _in_container():
            reason += " In Docker, pass the device through to the container."
    return DiscoveryResult(devices=devices, reason=reason)


def _run_ble_scan() -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "app.services.ble_scan"],
        cwd=_PROJECT_ROOT,
        capture_output=True,
        text=True,
        timeout=BLE_SCAN_TIMEOUT_SECONDS,
    )


async def scan_ble_radios(connection_info: str | None) -> DiscoveryResult:
    def unavailable(reason: str) -> DiscoveryResult:
        if _in_container():
            reason += " Docker containers need access to the host's Bluetooth (Linux only)."
        return DiscoveryResult(available=False, reason=reason)

    try:
        process = await asyncio.to_thread(_run_ble_scan)
    except subprocess.TimeoutExpired:
        return unavailable("The Bluetooth scan timed out.")

    if process.returncode != 0:
        logger.warning("BLE scan exited with %s: %s", process.returncode, process.stderr[-2000:])
        reason = "The Bluetooth scan stopped unexpectedly."
        if sys.platform == "darwin":
            reason += " Allow Bluetooth for the terminal app that runs the server."
        return unavailable(reason)

    try:
        payload = json.loads(process.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return unavailable("The Bluetooth scan returned no result.")
    if "error" in payload:
        return unavailable(f"Bluetooth is not available: {payload['error']}.")

    return DiscoveryResult(
        devices=[
            DiscoveredRadio(
                type="ble",
                label=device["name"] or "Unnamed radio",
                detail=device["address"],
                protocol=device["protocol"],
                ble_address=device["address"],
                rssi=device["rssi"],
                current=connection_info == f"BLE: {device['address']}",
            )
            for device in payload["devices"]
        ]
    )


def local_subnet() -> str | None:
    """The /24 of the server's main network interface."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            # Connecting a UDP socket picks a route and sends nothing.
            sock.connect(("10.255.255.255", 1))
            address = sock.getsockname()[0]
    except OSError:
        return None
    if address.startswith("127."):
        return None
    return str(ipaddress.IPv4Network(f"{address}/24", strict=False))


def parse_subnet(value: str) -> ipaddress.IPv4Network:
    """Accept a private IPv4 address or network no larger than /24."""
    try:
        network = ipaddress.IPv4Network(value.strip(), strict=False)
    except ValueError as exc:
        raise ValueError("Enter an IPv4 address or network, such as 192.168.1.0/24.") from exc
    if network.prefixlen < 24:
        raise ValueError("Scan at most a /24 network.")
    if not (network.is_private or network.subnet_of(SHARED_NETWORK)):
        raise ValueError("Only private networks can be scanned.")
    return network


async def _port_open(host: str, port: int, limit: asyncio.Semaphore) -> bool:
    async with limit:
        try:
            _, writer = await asyncio.wait_for(
                asyncio.open_connection(host, port), PORT_TIMEOUT_SECONDS
            )
        except (OSError, TimeoutError):
            return False
        writer.close()
        try:
            await writer.wait_closed()
        except OSError:
            pass
        return True


async def _probe_meshcore(host: str, port: int) -> str | None:
    """Return the node name if a MeshCore radio answers, else None."""
    mc = None
    try:
        mc = await asyncio.wait_for(
            create_or_discard(MeshCore.create_tcp(host=host, port=port)), PROBE_TIMEOUT_SECONDS
        )
        if mc and mc.is_connected and mc.self_info:
            return mc.self_info.get("name") or ""
        return None
    except Exception as exc:
        logger.debug("No MeshCore radio at %s:%d: %s", host, port, exc)
        return None
    finally:
        if mc is not None:
            try:
                await mc.disconnect()
            except Exception:
                pass


async def _current_tcp_target(connection_info: str | None) -> tuple[str, str, int] | None:
    """(ip, configured host, port) of the live TCP link, which must not be probed."""
    if not connection_info or not connection_info.startswith("TCP: "):
        return None
    host, _, port = connection_info.removeprefix("TCP: ").rpartition(":")
    try:
        address = await asyncio.to_thread(socket.gethostbyname, host)
    except OSError:
        address = host
    return address, host, int(port)


async def scan_network_radios(subnet: str | None, connection_info: str | None) -> DiscoveryResult:
    """Look for radios listening on the MeshCore or Meshtastic TCP ports.

    Raises ValueError for a subnet that may not be scanned.
    """
    target = subnet or local_subnet()
    if not target:
        return DiscoveryResult(
            available=False, reason="Could not work out the server's network. Enter it below."
        )
    network = parse_subnet(target)
    current = await _current_tcp_target(connection_info)

    devices: list[DiscoveredRadio] = []
    if current:
        address, host, port = current
        devices.append(
            DiscoveredRadio(
                type="tcp",
                label="Connected radio",
                detail=f"{host}:{port}",
                tcp_host=host,
                tcp_port=port,
                current=True,
            )
        )

    limit = asyncio.Semaphore(128)
    candidates = [
        (str(address), port)
        for address in network.hosts()
        for port in (MESHCORE_TCP_PORT, MESHTASTIC_TCP_PORT)
        # A second client would take over the link we are using.
        if not (current and str(address) == current[0])
    ]
    results = await asyncio.gather(*(_port_open(host, port, limit) for host, port in candidates))

    # Port 5000 is shared with other software (AirPlay on macOS), so each hit is
    # confirmed with a MeshCore handshake.
    for (host, port), is_open in zip(candidates, results, strict=True):
        if not is_open:
            continue
        if port == MESHTASTIC_TCP_PORT:
            label, protocol = "Meshtastic-protocol node", "meshtastic"
        else:
            name = await _probe_meshcore(host, port)
            if name is None:
                continue
            label, protocol = name or "MeshCore radio", "meshcore"
        devices.append(
            DiscoveredRadio(
                type="tcp",
                label=label,
                detail=f"{host}:{port}",
                protocol=protocol,
                tcp_host=host,
                tcp_port=port,
            )
        )

    return DiscoveryResult(devices=devices, subnet=str(network))
