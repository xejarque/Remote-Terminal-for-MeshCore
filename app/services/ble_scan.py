"""Scan for BLE radios and print them as JSON.

Run as ``python -m app.services.ble_scan``. It is its own process because macOS
kills a process that uses Bluetooth without permission, and that must not take
the server down.
"""

import asyncio
import json

from app.meshtacore.transport import BLE_SERVICE as MESHTASTIC_SERVICE

# MeshCore companion radios use the Nordic UART service.
MESHCORE_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
SCAN_SECONDS = 6.0


async def scan() -> list[dict]:
    from bleak import BleakScanner

    found = await BleakScanner.discover(timeout=SCAN_SECONDS, return_adv=True)
    devices = []
    for address, (device, advertisement) in found.items():
        services = {uuid.lower() for uuid in advertisement.service_uuids}
        name = advertisement.local_name or device.name or ""
        if MESHTASTIC_SERVICE in services:
            protocol = "meshtastic"
        elif MESHCORE_SERVICE in services or name.startswith("MeshCore"):
            protocol = "meshcore"
        else:
            continue
        devices.append(
            {"address": address, "name": name, "protocol": protocol, "rssi": advertisement.rssi}
        )
    return sorted(devices, key=lambda d: d["rssi"], reverse=True)


def main() -> None:
    try:
        print(json.dumps({"devices": asyncio.run(scan())}))
    except Exception as exc:
        print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}))


if __name__ == "__main__":
    main()
