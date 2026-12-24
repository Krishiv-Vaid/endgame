#!/usr/bin/env python3
"""Checks a release binary on the machine it was built for.

    check_release.py <binary> --version 2.0 --bench 3537136

It must start, answer the whole UCI handshake, name its version, use the built-in
network, play a legal move and search exactly the expected number of bench nodes
(the same on every platform, so a wrong build shows up).
"""
import argparse
import re
import subprocess
import sys

HANDSHAKE = "uci\nisready\nversion\nposition startpos moves e2e4\n"
REPLIES = set("a7a6 a7a5 b7b6 b7b5 c7c6 c7c5 d7d6 d7d5 e7e6 e7e5 f7f6 f7f5 g7g6 g7g5 h7h6 h7h5 b8a6 b8c6 g8f6 g8h6".split())


def problems(out: str, bench_out: str, version: str, bench: int) -> list[str]:
    found = []
    lines = out.splitlines()
    for want in (f"id name endgame {version}", "uciok", "readyok"):
        if want not in lines:
            found.append(f"no line {want!r}")
    if " eval nnue " not in out:
        found.append("the built-in network is not in use")
    move = re.search(r"^bestmove (\S+)", out, re.M)
    if not move or move[1] not in REPLIES:
        found.append(f"no legal move: {move[0] if move else 'no bestmove'}")
    nodes = re.search(r"^(\d+) nodes \d+ nps", bench_out, re.M)
    if not nodes or int(nodes[1]) != bench:
        found.append(f"bench is {nodes[1] if nodes else 'missing'}, expected {bench}")
    return found


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("binary")
    ap.add_argument("--version", required=True)
    ap.add_argument("--bench", type=int, required=True)
    a = ap.parse_args()
    # "quit" would stop the search, so wait for the move before sending it.
    p = subprocess.Popen([a.binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    p.stdin.write(HANDSHAKE + "go depth 8\n")
    p.stdin.flush()
    out = ""
    for line in p.stdout:
        out += line
        if line.startswith("bestmove"):
            break
    try:
        p.communicate("quit\n", timeout=20)
    except subprocess.TimeoutExpired:
        p.kill()
        sys.exit("does not quit")
    b = subprocess.run([a.binary, "bench"], capture_output=True, text=True, timeout=600)
    bad = problems(out, b.stdout, a.version, a.bench)
    if p.returncode or b.returncode:
        bad.append(f"exit codes {p.returncode} and {b.returncode}")
    print("\n".join(l for l in out.splitlines() if re.match(r"id name|uciok|readyok|endgame|bestmove", l)))
    print((b.stdout.splitlines() or ["no bench output"])[-1])
    print("FAILED: " + "; ".join(bad) if bad else "release check: ok")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
