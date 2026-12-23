"""Meshtastic nodes that a ZephtaCore companion lists as contacts.

The firmware keeps a Meshtastic contact's node number only in its own table.
Removing it forgets the node's key, and re-adding it over the companion
protocol creates an ordinary MeshCore contact. RemoteTerm therefore never
loads, evicts or re-routes them; only an explicit delete touches them.
"""

MT_CONTACT_SUFFIX = " (MT)"


def is_mt_contact_name(name: object) -> bool:
    """Return whether an advertised name follows ZephtaCore's Meshtastic form."""
    return isinstance(name, str) and name.endswith(MT_CONTACT_SUFFIX)


def mark_meshtastic(upsert, firmware_kind: object):
    """Flag a radio-sourced contact as Meshtastic when the radio is ZephtaCore."""
    if firmware_kind == "zephtacore" and is_mt_contact_name(upsert.name):
        upsert.is_meshtastic = True
    return upsert
