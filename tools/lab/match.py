"""Matches and sequential tests, played by fastchess.

fastchess plays; this module decides. The score is recounted from the game
records, the test statistic is recomputed from them, and a run counts as
completed only if both programs agree and the games were sound.
"""
from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

from . import stats
from .common import ROOT, LabError, Run, keep_awake, now, rel, say, sha256, stream
from .engines import Player

FASTCHESS = ROOT / "tools" / "fastchess" / "fastchess"
BOOKS = ROOT / "tools" / "books"
DEFAULT_BOOK = "UHO_Lichess_4852_v1.epd"
# More forfeits than this and the result says more about the machine than the engines.
MAX_TIME_LOSS_RATE = 0.005
TAG = re.compile(r'^\[(\w+) "([^"]*)"\]', re.M)


def read_games(pgn: Path) -> list[dict]:
    """Tags of all finished games. A game replayed after a resume replaces the old one."""
    games = {}
    if pgn.exists():
        for text in pgn.read_text(errors="replace").split("[Event ")[1:]:
            t = dict(TAG.findall(text))
            if t.get("Result") in ("1-0", "0-1", "1/2-1/2"):
                games[t["Round"], t["White"], t["Black"]] = t
    return list(games.values())


def score(games: list[dict], dev: str) -> dict:
    """Wins/draws/losses, pentanomial and forfeits from `dev`'s point of view."""
    pairs, wdl, ends, by_dev = {}, [0, 0, 0], Counter(), Counter()
    for g in games:
        white = g["White"] == dev
        points = {"1-0": 2, "0-1": 0, "1/2-1/2": 1}[g["Result"]]
        points = points if white else 2 - points
        wdl[2 - points] += 1
        pairs.setdefault((g["Round"], g["Black"] if white else g["White"]), []).append(points)
        end = g.get("Termination", "")
        if end not in ("normal", "adjudication"):
            ends[end] += 1
            by_dev[end] += points == 0
    penta = [0] * 5
    for p in pairs.values():
        if len(p) == 2:
            penta[sum(p)] += 1
    return {"games": len(games), "wins": wdl[0], "draws": wdl[1], "losses": wdl[2], "pentanomial": penta,
            "abnormal_endings": dict(ends), "abnormal_losses_by_dev": {k: v for k, v in by_dev.items() if v}}


def soundness(s: dict) -> list[str]:
    """Reasons not to trust the result."""
    bad = []
    for end, n in s["abnormal_endings"].items():
        if end == "time forfeit":
            if n > MAX_TIME_LOSS_RATE * s["games"]:
                bad.append(f"{n} of {s['games']} games lost on time")
        else:
            bad.append(f"{n} games ended by '{end or 'unknown'}'")
    return bad


def estimate_seconds(tc: str, games: int, concurrency: int) -> float | None:
    """Upper-ish guess: 75 moves a side, most of the clock used."""
    m = re.fullmatch(r"(?:\d+/)?([\d.]+)(?:\+([\d.]+))?", tc)
    return games * 2 * (0.85 * float(m[1]) + 75 * float(m[2] or 0)) / concurrency if m else None


def play(run: Run, players: list[Player], *, tc: str | None, nodes: int | None, rounds: int, concurrency: int,
         hash_mb: int, threads: int, book: Path, seed: int, sprt: dict | None, max_seconds: float = 0) -> dict:
    """Plays or continues a match. The first player is the one being judged."""
    if not FASTCHESS.exists():
        raise LabError("fastchess is missing: run `python3 tools/endgame.py setup`")
    if not book.exists():
        raise LabError(f"opening book {rel(book)} is missing: run `python3 tools/endgame.py setup`")
    state, pgn, log = run.dir / "fastchess.json", run.dir / "games.pgn", run.dir / "output.log"
    if state.exists():
        cmd = [FASTCHESS, "-config", f"file={rel(state)}", f"outname={rel(state)}"]
        say(f"continuing after {len(read_games(pgn))} games")
    else:
        pgn.unlink(missing_ok=True)  # games of a session that died before its first save
        fmt = "epd" if book.suffix == ".epd" else "pgn"
        cmd = [FASTCHESS, *(a for p in players for a in p.fastchess()),
               "-each", *([f"tc={tc}"] if tc else ["tc=inf", f"nodes={nodes}"]), f"option.Hash={hash_mb}",
               f"option.Threads={threads}",
               "-openings", f"file={rel(book)}", f"format={fmt}", "order=random", "-srand", str(seed),
               "-rounds", str(rounds), "-games", "2", "-repeat", "-recover", "-concurrency", str(concurrency),
               *(["-tournament", "gauntlet", "-seeds", "1"] if len(players) > 2 else []),
               "-pgnout", f"file={rel(pgn)}", "append=true", "-log", f"file={rel(run.dir / 'warnings.log')}",
               "level=warn", "append=true", "-config", f"outname={rel(state)}", "-autosaveinterval", "10",
               "-ratinginterval", "10"]
        if sprt:
            cmd += ["-sprt", *(f"{k}={sprt[k]}" for k in ("elo0", "elo1", "alpha", "beta")), "model=normalized"]
    import time
    end = time.time() + max_seconds if max_seconds else None
    show = re.compile(r"^(Elo|LLR|Games|Ptnml|SPRT|Warning|Fatal|Error)|loses on time|disconnect|stall|illegal", re.I)
    with keep_awake():
        code = stream(cmd, log=log, echo=False, watch=lambda l: say(l.rstrip()) if show.search(l) else None,
                      stop=(lambda: time.time() > end) if end else None)

    s = score(read_games(pgn), players[0].name)
    text = log.read_text(errors="replace")
    result = {**s, "statistics": stats.summary(s["pentanomial"]), "warnings": soundness(s)}
    planned = 2 * rounds * (len(players) - 1)
    if sprt:
        value = stats.llr(s["pentanomial"], sprt["elo0"], sprt["elo1"])
        low, high = stats.bounds(sprt["alpha"], sprt["beta"])
        ours = "H1" if value >= high else "H0" if value <= low else None
        said = re.findall(r"SPRT .*(H[01]) was accepted", text)
        theirs = said[-1] if said else None
        result["sprt"] = {**sprt, "model": "normalized", "llr": round(value, 3), "bounds": [round(low, 3), round(high, 3)],
                          "accepted": ours, "fastchess_accepted": theirs}
        # Another pair may finish between fastchess's decision and its exit.
        if theirs and theirs != ours and abs(value) < 0.9 * high:
            raise LabError(f"fastchess accepted {theirs} but the games give LLR {value:.2f}: investigate {rel(run.dir)}")
        result["verdict"] = {"H1": "passed", "H0": "failed", None: "inconclusive"}[theirs]
        complete = bool(theirs) or s["games"] >= planned
    else:
        result["verdict"] = "played"
        complete = s["games"] >= planned
    if result["warnings"]:
        result["verdict"] = "unreliable"
    if not complete:
        if code not in (0, 130):
            raise LabError(f"fastchess stopped with exit code {code} after {s['games']} games; see {rel(log)}")
        write_partial(run, result)
        run.info["status"] = "interrupted"
        say(f"stopped after {s['games']} games; the same command continues")
        return {**result, "complete": False}
    return {**result, "complete": True, "finished": now()}


def write_partial(run: Run, result: dict) -> None:
    from .common import write_json
    write_json(run.dir / "partial.json", result)


def describe(r: dict) -> str:
    st = r["statistics"]
    fmt = lambda k: "inf" if st.get(k) is None else f"{st[k]:+.1f}"
    line = (f"{r['verdict'].upper()}: {r['games']} games, +{r['wins']} ={r['draws']} -{r['losses']}, "
            f"pentanomial {r['pentanomial']}, Elo {fmt('elo')} [{fmt('elo_low')}, {fmt('elo_high')}]")
    if "sprt" in r:
        q = r["sprt"]
        line += f", LLR {q['llr']} in {q['bounds']} for nElo [{q['elo0']}, {q['elo1']}]"
    if r["abnormal_endings"]:
        line += f", endings {r['abnormal_endings']}"
    return line + "".join(f"\n  not trustworthy: {w}" for w in r["warnings"])


def book_path(name: str) -> Path:
    p = Path(name)
    return p.resolve() if p.exists() else BOOKS / name


def settings_of(players: list[Player], book: Path, **kw) -> dict:
    ids = {p.name: p.identity() for p in players}
    plain = [{k: v for k, v in i.items() if k in ("binary_sha256", "net_sha256", "options")} for i in ids.values()]
    if len(players) == 2 and plain[0] == plain[1]:
        raise LabError("both sides are the same engine with the same network and options")
    return {"players": ids, "book": book.name, "book_sha256": sha256(book) if book.exists() else None, **kw}
