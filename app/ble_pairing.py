"""Wait for the operating system to pair with a MeshCore radio over BLE.

On macOS only the system can pair: it opens its PIN window when the encrypted
characteristic is first used, and that first use fails or blocks until the PIN
is typed. The MeshCore library gives up at once, so pairing is done here, with
the link held open, before handing the radio to the library.
"""

import asyncio
import logging
from collections.abc import Callable

from bleak import BleakClient, BleakScanner

logger = logging.getLogger(__name__)

# Notifications from a MeshCore radio (Nordic UART TX), which need encryption.
MESHCORE_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
FIND_TIMEOUT_SECONDS = 10.0
# macOS can take over a minute to show its PIN window.
PAIRING_TIMEOUT_SECONDS = 120.0
RETRY_SECONDS = 8.0


def _awaits_pairing(exc: Exception) -> bool:
    message = str(exc)
    return "Encryption is insufficient" in message or "Authentication is insufficient" in message


async def wait_for_pairing(address: str, on_stage: Callable[[str], None] = lambda _: None) -> None:
    """Return once the radio at ``address`` accepts encrypted traffic.

    Does nothing when the radio is not advertising, so the normal connect
    reports that. Returns quickly when the two are already paired.
    """
    on_stage("searching")
    device = await BleakScanner.find_device_by_address(address, timeout=FIND_TIMEOUT_SECONDS)
    if device is None:
        return

    loop = asyncio.get_running_loop()
    deadline = loop.time() + PAIRING_TIMEOUT_SECONDS
    pairing = False
    while True:
        # A new client every time: after a refused start_notify, bleak still
        # counts the notifications as started and rejects a second try.
        client = BleakClient(device)
        try:
            if not pairing:
                on_stage("connecting")
            await client.connect()
            # Instant when already paired; otherwise macOS asks for the PIN here.
            on_stage("pairing")
            await client.start_notify(MESHCORE_TX, lambda *_: None)
            await client.stop_notify(MESHCORE_TX)
            return
        except Exception as exc:
            pairing = pairing or _awaits_pairing(exc)
            if not pairing:
                raise
            if loop.time() >= deadline:
                raise RuntimeError(
                    "The radio is not paired yet. Type its PIN in the window macOS opens "
                    "on the server computer, then connect again."
                ) from exc
            logger.info("Waiting for the Bluetooth PIN to be typed on this computer")
            # Slept before disconnecting, so the link stays up while the PIN is typed.
            await asyncio.sleep(RETRY_SECONDS)
        finally:
            await client.disconnect()
