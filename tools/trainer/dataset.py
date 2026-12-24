"""Streaming access to EGDATA02 shards (src/packed.h) without loading them
into memory: files are memory-mapped and only sampled records are read."""
from __future__ import annotations

import os
import struct
from dataclasses import dataclass

import numpy as np

from netfile import Arch

RECORD = np.dtype([
    ("occ", "<u8"), ("pieces", "u1", 16), ("score", "<i2"), ("result", "u1"), ("stm", "u1"), ("ep", "u1"),
    ("castling", "u1"), ("rule50", "u1"), ("depth", "u1"), ("game", "<u4"), ("move", "<u2"), ("ply", "<u2"),
])
assert RECORD.itemsize == 40
HEADER = struct.Struct("<8sIIQQQQQQQQ40sQ")
assert HEADER.size == 128


@dataclass
class ShardInfo:
    path: str
    count: int
    checksum: int
    seed: int
    first_game: int
    games: int
    soft_nodes: int
    hard_nodes: int
    net_hash: int
    engine: str


def read_header(path: str) -> ShardInfo:
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        raw = f.read(HEADER.size)
    if len(raw) != HEADER.size or raw[:8] != b"EGDATA02":
        raise ValueError(f"{path}: not an EGDATA02 shard")
    _, rec, _, count, checksum, seed, first, games, soft, hard, net, engine, _ = HEADER.unpack(raw)
    if rec != RECORD.itemsize or size != HEADER.size + count * rec:
        raise ValueError(f"{path}: wrong size, truncated or corrupt")
    return ShardInfo(path, count, checksum, seed, first, games, soft, hard, net,
                     engine.split(b"\0")[0].decode("ascii", "replace"))


def mix64(z: np.ndarray) -> np.ndarray:
    with np.errstate(over="ignore"):
        z = z.astype(np.uint64) + np.uint64(0x9E3779B97F4A7C15)
        z = (z ^ (z >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
        z = (z ^ (z >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
        return z ^ (z >> np.uint64(31))


def position_keys(rec: np.ndarray) -> np.ndarray:
    """64-bit hash of what defines the position (not the clocks or labels)."""
    pieces = np.ascontiguousarray(rec["pieces"]).view("<u8").reshape(-1, 2)
    meta = rec["stm"].astype(np.uint64) | rec["ep"].astype(np.uint64) << np.uint64(8) \
        | rec["castling"].astype(np.uint64) << np.uint64(16)
    return mix64(mix64(mix64(mix64(rec["occ"]) ^ pieces[:, 0]) ^ pieces[:, 1]) ^ meta)


class Dataset:
    """Splits by game: every position of a game is on the same side, so the
    validation set never contains neighbours of training positions."""

    def __init__(self, paths: list[str], val_permille: int = 20):
        self.shards = [s for s in map(read_header, sorted(set(paths))) if s.count]
        if not self.shards:
            raise ValueError("no training positions found")
        ranges: dict[tuple, str] = {}
        for s in self.shards:
            key = (s.seed, s.first_game, s.engine, s.net_hash, s.soft_nodes)
            if key in ranges:
                raise ValueError(f"{s.path} and {ranges[key]} hold the same games")
            ranges[key] = s.path
        self.maps = [np.memmap(s.path, RECORD, "r", HEADER.size, (s.count,)) for s in self.shards]
        self.total = sum(s.count for s in self.shards)
        self.probs = np.array([s.count for s in self.shards], float) / self.total
        self.val_permille = val_permille

    def is_val(self, shard: int, games: np.ndarray) -> np.ndarray:
        salt = np.uint64(self.shards[shard].seed & 0xFFFFFFFF) << np.uint64(32)
        return mix64(games.astype(np.uint64) | salt) % np.uint64(1000) < np.uint64(self.val_permille)

    def batch(self, rng: np.random.Generator, n: int) -> np.ndarray:
        """n random training records (validation games are skipped)."""
        parts, have = [], 0
        while have < n:
            want = int((n - have) * 1000 / (1000 - self.val_permille) * 1.02) + 16
            for i, c in enumerate(rng.multinomial(want, self.probs)):
                if not c:
                    continue
                rec = self.maps[i][np.sort(rng.integers(0, self.shards[i].count, c))]
                rec = rec[~self.is_val(i, rec["game"])]
                parts.append(rec)
                have += len(rec)
        out = np.concatenate(parts)
        return out[rng.permutation(len(out))[:n]]  # shuffled before cutting: no bias against late shards

    def validation(self, limit: int, seed: int = 0, chunk: int = 1 << 20) -> tuple[np.ndarray, int]:
        """Validation records, minus any whose position also occurs in a
        training game (openings and transpositions leak otherwise)."""
        found = []
        for i, m in enumerate(self.maps):
            for at in range(0, len(m), chunk):
                games = np.asarray(m["game"][at:at + chunk])
                found.append(np.array(m[at:at + chunk][self.is_val(i, games)]))
        val = np.concatenate(found)
        if len(val) > limit:
            val = val[np.sort(np.random.default_rng(seed).choice(len(val), limit, replace=False))]
        keys = position_keys(val)
        _, first = np.unique(keys, return_index=True)
        val, keys = val[np.sort(first)], keys[np.sort(first)]
        leaked = np.zeros(len(val), bool)
        order = np.argsort(keys)
        ordered = keys[order]
        for i, m in enumerate(self.maps):
            for at in range(0, len(m), chunk):
                rec = np.array(m[at:at + chunk])
                k = position_keys(rec[~self.is_val(i, rec["game"])])
                pos = np.minimum(np.searchsorted(ordered, k), len(ordered) - 1)
                leaked[order[pos[ordered[pos] == k]]] = True
        return val[~leaked], int(leaked.sum())


def decode(rec: np.ndarray, arch: Arch) -> tuple[np.ndarray, ...]:
    """Records -> (own features, their features) as (N, 32) int64 padded with
    arch.inputs, output bucket, and score / result from the mover's view."""
    n = len(rec)
    occ = np.ascontiguousarray(rec["occ"]).view(np.uint8).reshape(n, 8)
    bits = np.unpackbits(occ, axis=1, bitorder="little")
    rows, sqs = np.nonzero(bits)
    count = bits.sum(axis=1, dtype=np.int64)
    slot = np.arange(len(rows)) - np.repeat(np.cumsum(count) - count, count)
    nib = np.empty((n, 32), np.uint8)
    nib[:, 0::2] = rec["pieces"] & 15
    nib[:, 1::2] = rec["pieces"] >> 4
    piece = nib[rows, slot].astype(np.int64)
    black_piece = piece >= 6
    kind = piece % 6
    layout = np.array(arch.bucket_of, np.int64)

    feats = []
    for us_black in (False, True):
        flip = np.full(n, 56 if us_black else 0, np.int64)
        king = np.empty(n, np.int64)
        is_king = piece == (11 if us_black else 5)
        king[rows[is_king]] = sqs[is_king]
        king ^= flip
        if arch.mirror:
            m = (king & 7) >= 4
            flip[m] ^= 7
            king[m] ^= 7
        f = np.full((n, 32), arch.inputs, np.int64)
        f[rows, slot] = (layout[king][rows] * 12 + (black_piece != us_black) * 6 + kind) * 64 + (sqs ^ flip[rows])
        feats.append(f)
    black = rec["stm"] == 1
    own = np.where(black[:, None], feats[1], feats[0])
    their = np.where(black[:, None], feats[0], feats[1])
    bucket = (count - 1) * arch.output_buckets // 32
    score = np.where(black, -1.0, 1.0) * rec["score"]
    result = rec["result"] / 2.0
    result = np.where(black, 1.0 - result, result)
    return own, their, bucket, score.astype(np.float32), result.astype(np.float32)
