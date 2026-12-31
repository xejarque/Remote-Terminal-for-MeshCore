"""Which radio the server talks to.

The ``MESHCORE_*`` environment variables give the default. A choice made in the
web UI is saved in the database and takes priority until it is removed.
"""

import json
import logging
from dataclasses import asdict, dataclass, fields
from typing import Any, Literal

logger = logging.getLogger(__name__)

# "browser" is a radio held by a web browser; it is never saved.
ConnectionType = Literal["serial", "tcp", "ble", "browser"]
RadioProtocol = Literal["auto", "meshcore", "meshtastic"]


@dataclass(frozen=True)
class ConnectionConfig:
    type: ConnectionType = "serial"
    serial_port: str = ""  # Empty string triggers auto-detection
    tcp_host: str = ""
    tcp_port: int = 5000
    ble_address: str = ""
    ble_pin: str = ""
    protocol: RadioProtocol = "auto"
    # False when the port is only the MeshCore default, so a Meshtastic-protocol
    # node is reached on its own default instead.
    tcp_port_explicit: bool = True

    @classmethod
    def from_settings(cls, settings: Any) -> "ConnectionConfig":
        return cls(
            type=settings.connection_type,
            serial_port=settings.serial_port,
            tcp_host=settings.tcp_host,
            tcp_port=settings.tcp_port,
            ble_address=settings.ble_address,
            ble_pin=settings.ble_pin,
            protocol=settings.radio_protocol,
            tcp_port_explicit="tcp_port" in settings.model_fields_set,
        )


async def load_saved_connection() -> ConnectionConfig | None:
    """Return the connection chosen in the web UI, if any."""
    # Imported here: app.radio uses this module and must not pull in the database.
    from app.repository import AppSettingsRepository

    raw = await AppSettingsRepository.get_radio_connection()
    if not raw:
        return None
    try:
        data = json.loads(raw)
        known = {field.name for field in fields(ConnectionConfig)}
        return ConnectionConfig(**{k: v for k, v in data.items() if k in known})
    except (ValueError, TypeError, AttributeError):
        logger.warning("Ignoring unreadable saved radio connection")
        return None


async def save_connection(config: ConnectionConfig | None) -> None:
    """Persist the chosen connection, or forget it when ``None``."""
    from app.repository import AppSettingsRepository

    await AppSettingsRepository.set_radio_connection(json.dumps(asdict(config)) if config else "")
