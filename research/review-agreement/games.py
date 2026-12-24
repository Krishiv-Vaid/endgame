"""Picks the 100 games (see README.md) and writes games.json.

    pip install pyarrow fsspec aiohttp requests chess
    python3 research/review-agreement/games.py
"""

import datetime
import io
import json
import random
import re
from pathlib import Path

REVISION = "de4e636eddf568a9394cc01fb0b9e1da04a6babf"
FILES = 62  # parquet files of September 2025
URL = "https://huggingface.co/datasets/Lichess/standard-chess-games/resolve/{}/data/year=2025/month=09/train-{:05d}-of-{:05d}.parquet"
SEED = 20261224
PER_GROUP = 25
GROUPS = ["<1200", "1200-1599", "1600-1999", "2000+"]


def group(row):
    mean = (row["WhiteElo"] + row["BlackElo"]) / 2
    return GROUPS[0 if mean < 1200 else 1 if mean < 1600 else 2 if mean < 2000 else 3]


def suitable(row):
    """Every condition in README.md except the number of moves."""
    clock = re.fullmatch(r"(\d+)\+(\d+)", row["TimeControl"] or "")
    return bool(
        clock
        and int(clock[1]) + 40 * int(clock[2]) >= 180  # Lichess: blitz and slower
        and row["WhiteElo"]
        and row["BlackElo"]
        and "BOT" not in (row["WhiteTitle"], row["BlackTitle"])
        and row["Termination"] in ("Normal", "Time forfeit")
        and row["Result"] in ("1-0", "0-1", "1/2-1/2")
    )


def moves(movetext):
    import chess.pgn

    game = chess.pgn.read_game(io.StringIO(movetext))
    return [] if game.errors else [m.uci() for m in game.mainline_moves()]


def pick(rows, chosen, players):
    """Adds suitable rows to `chosen` until every group is full."""
    for row in rows:
        full = chosen[group(row)] if row["WhiteElo"] and row["BlackElo"] else None
        if full is None or len(full) == PER_GROUP or not suitable(row):
            continue
        if {row["White"], row["Black"]} & players:
            continue
        line = moves(row["movetext"])
        if len(line) < 20:
            continue
        players |= {row["White"], row["Black"]}
        full.append(
            {
                "url": row["Site"],
                "group": group(row),
                "white": row["WhiteElo"],
                "black": row["BlackElo"],
                "clock": row["TimeControl"],
                "result": row["Result"],
                "moves": " ".join(line),
            }
        )


def main():
    import fsspec
    import pyarrow.parquet as pq

    rng = random.Random(SEED)
    chosen, players = {g: [] for g in GROUPS}, set()
    while any(len(c) < PER_GROUP for c in chosen.values()):
        # A block of 1,000 consecutive games from a random place; at most 2 per
        # group come from each, so the games are spread over the month.
        with fsspec.open(URL.format(REVISION, rng.randrange(FILES), FILES)) as f:
            table = pq.ParquetFile(f)
            rows = table.read_row_group(rng.randrange(table.num_row_groups)).to_pylist()
        rng.shuffle(rows)
        block = {g: [] for g in GROUPS}
        pick(rows, block, set(players))
        for name, games in block.items():
            for game in games[: min(2, PER_GROUP - len(chosen[name]))]:
                chosen[name].append(game)
                row = next(r for r in rows if r["Site"] == game["url"])
                players |= {row["White"], row["Black"]}
        print({g: len(c) for g, c in chosen.items()}, flush=True)
    games = [g for name in GROUPS for g in chosen[name]]
    out = {
        "source": "Lichess database, September 2025, CC0, https://database.lichess.org",
        "revision": REVISION,
        "seed": SEED,
        "made": datetime.date.today().isoformat(),
        "games": games,
    }
    Path(__file__).with_name("games.json").write_text(json.dumps(out, indent=1) + "\n")


if __name__ == "__main__":
    main()
