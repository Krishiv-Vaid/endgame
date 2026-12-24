"""endgame's network file format and an exact integer re-implementation of the
engine's inference in NumPy. Needs only NumPy.

Layout (little endian), see src/nnue/network.h:
    "EGNNUE02" | hidden u32 | mirror u32 | king_buckets u32 | output_buckets u32
    | bucket_of u8[64] | fnv1a64(payload) u64 | payload
"""
from __future__ import annotations

import os
import struct
from dataclasses import dataclass, field

import numpy as np

QA, QB, SCALE = 255, 64, 400
PIECE_INPUTS = 768
MAX_OUT_WEIGHT = 128
MAX_HIDDEN, HIDDEN_STEP = 1024, 32
PIECES = "PNBRQKpnbrqk"


@dataclass(frozen=True)
class Arch:
    hidden: int = 256
    mirror: bool = False
    king_buckets: int = 1
    output_buckets: int = 1
    bucket_of: tuple[int, ...] = field(default=(0,) * 64)

    def __post_init__(self):
        # The engine's limits (src/nnue/arch.h): fail before training, not after.
        if not 0 < self.hidden <= MAX_HIDDEN or self.hidden % HIDDEN_STEP:
            raise ValueError(f"hidden size {self.hidden}: must be a multiple of {HIDDEN_STEP} up to {MAX_HIDDEN}")

    @property
    def inputs(self) -> int:
        return self.king_buckets * PIECE_INPUTS

    def describe(self) -> str:
        return (f"({self.king_buckets}x768{'hm' if self.mirror else ''} -> {self.hidden})x2 -> "
                f"{self.output_buckets}, SCReLU")


# King-square to bucket maps, given for files a-d (the mirrored half), rank 1
# at the top. Files e-h repeat them reflected.
KING_LAYOUTS = {
    1: [[0, 0, 0, 0]] * 8,
    4: [[0, 0, 1, 1]] + [[2, 2, 2, 2]] + [[3, 3, 3, 3]] * 6,
    8: [[0, 1, 2, 3]] + [[4, 4, 5, 5]] + [[6, 6, 6, 6]] * 2 + [[7, 7, 7, 7]] * 4,
}


def king_layout(buckets: int) -> tuple[int, ...]:
    if buckets not in KING_LAYOUTS:
        raise ValueError(f"no king-bucket layout for {buckets}; choose from {sorted(KING_LAYOUTS)}")
    return tuple(b for rank in KING_LAYOUTS[buckets] for b in rank + rank[::-1])


def fnv1a64(data: bytes) -> int:
    h = 0xCBF29CE484222325
    for b in data:
        h = ((h ^ b) * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return h


@dataclass
class Net:
    arch: Arch
    ft: np.ndarray        # int16 [inputs, hidden]
    ft_bias: np.ndarray   # int16 [hidden]
    out: np.ndarray       # int16 [output_buckets, 2 * hidden]
    out_bias: np.ndarray  # int32 [output_buckets]

    def check_ranges(self) -> None:
        """The same limits the engine enforces when loading."""
        if np.abs(self.out.astype(int)).max() > MAX_OUT_WEIGHT:
            raise ValueError("output weight out of range")
        if 32 * int(np.abs(self.ft.astype(int)).max()) + int(np.abs(self.ft_bias.astype(int)).max()) > 32767:
            raise ValueError("feature weights could overflow the accumulator")


def save(net: Net, path: str) -> int:
    """Writes the file atomically and returns its payload hash."""
    net.check_ranges()
    a = net.arch
    payload = (net.ft.astype("<i2").tobytes() + net.ft_bias.astype("<i2").tobytes()
               + net.out.astype("<i2").tobytes() + net.out_bias.astype("<i4").tobytes())
    h = fnv1a64(payload)
    header = b"EGNNUE02" + struct.pack("<4I", a.hidden, a.mirror, a.king_buckets, a.output_buckets)
    header += bytes(a.bucket_of) + struct.pack("<Q", h)
    with open(path + ".tmp", "wb") as f:
        f.write(header + payload)
    os.replace(path + ".tmp", path)
    return h


def load(path: str) -> Net:
    with open(path, "rb") as f:
        b = f.read()
    if b[:8] == b"EGNNUE02":
        hidden, mirror, kb, ob = struct.unpack("<4I", b[8:24])
        arch, at = Arch(hidden, bool(mirror), kb, ob, tuple(b[24:88])), 96
    elif b[:8] == b"EGNNUE01":
        arch, at = Arch(hidden=struct.unpack("<I", b[12:16])[0]), 24
    else:
        raise ValueError(f"{path}: not an endgame network")
    if fnv1a64(b[at:]) != struct.unpack("<Q", b[at - 8:at])[0]:
        raise ValueError(f"{path}: hash mismatch")
    parts = []
    for dtype, shape in (("<i2", (arch.inputs, arch.hidden)), ("<i2", (arch.hidden,)),
                         ("<i2", (arch.output_buckets, 2 * arch.hidden)), ("<i4", (arch.output_buckets,))):
        n = int(np.prod(shape))
        parts.append(np.frombuffer(b, dtype, n, at).reshape(shape))
        at += n * int(dtype[-1])
    if at != len(b):
        raise ValueError(f"{path}: wrong file size")
    return Net(arch, *parts)


def _trunc_div(a: int, b: int) -> int:  # C++ integer division
    return a // b if a >= 0 else -(-a // b)


def evaluate_fen(net: Net, fen: str) -> int:
    """Centipawns for the side to move, exactly as the engine computes them."""
    a = net.arch
    board, stm = fen.split()[:2]
    squares: list[tuple[int, int]] = []
    r, f = 7, 0
    for ch in board:
        if ch == "/":
            r, f = r - 1, 0
        elif ch.isdigit():
            f += int(ch)
        else:
            squares.append((PIECES.index(ch), r * 8 + f))
            f += 1
    total = 0
    bucket = (len(squares) - 1) * a.output_buckets // 32
    for half, us_black in enumerate((stm == "b", stm == "w")):
        flip = 56 if us_black else 0
        ksq = next(s for p, s in squares if p == (11 if us_black else 5)) ^ flip
        if a.mirror and ksq & 7 >= 4:
            flip, ksq = flip ^ 7, ksq ^ 7
        acc = net.ft_bias.astype(np.int64).copy()
        for p, s in squares:
            relative = int((p >= 6) != us_black)
            acc += net.ft[(a.bucket_of[ksq] * 12 + relative * 6 + p % 6) * 64 + (s ^ flip)]
        c = np.clip(acc, 0, QA)
        total += int(np.sum(c * c * net.out[bucket, half * a.hidden:(half + 1) * a.hidden]))
    v = _trunc_div(total, QA) + int(net.out_bias[bucket])
    return _trunc_div(v * SCALE, QA * QB)
