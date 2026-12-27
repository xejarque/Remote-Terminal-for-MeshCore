"""Persistence for observations heard over MQTT."""

from app.database import db


class NetworkObservationRepository:
    @staticmethod
    async def add(rows: list) -> None:
        async with db.tx() as conn:
            await conn.executemany(
                """
                INSERT OR IGNORE INTO network_observations
                    (packet_hash, observer_id, observer_name, iata, path, snr, rssi, heard_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        r.packet_hash,
                        r.observer_id,
                        r.observer_name,
                        r.iata,
                        ",".join(r.path),
                        r.snr,
                        r.rssi,
                        r.heard_at,
                    )
                    for r in rows
                ],
            )

    @staticmethod
    async def get(hashes: list[str]) -> list:
        from app.services.network.observations import RawObservation

        if not hashes:
            return []
        placeholders = ",".join("?" * len(hashes))
        async with db.readonly() as conn:
            async with conn.execute(
                f"SELECT * FROM network_observations WHERE packet_hash IN ({placeholders})",
                hashes,
            ) as cursor:
                rows = await cursor.fetchall()
        return [
            RawObservation(
                packet_hash=row["packet_hash"],
                observer_id=row["observer_id"],
                observer_name=row["observer_name"],
                iata=row["iata"],
                path=row["path"].split(",") if row["path"] else [],
                snr=row["snr"],
                rssi=row["rssi"],
                heard_at=row["heard_at"],
            )
            for row in rows
        ]

    @staticmethod
    async def prune(before: float) -> None:
        async with db.tx() as conn:
            await conn.execute("DELETE FROM network_observations WHERE heard_at < ?", (before,))
