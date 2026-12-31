"""Switch the server to a browser's radio, and back when the browser goes.

The choice is never saved: a browser's radio is only there while its tab is.
"""

import asyncio
import contextlib
import logging
from typing import Any

from app.browser_link import BrowserLink, BrowserProtocol, current_link, set_current_link
from app.connection import ConnectionConfig, load_saved_connection
from app.services.radio_runtime import radio_runtime as radio_manager
from app.websocket import broadcast_health

logger = logging.getLogger(__name__)

# How long a browser that dropped is waited for before returning to the
# server's own radio.
GRACE_SECONDS = 120.0
# The WebSocket close code that tells a browser to let go of its radio.
RELEASED_CODE = 4000

# Held while the radio connection is being changed, by anyone.
switch_lock = asyncio.Lock()

_return_timer: asyncio.TimerHandle | None = None
# The session whose radio was taken last, and those that may not come back: a
# browser retries on its own and must not undo a choice made meanwhile.
_holder: str | None = None
_revoked: set[str] = set()
_tasks: set[asyncio.Task] = set()


def _spawn(coroutine) -> None:
    task = asyncio.create_task(coroutine)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _cancel_return() -> None:
    global _return_timer
    if _return_timer is not None:
        _return_timer.cancel()
        _return_timer = None


def _revoke_holder() -> None:
    if _holder is not None:
        _revoked.add(_holder)


async def _drop_link(reason: str) -> None:
    _cancel_return()
    link = current_link()
    if link is None:
        return
    set_current_link(None)
    link.mark_lost()
    # The browser may already be gone.
    with contextlib.suppress(Exception):
        await link.websocket.close(code=RELEASED_CODE, reason=reason)


async def release(reason: str) -> None:
    """Let go of the browser's radio for good, telling the browser if it is there."""
    _revoke_holder()
    await _drop_link(reason)


def may_attach(session: str) -> bool:
    return session not in _revoked


async def attach(websocket: Any, protocol: BrowserProtocol, name: str, session: str) -> BrowserLink:
    """Take a browser's radio as the one to use; ``connect`` then dials it."""
    global _holder
    if session != _holder:
        _revoke_holder()
        _holder = session
    await _drop_link("Another browser took over the radio")
    link = BrowserLink(websocket, protocol, name)
    set_current_link(link)
    # An attempt on the previous radio may still be waiting.
    radio_manager.abort_connect()
    return link


async def stop(session: str) -> None:
    """A browser's user is done with the radio: return to the server's at once."""
    _revoked.add(session)
    if session != _holder:
        return  # Someone else's radio is in use by now.
    radio_manager.abort_connect()
    await _drop_link("Stopped")
    await return_to_server_radio()


async def connect(link: BrowserLink) -> None:
    """Connect to the radio behind ``link`` and tell its browser how it went."""
    async with switch_lock:
        if current_link() is not link:
            return
        logger.info("Using the radio of a browser (%s)", link.protocol)
        await radio_manager.set_connection_override(
            ConnectionConfig(type="browser", protocol=link.protocol)
        )
        radio_manager.resume_connection()
        broadcast_health(False, None)

        error = None
        try:
            connected = (radio_manager.is_connected and radio_manager.is_setup_complete) or (
                await radio_manager.reconnect_and_prepare(broadcast_on_success=True)
            )
            if not connected:
                error = radio_manager.last_connect_error or "Could not connect to the radio."
        except Exception as exc:
            logger.exception("Post-connect setup failed on a browser's radio")
            connected = False
            error = f"Radio connected but setup failed: {exc}"

        if not connected:
            broadcast_health(radio_manager.is_connected, radio_manager.connection_info)
        with contextlib.suppress(Exception):
            await link.send_status(connected, error)


def start_connect(link: BrowserLink) -> None:
    """Run ``connect`` aside: it needs the frames the caller has yet to read."""
    _spawn(connect(link))


def detach(link: BrowserLink) -> None:
    """A browser is gone: wait for it before returning to the server's radio."""
    global _return_timer
    link.mark_lost()
    if current_link() is not link:
        return
    set_current_link(None)
    _cancel_return()
    logger.info("The browser's radio dropped; waiting %.0f s for it", GRACE_SECONDS)
    _return_timer = asyncio.get_running_loop().call_later(
        GRACE_SECONDS, lambda: _spawn(return_to_server_radio())
    )


async def return_to_server_radio() -> None:
    """Go back to the saved or configured radio, unless a browser is back."""
    async with switch_lock:
        override = radio_manager.connection_override
        if current_link() is not None or override is None or override.type != "browser":
            return
        logger.info("Returning to the server's radio connection")
        _revoke_holder()
        await radio_manager.set_connection_override(await load_saved_connection())
        broadcast_health(False, None)
