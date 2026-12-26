import logging

import aiosqlite

logger = logging.getLogger(__name__)


async def migrate(conn: aiosqlite.Connection) -> None:
    """Add ``app_settings.radio_connection`` for the connection chosen in the UI."""
    cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    if "app_settings" not in {row[0] for row in await cursor.fetchall()}:
        await conn.commit()
        return

    cursor = await conn.execute("PRAGMA table_info(app_settings)")
    if "radio_connection" not in {row[1] for row in await cursor.fetchall()}:
        await conn.execute("ALTER TABLE app_settings ADD COLUMN radio_connection TEXT DEFAULT ''")
    await conn.commit()
