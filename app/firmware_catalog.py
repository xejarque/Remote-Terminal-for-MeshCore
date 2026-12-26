"""Typed catalog of firmware CLI commands.

One JSON file per firmware describes every command: its parameters, how to read
and write it, and how careful the app must be. The console, the settings panel,
the backups and remote administration all work from it.
"""

import json
import math
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

Risk = Literal["read", "change", "danger"]
Role = Literal["companion", "repeater"]

ZEPHTACORE_CATALOG = Path(__file__).parent / "ztc" / "catalog.json"

#: A ZephtaCore companion reads these but refuses to change them.
_COMPANION_READ_ONLY = frozenset({"owner.info", "int.thresh", "loop.detect"})


class CommandParam(BaseModel):
    key: str
    type: Literal["toggle", "choice", "int", "number", "text"]
    options: list[str] | None = None
    min: float | None = None
    max: float | None = None
    maxBytes: int | None = None
    hint: str | None = None
    optional: bool = False
    secret: bool = False


class Command(BaseModel):
    id: str
    group: str
    kind: Literal["setting", "action", "report"]
    read: str | None = None
    write: str | None = None
    params: list[CommandParam] = Field(default_factory=list)
    risk: Risk = "read"
    secret: bool = False
    roles: list[Role] = Field(default_factory=lambda: ["companion", "repeater"])
    title: dict[str, str]
    help: dict[str, str]


@lru_cache
def load_catalog(path: Path = ZEPHTACORE_CATALOG) -> tuple[Command, ...]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return tuple(Command.model_validate(entry) for entry in data["commands"])


def catalog_for(kind: str, role: Role = "companion") -> list[Command]:
    """Commands the given firmware and role understand (companion-CLI firmwares)."""
    commands = [c for c in load_catalog() if role in c.roles]
    if kind != "zephtacore":
        commands = [c for c in commands if not c.id.startswith(("mt.", "mc.", "zc."))]
    elif role == "companion":
        commands = [
            c.model_copy(update={"write": None}) if c.id in _COMPANION_READ_ONLY else c
            for c in commands
        ]
    return commands


_REQUEST_TAG = re.compile(r"^.{2}\|")
_ALWAYS_DANGER = re.compile(
    # The firmware matches these by their start: "rebootx" reboots too.
    r"^(reboot|poweroff|shutdown|clkreboot|start\s+(dfu|ota))"
    r"|^(erase|password|set\s+prv\.key|"
    r"set\s+(radio|freq|sf|bw|cr|tx)|set\s+autoshutdown|region\s+(load|remove)|setperm)(\s|$)"
    r"|\sreset\s+confirm$|^mc\.bbs\.reset\s+confirm"
    # Off the mesh frequency, off altogether below a voltage, or the log gone.
    r"|^tempradio\s|^zc\.autoshutdown\s+\S|^log\s+erase"
)
_SECRET = re.compile(
    r"(password|\.psk|\.pwd|prv\.key)|^password(\s|$)|^mt\.channel(\.add)?\s+\S+\s+\S"
)


def normalize_line(line: str) -> str:
    """Strip the firmware's optional request tag and collapse outer whitespace."""
    stripped = line.strip()
    if len(stripped) > 4 and _REQUEST_TAG.match(stripped):
        stripped = stripped[3:].strip()
    return stripped


def match_command(line: str, commands: list[Command]) -> tuple[Command | None, bool]:
    """Find the entry a typed line invokes; the flag says it only reads."""
    text = normalize_line(line)
    best: tuple[int, Command, bool] | None = None
    for command in commands:
        candidates: list[tuple[str, bool]] = []
        if command.read:
            candidates.append((command.read, True))
        if command.write:
            candidates.append((command.write.split("{", 1)[0].strip(), False))
        for head, is_read in candidates:
            if text != head and not text.startswith(f"{head} "):
                continue
            reads = is_read and text == head
            if best is None or len(head) > best[0] or (len(head) == best[0] and reads):
                best = (len(head), command, reads)
    if best is None:
        return None, False
    return best[1], best[2]


def classify(line: str, commands: list[Command]) -> tuple[Risk, bool]:
    """Return how risky a typed line is and whether it carries a secret."""
    text = normalize_line(line)
    command, reads = match_command(text, commands)
    secret = bool(_SECRET.search(text))
    if _ALWAYS_DANGER.search(text):
        return "danger", secret
    if command is None:
        return "change", secret
    if reads or command.kind == "report":
        return "read", secret or command.secret
    return command.risk if command.risk != "read" else "change", secret or command.secret


def loggable(line: str) -> str:
    """The line as it may be logged: only the command words if it carries a secret."""
    text = normalize_line(line)
    if not _SECRET.search(text):
        return line
    words = text.split()
    return " ".join(words[: 2 if words[0] in ("set", "get") else 1]) + " ***"


def _format_param(param: CommandParam, value: Any) -> str:
    if param.type == "toggle":
        if value in (True, "on", "1", 1):
            return "on"
        if value in (False, "off", "0", 0):
            return "off"
        raise ValueError(f"{param.key} must be on or off")
    text = str(value).strip()
    if not text or any(ord(c) < 32 for c in text):
        raise ValueError(f"{param.key} must be a single non-empty line")
    if param.type == "choice":
        if text not in (param.options or []):
            raise ValueError(f"{param.key} must be one of {', '.join(param.options or [])}")
        return text
    if param.type in ("int", "number"):
        try:
            number = int(text) if param.type == "int" else float(text)
        except ValueError:
            raise ValueError(f"{param.key} must be a number") from None
        if not math.isfinite(number):
            raise ValueError(f"{param.key} must be a number")
        if param.min is not None and number < param.min:
            raise ValueError(f"{param.key} must be at least {param.min:g}")
        if param.max is not None and number > param.max:
            raise ValueError(f"{param.key} must be at most {param.max:g}")
        return text
    if param.maxBytes is not None and len(text.encode()) > param.maxBytes:
        raise ValueError(f"{param.key} is longer than {param.maxBytes} bytes")
    return text


def render_write(command: Command, values: dict[str, Any]) -> str:
    """Build the line that applies ``values`` to ``command``."""
    if not command.write:
        raise ValueError(f"{command.id} cannot be written")
    line = command.write
    for param in command.params:
        raw = values.get(param.key)
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            if not param.optional:
                raise ValueError(f"{param.key} is required")
            formatted = ""
        else:
            formatted = _format_param(param, raw)
            if command.id == "extra.sf":
                # Read as "10,11", but set as separate words.
                formatted = formatted.replace(",", " ")
        line = line.replace("{" + param.key + "}", formatted)
    return line.strip()


def reply_value(reply: str, read: str | None = None) -> str:
    """The value in a reply to a read, which the firmware writes as ``> value``.

    Some settings answer ``key: value`` instead, or add a note to a keyword
    (``default (3400 mV)``); with ``read`` given, only the value is kept.
    """
    value = reply.strip().removeprefix(">").strip()
    if read is None:
        return value
    value = value.removeprefix(f"{read.removeprefix('get ')}: ")
    if value == "No extra SF configured":
        return ""
    noted = re.fullmatch(r"(default|auto|off) \(.*\)", value)
    return noted.group(1) if noted else value


_FAILURES = (
    "error",
    "err ",
    "err:",
    "err -",
    "(err",
    "unknown",
    "board not supported",
    # A key or command this firmware or board does not have.
    "??",
    "unsupported",
    "not supported",
    "not available",
    "cli not available",
    "usage:",
    "disable bbs first",
    "reset incomplete",
    "removed -",
)


def is_failure_reply(reply: str) -> bool:
    return reply_value(reply).lower().startswith(_FAILURES)
