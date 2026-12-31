"""A radio held by a web browser, relayed to the server over a WebSocket."""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from meshcore import EventType

from app import browser_link
from app.browser_link import BrowserLink, BrowserTransport
from app.connection import ConnectionConfig, load_saved_connection, save_connection
from app.radio import radio_manager
from app.routers import connection as connection_router
from app.services import browser_radio

PUBLIC_KEY = bytes(range(32))
SENDER_KEY = bytes(range(100, 132))
# The longest message MeshCore delivers, in UTF-8 bytes, ending in a two-byte letter.
MAX_TEXT = "a" * 154 + "ñ"
SELF_INFO = (
    bytes([5, 1, 22, 22])
    + PUBLIC_KEY
    + bytes(8)
    + bytes(4)
    + (869_525).to_bytes(4, "little")
    + (250_000).to_bytes(4, "little")
    + bytes([11, 5])
    + b"Portable"
)


class FakeRadioSocket:
    """The browser's end: a MeshCore companion that answers what it is sent."""

    def __init__(self, silent: bool = False) -> None:
        self.link: BrowserLink | None = None
        self.sent: list[bytes] = []
        self.statuses: list[dict] = []
        self.closed: int | None = None
        self.silent = silent
        self.inbox: list[bytes] = []

    async def send_bytes(self, data: bytes) -> None:
        self.sent.append(data)
        if self.silent:
            return
        reply = {
            1: SELF_INFO,
            2: bytes([6, 0]) + bytes(4) + (1000).to_bytes(4, "little"),
            3: bytes([0]),
            10: self.inbox.pop(0) if self.inbox else bytes([10]),
        }.get(data[0])
        if reply is not None and self.link is not None:
            asyncio.get_running_loop().call_soon(self.link.feed, reply)

    async def send_json(self, data: dict) -> None:
        self.statuses.append(data)

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed = code


@pytest.fixture(autouse=True)
def clean_state(monkeypatch):
    """Leave the process-global radio manager and browser link as they were."""
    monkeypatch.setattr(radio_manager, "connection_override", None)
    monkeypatch.setattr(radio_manager, "_connection_desired", True)
    monkeypatch.setattr(radio_manager, "_reconnect_lock", None)
    monkeypatch.setattr(radio_manager, "_operation_lock", None)
    monkeypatch.setattr(radio_manager, "_meshcore", None)
    monkeypatch.setattr(radio_manager, "_connection_info", None)
    monkeypatch.setattr(radio_manager, "last_connect_error", None)
    monkeypatch.setattr(browser_radio, "switch_lock", asyncio.Lock())
    yield
    browser_radio._cancel_return()
    browser_radio._holder = None
    browser_radio._revoked.clear()
    browser_link.set_current_link(None)


async def attach(
    socket: FakeRadioSocket, protocol="meshcore", session: str = "first"
) -> BrowserLink:
    link = await browser_radio.attach(socket, protocol, "Portable", session)
    socket.link = link
    return link


async def use_browser(socket: FakeRadioSocket, session: str = "first") -> BrowserLink:
    link = await attach(socket, session=session)
    radio_manager.connection_override = ConnectionConfig(type="browser", protocol="meshcore")
    await radio_manager.connect()
    return link


class TestMeshCoreOverTheBrowser:
    @pytest.mark.asyncio
    async def test_connects_and_reads_the_radio(self):
        await use_browser(FakeRadioSocket())

        assert radio_manager.is_connected
        assert radio_manager.connection_info == "Browser Bluetooth: Portable"
        assert radio_manager.meshcore.self_info["name"] == "Portable"
        await radio_manager.disconnect()

    @pytest.mark.asyncio
    async def test_a_full_length_message_reaches_the_radio_whole(self):
        socket = FakeRadioSocket()
        await use_browser(socket)

        result = await radio_manager.meshcore.commands.send_msg(SENDER_KEY.hex(), MAX_TEXT)

        assert result.type == EventType.MSG_SENT
        assert len(MAX_TEXT.encode()) == 156
        assert socket.sent[-1].endswith(MAX_TEXT.encode())
        await radio_manager.disconnect()

    @pytest.mark.asyncio
    async def test_a_full_length_message_from_the_radio_arrives_whole(self):
        socket = FakeRadioSocket()
        await use_browser(socket)
        socket.inbox.append(
            bytes([16, 20, 0, 0])
            + SENDER_KEY[:6]
            + bytes([255, 0])
            + (1_800_000_000).to_bytes(4, "little")
            + MAX_TEXT.encode()
        )

        event = await radio_manager.meshcore.commands.get_msg()

        assert event.payload["text"] == MAX_TEXT
        await radio_manager.disconnect()

    @pytest.mark.asyncio
    async def test_a_dropped_browser_is_a_disconnected_radio(self):
        link = await use_browser(FakeRadioSocket())

        browser_radio.detach(link)
        await asyncio.sleep(0.05)

        assert not radio_manager.is_connected
        await radio_manager.disconnect()

    @pytest.mark.asyncio
    async def test_a_silent_radio_is_not_taken_as_connected(self):
        socket = FakeRadioSocket(silent=True)
        await attach(socket)
        radio_manager.connection_override = ConnectionConfig(type="browser")

        with pytest.raises(RuntimeError, match="did not answer"):
            await radio_manager.connect()

        assert radio_manager.meshcore is None

    @pytest.mark.asyncio
    async def test_nothing_is_dialled_while_the_browser_is_away(self):
        radio_manager.connection_override = ConnectionConfig(type="browser")

        with patch.object(radio_manager, "_broadcast_reconnect_error_if_needed") as error:
            assert await radio_manager.reconnect() is False

        error.assert_not_called()
        assert "Waiting for the browser" in radio_manager.last_connect_error


class TestMeshtasticOverTheBrowser:
    @pytest.mark.asyncio
    async def test_the_largest_frame_is_relayed_both_ways(self):
        socket = FakeRadioSocket(silent=True)
        link = await attach(socket, "meshtastic")
        transport = BrowserTransport(link)
        received: list[bytes] = []
        await transport.connect()
        transport.on_frame = received.append
        frame = bytes(range(256)) * 2

        await transport.send(frame)
        link.feed(frame)

        assert socket.sent == [frame]
        assert received == [frame]

    @pytest.mark.asyncio
    async def test_is_disconnected_when_the_browser_goes(self):
        link = await attach(FakeRadioSocket(), "meshtastic")
        transport = BrowserTransport(link)
        await transport.connect()

        browser_radio.detach(link)

        assert not transport.is_connected
        with pytest.raises(ConnectionError):
            await transport.send(b"x")


class TestReturningToTheServer:
    @pytest.mark.asyncio
    async def test_the_server_radio_returns_after_the_wait(self, test_db, monkeypatch):
        monkeypatch.setattr(browser_radio, "GRACE_SECONDS", 0.05)
        saved = ConnectionConfig(type="tcp", tcp_host="10.0.0.9")
        await save_connection(saved)
        link = await use_browser(FakeRadioSocket())

        browser_radio.detach(link)
        await asyncio.sleep(0.01)
        assert radio_manager.connection_config.type == "browser"
        await asyncio.sleep(0.2)

        assert radio_manager.connection_override == saved

    @pytest.mark.asyncio
    async def test_a_browser_that_comes_back_in_time_keeps_its_radio(self, test_db, monkeypatch):
        monkeypatch.setattr(browser_radio, "GRACE_SECONDS", 0.05)
        link = await use_browser(FakeRadioSocket())

        browser_radio.detach(link)
        await use_browser(FakeRadioSocket())
        await asyncio.sleep(0.2)

        assert radio_manager.connection_config.type == "browser"
        assert radio_manager.is_connected
        await radio_manager.disconnect()

    @pytest.mark.asyncio
    async def test_stopping_returns_at_once(self, test_db):
        await use_browser(FakeRadioSocket())

        await browser_radio.stop("first")

        assert radio_manager.connection_override is None

    @pytest.mark.asyncio
    async def test_the_browser_choice_is_never_saved(self, test_db):
        with patch.object(
            browser_radio.radio_manager, "reconnect_and_prepare", AsyncMock(return_value=True)
        ):
            socket = FakeRadioSocket()
            await browser_radio.connect(await attach(socket))

        assert await load_saved_connection() is None
        assert socket.statuses == [{"type": "status", "connected": True, "error": None}]

    @pytest.mark.asyncio
    async def test_a_second_browser_releases_the_first(self):
        first, second = FakeRadioSocket(), FakeRadioSocket()
        old = await attach(first)

        new = await attach(second, session="second")
        browser_radio.detach(old)

        assert first.closed == browser_radio.RELEASED_CODE
        assert browser_link.current_link() is new

    @pytest.mark.asyncio
    async def test_choosing_another_radio_releases_the_browser(self, test_db):
        socket = FakeRadioSocket()
        await use_browser(socket)

        with patch.object(
            browser_radio.radio_manager, "reconnect_and_prepare", AsyncMock(return_value=True)
        ):
            await connection_router.set_connection(
                connection_router.ConnectionRequest(type="serial")
            )

        assert socket.closed == browser_radio.RELEASED_CODE
        assert browser_link.current_link() is None
        assert radio_manager.connection_config.type == "serial"


class TestComingBack:
    """A browser retries on its own, so what it may undo is limited."""

    @pytest.mark.asyncio
    async def test_the_same_session_keeps_its_right_to_the_radio(self):
        await attach(FakeRadioSocket())

        await attach(FakeRadioSocket())

        assert browser_radio.may_attach("first")

    @pytest.mark.asyncio
    async def test_not_after_another_radio_was_chosen_while_it_was_away(self, test_db):
        link = await use_browser(FakeRadioSocket())
        browser_radio.detach(link)

        with patch.object(
            browser_radio.radio_manager, "reconnect_and_prepare", AsyncMock(return_value=True)
        ):
            await connection_router.set_connection(
                connection_router.ConnectionRequest(type="serial")
            )

        assert not browser_radio.may_attach("first")

    @pytest.mark.asyncio
    async def test_not_after_another_browser_took_over(self):
        old = await attach(FakeRadioSocket())
        browser_radio.detach(old)

        await attach(FakeRadioSocket(), session="second")

        assert not browser_radio.may_attach("first")
        assert browser_radio.may_attach("second")

    @pytest.mark.asyncio
    async def test_not_after_the_server_gave_up_waiting(self, test_db, monkeypatch):
        monkeypatch.setattr(browser_radio, "GRACE_SECONDS", 0.01)
        link = await use_browser(FakeRadioSocket())

        browser_radio.detach(link)
        await asyncio.sleep(0.1)

        assert not browser_radio.may_attach("first")

    @pytest.mark.asyncio
    async def test_stopping_while_the_link_is_down_returns_at_once(self, test_db):
        link = await use_browser(FakeRadioSocket())
        browser_radio.detach(link)

        await browser_radio.stop("first")

        assert radio_manager.connection_override is None

    @pytest.mark.asyncio
    async def test_an_old_session_cannot_stop_the_radio_of_another(self):
        await attach(FakeRadioSocket())
        newer = await attach(FakeRadioSocket(), session="second")

        await browser_radio.stop("first")

        assert browser_link.current_link() is newer


class TestSocket:
    HELLO = {"type": "hello", "protocol": "meshcore", "name": "Portable", "session": "tab"}

    @pytest.fixture
    def client(self):
        app = FastAPI()
        app.include_router(connection_router.router, prefix="/api")
        with TestClient(app) as client:
            yield client

    def test_frames_cross_the_socket_whole(self, client):
        received: list[bytes] = []
        frame = bytes(range(256)) * 2

        async def echo(link):
            link.on_frame = lambda data: received.append(data)
            await link.send(frame)

        with patch.object(browser_radio, "connect", echo):
            with client.websocket_connect("/api/radio/connection/browser") as socket:
                socket.send_json(self.HELLO)
                assert socket.receive_bytes() == frame
                socket.send_bytes(frame)

        assert received == [frame]
        assert browser_link.current_link() is None

    @pytest.mark.parametrize(
        ("headers", "allowed"),
        [
            ({"origin": "http://testserver"}, True),
            ({"origin": "http://testserver:5173"}, True),
            ({"origin": "https://radio.lan", "x-forwarded-host": "radio.lan"}, True),
            ({"origin": "https://evil.example"}, False),
            ({"origin": "null"}, False),
        ],
    )
    def test_only_its_own_pages_may_bring_a_radio(self, client, headers, allowed):
        with patch.object(browser_radio, "connect", AsyncMock()) as connect:
            with client.websocket_connect(
                "/api/radio/connection/browser", headers=headers
            ) as socket:
                if allowed:
                    socket.send_json(self.HELLO)
                else:
                    assert socket.receive()["code"] == 4003

        assert connect.called is allowed

    def test_a_stopped_session_is_refused_when_it_returns(self, client):
        stopped = client.post("/api/radio/connection/browser/stop", json={"session": "tab"})

        with client.websocket_connect("/api/radio/connection/browser") as socket:
            socket.send_json(self.HELLO)
            assert socket.receive()["code"] == browser_radio.RELEASED_CODE

        assert stopped.status_code == 204

    def test_a_bad_hello_is_refused(self, client):
        with client.websocket_connect("/api/radio/connection/browser") as socket:
            socket.send_json({"type": "hello", "protocol": "telnet"})
            assert socket.receive()["code"] == 1002
