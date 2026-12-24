"""Building, identifying and probing engine binaries."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from .common import EXE, ROOT, LabError, output, rel, sha256

ENGINES = ROOT / "tools" / "engines"


def cmake_build(src: Path, build: Path, extra=(), jobs: int | None = None, target: str | None = None) -> None:
    gen = ["-G", "Ninja"] if shutil.which("ninja") else []
    output(["cmake", "-S", src, "-B", build, *gen, "-DCMAKE_BUILD_TYPE=Release", *extra])
    output(["cmake", "--build", build, "-j", str(jobs or os.cpu_count() or 2)]
           + (["--target", target] if target else []))


def build_ref(ref: str, arch: str = "native") -> Path:
    """Builds a commit in a temporary worktree; cached by commit."""
    try:
        sha = output(["git", "rev-parse", "--verify", "--short=7", ref + "^{commit}"]).strip()
    except LabError:
        raise LabError(f"{ref!r} is neither an engine binary nor a git commit") from None
    out = ENGINES / f"endgame-{sha}{'' if arch == 'native' else '-' + arch}{EXE}"
    if out.exists():
        return out
    print(f"building {sha} ({arch})", file=sys.stderr, flush=True)  # stdout is for the path
    ENGINES.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="endgame-wt-") as tmp:
        wt = Path(tmp) / "src"
        output(["git", "worktree", "add", "-q", "--detach", wt, sha])
        try:
            cmake_build(wt, wt / "build", [f"-DENDGAME_ARCH={arch}", "-DENDGAME_TESTS=OFF", "-DENDGAME_TOOLS=OFF"],
                        target="endgame")
            tmp_out = out.with_name(out.name + ".tmp")
            shutil.copy2(wt / "build" / f"endgame{EXE}", tmp_out)
            os.replace(tmp_out, out)
        finally:
            output(["git", "worktree", "remove", "--force", wt])
    return out


def reference_engine(name: str) -> Path:
    """An opponent from tools/gauntlet/ccrl_blitz.csv, e.g. stash-14.0."""
    engine, _, version = name.rpartition("-")
    return ROOT / output(["bash", "tools/gauntlet/build_engine.sh", engine, version]).strip().splitlines()[-1]


def resolve(spec: str) -> Path:
    p = Path(spec)
    if p.is_file() and os.access(p, os.X_OK):
        return p.resolve()
    if p.exists() or os.sep in spec and not re.match(r"[\w.-]+/[\w./-]+$", spec):
        raise LabError(f"{spec} is not an executable engine")
    return build_ref(spec)


def talk(binary: Path, lines: list[str], args=(), timeout: float = 60) -> str:
    try:
        p = subprocess.run([str(binary), *args], input="\n".join(lines) + "\nquit\n", capture_output=True, text=True,
                           timeout=timeout, cwd=ROOT)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise LabError(f"{rel(binary)} does not run: {e}") from None
    if p.returncode:
        raise LabError(f"{rel(binary)} exited with code {p.returncode}: {(p.stdout + p.stderr)[-400:]}")
    return p.stdout


def option_names(binary: Path, args=()) -> set[str]:
    return set(re.findall(r"^option name (.+?) type ", talk(binary, ["uci"], args), re.M))


def bench(binary: Path, net: str | None = None) -> dict:
    """Runs `bench`: a fixed-depth node count that identifies the search, plus speed."""
    out = talk(binary, ([f"setoption name EvalFile value {net}"] if net else []) + ["bench"], timeout=600)
    m = re.search(r"^(\d+) nodes (\d+) nps", out, re.M)
    if not m:
        raise LabError(f"{rel(binary)}: no bench result")
    return {"nodes": int(m.group(1)), "nps": int(m.group(2))}


class Player:
    """One side of a match: binary + network + options, checked before any game.

    fastchess only warns about an unknown option and the engine falls back to
    its built-in evaluation when a network does not load, so either mistake
    would silently measure the wrong thing. Both are errors here."""

    def __init__(self, name: str, spec: str, net: str | None = None, options: dict | None = None):
        """net: a file, "hce" for the hand-written evaluation, or None for the engine's default."""
        self.name, self.binary, self.options, self.args = name, resolve(spec), dict(options or {}), ()
        if net and "EvalFile" in self.options:
            raise LabError("give the network as a net or as the EvalFile option, not both")
        known = option_names(self.binary)
        if set(self.options) - known:
            self.args = ("--tune",)
            known = option_names(self.binary, self.args)
        for o in self.options:
            if o not in known:
                raise LabError(f"{name} ({rel(self.binary)}) has no option {o}")
        version = talk(self.binary, ["version"])
        m = re.search(r"commit (\S+)", version)
        built = re.search(r"endgame-([0-9a-f]{7})", self.binary.name)  # v1.0 does not know its commit
        self.commit = m.group(1) if m else built.group(1) if built else None
        builtin = re.search(r" eval nnue (\S+)", version)  # older engines have no built-in network
        self.evalfile, self.net_id = None, f"builtin:{builtin.group(1)}" if builtin else None
        if net == "hce":
            self.net_id = None
            if builtin:
                self.evalfile = "hce"
        elif net:
            path = Path(net).resolve()
            if not path.is_file():
                raise LabError(f"network {net} does not exist")
            out = talk(self.binary, [f"setoption name EvalFile value {rel(path)}", "position startpos", "eval"])
            if "could not load" in out or not re.search(r"^nnue", out, re.M):
                raise LabError(f"{name} did not load {rel(path)}: {out.strip()[:300]}")
            self.evalfile, self.net_id = rel(path), sha256(path)

    def uci_options(self) -> dict:
        return {**self.options, **({"EvalFile": self.evalfile} if self.evalfile else {})}

    def identity(self) -> dict:
        """Everything that decides how it plays. net_sha256 None: hand-written evaluation."""
        return {"binary": rel(self.binary), "binary_sha256": sha256(self.binary), "commit": self.commit,
                "net": self.evalfile, "net_sha256": self.net_id, "options": self.options}

    def describe(self) -> str:
        parts = [self.commit or "unknown commit"]
        parts.append("hand-written evaluation" if not self.net_id else Path(self.evalfile).name if self.evalfile
                     else self.net_id)
        parts += [f"{k}={v}" for k, v in self.options.items()]
        return f"{self.name} ({', '.join(parts)})"

    def fastchess(self, common: dict) -> list[str]:
        """`common` options apply unless this player sets its own (fastchess's -each would override them)."""
        return ["-engine", f"cmd={rel(self.binary)}", f"name={self.name}",
                *([f"args={' '.join(self.args)}"] if self.args else []),
                *(f"option.{k}={v}" for k, v in {**common, **self.uci_options()}.items())]
