import logging

import aiosqlite

logger = logging.getLogger(__name__)


async def migrate(conn: aiosqlite.Connection) -> None:
    """Add ``contacts.is_meshtastic`` for nodes bridged by ZephtaCore."""
    cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    if "contacts" not in {row[0] for row in await cursor.fetchall()}:
        await conn.commit()
        return

    cursor = await conn.execute("PRAGMA table_info(contacts)")
    if "is_meshtastic" not in {row[1] for row in await cursor.fetchall()}:
        await conn.execute("ALTER TABLE contacts ADD COLUMN is_meshtastic INTEGER DEFAULT 0")
    await conn.commit()
