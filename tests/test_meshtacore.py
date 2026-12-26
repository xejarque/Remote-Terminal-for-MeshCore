"""The Meshtacore driver: codec, identities, import, messages and safety."""

import asyncio
import time
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from meshcore import EventType

from app.meshtacore import codec
from app.meshtacore import protobuf as pb
from app.meshtacore.identity import num_from_key, synthetic_key
from app.meshtacore.radio import RAW_RECENT_SECONDS, MeshtacoreRadio
from app.meshtacore.setup import run_meshtacore_setup
from app.meshtacore.transport import FrameParser, frame
from app.radio import radio_manager
from app.repository import ChannelRepository, ContactRepository, MessageRepository
from app.services.message_send import (
    send_channel_message_to_channel,
    send_direct_message_to_contact,
)
from tests.meshtacore_fakes import (
    CAT_PSK,
    MC_NUM,
    MC_PUBKEY,
    MT_NUM,
    MY_NUM,
    FakeNode,
    channel,
    connected_radio,
    packet,
    routing,
    text,
)

CAT_KEY = CAT_PSK.hex().upper()


async def _settle():
    for _ in range(20):
        await asyncio.sleep(0.01)


class _Setup:
    """A connected fake node imported into the database through the real setup."""

    def __init__(self, *queued: bytes) -> None:
        self.queued = queued

    async def __aenter__(self):
        self.radio, self.node = await connected_radio()
        for item in self.queued:
            self.node.on_frame(item)
        self.saved = dict(radio_manager.__dict__)
        radio_manager._meshcore = self.radio
        radio_manager._operation_lock = None
        radio_manager._connection_info = "TCP: fake:4403"
        radio_manager._channel_slot_by_key = type(radio_manager._channel_slot_by_key)()
        radio_manager._channel_key_by_slot = {}
        radio_manager._pinned_slot_by_key = {}
        radio_manager._pending_message_channel_key_by_slot = {}
        radio_manager.firmware_kind_override = "meshtacore"
        await run_meshtacore_setup(radio_manager)
        return self

    async def __aexit__(self, *_exc):
        await self.radio.disconnect()
        radio_manager.__dict__.clear()
        radio_manager.__dict__.update(self.saved)


def test_frames_survive_log_noise_and_splits():
    parser = FrameParser()
    stream = b"boot log\n" + frame(b"one") + b"\x94junk" + frame(b"two")
    out = []
    for byte in stream:
        out += parser.feed(bytes([byte]))
    assert out == [b"one", b"two"]


def test_protobuf_rejects_truncated_input():
    with pytest.raises(pb.DecodeError):
        pb.decode(pb.blob(1, b"hello")[:-1])


def test_synthetic_keys_are_reversible():
    key = synthetic_key(MT_NUM)
    assert len(key) == 64 and num_from_key(key) == MT_NUM
    assert num_from_key("ab" * 32) is None


def test_raw_tunnel_reassembly():
    header = b"JRAW\x01\x01\x07"
    big = bytes(range(250))
    raw = codec.RawReassembler()
    assert raw.feed(header + b"\x00\x01abc") == b"abc"
    assert raw.feed(header + b"\x00\x02" + big[:247]) is None
    assert raw.feed(header + b"\x01\x02" + big[247:]) == big
    # A second chunk without its first is dropped.
    assert raw.feed(header + b"\x01\x02" + big[247:]) is None


async def test_connect_reads_the_node():
    radio, _node = await connected_radio()
    assert radio.my_node_num == MY_NUM
    assert radio.firmware_version == "2.8.303.abc"
    assert radio.self_info["name"] == "Me"
    assert (radio.self_info["radio_bw"], radio.self_info["radio_sf"]) == (62.5, 7)
    assert radio.self_info["adv_lon"] == pytest.approx(-41.5)
    bridged = radio.bridged_channels
    assert bridged[0].name == "#mt-NarrowFast" and not bridged[0].meshcore
    assert bridged[1].name == "#cat" and bridged[1].key == CAT_KEY
    assert 2 not in bridged
    assert (await radio.commands.set_radio(1, 2, 3, 4)).type == EventType.ERROR
    assert (await radio.commands.add_contact({})).type == EventType.OK
    await radio.disconnect()


async def test_setup_imports_contacts_and_pins_channels(test_db):
    async with _Setup():
        pep = await ContactRepository.get_by_key(synthetic_key(MT_NUM))
        anna = await ContactRepository.get_by_key(MC_PUBKEY.hex())
        assert pep.is_meshtastic and pep.name == "Pep"
        assert not anna.is_meshtastic
        assert len(await ContactRepository.get_all()) == 2
        assert radio_manager.pinned_channel_slot(CAT_KEY) == 1
        assert (await ChannelRepository.get_by_key(CAT_KEY)).on_radio


async def test_a_channel_replaced_on_the_node_is_not_sent_to(test_db):
    async with _Setup() as setup:
        new_psk = bytes(range(16, 32))
        setup.radio.handle_frame(channel(1, "Nou", new_psk))
        await _settle()
        assert radio_manager.pinned_channel_slot(CAT_KEY) is None
        assert not (await ChannelRepository.get_by_key(CAT_KEY)).on_radio
        pinned = {s: k for k, s in radio_manager._pinned_slot_by_key.items()}
        assert pinned[1] != CAT_KEY


async def test_incoming_texts_are_stored(test_db):
    async with _Setup() as s:
        s.node.on_frame(text(MT_NUM, MY_NUM, "hola directe"))
        s.node.on_frame(text(MC_NUM, codec.BROADCAST, "bon dia", channel_index=1))
        await _settle()
    messages = await MessageRepository.get_all(limit=10)
    by_type = {m.type: m for m in messages}
    assert by_type["PRIV"].conversation_key == synthetic_key(MT_NUM)
    assert by_type["CHAN"].text == "Anna: bon dia"
    assert by_type["CHAN"].conversation_key == CAT_KEY


async def test_raw_tunnel_replaces_meshcore_channel_texts(test_db):
    async with _Setup() as s:
        received = []
        s.radio.subscribe(EventType.RX_LOG_DATA, lambda e: received.append(e.payload))
        s.node.on_frame(
            packet(sender=MY_NUM, to=codec.BROADCAST, encrypted=b"JRAW\x01\x01\x01\x00\x01\xaa\xbb")
        )
        s.node.on_frame(text(MC_NUM, codec.BROADCAST, "twice", channel_index=1))
        await _settle()
        assert received == [{"payload": "aabb", "snr": 5.5, "rssi": -90}]
    assert await MessageRepository.get_all(limit=10) == []


async def test_direct_message_ack_and_no_app_retries(test_db):
    async with _Setup() as s:
        contact = await ContactRepository.get_by_key(synthetic_key(MT_NUM))
        acks, retries = [], []
        s.radio.subscribe(EventType.ACK, lambda e: acks.append(e.payload["code"]))
        sent = await send_direct_message_to_contact(
            contact=contact,
            text="hola",
            radio_manager=radio_manager,
            broadcast_fn=lambda *a, **k: None,
            track_pending_ack_fn=lambda *a: False,
            now_fn=lambda: 1_800_000_000,
            retry_task_scheduler=retries.append,
        )
        assert sent.outgoing and retries == []
        out = s.node.sent_packets()[-1]
        assert pb.get_int(out, 2) == MT_NUM
        packet_id = pb.get_int(out, 6)

        # Hearing a repeater (an ACK from ourselves) is not delivery.
        s.node.on_frame(routing(MY_NUM, packet_id))
        assert acks == []
        s.node.on_frame(routing(MT_NUM, packet_id))
        assert acks == [packet_id.to_bytes(4, "big").hex()]


async def test_channel_send_counts_the_repeat_and_never_writes_channels(test_db):
    async with _Setup() as s:
        channel = await ChannelRepository.get_by_key(CAT_KEY)
        sent = await send_channel_message_to_channel(
            channel=channel,
            channel_key_upper=CAT_KEY,
            key_bytes=CAT_PSK,
            text="hola",
            radio_manager=radio_manager,
            broadcast_fn=lambda *a, **k: None,
            error_broadcast_fn=lambda *a, **k: None,
            now_fn=lambda: 1_800_000_000,
            temp_radio_slot=0,
        )
        out = s.node.sent_packets()[-1]
        assert pb.get_int(out, 3) == 1
        s.node.on_frame(routing(MY_NUM, pb.get_int(out, 6)))
        await _settle()
        stored = await MessageRepository.get_by_id(sent.id)
        assert stored.acked == 1
        assert len(await MessageRepository.get_all(limit=10)) == 1

        other = await ChannelRepository.get_by_key(CAT_KEY)
        other.key = "F" * 32
        with pytest.raises(HTTPException) as err:
            await send_channel_message_to_channel(
                channel=other,
                channel_key_upper=other.key,
                key_bytes=bytes.fromhex(other.key),
                text="hola",
                radio_manager=radio_manager,
                broadcast_fn=lambda *a, **k: None,
                error_broadcast_fn=lambda *a, **k: None,
                now_fn=lambda: 1_800_000_001,
                temp_radio_slot=0,
            )
        assert err.value.status_code == 422
    assert all(set(m) <= {1, 3, 4} for m in s.node.sent)


async def test_delivery_failures_are_reported(test_db):
    async with _Setup() as s:
        with patch("app.meshtacore.setup.broadcast_error"):
            failures = []
            s.radio.on_delivery_failed = failures.append
            await s.radio.commands.send_msg({"public_key": synthetic_key(MT_NUM)}, "x")
            s.node.on_frame(routing(MY_NUM, pb.get_int(s.node.sent_packets()[-1], 6), error=5))
        assert failures and "error 5" in failures[0]


async def test_console_collects_paged_replies():
    radio, node = await connected_radio()
    node.replies = [
        text(MY_NUM, MY_NUM, "P1: MESHTACORE firewall"),
        text(MY_NUM, MY_NUM, "P2: rest"),
    ]
    with (
        patch("app.meshtacore.radio._QUIET_PAGED", 0.05),
        patch("app.meshtacore.radio._QUIET_SINGLE", 0.05),
    ):
        reply = await radio.run_console_command("CONFIG")
        assert reply == "P1: MESHTACORE firewall\nP2: rest"
        assert (
            pb.get_bytes(pb.decode(pb.get_bytes(node.sent_packets()[-1], 4)), 2) == b"/mtcl CONFIG"
        )
        with pytest.raises(ConnectionError):
            await radio.run_console_command("/mcl")
    await radio.disconnect()


async def test_texts_queued_on_the_node_survive_connecting(test_db):
    async with _Setup(text(MT_NUM, codec.BROADCAST, "one"), text(MT_NUM, MY_NUM, "two")) as setup:
        await _settle()
        stored = {m.text for m in await MessageRepository.get_all()}
        assert stored == {"Pep: one", "two"}
        assert setup.radio._held is None


@pytest.mark.parametrize("how", ["command", "reboot"])
async def test_meshcore_texts_return_when_the_raw_tunnel_goes_off(test_db, how):
    async with _Setup() as setup:
        setup.radio.raw_seen_at = time.monotonic()
        if how == "command":
            setup.node.replies = [text(MY_NUM, MY_NUM, "Me MESHTACORE: RAW off")]
            await setup.radio.run_console_command("FEATURES RAW OFF")
        else:
            setup.node.on_frame(pb.uint(8, 1))
        setup.node.on_frame(text(MC_NUM, codec.BROADCAST, "hi", channel_index=1))
        await _settle()
        assert len(await MessageRepository.get_all(conversation_key=CAT_KEY)) == 1


async def test_a_link_that_fails_halfway_is_closed():
    class HalfOpen(FakeNode):
        async def connect(self) -> None:
            await super().connect()
            raise OSError("notifications refused")

    node = HalfOpen()
    with pytest.raises(OSError):
        await MeshtacoreRadio(node).connect(timeout=1)
    assert not node.is_connected


async def test_meshcore_texts_return_when_another_client_turns_the_tunnel_off(test_db):
    async with _Setup() as setup:
        setup.radio.raw_seen_at = time.monotonic() - RAW_RECENT_SECONDS - 1
        setup.node.on_frame(text(MC_NUM, codec.BROADCAST, "hi", channel_index=1))
        await _settle()
        assert len(await MessageRepository.get_all(conversation_key=CAT_KEY)) == 1
