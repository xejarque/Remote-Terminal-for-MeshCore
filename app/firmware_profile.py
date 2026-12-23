"""Which firmware family is on the other end of the link, and what it can do.

Upstream RemoteTerm assumes a stock MeshCore companion. The fork also drives
ZephtaCore (MeshCore companion protocol plus a Meshtastic bridge) and
Meshtacore (Meshtastic protocol plus a MeshCore bridge). Callers decide by
capability, never by name, so a firmware can gain a feature without edits here
and there.
"""

from typing import Literal

FirmwareKind = Literal["meshcore", "zephtacore", "meshtacore"]

#: Companion protocol version that added CMD_RUN_CLI_COMMAND / PACKET_CLI_REPLY.
LOCAL_CLI_MIN_VER_CODE = 14

CAP_LOCAL_CLI = "local_cli"
CAP_MT_CHANNELS = "mt_channels"
CAP_MT_CONTACTS = "mt_contacts"
CAP_BBS = "bbs"
CAP_RAW_TUNNEL = "raw_tunnel"
CAP_NEXUS = "nexus"


def detect_firmware_kind(version: str | None) -> FirmwareKind:
    """Guess the firmware family from the companion's version string.

    ZephtaCore versions are ``<upstream-base>-ztc.<n>`` (ZephtaCore ADR 0020).
    Meshtacore does not speak the companion protocol at all; its driver declares
    the kind itself.
    """
    if version and "-ztc." in version.lower():
        return "zephtacore"
    return "meshcore"


def firmware_capabilities(kind: FirmwareKind, ver_code: int | None) -> list[str]:
    """Return the sorted capability names for a connected radio."""
    caps: set[str] = set()
    if kind == "meshtacore":
        caps.update({CAP_LOCAL_CLI, CAP_RAW_TUNNEL, CAP_NEXUS})
    else:
        if isinstance(ver_code, int) and ver_code >= LOCAL_CLI_MIN_VER_CODE:
            caps.add(CAP_LOCAL_CLI)
        if kind == "zephtacore":
            caps.update({CAP_MT_CHANNELS, CAP_MT_CONTACTS, CAP_BBS})
    return sorted(caps)
