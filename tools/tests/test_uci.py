"""The engine as a GUI sees it, and its rules against python-chess."""
import random
import subprocess
import threading
import queue
import time
import unittest

from common import engine


class Uci:
    def __init__(self, *args):
        self.p = subprocess.Popen([engine(), *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self.lines = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.p.stdout:
            self.lines.put(line.rstrip("\n"))

    def send(self, *lines):
        self.p.stdin.write("".join(l + "\n" for l in lines))
        self.p.stdin.flush()

    def until(self, prefix, timeout=20):
        seen, end = [], time.time() + timeout
        while True:
            try:
                seen.append(self.lines.get(timeout=max(0.01, end - time.time())))
            except queue.Empty:
                raise AssertionError(f"no {prefix!r} within {timeout} s; got {seen[-5:]}") from None
            if seen[-1].startswith(prefix):
                return seen

    def close(self):
        if self.p.poll() is None:
            self.send("quit")
            self.p.wait(10)
        self.p.stdin.close()
        self.p.stdout.close()
        return self.p.returncode


class Protocol(unittest.TestCase):
    def setUp(self):
        self.e = Uci()
        self.addCleanup(self.e.close)

    def go(self, *lines, timeout=20):
        self.e.send(*lines)
        return self.e.until("bestmove", timeout)

    def test_handshake_lists_options_that_exist(self):
        self.e.send("uci")
        names = [l.split(" type ")[0][len("option name "):] for l in self.e.until("uciok") if l.startswith("option")]
        self.assertIn("Hash", names)
        for n in names:
            self.e.send(f"setoption name {n} value 1" if n not in ("Clear Hash", "EvalFile") else f"setoption name {n}")
        self.e.send("isready")
        self.assertFalse([l for l in self.e.until("readyok") if "unknown" in l])

    def test_isready_answers_during_search_and_stop_is_prompt(self):
        self.e.send("position startpos", "go infinite", "isready")
        self.e.until("readyok", 5)
        time.sleep(0.2)
        t = time.time()
        self.e.send("stop")
        self.e.until("bestmove", 5)
        self.assertLess(time.time() - t, 1.0)

    def test_one_bestmove_per_go(self):
        for _ in range(20):
            self.e.send("go nodes 500", "stop")
        self.e.send("isready")
        n = 0
        for _ in range(20):
            self.e.until("bestmove", 5)
            n += 1
        time.sleep(0.2)
        self.assertEqual(n, 20)
        self.assertFalse([l for l in list(self.e.lines.queue) if l.startswith("bestmove")])

    def test_no_line_is_sent_twice(self):
        """Regression: reading a command flushed the output buffer while the search thread wrote to it. Many commands
        during each search make the two meet (the faulty version repeated hundreds of lines here)."""
        script = ("position startpos\ngo nodes 20\n" + "debug off\n" * 400) * 700 + "isready\nquit\n"
        lines = subprocess.run([engine()], input=script, capture_output=True, text=True, timeout=60).stdout.splitlines()
        self.assertEqual(sum(l.startswith("bestmove") for l in lines), 700)
        self.assertEqual([a for a, b in zip(lines, lines[1:]) if a == b and a.startswith("info")], [])

    def test_empty_and_negative_clocks_still_move(self):
        for clock in ("wtime 0 btime 0", "wtime -50 btime -50", "wtime 1 btime 1 winc 0 binc 0", "movetime 0"):
            t = time.time()
            self.go("position startpos", f"go {clock}", timeout=3)
            self.assertLess(time.time() - t, 1.5, clock)

    def test_movetime_is_respected(self):
        t = time.time()
        self.go("position startpos", "go movetime 300")
        self.assertLess(time.time() - t, 0.6)

    def test_ponder_waits_for_ponderhit(self):
        self.e.send("position startpos moves e2e4", "go ponder wtime 1000 btime 1000")
        time.sleep(0.5)
        self.assertFalse([l for l in list(self.e.lines.queue) if l.startswith("bestmove")])
        self.e.send("ponderhit")
        self.e.until("bestmove", 3)

    def test_multipv_lines_are_distinct_and_ordered(self):
        out = self.go("setoption name MultiPV value 4", "position startpos", "go depth 8")
        last = [l for l in out if " depth 8 " in l and " multipv " in l][-4:]
        moves = [l.split(" pv ")[1].split()[0] for l in last]
        scores = [int(l.split(" score cp ")[1].split()[0]) for l in last]
        self.assertEqual(len(set(moves)), 4)
        self.assertEqual(scores, sorted(scores, reverse=True))

    def test_garbage_does_not_kill_it(self):
        self.e.send("", "   ", "position", "position fen", "position fen not a fen at all", "position startpos moves e2e5",
                    "go depth", "stop", "setoption", "setoption name", "setoption name Hash value banana",
                    "setoption name Threads value 99999999999999", "setoption name Threads value 1",
                    "position fen 8/8/8/8/8/8/8/8 w - - 0 1", "xyzzy", "go searchmoves e2e4 depth 2", "\x00\x01\xff")
        self.e.send("isready")
        self.e.until("readyok", 20)
        self.assertEqual(self.e.close(), 0)

    def test_searchmoves(self):
        self.assertTrue(self.go("position startpos", "go depth 5 searchmoves a2a3")[-1].startswith("bestmove a2a3"))

    def test_mated_and_stalemated_positions(self):
        for fen in ("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1", "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"):
            self.assertIn(self.go(f"position fen {fen}", "go depth 3", timeout=5)[-1].split()[1], ("0000", "(none)"))

    def test_end_of_input_ends_the_engine(self):
        self.e.p.stdin.close()
        self.assertEqual(self.e.p.wait(5), 0)


class RulesAgainstPythonChess(unittest.TestCase):
    """Random games: same legal moves, same position after every move."""

    def play(self, games, chess960, seed):
        try:
            import chess
        except ImportError:
            self.skipTest("python-chess is not installed")
        rng, script, want = random.Random(seed), [], []
        for _ in range(games):
            b = chess.Board.from_chess960_pos(rng.randrange(960)) if chess960 else chess.Board()
            start, moves = b.fen(shredder=chess960), []
            while not b.is_game_over() and len(moves) < 160:
                # Prefer castling, en passant and promotions: rare in random play, common in bugs.
                legal = list(b.legal_moves)
                rare = [m for m in legal if m.promotion or b.is_castling(m) or b.is_en_passant(m)]
                m = rng.choice(rare if rare and rng.random() < 0.5 else legal)
                moves.append(m.uci())
                b.push(m)
                if len(moves) % 3 == 0 or b.is_game_over():
                    script += [f"position fen {start} moves {' '.join(moves)}", "divide 1"]
                    want.append((b.fen(), {m.uci() for m in b.legal_moves}))
        head = [f"setoption name UCI_Chess960 value {str(chess960).lower()}"]
        p = subprocess.run([engine()], input="\n".join(head + script + ["quit"]) + "\n", capture_output=True, text=True,
                           timeout=60)
        got, cur = [], set()
        for line in p.stdout.splitlines():
            if line.startswith(("Nodes", "nodes")):
                got.append(cur)
                cur = set()
            elif ": " in line and line.split(":")[0].strip()[:1] in "abcdefgh":
                cur.add(line.split(":")[0].strip())
        self.assertEqual(len(got), len(want), p.stdout[-500:])
        for (fen, moves), mine in zip(want, got):
            self.assertEqual(mine, moves, fen)
        return len(want)

    def test_standard(self):
        self.assertGreater(self.play(150, False, 1), 3000)

    def test_chess960(self):
        self.assertGreater(self.play(150, True, 2), 3000)


if __name__ == "__main__":
    unittest.main()
