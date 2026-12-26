"""Just enough of the protobuf wire format."""

import struct

VARINT, FIXED64, BYTES, FIXED32 = 0, 1, 2, 5

Fields = dict[int, list]


class DecodeError(ValueError):
    """The buffer is not a well formed protobuf message."""


def varint(value: int) -> bytes:
    value &= (1 << 64) - 1
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        out.append(byte | (0x80 if value else 0))
        if not value:
            return bytes(out)


def uint(field: int, value: int) -> bytes:
    return varint(field << 3 | VARINT) + varint(value)


def fixed32(field: int, value: int) -> bytes:
    return varint(field << 3 | FIXED32) + struct.pack("<I", value & 0xFFFFFFFF)


def blob(field: int, value: bytes) -> bytes:
    return varint(field << 3 | BYTES) + varint(len(value)) + value


def decode(data: bytes) -> Fields:
    """Map each field number to its raw values: ints, or bytes for length-delimited."""
    fields: Fields = {}
    pos = 0

    def read_varint() -> int:
        nonlocal pos
        value = shift = 0
        while True:
            if pos >= len(data) or shift > 63:
                raise DecodeError("Truncated varint")
            byte = data[pos]
            pos += 1
            value |= (byte & 0x7F) << shift
            shift += 7
            if not byte & 0x80:
                return value

    def take(length: int) -> bytes:
        nonlocal pos
        if pos + length > len(data):
            raise DecodeError("Truncated field")
        chunk = data[pos : pos + length]
        pos += length
        return chunk

    while pos < len(data):
        key = read_varint()
        number, wire = key >> 3, key & 7
        value: int | bytes
        if wire == VARINT:
            value = read_varint()
        elif wire == BYTES:
            value = take(read_varint())
        elif wire == FIXED32:
            value = struct.unpack("<I", take(4))[0]
        elif wire == FIXED64:
            value = struct.unpack("<Q", take(8))[0]
        else:
            raise DecodeError(f"Unsupported wire type {wire}")
        fields.setdefault(number, []).append(value)
    return fields


def get_int(fields: Fields, number: int, default: int = 0) -> int:
    values = fields.get(number)
    return values[-1] if values and isinstance(values[-1], int) else default


def get_bytes(fields: Fields, number: int) -> bytes:
    values = fields.get(number)
    return values[-1] if values and isinstance(values[-1], bytes) else b""


def get_str(fields: Fields, number: int) -> str:
    return get_bytes(fields, number).decode("utf-8", "replace")


def get_float(fields: Fields, number: int) -> float:
    return struct.unpack("<f", struct.pack("<I", get_int(fields, number) & 0xFFFFFFFF))[0]


def signed(value: int, bits: int = 32) -> int:
    """Read an int32/sfixed32 value back as signed."""
    value &= (1 << bits) - 1
    return value - (1 << bits) if value >> (bits - 1) else value
