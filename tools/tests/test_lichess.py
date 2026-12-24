"""The Lichess configuration: no token in it, casual games only, nothing but the engine's own moves."""
import re
import subprocess
import unittest

from common import ROOT, engine

CONFIG = ROOT / "lichess/config.yml"


def settings() -> list[str]:
    """Lines without comments, so that a comment can neither break nor satisfy a check."""
    return [l.split(" #")[0].rstrip() for l in CONFIG.read_text().splitlines() if not l.lstrip().startswith("#")]


class LichessConfig(unittest.TestCase):
    def test_no_token_anywhere_in_the_repository(self):
        self.assertFalse([l for l in settings() if l.strip().startswith("token")])
        files = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        for f in filter(None, files.split("\0")):
            if (ROOT / f).is_file():
                self.assertIsNone(re.search(rb"\blip_[A-Za-z0-9]{8,}", (ROOT / f).read_bytes()), f)

    def test_starts_with_casual_games_and_never_challenges(self):
        text = "\n".join(settings())
        self.assertEqual(re.search(r"\n  modes:\n((?:    - \w+\n)+)", text)[1].split(), ["-", "casual"])
        self.assertIn("  allow_matchmaking: false", text)
        self.assertIn('  challenge_mode: "casual"', text)

    def test_every_move_comes_from_the_engine(self):
        self.assertEqual({l.split(":")[1].strip() for l in settings() if l.strip().startswith("enabled:")}, {"false"})

    def test_engine_has_every_option_that_is_set(self):
        text = "\n".join(settings())
        wanted = re.findall(r"^    ([\w ]+): ", text[text.index("  uci_options:"):text.index("\nmove_overhead")], re.M)
        self.assertEqual(wanted, ["Threads", "Hash", "Move Overhead"])
        out = subprocess.run([engine()], input="uci\nquit\n", capture_output=True, text=True, timeout=20).stdout
        for name in wanted:
            self.assertIn(f"option name {name} type", out)


if __name__ == "__main__":
    unittest.main()
