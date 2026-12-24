#!/usr/bin/env python3
"""Finds tactical puzzles in finished games.

    puzzles.py games.pgn --out puzzles.json [--engine PATH] [--nodes N] [--max N]

A puzzle starts after a mistake: before it the solver was not winning, now exactly one move wins. It goes on as long
as the solver's move stays unique, and every solver move is confirmed by a second, longer search. A position with two
good answers is not a puzzle.

Games without a result are skipped: this is for studying games that are over.
Needs python-chess.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import chess
import chess.pgn

ROOT = Path(__file__).resolve().parents[1]
WIN, NOT_WINNING, MATE = 300, 120, 100_000  # centipawns


class Engine:
    def __init__(self, path: str):
        self.p = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self.send("setoption name Hash value 64")

    def send(self, line: str):
        self.p.stdin.write(line + "\n")

    def top(self, board: chess.Board, nodes: int, lines: int = 2) -> list[tuple[int, str]]:
        """[(score for the side to move, move)], best first."""
        self.send(f"setoption name MultiPV value {lines}")
        self.send("ucinewgame")  # each answer depends on the position only
        self.send(f"position fen {board.fen()}")
        self.send(f"go nodes {nodes}")
        found = {}
        for line in self.p.stdout:
            w = line.split()
            if w[:1] == ["bestmove"]:
                break
            if "pv" in w and "score" in w and w[0] == "info":
                i, kind, v = w.index("multipv"), w[w.index("score") + 1], int(w[w.index("score") + 2])
                score = v if kind == "cp" else (MATE - v if v > 0 else -MATE - v)
                found[int(w[i + 1])] = (score, w[w.index("pv") + 1])
        return [found[k] for k in sorted(found)]

    def close(self):
        self.send("quit")
        self.p.wait(10)
        self.p.stdin.close()
        self.p.stdout.close()


def only_winning_move(e: Engine, board: chess.Board, nodes: int) -> tuple[int, str] | None:
    """The move that wins if it is the only one, confirmed by a search ten times as long."""
    for n in (nodes, 10 * nodes):
        lines = e.top(board, n)
        if not lines or lines[0][0] < WIN:
            return None
        if len(lines) > 1 and lines[1][0] > NOT_WINNING:
            return None
        if n == nodes:
            first = lines[0][1]
        elif lines[0][1] != first:
            return None
    return lines[0]


def solve(e: Engine, board: chess.Board, nodes: int, limit: int = 7) -> tuple[list[str], int]:
    """The solution: solver's unique moves and the best replies between them."""
    board, line, score = board.copy(), [], 0
    while len(line) < limit and not board.is_game_over():
        best = only_winning_move(e, board, nodes)
        if not best:
            break
        score = best[0]
        line.append(best[1])
        board.push_uci(best[1])
        if board.is_game_over():
            break
        reply = e.top(board, nodes, 1)[0][1]
        line.append(reply)
        board.push_uci(reply)
    if len(line) % 2 == 0 and line:
        line.pop()  # end on a move of the solver
    return line, score


def themes(board: chess.Board, line: list[str], score: int) -> list[str]:
    b, out = board.copy(), []
    for i, u in enumerate(line):
        m = chess.Move.from_uci(u)
        if i == 0:
            out += ["check"] * b.gives_check(m) + ["quiet"] * (not b.gives_check(m) and not b.is_capture(m))
        if m.promotion:
            out.append("promotion")
        b.push(m)
    if b.is_checkmate():
        out.append(f"mate in {(len(line) + 1) // 2}")
    elif score > MATE - 1000:
        out.append("leads to mate")
    if len(line) == 1:
        out.append("one move")
    return list(dict.fromkeys(out))


def find(e: Engine, game: chess.pgn.Game, nodes: int):
    if game.headers.get("Result") not in ("1-0", "0-1", "1/2-1/2"):
        return
    board, before = game.board(), 0  # `before`: the mover's score before the move just played
    for move in game.mainline_moves():
        top = e.top(board, nodes, 1)
        before = top[0][0] if top else 0
        board.push(move)
        if board.is_game_over():
            return
        # The move played spoiled a position in which the opponent was not already winning.
        if before < -NOT_WINNING or top[0][1] == move.uci():
            continue
        line, score = solve(e, board, nodes)
        # Skip plain recaptures: seeing that a piece can be taken back is no puzzle.
        first = chess.Move.from_uci(line[0]) if line else None
        if first and not (len(line) == 1 and first.to_square == move.to_square):
            yield {"fen": board.fen(), "solution": line, "themes": themes(board, line, score),
                   "score": "mate" if score > MATE - 1000 else score, "mistake": move.uci(),
                   "game": {k: game.headers.get(k, "?") for k in ("White", "Black", "Date", "Result", "Site")}}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pgn")
    ap.add_argument("--out", required=True)
    ap.add_argument("--engine", default=str(ROOT / "build/endgame"))
    ap.add_argument("--nodes", type=int, default=50_000, help="per position; candidates get ten times as many")
    ap.add_argument("--max", type=int, default=0)
    a = ap.parse_args()
    e, puzzles, seen, games = Engine(a.engine), [], set(), 0
    with open(a.pgn, errors="replace") as f:
        while game := chess.pgn.read_game(f):
            games += 1
            for p in find(e, game, a.nodes):
                key = " ".join(p["fen"].split()[:4])
                if key not in seen:
                    seen.add(key)
                    puzzles.append(p)
            if a.max and len(puzzles) >= a.max:
                break
    e.close()
    with open(a.out, "w") as f:
        json.dump(puzzles, f, indent=1)
        f.write("\n")
    print(f"{len(puzzles)} puzzles from {games} games: {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
