"""What a firmware line may do, and what of it may be logged."""

import pytest

from app.firmware_catalog import (
    catalog_for,
    classify,
    is_failure_reply,
    loggable,
    render_write,
)


def command(command_id: str, role: str = "companion"):
    return next(c for c in catalog_for("zephtacore", role) if c.id == command_id)


@pytest.mark.parametrize(
    "line",
    [
        "tempradio 869.5,62.5,7,5,10",
        "zc.autoshutdown 4200",
        "log erase",
        "mt.channel.remove Cat",
        "mc.bbs.del 1 2",
        "rebootx",
        "poweroff now",
    ],
)
def test_lines_that_need_confirmation(line):
    assert classify(line, catalog_for("zephtacore", "repeater"))[0] == "danger" or (
        classify(line, catalog_for("zephtacore"))[0] == "danger"
    )


@pytest.mark.parametrize(
    ("line", "logged"),
    [
        ("password hunter2", "password ***"),
        ("set guest.password hunter2", "set guest.password ***"),
        ("mc.room.password hunter2", "mc.room.password ***"),
        ("set name Relay", "set name Relay"),
    ],
)
def test_secrets_are_not_logged(line, logged):
    assert loggable(line) == logged


def test_extra_sf_is_set_as_separate_words():
    assert render_write(command("extra.sf"), {"value": "10,11"}) == "set extra.sf 10 11"


def test_autoshutdown_is_offered_where_it_exists():
    remote = {c.id for c in catalog_for("zephtacore", "repeater")}
    assert "zc.autoshutdown" in remote
    assert not remote & {"autoshutdown", "erase", "stats-core", "get acl"}


def test_a_companion_only_reads_what_it_cannot_change():
    assert command("owner.info").write is None and command("owner.info").read
    assert command("owner.info", "repeater").write


@pytest.mark.parametrize(
    "reply",
    ["not available", "Not supported", "usage: mt.trace <node>", "Removed - AGC reset is on"],
)
def test_refusals_are_not_successes(reply):
    assert is_failure_reply(reply)
