"""Panels read from a local Meshtacore checkout, and command risk."""

import json

import pytest
from fastapi import HTTPException

from app.meshtacore.panels import classify, command_body, load_panels
from app.radio import radio_manager
from app.routers import firmware
from tests.meshtacore_fakes import MY_NUM, connected_radio, text

PANEL = {
    "id": "99",
    "title": "Test",
    "entries": [
        {
            "id": "a",
            "type": "enum",
            "risk": "write",
            "write": {"set": "REBROADCAST {value}"},
            "options": [{"value": "NONE", "risk": "danger"}, {"value": "ALL"}],
        },
        {
            "id": "b",
            "type": "actions",
            "risk": "write",
            "actions": [{"cmd": "ZH CLEAR", "risk": "danger"}, {"cmd": "ZH SYNC"}],
        },
        {
            "id": "c",
            "type": "flags",
            "write": {"on": "SECURITY {key} ON", "off": "SECURITY {key} OFF"},
            "flags": [{"key": "BYPASS", "risk": "danger"}, {"key": "QUIET"}],
        },
    ],
}


@pytest.fixture
def web_dir(tmp_path):
    (tmp_path / "settings").mkdir()
    (tmp_path / "settings" / "index.json").write_text(json.dumps(["99.json", "../escape.json"]))
    (tmp_path / "settings" / "99.json").write_text(json.dumps(PANEL))
    (tmp_path / "admin.commands.json").write_text(json.dumps({"commands": [{"name": "BD"}]}))
    return str(tmp_path)


def test_panels_load_only_from_the_settings_directory(web_dir, tmp_path):
    panels, commands = load_panels(web_dir)
    assert [p["id"] for p in panels] == ["99"]
    assert commands == [{"name": "BD"}]
    assert load_panels("") == ([], [])
    assert load_panels(str(tmp_path / "missing")) == ([], [])


@pytest.mark.parametrize(
    ("line", "risk"),
    [
        ("/mtcl REBOOT", "danger"),
        ("REBROADCAST NONE", "danger"),
        ("REBROADCAST ALL", "change"),
        ("/mtcl zh clear", "danger"),
        ("ZH SYNC", "change"),
        ("/mtc-group CONFIG", "danger"),
        ("ROLE", "change"),
        ("ROLE 2", "danger"),
        ("PREAMBLE", "change"),
        ("PREAMBLE 16", "danger"),
        ("/mt-group all REBOOT", "danger"),
        ("/mc-device !0a0b0c0d SAVE", "danger"),
        ("SECURITY BYPASS ON", "danger"),
        ("SECURITY QUIET ON", "change"),
    ],
)
def test_risk(web_dir, line, risk):
    assert classify(line, load_panels(web_dir)[0])[0] == risk


def test_command_body():
    assert command_body("/mtc-device !0a0b0c0d SAVE") == "SAVE"
    assert command_body("/mcl STATS") == "STATS"
    assert command_body("/mt-group all REBOOT") == "REBOOT"


async def test_console_endpoint_on_a_meshtacore_node(test_db):
    radio, node = await connected_radio()
    saved = dict(radio_manager.__dict__)
    radio_manager._meshcore = radio
    radio_manager._operation_lock = None
    radio_manager.firmware_kind_override = "meshtacore"
    try:
        node.replies = [text(MY_NUM, MY_NUM, "MESHTACORE: ok")]
        result = await firmware.run_cli(firmware.CliRequest(command="CONFIG"))
        assert result.reply == "MESHTACORE: ok"
        assert (await firmware.get_catalog()).commands == []
        with pytest.raises(HTTPException) as err:
            await firmware.run_cli(firmware.CliRequest(command="REBOOT"))
        assert err.value.status_code == 409
    finally:
        await radio.disconnect()
        radio_manager.__dict__.clear()
        radio_manager.__dict__.update(saved)
