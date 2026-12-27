import logging

import aiosqlite

logger = logging.getLogger(__name__)


async def migrate(conn: aiosqlite.Connection) -> None:
    """Add storage for the network view.

    ``network_observations`` holds what the MQTT subscription heard about packets
    we know; analyzer data is fetched live and never stored.
    """
    cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    tables = {row[0] for row in await cursor.fetchall()}

    await conn.execute(
        """
        CREATE TABLE IF NOT EXISTS network_observations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            packet_hash TEXT NOT NULL,
            observer_id TEXT NOT NULL,
            observer_name TEXT,
            iata TEXT,
            path TEXT NOT NULL DEFAULT '',
            snr REAL,
            rssi REAL,
            heard_at REAL NOT NULL,
            UNIQUE (packet_hash, observer_id, path)
        )
        """
    )
    await conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_network_observations_heard_at "
        "ON network_observations(heard_at)"
    )

    for table, column, definition in (
        ("messages", "from_network", "INTEGER DEFAULT 0"),
        ("app_settings", "network_view", "TEXT DEFAULT ''"),
    ):
        if table not in tables:
            continue
        cursor = await conn.execute(f"PRAGMA table_info({table})")
        if column not in {row[1] for row in await cursor.fetchall()}:
            await conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    await conn.commit()
