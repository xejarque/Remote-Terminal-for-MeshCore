"""Run CLI commands on a companion (``CMD_RUN_CLI_COMMAND``, protocol v14+).

The MeshCore library predates this pair of frames, so the reply is taken from
the raw frame stream, the same way post-connect setup reads device info.
"""

import asyncio
import itertools
import re

CMD_RUN_CLI_COMMAND = 0x42
PACKET_CLI_REPLY = 0x1D
PACKET_ERROR = 0x01

#: A companion frame holds 175 bytes of command line, three of them the tag.
MAX_COMMAND_BYTES = 172

_TAGGED = re.compile(r"^(\d\d)\|(.*)$", re.DOTALL)
_tags = itertools.count()


class CliUnavailableError(RuntimeError):
    """The radio refused or never answered the command."""


async def run_companion_cli(mc, command: str, timeout: float = 10.0) -> str:
    """Send one command and return its reply. The caller holds the radio lock."""
    encoded = command.encode("utf-8")
    if len(encoded) > MAX_COMMAND_BYTES:
        raise ValueError(f"Command is longer than {MAX_COMMAND_BYTES} bytes")

    tag = f"{next(_tags) % 100:02d}"
    reply: asyncio.Future[str] = asyncio.get_running_loop().create_future()
    reader = mc._reader
    original_handle_rx = reader.handle_rx

    async def capture(data: bytearray) -> None:
        if len(data) > 0 and data[0] == PACKET_CLI_REPLY:
            text = bytes(data[1:]).rstrip(b"\0").decode("utf-8", "replace")
            tagged = _TAGGED.match(text)
            # A reply with another tag belongs to a command that timed out.
            if not reply.done() and (tagged is None or tagged.group(1) == tag):
                reply.set_result(tagged.group(2) if tagged else text)
            return
        if len(data) > 0 and data[0] == PACKET_ERROR and not reply.done():
            reply.set_exception(CliUnavailableError("The radio does not accept CLI commands"))
        await original_handle_rx(data)

    reader.handle_rx = capture
    try:
        frame = bytes([CMD_RUN_CLI_COMMAND]) + f"{tag}|".encode() + encoded
        await mc.commands.send(frame)
        return await asyncio.wait_for(reply, timeout)
    except TimeoutError:
        raise CliUnavailableError("No reply from the radio") from None
    finally:
        reader.handle_rx = original_handle_rx
