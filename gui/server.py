#!/usr/bin/env python3
"""Play against Endgame in the browser.

Serves the board in gui/static and relays positions to the engine over UCI.
Standard library only.

    python3 gui/server.py [--engine PATH] [--port 8080] [--hash 64] [--no-browser]
"""

from __future__ import annotations

import argparse
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
STATIC = ROOT / "static"

MAX_MOVETIME_MS = 60_000
MAX_DEPTH = 64


class Engine:
    """One long-lived UCI engine process. Searches run one at a time."""

    def __init__(self, path: str, hash_mb: int):
        self.path = path
        self.proc = subprocess.Popen(
            [path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )
        self.lines: queue.Queue[str | None] = queue.Queue()
        threading.Thread(target=self._reader, daemon=True).start()
        self.search_lock = threading.Lock()
        self.name = "Endgame"

        self._send("uci")
        for line in self._until("uciok", timeout=10):
            if line.startswith("id name "):
                self.name = line[len("id name "):]
        self._send(f"setoption name Hash value {hash_mb}")
        self._ready()

    def _reader(self) -> None:
        assert self.proc.stdout
        for line in self.proc.stdout:
            self.lines.put(line.strip())
        self.lines.put(None)

    def _send(self, cmd: str) -> None:
        assert self.proc.stdin
        self.proc.stdin.write(cmd + "\n")
        self.proc.stdin.flush()

    def _until(self, prefix: str, timeout: float):
        """Yields engine output lines up to and including the one starting with prefix."""
        while True:
            try:
                line = self.lines.get(timeout=timeout)
            except queue.Empty:
                raise RuntimeError(f"engine did not answer (waiting for '{prefix}')")
            if line is None:
                raise RuntimeError("engine process exited")
            yield line
            if line.startswith(prefix):
                return

    def _ready(self) -> None:
        self._send("isready")
        for _ in self._until("readyok", timeout=30):
            pass

    def stop(self) -> None:
        # Safe at any time: the engine ignores stop when idle.
        self._send("stop")

    def new_game(self) -> None:
        with self.search_lock:
            self._send("ucinewgame")
            self._ready()

    def search(self, fen: str, moves: list[str], depth: int | None, movetime: int | None,
               nodes: int | None) -> dict:
        go = ["go"]
        if depth:
            go += ["depth", str(depth)]
        if movetime:
            go += ["movetime", str(movetime)]
        if nodes:
            go += ["nodes", str(nodes)]
        if len(go) == 1:
            go += ["movetime", "1000"]

        with self.search_lock:
            # Drain anything left over from an earlier, stopped search.
            while not self.lines.empty():
                self.lines.get_nowait()
            position = f"position fen {fen}"
            if moves:
                position += " moves " + " ".join(moves)
            self._send(position)
            self._ready()
            self._send(" ".join(go))

            info: dict = {}
            timeout = (movetime or 0) / 1000 + 120
            for line in self._until("bestmove", timeout=timeout):
                if line.startswith("info") and " pv " in line:
                    info = parse_info(line)
                elif line.startswith("info string illegal move"):
                    raise ValueError(line[len("info string "):])
                elif line.startswith("bestmove"):
                    parts = line.split()
                    info["bestmove"] = parts[1] if len(parts) > 1 else None
        return info

    def close(self) -> None:
        try:
            self._send("quit")
            self.proc.wait(timeout=2)
        except Exception:
            self.proc.kill()


def parse_info(line: str) -> dict:
    t = line.split()
    out: dict = {}
    i = 1
    while i < len(t):
        key = t[i]
        if key == "score" and i + 2 < len(t):
            out["score"] = {"type": t[i + 1], "value": int(t[i + 2])}
            i += 3
            continue
        if key == "pv":
            out["pv"] = t[i + 1:]
            break
        if key in ("depth", "seldepth", "nodes", "nps", "time") and i + 1 < len(t):
            try:
                out[key] = int(t[i + 1])
            except ValueError:
                pass
            i += 2
            continue
        i += 1
    return out


def find_engine(explicit: str | None) -> str | None:
    if explicit:
        return explicit
    exe = "endgame.exe" if os.name == "nt" else "endgame"
    for candidate in [REPO / "build" / exe, REPO / "build-release" / exe, REPO / exe]:
        if candidate.is_file():
            return str(candidate)
    return shutil.which("endgame")


def make_handler(engine: Engine):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(STATIC), **kwargs)

        def log_message(self, fmt, *args):  # keep the console quiet
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def guess_type(self, path):
            if str(path).endswith(".js"):
                return "text/javascript"
            return super().guess_type(path)

        def _json(self, status: int, payload: dict) -> None:
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _body(self) -> dict:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 1_000_000:
                raise ValueError("request too large")
            return json.loads(self.rfile.read(length) or b"{}")

        def do_GET(self):
            if self.path == "/api/info":
                return self._json(HTTPStatus.OK, {"name": engine.name})
            return super().do_GET()

        def do_POST(self):
            try:
                data = self._body()
                if self.path == "/api/search":
                    fen = str(data.get("fen", "startpos"))
                    if not all(c.isalnum() or c in "/- " for c in fen):
                        raise ValueError("bad fen")
                    moves = [str(m) for m in data.get("moves", [])]
                    if not all(m.isalnum() and 4 <= len(m) <= 5 for m in moves):
                        raise ValueError("bad move list")
                    depth = data.get("depth")
                    movetime = data.get("movetime")
                    nodes = data.get("nodes")
                    depth = min(int(depth), MAX_DEPTH) if depth else None
                    movetime = min(int(movetime), MAX_MOVETIME_MS) if movetime else None
                    nodes = int(nodes) if nodes else None
                    return self._json(HTTPStatus.OK, engine.search(fen, moves, depth, movetime, nodes))
                if self.path == "/api/stop":
                    engine.stop()
                    return self._json(HTTPStatus.OK, {"ok": True})
                if self.path == "/api/newgame":
                    engine.stop()
                    engine.new_game()
                    return self._json(HTTPStatus.OK, {"ok": True})
                return self._json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            except (ValueError, TypeError, json.JSONDecodeError) as e:
                return self._json(HTTPStatus.BAD_REQUEST, {"error": str(e)})
            except RuntimeError as e:
                return self._json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": str(e)})

    return Handler


def main() -> int:
    ap = argparse.ArgumentParser(description="Play against the Endgame engine in your browser.")
    ap.add_argument("--engine", help="path to the engine binary (default: build/endgame)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--hash", type=int, default=64, help="engine hash size in MB")
    ap.add_argument("--no-browser", action="store_true", help="don't open a browser tab")
    args = ap.parse_args()

    path = find_engine(args.engine)
    if not path:
        print("Engine binary not found. Build it first:\n\n"
              "  cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release\n"
              "  cmake --build build\n\n"
              "or pass --engine /path/to/endgame.", file=sys.stderr)
        return 1

    engine = Engine(path, args.hash)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(engine))
    url = f"http://{'localhost' if args.host in ('127.0.0.1', '0.0.0.0') else args.host}:{args.port}/"
    print(f"{engine.name} ({path})")
    print(f"Board ready at {url}  (Ctrl+C to quit)")
    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        server.server_close()
        engine.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
