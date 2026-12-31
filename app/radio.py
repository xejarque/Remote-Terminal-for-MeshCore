import asyncio
import glob
import logging
import platform
import re
from collections import OrderedDict
from contextlib import asynccontextmanager, nullcontext
from pathlib import Path
from typing import cast

from meshcore import MeshCore
from serial.serialutil import SerialException

from app.ble_pairing import FIND_TIMEOUT_SECONDS, PAIRING_TIMEOUT_SECONDS, wait_for_pairing
from app.browser_link import BrowserConnection, BrowserTransport, current_link
from app.config import settings
from app.connection import ConnectionConfig
from app.firmware_profile import FirmwareKind, detect_firmware_kind, firmware_capabilities
from app.keystore import clear_keys
from app.meshtacore.radio import MeshtacoreRadio
from app.meshtacore.transport import TCP_PORT as MESHTASTIC_TCP_PORT
from app.meshtacore.transport import BleTransport, SerialTransport, TcpTransport

logger = logging.getLogger(__name__)

MAX_FRONTEND_RECONNECT_ERROR_BROADCASTS = 3
# Some transports can wait forever (a BLE link dropped while pairing), and one
# stuck attempt would block every later one.
CONNECT_TIMEOUT_SECONDS = 120.0
_SERIAL_PORT_ERROR_RE = re.compile(r"could not open port (?P<port>.+?):")


class RadioOperationError(RuntimeError):
    """Base class for shared radio operation lock errors."""


class RadioOperationBusyError(RadioOperationError):
    """Raised when a non-blocking radio operation cannot acquire the lock."""


class RadioDisconnectedError(RadioOperationError):
    """Raised when the radio disconnects between pre-check and lock acquisition."""


def detect_serial_devices() -> list[str]:
    """Detect available serial devices based on platform."""
    devices: list[str] = []
    system = platform.system()

    if system == "Darwin":
        # macOS: Use /dev/cu.* devices (callout devices, preferred over tty.*)
        patterns = [
            "/dev/cu.usb*",
            "/dev/cu.wchusbserial*",
            "/dev/cu.SLAB_USBtoUART*",
        ]
        for pattern in patterns:
            devices.extend(glob.glob(pattern))
        devices.sort()
    else:
        # Linux: Prefer /dev/serial/by-id/ for persistent naming
        by_id_path = Path("/dev/serial/by-id")
        if by_id_path.is_dir():
            devices.extend(str(p) for p in by_id_path.iterdir())

        # Also check /dev/ttyACM* and /dev/ttyUSB* as fallback
        resolved_paths = set()
        for dev in devices:
            try:
                resolved_paths.add(str(Path(dev).resolve()))
            except OSError:
                pass

        for pattern in ["/dev/ttyACM*", "/dev/ttyUSB*"]:
            for dev in glob.glob(pattern):
                try:
                    if str(Path(dev).resolve()) not in resolved_paths:
                        devices.append(dev)
                except OSError:
                    devices.append(dev)

        devices.sort()

    return devices


def _extract_serial_port_from_error(exc: Exception) -> str | None:
    """Best-effort extraction of a serial port path from a pyserial error."""
    message = str(exc)
    match = _SERIAL_PORT_ERROR_RE.search(message)
    if match:
        return match.group("port")
    return None


def _format_reconnect_failure(exc: Exception, config: ConnectionConfig) -> tuple[str, str, bool]:
    """Return log message, frontend detail, and whether to log a traceback."""
    if config.type == "ble" and "Peer removed pairing information" in str(exc):
        message = (
            "The radio no longer remembers this computer. Remove (forget) it in the "
            "Bluetooth settings of the computer running the server, then connect again."
        )
        return (message, message, False)

    if config.type == "ble" and str(exc) == "Failed to connect to device":
        message = (
            "The radio did not accept the Bluetooth connection. Restart the radio, turn "
            "Bluetooth off and on where the server runs, and close other apps using it."
        )
        return (message, message, False)

    if config.type == "serial":
        if isinstance(exc, RuntimeError) and str(exc).startswith("No MeshCore radio found"):
            message = (
                "Could not find a MeshCore radio on any serial port. "
                "Did the radio get disconnected or change serial ports?"
            )
            return (message, message, False)

        if isinstance(exc, SerialException):
            port = config.serial_port or _extract_serial_port_from_error(exc) or "the serial port"
            message = (
                f"Could not connect to serial port {port}. "
                "Did the radio get disconnected or change serial ports?"
            )
            return (message, message, False)

    return (f"Reconnection failed: {exc}", str(exc), True)


async def test_serial_device(port: str, baudrate: int, timeout: float = 3.0) -> bool:
    """Test if a MeshCore radio responds on the given serial port."""
    mc = None
    try:
        logger.debug("Testing serial device %s", port)
        mc = await asyncio.wait_for(
            create_or_discard(MeshCore.create_serial(port=port, baudrate=baudrate)),
            timeout=timeout,
        )

        # Check if we got valid self_info (indicates successful communication)
        if mc.is_connected and mc.self_info:
            logger.debug("Device %s responded with valid self_info", port)
            return True

        return False
    except TimeoutError:
        logger.debug("Device %s timed out", port)
        return False
    except Exception as e:
        logger.debug("Device %s failed: %s", port, e)
        return False
    finally:
        if mc is not None:
            try:
                await mc.disconnect()
            except Exception:
                pass


async def find_radio_port(baudrate: int) -> str | None:
    """Find the first serial port with a responding MeshCore radio."""
    devices = detect_serial_devices()

    if not devices:
        logger.warning("No serial devices found")
        return None

    logger.info("Found %d serial device(s), testing for MeshCore radio...", len(devices))

    for device in devices:
        if await test_serial_device(device, baudrate):
            logger.info("Found MeshCore radio at %s", device)
            return device

    logger.warning("No MeshCore radio found on any serial device")
    return None


# A library call still pending this long after being abandoned is cancelled.
ABANDONED_CONNECT_GRACE_SECONDS = 60.0
_closing_tasks: set[asyncio.Task] = set()


async def _close_client(mc: MeshCore) -> None:
    try:
        await RadioManager._disable_meshcore_auto_reconnect(mc)
        await mc.disconnect()
    except Exception as exc:
        logger.debug("Failed to close an abandoned radio connection: %s", exc)


def _close_when_connected(task: asyncio.Future) -> None:
    if task.cancelled() or task.exception() is not None or task.result() is None:
        return
    closing = asyncio.create_task(_close_client(task.result()))
    _closing_tasks.add(closing)
    closing.add_done_callback(_closing_tasks.discard)


async def create_or_discard(factory) -> MeshCore:
    """Await a ``MeshCore.create_*`` call so that giving up does not leak its link.

    The library hands the client over only once it has connected, so cancelling
    the call would leave nothing to close. It is left to finish instead, and
    whatever it opens is closed.
    """
    task = asyncio.ensure_future(factory)
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        task.add_done_callback(_close_when_connected)
        asyncio.get_running_loop().call_later(ABANDONED_CONNECT_GRACE_SECONDS, task.cancel)
        raise


class RadioManager:
    """Manages the MeshCore radio connection."""

    def __init__(self):
        self._meshcore: MeshCore | None = None
        self._connection_info: str | None = None
        self._connection_desired: bool = True
        # Set when the connection was chosen in the web UI.
        self.connection_override: ConnectionConfig | None = None
        self.last_connect_error: str | None = None
        # Step of the attempt in progress, shown by the web UI.
        self.connect_stage: str | None = None
        self._connect_task: asyncio.Task | None = None
        self._reconnect_task: asyncio.Task | None = None
        self._last_connected: bool = False
        self._reconnect_lock: asyncio.Lock | None = None
        self._operation_lock: asyncio.Lock | None = None
        self._setup_lock: asyncio.Lock | None = None
        self._setup_in_progress: bool = False
        self._setup_complete: bool = False
        self._frontend_reconnect_error_broadcasts: int = 0
        self.device_info_loaded: bool = False
        self.max_contacts: int | None = None
        self.device_model: str | None = None
        self.firmware_build: str | None = None
        self.firmware_version: str | None = None
        # Companion protocol version (FIRMWARE_VER_CODE). Gates version-dependent
        # host commands such as the mode-1 unscoped flood-scope frame (ver 12+).
        self.firmware_ver_code: int | None = None
        self.max_channels: int = 40
        self.path_hash_mode: int = 0
        self.path_hash_mode_supported: bool = False
        self._channel_slot_by_key: OrderedDict[str, int] = OrderedDict()
        self._channel_key_by_slot: dict[int, str] = {}
        self._pending_message_channel_key_by_slot: dict[int, str] = {}
        # Slots the app must never clear, evict or overwrite (ZephtaCore #mt-).
        self._pinned_slot_by_key: dict[str, int] = {}
        # Set by a driver that knows its firmware without a version string.
        self.firmware_kind_override: FirmwareKind | None = None

    @property
    def firmware_kind(self) -> FirmwareKind:
        return self.firmware_kind_override or detect_firmware_kind(self.firmware_version)

    @property
    def firmware_capabilities(self) -> list[str]:
        return firmware_capabilities(self.firmware_kind, self.firmware_ver_code)

    def pinned_channel_slot(self, channel_key: str) -> int | None:
        return self._pinned_slot_by_key.get(channel_key.upper())

    def pinned_channel_key_for_slot(self, slot: int) -> str | None:
        return next((k for k, s in self._pinned_slot_by_key.items() if s == slot), None)

    def pin_channel_slot(self, channel_key: str, slot: int) -> None:
        """Reserve a radio slot for a channel and drop any cached use of it."""
        normalized_key = channel_key.upper()
        self.invalidate_cached_channel_slot(normalized_key)
        displaced_key = self._channel_key_by_slot.get(slot)
        if displaced_key is not None:
            self.invalidate_cached_channel_slot(displaced_key)
        for key, pinned in list(self._pinned_slot_by_key.items()):
            if pinned == slot:
                del self._pinned_slot_by_key[key]
        self._pinned_slot_by_key[normalized_key] = slot

    def unpin_channel_slot(self, channel_key: str) -> None:
        """Forget a channel that was removed from the radio on purpose."""
        normalized_key = channel_key.upper()
        self._pinned_slot_by_key.pop(normalized_key, None)
        self.invalidate_cached_channel_slot(normalized_key)

    def replace_pinned_channel_slots(self, slots: dict[str, int], *, complete: bool) -> None:
        """Adopt the result of a slot scan.

        An incomplete scan (some slot could not be read) only adds pins, so a
        transient read error never unprotects a slot.
        """
        if complete:
            self._pinned_slot_by_key = {}
        for channel_key, slot in slots.items():
            self.pin_channel_slot(channel_key, slot)

    async def _acquire_operation_lock(
        self,
        name: str,
        *,
        blocking: bool,
    ) -> None:
        """Acquire the shared radio operation lock."""

        if self._operation_lock is None:
            self._operation_lock = asyncio.Lock()

        if not blocking:
            if self._operation_lock.locked():
                raise RadioOperationBusyError(f"Radio is busy (operation: {name})")
            # In single-threaded asyncio the lock cannot be acquired between the
            # check above and the await below (no other coroutine runs until we
            # yield). The await returns immediately for an uncontested lock.
            await self._operation_lock.acquire()
        else:
            await self._operation_lock.acquire()

        logger.debug("Acquired radio operation lock (%s)", name)

    def _release_operation_lock(self, name: str) -> None:
        """Release the shared radio operation lock."""
        if self._operation_lock and self._operation_lock.locked():
            self._operation_lock.release()
            logger.debug("Released radio operation lock (%s)", name)
        else:
            logger.error("Attempted to release unlocked radio operation lock (%s)", name)

    def _reset_connected_runtime_state(self) -> None:
        """Clear cached runtime state after a transport teardown completes."""
        self._setup_complete = False
        self.device_info_loaded = False
        self.max_contacts = None
        self.device_model = None
        self.firmware_build = None
        self.firmware_version = None
        self.firmware_ver_code = None
        self.max_channels = 40
        self.path_hash_mode = 0
        self.path_hash_mode_supported = False
        self.reset_channel_send_cache()
        self.clear_pending_message_channel_slots()
        self._pinned_slot_by_key.clear()
        self.firmware_kind_override = None

    @asynccontextmanager
    async def radio_operation(
        self,
        name: str,
        *,
        pause_polling: bool = False,
        suspend_auto_fetch: bool = False,
        blocking: bool = True,
    ):
        """Acquire shared radio lock and optionally pause polling / auto-fetch.

        After acquiring the lock, resolves the current MeshCore instance and
        yields it.  Callers get a fresh reference via ``async with ... as mc:``,
        avoiding stale-reference bugs when a reconnect swaps ``_meshcore``
        between the pre-check and the lock acquisition.

        Args:
            name: Human-readable operation name for logs/errors.
            pause_polling: Pause fallback message polling while held.
            suspend_auto_fetch: Stop MeshCore auto message fetching while held.
            blocking: If False, fail immediately when lock is held.

        Raises:
            RadioDisconnectedError: If the radio disconnected before the lock
                was acquired (``_meshcore`` is ``None``).
        """
        await self._acquire_operation_lock(name, blocking=blocking)

        mc = self._meshcore
        if mc is None:
            self._release_operation_lock(name)
            raise RadioDisconnectedError("Radio disconnected")

        poll_context = nullcontext()
        if pause_polling:
            from app.radio_sync import pause_polling as pause_polling_context

            poll_context = pause_polling_context()

        auto_fetch_paused = False

        try:
            async with poll_context:
                if suspend_auto_fetch:
                    await mc.stop_auto_message_fetching()
                    auto_fetch_paused = True
                yield mc
        finally:
            try:
                if auto_fetch_paused:
                    try:
                        await mc.start_auto_message_fetching()
                    except Exception as e:
                        logger.warning("Failed to restart auto message fetching (%s): %s", name, e)
            finally:
                self._release_operation_lock(name)

    async def post_connect_setup(self) -> None:
        """Run shared post-connection orchestration after transport setup succeeds."""
        from app.services.radio_lifecycle import run_post_connect_setup

        await run_post_connect_setup(self)

    def reset_channel_send_cache(self) -> None:
        """Forget any session-local channel-slot reuse state."""
        self._channel_slot_by_key.clear()
        self._channel_key_by_slot.clear()

    def remember_pending_message_channel_slot(self, channel_key: str, slot: int) -> None:
        """Remember a channel key for later queued-message recovery."""
        self._pending_message_channel_key_by_slot[slot] = channel_key.upper()

    def get_pending_message_channel_key(self, slot: int) -> str | None:
        """Return the last remembered channel key for a radio slot."""
        return self._pending_message_channel_key_by_slot.get(slot)

    def clear_pending_message_channel_slots(self) -> None:
        """Drop any queued-message recovery slot metadata."""
        self._pending_message_channel_key_by_slot.clear()

    def channel_slot_reuse_enabled(self) -> bool:
        """Return whether this transport can safely reuse cached channel slots."""
        if settings.force_channel_slot_reconfigure:
            return False
        if self._connection_info:
            return not self._connection_info.startswith("TCP:")
        return self.connection_config.type != "tcp"

    def get_channel_send_cache_capacity(self) -> int:
        """Return the app-managed channel cache capacity for the current session."""
        try:
            return max(1, int(self.max_channels) - len(self._pinned_slot_by_key))
        except (TypeError, ValueError):
            return 1

    def get_cached_channel_slot(self, channel_key: str) -> int | None:
        """Return the cached radio slot for a channel key, if present."""
        return self._channel_slot_by_key.get(channel_key.upper())

    def plan_channel_send_slot(
        self,
        channel_key: str,
        *,
        preferred_slot: int = 0,
    ) -> tuple[int, bool, str | None]:
        """Choose a radio slot for a channel send.

        Returns `(slot, needs_configure, evicted_channel_key)`.
        """
        normalized_key = channel_key.upper()
        pinned_slot = self._pinned_slot_by_key.get(normalized_key)
        if pinned_slot is not None:
            return pinned_slot, False, None

        if not self.channel_slot_reuse_enabled():
            return self._first_unpinned_slot(preferred_slot), True, None

        cached_slot = self._channel_slot_by_key.get(normalized_key)
        if cached_slot is not None:
            return cached_slot, False, None

        capacity = self.get_channel_send_cache_capacity()
        if len(self._channel_slot_by_key) < capacity:
            slot = self._find_first_free_channel_slot(capacity, preferred_slot)
            return slot, True, None

        evicted_key, slot = next(iter(self._channel_slot_by_key.items()))
        return slot, True, evicted_key

    def note_channel_slot_loaded(self, channel_key: str, slot: int) -> None:
        """Record that a channel is now resident in the given radio slot."""
        if not self.channel_slot_reuse_enabled():
            return

        normalized_key = channel_key.upper()
        if normalized_key in self._pinned_slot_by_key or slot in self._pinned_slot_by_key.values():
            return
        previous_slot = self._channel_slot_by_key.pop(normalized_key, None)
        if previous_slot is not None and previous_slot != slot:
            self._channel_key_by_slot.pop(previous_slot, None)

        displaced_key = self._channel_key_by_slot.get(slot)
        if displaced_key is not None and displaced_key != normalized_key:
            self._channel_slot_by_key.pop(displaced_key, None)

        self._channel_key_by_slot[slot] = normalized_key
        self._channel_slot_by_key[normalized_key] = slot

    def note_channel_slot_used(self, channel_key: str) -> None:
        """Refresh LRU order for a previously loaded channel slot."""
        if not self.channel_slot_reuse_enabled():
            return

        normalized_key = channel_key.upper()
        slot = self._channel_slot_by_key.get(normalized_key)
        if slot is None:
            return
        self._channel_slot_by_key.move_to_end(normalized_key)
        self._channel_key_by_slot[slot] = normalized_key

    def invalidate_cached_channel_slot(self, channel_key: str) -> None:
        """Drop any cached slot assignment for a channel key."""
        normalized_key = channel_key.upper()
        slot = self._channel_slot_by_key.pop(normalized_key, None)
        if slot is None:
            return
        if self._channel_key_by_slot.get(slot) == normalized_key:
            self._channel_key_by_slot.pop(slot, None)

    def get_channel_send_cache_snapshot(self) -> list[tuple[str, int]]:
        """Return the current channel send cache contents in LRU order."""
        return list(self._channel_slot_by_key.items())

    def _find_first_free_channel_slot(self, capacity: int, preferred_slot: int) -> int:
        """Pick the first unclaimed app-managed slot, preferring the requested slot."""
        total = capacity + len(self._pinned_slot_by_key)
        taken = set(self._channel_key_by_slot) | set(self._pinned_slot_by_key.values())
        if preferred_slot < total and preferred_slot not in taken:
            return preferred_slot

        for slot in range(total):
            if slot not in taken:
                return slot

        return self._first_unpinned_slot(preferred_slot)

    def _first_unpinned_slot(self, preferred_slot: int) -> int:
        """Return ``preferred_slot``, or the first slot that is not pinned."""
        pinned = set(self._pinned_slot_by_key.values())
        if preferred_slot not in pinned:
            return preferred_slot
        return next(
            (
                s
                for s in range(self.get_channel_send_cache_capacity() + len(pinned))
                if s not in pinned
            ),
            preferred_slot,
        )

    @property
    def connection_config(self) -> ConnectionConfig:
        """The connection in use: the UI's choice, else the environment's."""
        return self.connection_override or ConnectionConfig.from_settings(settings)

    def abort_connect(self) -> None:
        """Give up on the connection attempt in progress, if any."""
        if self._connect_task is not None and not self._connect_task.done():
            self._connect_task.cancel()

    def _set_connect_stage(self, stage: str) -> None:
        self.connect_stage = stage

    def _attempt_timeout(self) -> float:
        """Time limit for one attempt; waiting for a PIN does not eat into connecting."""
        if self.connection_config.type == "ble" and platform.system() == "Darwin":
            return CONNECT_TIMEOUT_SECONDS + FIND_TIMEOUT_SECONDS + PAIRING_TIMEOUT_SECONDS
        return CONNECT_TIMEOUT_SECONDS

    async def _connect_with_timeout(self) -> bool:
        """Run ``connect()``. Returns False if ``abort_connect()`` stopped it."""
        self.connect_stage = "connecting"
        timeout = self._attempt_timeout()
        task = asyncio.create_task(self.connect())
        self._connect_task = task
        try:
            done, _ = await asyncio.wait({task}, timeout=timeout)
        finally:
            if not task.done():
                task.cancel()
                await asyncio.wait({task}, timeout=10)
            self.connect_stage = None

        if not done:
            raise TimeoutError(f"The radio did not answer within {timeout:.0f} seconds.")
        if task.cancelled():
            return False
        task.result()
        return True

    async def set_connection_override(self, config: ConnectionConfig | None) -> None:
        """Drop the current link and use ``config`` from the next connect on.

        ``None`` returns to the environment's configuration. Holding the reconnect
        lock keeps the connection monitor from dialing the old target meanwhile.
        """
        if self._reconnect_lock is None:
            self._reconnect_lock = asyncio.Lock()

        self.abort_connect()
        async with self._reconnect_lock:
            self._last_connected = False
            try:
                await self.disconnect()
            except Exception as exc:
                # A radio that is already gone can fail to close; drop it anyway.
                logger.warning("Failed to close the previous radio connection: %s", exc)
                self._meshcore = None
                self._reset_connected_runtime_state()
            self.connection_override = config
            self._connection_info = None
            self.last_connect_error = None
            self._reset_reconnect_error_broadcasts()

    @property
    def meshcore(self) -> MeshCore | None:
        return self._meshcore

    @property
    def connection_info(self) -> str | None:
        return self._connection_info

    @property
    def is_connected(self) -> bool:
        return self._meshcore is not None and self._meshcore.is_connected

    @property
    def is_reconnecting(self) -> bool:
        return self._reconnect_lock is not None and self._reconnect_lock.locked()

    @property
    def is_setup_in_progress(self) -> bool:
        return self._setup_in_progress

    @property
    def is_setup_complete(self) -> bool:
        return self._setup_complete

    @property
    def connection_desired(self) -> bool:
        return self._connection_desired

    def resume_connection(self) -> None:
        """Allow connection monitor and manual reconnects to establish transport again."""
        self._connection_desired = True

    async def pause_connection(self) -> None:
        """Stop automatic reconnect attempts and tear down any current transport."""
        self._connection_desired = False
        self._last_connected = False
        self.abort_connect()
        await self.disconnect()

    def _reset_reconnect_error_broadcasts(self) -> None:
        self._frontend_reconnect_error_broadcasts = 0

    def _broadcast_reconnect_error_if_needed(self, details: str) -> None:
        from app.websocket import broadcast_error

        self._frontend_reconnect_error_broadcasts += 1
        if self._frontend_reconnect_error_broadcasts > MAX_FRONTEND_RECONNECT_ERROR_BROADCASTS:
            return

        if self._frontend_reconnect_error_broadcasts == MAX_FRONTEND_RECONNECT_ERROR_BROADCASTS:
            details = f"{details} Further reconnect failures will be logged only until a connection succeeds."

        broadcast_error("Reconnection failed", details)

    @staticmethod
    async def _disable_meshcore_auto_reconnect(mc: MeshCore) -> None:
        """Disable library-managed reconnects so manual teardown fully releases transport."""
        connection_manager = getattr(mc, "connection_manager", None)
        if connection_manager is None:
            return

        if hasattr(connection_manager, "auto_reconnect"):
            connection_manager.auto_reconnect = False

        reconnect_task = getattr(connection_manager, "_reconnect_task", None)
        if reconnect_task is None or not isinstance(reconnect_task, asyncio.Task | asyncio.Future):
            return

        reconnect_task.cancel()
        try:
            await reconnect_task
        except asyncio.CancelledError:
            pass
        finally:
            connection_manager._reconnect_task = None

    async def connect(self) -> None:
        """Connect to the radio using the configured transport."""
        if self._meshcore is not None:
            await self.disconnect()

        config = self.connection_config
        if config.type == "browser":
            await self._connect_browser()
        elif config.protocol == "meshtastic" or (
            config.protocol == "auto"
            and config.type == "tcp"
            and config.tcp_port == MESHTASTIC_TCP_PORT
        ):
            await self._connect_meshtacore()
        elif config.type == "tcp":
            await self._connect_tcp()
        elif config.type == "ble":
            await self._connect_ble()
        else:
            await self._connect_serial()

    async def _connect_meshtacore(self, serial_port: str | None = None) -> None:
        """Connect to a node that speaks the Meshtastic client protocol."""
        config = self.connection_config
        if config.type == "tcp":
            port = config.tcp_port if config.tcp_port_explicit else MESHTASTIC_TCP_PORT
            await self._adopt_meshtacore(
                MeshtacoreRadio(TcpTransport(config.tcp_host, port)),
                f"TCP: {config.tcp_host}:{port}",
            )
            return
        if config.type == "ble":
            await self._adopt_meshtacore(
                MeshtacoreRadio(BleTransport(config.ble_address, config.ble_pin)),
                f"BLE: {config.ble_address}",
            )
            return

        ports = [serial_port or config.serial_port]
        if not ports[0]:
            ports = detect_serial_devices()
        error: Exception = RuntimeError("No Meshtacore node found on any serial port")
        for port_name in ports:
            radio = MeshtacoreRadio(SerialTransport(port_name, settings.serial_baudrate))
            try:
                await self._adopt_meshtacore(radio, f"Serial: {port_name}")
                return
            except Exception as exc:
                logger.debug("No Meshtastic-protocol node on %s: %s", port_name, exc)
                error = exc
        raise error

    async def _adopt_meshtacore(self, radio: MeshtacoreRadio, connection_info: str) -> None:
        try:
            await radio.connect()
        except asyncio.CancelledError:
            await radio.disconnect()
            raise
        # The driver implements the part of the MeshCore interface the app uses.
        self._meshcore = cast(MeshCore, radio)
        self.firmware_kind_override = "meshtacore"
        self._connection_info = connection_info
        self._last_connected = True
        self._setup_complete = False
        logger.info("Connected to a Meshtacore node (%s)", connection_info)

    async def _connect_serial(self) -> None:
        """Connect to the radio over serial."""
        config = self.connection_config
        port = config.serial_port

        # Auto-detect if no port specified
        if not port:
            logger.info("No serial port specified, auto-detecting...")
            port = await find_radio_port(settings.serial_baudrate)
            if not port and config.protocol == "auto":
                try:
                    await self._connect_meshtacore()
                    return
                except Exception as exc:
                    logger.debug("Meshtastic protocol probe failed: %s", exc)
            if not port:
                raise RuntimeError(
                    "No MeshCore radio found. Choose a connection in the web UI "
                    "or set MESHCORE_SERIAL_PORT."
                )

        logger.debug(
            "Connecting to radio at %s (baud %d)",
            port,
            settings.serial_baudrate,
        )
        self._meshcore = await create_or_discard(
            MeshCore.create_serial(
                port=port,
                baudrate=settings.serial_baudrate,
                auto_reconnect=True,
                max_reconnect_attempts=10,
            )
        )
        if config.protocol == "auto" and (self._meshcore is None or not self._meshcore.self_info):
            # No MeshCore answer: the node may speak the Meshtastic protocol.
            silent, self._meshcore = self._meshcore, None
            if silent is not None:
                await self._disable_meshcore_auto_reconnect(silent)
                await silent.disconnect()
            try:
                await self._connect_meshtacore(port)
                return
            except Exception as exc:
                raise RuntimeError(
                    f"No MeshCore or Meshtacore node answered on {port}: {exc}"
                ) from exc
        self._connection_info = f"Serial: {port}"
        self._last_connected = True
        self._setup_complete = False
        logger.debug("Serial connection established")

    async def _connect_tcp(self) -> None:
        """Connect to the radio over TCP."""
        config = self.connection_config
        host = config.tcp_host
        port = config.tcp_port

        logger.debug("Connecting to radio at %s:%d (TCP)", host, port)
        self._meshcore = await create_or_discard(
            MeshCore.create_tcp(
                host=host,
                port=port,
                auto_reconnect=True,
                max_reconnect_attempts=10,
            )
        )
        self._connection_info = f"TCP: {host}:{port}"
        self._last_connected = True
        self._setup_complete = False
        logger.debug("TCP connection established")

    async def _connect_ble(self) -> None:
        """Connect to the radio over BLE."""
        config = self.connection_config
        address = config.ble_address
        # CoreBluetooth cannot pair from code and the library fails if asked to:
        # macOS asks for the PIN in its own window on first use.
        pin = config.ble_pin
        if platform.system() == "Darwin":
            pin = None
            await wait_for_pairing(address, on_stage=self._set_connect_stage)
            self._set_connect_stage("connecting")

        logger.debug("Connecting to radio at %s (BLE)", address)
        self._meshcore = await create_or_discard(
            MeshCore.create_ble(
                address=address,
                pin=pin,
                auto_reconnect=True,
                max_reconnect_attempts=15,
            )
        )
        self._connection_info = f"BLE: {address}"
        self._last_connected = True
        self._setup_complete = False
        logger.debug("BLE connection established")

    async def _connect_browser(self) -> None:
        """Connect to the radio a browser holds over Web Bluetooth."""
        link = current_link()
        if link is None:
            raise RuntimeError("No browser is holding a radio.")
        if link.protocol == "meshtastic":
            await self._adopt_meshtacore(
                MeshtacoreRadio(BrowserTransport(link)), link.connection_info
            )
            return

        connection = BrowserConnection(link)
        # Typed for the library's own links; any with their methods works.
        mc = MeshCore(connection)  # pyright: ignore[reportArgumentType]
        connection.set_disconnect_callback(mc.connection_manager.handle_disconnect)
        try:
            answered = await mc.connect()
        except BaseException:
            await mc.disconnect()
            raise
        if answered is None:
            await mc.disconnect()
            raise RuntimeError("The radio did not answer.")
        self._meshcore = mc
        self._connection_info = link.connection_info
        self._last_connected = True
        self._setup_complete = False
        logger.debug("Browser radio connection established")

    async def disconnect(self) -> None:
        """Disconnect from the radio."""
        from app.radio_sync import stop_background_contact_reconciliation

        clear_keys()
        self._reset_reconnect_error_broadcasts()
        if self._meshcore is None:
            return

        await stop_background_contact_reconciliation()
        await self._acquire_operation_lock("disconnect", blocking=True)
        try:
            mc = self._meshcore
            if mc is None:
                return

            logger.debug("Disconnecting from radio")
            await self._disable_meshcore_auto_reconnect(mc)
            try:
                await mc.disconnect()
            finally:
                await self._disable_meshcore_auto_reconnect(mc)

            if self._meshcore is mc:
                self._meshcore = None
            self._reset_connected_runtime_state()
            logger.debug("Radio disconnected")
        finally:
            self._release_operation_lock("disconnect")

    async def reconnect(self, *, broadcast_on_success: bool = True) -> bool:
        """Attempt to reconnect to the radio.

        Returns True if reconnection was successful, False otherwise.
        Uses a lock to prevent concurrent reconnection attempts.
        """
        from app.websocket import broadcast_health

        # Lazily initialize lock (can't create in __init__ before event loop exists)
        if self._reconnect_lock is None:
            self._reconnect_lock = asyncio.Lock()

        async with self._reconnect_lock:
            if not self._connection_desired:
                logger.info("Reconnect skipped because connection is paused by operator")
                return False

            # If we became connected while waiting for the lock (another
            # reconnect succeeded ahead of us), skip the redundant attempt.
            if self.is_connected:
                logger.debug("Already connected after acquiring lock, skipping reconnect")
                return True

            if self.connection_config.type == "browser" and current_link() is None:
                # Only the browser can bring it back; there is nothing to dial.
                self.last_connect_error = "Waiting for the browser that holds the radio."
                return False

            logger.info("Attempting to reconnect to radio...")

            try:
                # Disconnect if we have a stale connection
                if self._meshcore is not None:
                    try:
                        await self.disconnect()
                    except Exception:
                        pass

                # Try to connect (will auto-detect if no port specified)
                if not await self._connect_with_timeout():
                    logger.info("Connection attempt abandoned")
                    self.last_connect_error = "The connection attempt was stopped."
                    return False

                if not self._connection_desired:
                    logger.info("Reconnect completed after pause request; disconnecting transport")
                    await self.disconnect()
                    return False

                if self.is_connected:
                    self.last_connect_error = None
                    logger.info("Radio reconnected successfully at %s", self._connection_info)
                    self._reset_reconnect_error_broadcasts()
                    if broadcast_on_success:
                        broadcast_health(True, self._connection_info)
                    return True
                else:
                    self.last_connect_error = "The radio did not answer."
                    logger.warning("Reconnection failed: not connected after connect()")
                    return False

            except Exception as e:
                log_message, frontend_detail, include_traceback = _format_reconnect_failure(
                    e, self.connection_config
                )
                self.last_connect_error = frontend_detail or type(e).__name__
                logger.warning(log_message, exc_info=include_traceback)
                self._broadcast_reconnect_error_if_needed(frontend_detail)
                return False

    async def start_connection_monitor(self) -> None:
        """Start background task to monitor connection and auto-reconnect."""
        from app.services.radio_lifecycle import connection_monitor_loop

        if self._reconnect_task is not None:
            return

        self._reconnect_task = asyncio.create_task(connection_monitor_loop(self))
        logger.info("Radio connection monitor started")

    async def stop_connection_monitor(self) -> None:
        """Stop the connection monitor task."""
        if self._reconnect_task is not None:
            self._reconnect_task.cancel()
            try:
                await self._reconnect_task
            except asyncio.CancelledError:
                pass
            self._reconnect_task = None
            logger.info("Radio connection monitor stopped")


radio_manager = RadioManager()
