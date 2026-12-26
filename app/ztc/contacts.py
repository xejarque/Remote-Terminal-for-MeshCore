"""Meshtastic nodes that a ZephtaCore companion lists as contacts.

The firmware keeps a Meshtastic contact's node number only in its own table.
Removing it forgets the node's key, and re-adding it over the companion
protocol creates an ordinary MeshCore contact. RemoteTerm therefore never
loads, evicts or re-routes them; only an explicit delete touches them.
"""

MT_CONTACT_SUFFIX = " (MT)"
#: The form older firmware used; ZephtaCore still reads it.
MT_CONTACT_PREFIX = "MT:"
_CHAT_TYPE = 1


def is_mt_contact_name(name: object) -> bool:
    """Return whether an advertised name follows ZephtaCore's Meshtastic form."""
    return isinstance(name, str) and (
        name.endswith(MT_CONTACT_SUFFIX) or name.startswith(MT_CONTACT_PREFIX)
    )


def mark_meshtastic(upsert, firmware_kind: object):
    """Flag a radio-sourced contact as Meshtastic when the radio is ZephtaCore.

    The companion protocol carries nothing but the name to tell them apart. The
    firmware makes them chat contacts that never get a path, which at least keeps
    repeaters, rooms and routed MeshCore nodes with such a name out.
    """
    if (
        firmware_kind == "zephtacore"
        and upsert.type == _CHAT_TYPE
        and (upsert.direct_path_len is None or upsert.direct_path_len < 0)
        and is_mt_contact_name(upsert.name)
    ):
        upsert.is_meshtastic = True
    return upsert
