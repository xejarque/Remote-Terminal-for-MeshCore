"""Settings panels of a Meshtacore node, read from the operator's own checkout.

Meshtacore's web builder describes its settings as JSON. Those files are not
part of this project (different licence): ``MESHCORE_MESHTACORE_WEB_DIR`` points at
a local ``custom_builder_web`` directory and they are read from there.
"""

import json
import logging
import re
from pathlib import Path

from app.config import settings

logger = logging.getLogger(__name__)

_PANEL_NAME = re.compile(r"^[\w-]+\.json$")
_REMOTE = re.compile(r"^/(?:mtc|mt|mc)-(?:device|group)\b", re.I)
_ROOT = re.compile(
    r"^/((?:mtc|mt|mc)-device\s+\S+|(?:mtc|mt|mc)-group(?:\s+\S+)?|mtcl|mcl|mtc|mt|mc)\s+", re.I
)
_DANGER = re.compile(
    # Without a value, the last ones only read the setting.
    r"^(REBOOT|SHUTDOWN|FACTORY|ERASE|FORMAT|NUKE|RESET|(PREAMBLE|TXPOWER|ROLE)\s+\S)",
    re.I,
)
_SECRET = re.compile(r"PSK|KEY|PASS|SECRET", re.I)


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_panels(web_dir: str | None = None) -> tuple[list[dict], list[dict]]:
    """Return (settings panels, command reference); empty when not configured."""
    web_dir = settings.meshtacore_web_dir if web_dir is None else web_dir
    if not web_dir:
        return [], []
    root = Path(web_dir).expanduser()
    panels: list[dict] = []
    commands: list[dict] = []
    try:
        for name in _read_json(root / "settings" / "index.json"):
            if isinstance(name, str) and _PANEL_NAME.match(name):
                panels.append(_read_json(root / "settings" / name))
        commands = _read_json(root / "admin.commands.json").get("commands", [])
    except (OSError, ValueError, AttributeError) as exc:
        logger.warning("Could not read Meshtacore panels from %s: %s", root, exc)
    return panels, commands


def _dangerous_templates(panels: list[dict]) -> list[re.Pattern]:
    """Regexes for every command the panels mark as dangerous."""
    templates: list[str] = []
    for panel in panels:
        for entry in panel.get("entries", []):
            danger = entry.get("risk") == "danger"
            write = entry.get("write") or {}
            if danger:
                templates += list(write.values()) + list((entry.get("list") or {}).values())
            for option in entry.get("options", []):
                if "set" in write and (danger or option.get("risk") == "danger"):
                    templates.append(write["set"].replace("{value}", str(option["value"])))
            for flag in entry.get("flags", []):
                if danger or flag.get("risk") == "danger":
                    name = str(flag.get("writeKey") or flag.get("key", ""))
                    templates += [
                        command.replace("{key}", name)
                        for command in (flag.get("write") or write).values()
                    ]
            for field in entry.get("fields", []):
                if danger and field.get("write"):
                    templates.append(field["write"])
            for action in entry.get("actions", []):
                if action.get("risk") == "danger":
                    templates.append(action.get("cmd", ""))
    patterns = []
    for template in templates:
        parts = re.split(r"\{\w+\}", template.strip())
        # A lone placeholder or an empty template would match every command.
        if parts[0]:
            patterns.append(re.compile(".+".join(map(re.escape, parts)) + r"$", re.I))
    return patterns


def command_body(line: str) -> str:
    """The command without its ``/mtcl``-style root."""
    return _ROOT.sub("", line.strip(), count=1).strip()


def classify(line: str, panels: list[dict]) -> tuple[str, bool]:
    """Return (risk, carries a secret) for a console line."""
    body = command_body(line)
    secret = bool(_SECRET.search(body))
    # Group and remote commands act on other people's nodes.
    if _REMOTE.match(line.strip()):
        return "danger", secret
    if _DANGER.match(body) or any(p.match(body) for p in _dangerous_templates(panels)):
        return "danger", secret
    return "change", secret
