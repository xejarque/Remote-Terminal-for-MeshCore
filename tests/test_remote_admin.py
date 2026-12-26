"""Remote administration: ZephtaCore command rendering and Meshtacore targets."""

import asyncio
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.meshtacore import protobuf as pb
from app.routers import firmware
from tests.meshtacore_fakes import MT_NUM, connected_radio, text

TIMINGS = {
    "app.meshtacore.radio._REMOTE_QUIET_SINGLE": 0.05,
    "app.meshtacore.radio._REMOTE_QUIET_PAGED": 0.05,
    "app.meshtacore.radio._REMOTE_TIMEOUT": 1.0,
    "app.meshtacore.radio.GROUP_COMMAND_INTERVAL": 0.0,
}


@pytest.fixture(autouse=True)
def fast_timings():
    patches = [patch(name, value) for name, value in TIMINGS.items()]
    for p in patches:
        p.start()
    yield
    for p in patches:
        p.stop()


async def test_remote_catalog_is_the_repeater_one():
    ids = {c.id for c in (await firmware.get_remote_catalog()).commands}
    assert "mc.bbs.status" in ids and "mt.channel.add" not in ids


async def test_render_validates():
    request = firmware.RenderRequest(id="repeat", values={"value": "off"})
    assert (await firmware.render_remote_command(request)).command == "set repeat off"
    with pytest.raises(HTTPException) as err:
        await firmware.render_remote_command(
            firmware.RenderRequest(id="name", values={"value": "a\nerase"})
        )
    assert err.value.status_code == 422


async def test_device_command_collects_only_that_nodes_replies():
    radio, node = await connected_radio()
    node.replies = [
        text(0x55555555, 1, "MESHTACORE: someone else"),
        text(MT_NUM, 1, "MESHTACORE: ok"),
    ]
    reply = await radio.run_console_command(f"/mtc-device !{MT_NUM:08x} INFO")
    assert reply == "MESHTACORE: ok"
    sent = node.sent_packets()[-1]
    assert pb.get_int(sent, 2) == MT_NUM and pb.get_int(sent, 17) == 1
    await radio.disconnect()


async def test_group_command_names_who_answered():
    radio, node = await connected_radio()
    node.replies = [text(MT_NUM, 0xFFFFFFFF, "MESHTACORE: here")]
    async with asyncio.timeout(3):
        reply = await radio.run_console_command("/mtc-group relays INFO")
    assert reply == "Pep: MESHTACORE: here"
    assert pb.get_int(node.sent_packets()[-1], 2) == 0xFFFFFFFF
    await radio.disconnect()
