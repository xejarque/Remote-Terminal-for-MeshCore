"""Firmware command catalog, CLI frames and the /firmware endpoints."""

import pytest
from fastapi import HTTPException

from app.firmware_catalog import (
    catalog_for,
    classify,
    is_failure_reply,
    load_catalog,
    render_write,
    reply_value,
)
from app.repository import ChannelRepository
from app.routers import firmware
from app.ztc.cli import CliUnavailableError, run_companion_cli
from tests.ztc_fakes import FakeCompanion, slot_secret, zephtacore_radio


def _commands():
    return catalog_for("zephtacore")


def _command(command_id: str):
    return next(c for c in load_catalog() if c.id == command_id)


def test_catalog_entries_are_consistent():
    commands = load_catalog()
    assert len({c.id for c in commands}) == len(commands)
    for command in commands:
        assert command.read or command.write, command.id
        keys = {p.key for p in command.params}
        for key in keys:
            assert "{" + key + "}" in (command.write or ""), command.id


def test_plain_meshcore_has_no_extension_commands():
    assert not [c for c in catalog_for("meshcore") if c.id.startswith(("mt.", "mc.", "zc."))]


@pytest.mark.parametrize(
    ("line", "risk", "secret"),
    [
        ("ver", "read", False),
        ("get radio", "read", False),
        ("set radio 869.618,62.5,7,6", "danger", False),
        ("ab|reboot", "danger", False),
        ("erase", "danger", False),
        ("set name Pep", "change", False),
        ("set wifi.pwd hunter2", "change", True),
        ("password hunter2", "danger", True),
        ("set prv.key " + "0" * 128, "danger", True),
        ("mt.channel.add Secret abcd", "change", True),
        ("mt.stats", "read", False),
        ("something new", "change", False),
    ],
)
def test_classify(line, risk, secret):
    assert classify(line, _commands()) == (risk, secret)


def test_render_write_validates_parameters():
    radio = _command("radio")
    assert (
        render_write(radio, {"freq": "869.618", "bw": "62.5", "sf": 7, "cr": 6})
        == "set radio 869.618,62.5,7,6"
    )
    for bad in ({"freq": "1", "bw": "62.5", "sf": 7, "cr": 6}, {"freq": "nan", "bw": "62.5"}):
        with pytest.raises(ValueError):
            render_write(radio, bad)
    assert render_write(_command("repeat"), {"value": True}) == "set repeat on"
    with pytest.raises(ValueError):
        render_write(_command("name"), {"value": "a\nreboot"})


def test_failure_replies():
    assert is_failure_reply("Error: no such channel")
    assert is_failure_reply("> unknown command")
    assert not is_failure_reply("OK")
    assert not is_failure_reply("> none")


def test_replies_seen_on_a_t1000e():
    """Exact replies of a ZephtaCore 1.19.1-ztc.2 companion."""
    assert is_failure_reply("??: wifi.ssid")
    assert is_failure_reply("unsupported (panel cannot rotate)")
    assert reply_value("v.contact: on", "get v.contact") == "on"
    assert reply_value("autoshutdown: 3200 mV", "get autoshutdown") == "3200 mV"
    assert reply_value("v.batteryalert: default (3400 mV)", "get v.batteryalert") == "default"
    assert reply_value("> No extra SF configured", "get extra.sf") == ""
    assert reply_value("> Xavi (T1K)", "get name") == "Xavi (T1K)"


async def test_cli_frame_round_trip(test_db):
    radio = FakeCompanion()
    radio.cli_replies["ver"] = "v1.19.1-ztc.2"
    original = radio.mc._reader.handle_rx
    assert await run_companion_cli(radio.mc, "ver") == "v1.19.1-ztc.2"
    assert radio.mc._reader.handle_rx is original
    with pytest.raises(ValueError):
        await run_companion_cli(radio.mc, "x" * 173)


async def test_cli_times_out_without_a_reply(test_db):
    radio = FakeCompanion()

    async def silent(*_args):
        return None

    radio.mc.commands.send.side_effect = silent
    with pytest.raises(CliUnavailableError):
        await run_companion_cli(radio.mc, "ver", timeout=0.01)


async def test_dangerous_command_needs_confirmation(test_db):
    radio = FakeCompanion()
    async with zephtacore_radio(radio):
        with pytest.raises(HTTPException) as err:
            await firmware.run_cli(firmware.CliRequest(command="reboot"))
        assert err.value.status_code == 409
        assert radio.cli_lines == []
        result = await firmware.run_cli(firmware.CliRequest(command="reboot", confirm=True))
    assert result.ok
    assert radio.cli_lines == ["reboot"]


async def test_private_key_export_stays_opt_in(test_db):
    async with zephtacore_radio(FakeCompanion()):
        with pytest.raises(HTTPException) as err:
            await firmware.run_cli(firmware.CliRequest(command="get prv.key"))
    assert err.value.status_code == 403


async def test_old_firmware_has_no_cli(test_db):
    async with zephtacore_radio(FakeCompanion()) as manager:
        manager.firmware_ver_code = 13
        with pytest.raises(HTTPException) as err:
            await firmware.get_catalog()
    assert err.value.status_code == 409


async def test_read_settings_splits_values_and_errors(test_db):
    radio = FakeCompanion()
    radio.cli_replies = {"get radio": "> 869.618,62.5,7,6", "get tx": "Error: nope"}
    async with zephtacore_radio(radio):
        result = await firmware.read_settings(firmware.SettingsReadRequest(ids=["radio", "tx"]))
    assert result.values["radio"].value == "869.618,62.5,7,6"
    assert result.values["tx"].error == "Error: nope"


async def test_secret_setting_is_not_echoed(test_db):
    async with zephtacore_radio(FakeCompanion()):
        result = await firmware.write_setting(
            firmware.SettingWriteRequest(id="wifi.pwd", values={"value": "hunter2"})
        )
    assert "hunter2" not in result.command


async def test_adding_and_removing_meshtastic_channels(test_db):
    key = slot_secret("#mt-mine").hex().upper()
    radio = FakeCompanion({0: "#cat"})
    async with zephtacore_radio(radio) as manager:
        # The send cache holds a slot the firmware may need.
        manager.note_channel_slot_loaded(slot_secret("#cat").hex().upper(), 0)
        await firmware.add_mt_channel(firmware.MtChannelAddRequest(name="mine"))
        assert manager.pinned_channel_slot(key) is not None
        assert (await ChannelRepository.get_by_key(key)).on_radio

        await firmware.remove_mt_channel("mine")
        assert manager.pinned_channel_slot(key) is None
        assert not (await ChannelRepository.get_by_key(key)).on_radio


def test_parse_mt_channel_list():
    parsed = firmware.parse_mt_channels("> SFNarrow=1 Mine=key")
    assert [(c.name, c.key_kind) for c in parsed] == [("SFNarrow", "1"), ("Mine", "key")]
    assert firmware.parse_mt_channels("> none") == []
