"""Command line of tools/endgame.py.

Exit codes: 0 done (for a test: passed), 1 error, 2 wrong usage, 3 the run is
complete but its hypothesis was not confirmed, 130 interrupted and resumable.
"""
from __future__ import annotations

import argparse
import glob
import gzip
import json
import os
import re
import shlex
import shutil
import signal
import sys
import time
import zipfile
from pathlib import Path

from . import match, nets, tune
from .common import (EXE, ROOT, RUNS, LabError, Run, default_threads, duration, effective_status, free_gb, git_state,
                     keep_awake, machine, output, read_json, rel, say, sha256, stream, write_json)
from .engines import Player, bench, build_ref, cmake_build, reference_engine, resolve
from .profiles import PROFILES, SPRT_BOUNDS

BUILD = ROOT / "build"
RESULTS = ROOT / "experiments" / "results"
PLANNED = ("generate", "train", "match", "sprt", "gauntlet", "tune")  # commands with --dry-run
VENV = ROOT / "tools" / ".venv"
BOOK_FILES = ("UHO_Lichess_4852_v1.epd", "8moves_v3.pgn")
FASTCHESS_COMMIT = "ae8f4a84bae53fc60e8808d3210d7c383c23e25f"


def trainer_python(required: bool = True) -> str | None:
    for py in (os.environ.get("ENDGAME_PYTHON"), VENV / "bin/python", VENV / "Scripts/python.exe", sys.executable):
        if py and Path(py).exists():
            try:
                output([py, "-c", "import torch, numpy"])
                return str(py)
            except LabError:
                pass
    if required:
        raise LabError("training needs PyTorch: run `python3 tools/endgame.py setup --train`")
    return None


def confirm_plan(a, lines: list[str], run: Run) -> bool:
    """Shows what is about to happen. True if the caller should go on."""
    say(f"run        {run.id}{' (continuing)' if run.resumed else ''}")
    for line in lines:
        say(line)
    say(f"output     {rel(run.dir)}/")
    say(f"resume     python3 tools/endgame.py resume {run.id}")
    if run.done:
        say("already completed")
        return False
    return not a.dry_run


def pick(a, group: str, *names: str) -> None:
    """Fills options the user left out from the chosen profile."""
    for n in names:
        if getattr(a, n) is None:
            setattr(a, n, PROFILES[a.profile][group][n])


def max_seconds(a) -> float:
    return a.max_hours * 3600 if a.max_hours else 0


# --- environment -------------------------------------------------------------

def cmd_doctor(a) -> int:
    m, bad = machine(), 0
    say(f"machine    {m['cpu']}, {m['fast_cores']} fast of {m['logical_cores']} logical cores, {m['ram_gb']} GB RAM, "
        f"{free_gb():.0f} GB free disk\nsystem     {m['os']} {m['arch']}, Python {m['python']}")

    def check(name, ok, detail, needed=True):
        nonlocal bad
        bad += needed and not ok
        say(f"{'ok  ' if ok else 'MISSING' if needed else 'optional'} {name:<12} {detail}")

    for tool, why, needed in (("git", "history and building old versions", True), ("cmake", "building", True),
                              ("ninja", "faster builds", False), ("node", "browser and extension tests", False),
                              ("emcc", "building the browser engine", False)):
        check(tool, shutil.which(tool), why, needed)
    check("compiler", any(shutil.which(c) for c in ("c++", "clang++", "g++", "cl")), "C++20")
    check("engine", (BUILD / f"endgame{EXE}").exists(), "`build` creates it", False)
    check("fastchess", match.FASTCHESS.exists(), "matches; `setup` builds it", False)
    for b in BOOK_FILES:
        check("book", (match.BOOKS / b).exists(), f"{b}; `setup` downloads it", False)
    py = trainer_python(required=False)
    detail = "training; `setup --train` installs it"
    if py:
        detail = output([py, "-c", "import torch; print(torch.__version__, 'mps' if torch.backends.mps.is_available() "
                                   "else 'cuda' if torch.cuda.is_available() else 'cpu')"]).strip()
    check("pytorch", py, detail, False)
    say("everything needed is here" if not bad else f"{bad} required tools are missing")
    return 1 if bad else 0


def cmd_setup(a) -> int:
    d = match.FASTCHESS.parent
    if not match.FASTCHESS.exists():
        if not (d / "Makefile").exists():
            say("downloading fastchess (MIT licence)")
            output(["git", "clone", "-q", "https://github.com/Disservin/fastchess.git", d])
            output(["git", "-C", d, "checkout", "-q", FASTCHESS_COMMIT])
        say("building fastchess")
        output(["make", "-C", d, f"-j{default_threads()}"])
    match.BOOKS.mkdir(parents=True, exist_ok=True)
    for b in BOOK_FILES:
        if not (match.BOOKS / b).exists():
            say(f"downloading opening book {b}")
            z = match.BOOKS / f"{b}.zip"
            output(["curl", "-sSfL", "-o", z, f"https://github.com/official-stockfish/books/raw/master/{b}.zip"])
            with zipfile.ZipFile(z) as f:
                (match.BOOKS / b).write_bytes(f.read(b))
            z.unlink()
    if a.train and not trainer_python(required=False):
        say("creating tools/.venv with PyTorch (about 1 GB)")
        output([sys.executable, "-m", "venv", VENV])
        py = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        output([py, "-m", "pip", "install", "-q", "-r", ROOT / "tools/requirements.txt"])
    say("ready")
    return 0


def cmd_build(a) -> int:
    if a.ref:
        say(rel(build_ref(a.ref, a.arch)))
        return 0
    cmake_build(ROOT, BUILD, [f"-DENDGAME_ARCH={a.arch}"])
    say(output([BUILD / f"endgame{EXE}", "version"]).strip())
    return 0


def cmd_test(a) -> int:
    failed = []

    def step(name, cmd):
        say(f"--- {name}")
        if stream(cmd):
            failed.append(name)
    cmd_build(argparse.Namespace(ref=None, arch=a.arch))
    tests = BUILD / f"endgame_tests{EXE}"
    step("engine", [tests, "-tce=*perft*"] if a.quick else [tests])
    py = trainer_python(required=False) or sys.executable
    step("tools", [py, "-m", "unittest", "discover", "-s", "tools/tests"])
    if shutil.which("node"):
        if os.name != "nt":
            step("package the extension", ["env", "SKIP_ENGINE=1", "extension/build.sh"])
        for t in sorted([*ROOT.glob("gui/tests/perft.mjs"), *ROOT.glob("extension/tests/games.mjs"),
                         *ROOT.glob("extension/tests/classify.mjs")]):
            step(rel(t), ["node", t])
    else:
        say("--- browser tests skipped: node is not installed")
    say("all tests passed" if not failed else f"FAILED: {', '.join(failed)}")
    return 1 if failed else 0


def cmd_bench(a) -> int:
    import statistics
    specs = a.engines or ["HEAD"]
    bins = [resolve(s) for s in specs]
    speed, nodes = {b: [] for b in bins}, {}
    for _ in range(a.runs):  # alternating, so that heat and load affect all alike
        for b in bins:
            r = bench(b, nets.path_of(a.net) if a.net else None)
            speed[b].append(r["nps"])
            if nodes.setdefault(b, r["nodes"]) != r["nodes"]:
                raise LabError(f"{rel(b)}: bench is not deterministic")
    for b in bins:
        line = f"{rel(b)}: {nodes[b]} nodes, median {statistics.median(speed[b]):,.0f} nps"
        if b != bins[0]:
            q = [y / x - 1 for x, y in zip(speed[bins[0]], speed[b])]
            err = 1.96 * statistics.stdev(q) / len(q) ** 0.5 if len(q) > 1 else float("nan")
            line += f", {statistics.mean(q):+.2%} ± {err:.2%}, same search: {'yes' if nodes[b] == nodes[bins[0]] else 'no'}"
        say(line)
    return 0


# --- data and training ---------------------------------------------------------

def cmd_generate(a) -> int:
    pick(a, "generate", "games", "per_shard", "nodes")
    a.threads = a.threads or default_threads()
    engine = resolve(a.engine)
    net = nets.path_of(a.teacher)
    settings = {"engine_sha256": sha256(engine), "teacher": a.teacher, "teacher_sha256": None if net == "hce" else sha256(net),
                "games": a.games, "per_shard": a.per_shard, "nodes": a.nodes, "seed": a.seed}
    run = Run(a.id, "generate", settings)
    nps = bench(engine, net)["nps"]
    # Measured: about half the searched nodes end in recorded (quiet) positions.
    rate = 0.5 * nps * a.threads / a.nodes
    positions = 90 * a.games
    gb = positions * 40 / 1e9
    go = confirm_plan(a, [f"work       {a.games:,} self-play games of {rel(engine)}, {a.nodes} nodes a move, "
                          f"teacher {a.teacher}, seed {a.seed}",
                          f"estimate   {positions / 1e6:.1f} M positions, {gb:.2f} GB, {duration(positions / rate)} "
                          f"on {a.threads} threads at the measured {nps:,} nps"], run)
    if gb > min(free_gb(), a.max_disk_gb or 1e9):
        raise LabError(f"{gb:.1f} GB of data do not fit the disk budget")
    if not go:
        return 0
    with run, keep_awake():
        run.info["argv"] = a.argv
        code = stream([engine, "datagen", "out", rel(run.dir / "data"), "games", a.games, "per-shard", a.per_shard,
                       "threads", a.threads, "nodes", a.nodes, "hardnodes", 4 * a.nodes, "seed", a.seed,
                       *teacher_args(engine, net),
                       *(["seconds", int(max_seconds(a))] if a.max_hours else [])], log=run.dir / "output.log")
        if code not in (0, 130):
            raise LabError(f"self-play failed with exit code {code}")
        info = shard_info(engine, sorted(run.dir.glob("data*.bin")))
        if code == 130 or info["games"] < a.games:
            run.info["status"] = "interrupted"
            say(f"{info['games']:,} of {a.games:,} games are complete; resume to generate the rest")
            return 130
        run.finish(info)
        say(f"{info['positions']:,} positions from {info['games']:,} games")
    return 0


def teacher_args(engine: Path, net: str) -> list[str]:
    if net != "hce":
        return ["net", rel(net)]
    return ["net", "hce"] if " eval " in output([engine, "version"]) else []  # older engines know nothing else


def shard_info(engine: Path, shards: list) -> dict:
    if not shards:
        return {"shards": 0, "positions": 0, "games": 0}
    pos = games = 0
    engines, teachers = set(), set()
    for i in range(0, len(shards), 100):
        for line in output([engine, "shardinfo", *map(rel, shards[i:i + 100])]).splitlines():
            m = re.search(r" ok positions (\d+) games (\d+) .* engine (\S+) net (\S+)", line)
            if m:
                pos, games = pos + int(m[1]), games + int(m[2])
                engines.add(m[3])
                teachers.add(m[4])
    return {"shards": len(shards), "positions": pos, "games": games, "engines": sorted(engines),
            "teacher_hashes": sorted(teachers), "bytes": sum(Path(s).stat().st_size for s in shards)}


def data_paths(a) -> list[str]:
    paths = [p for r in a.data_run for p in glob.glob(str(RUNS / r / "data*.bin"))]
    paths += [p for g in a.data for p in glob.glob(g)]
    if not paths:
        raise LabError("no training data: use --data-run RUN or --data 'GLOB'")
    return sorted(paths)


def cmd_dataset_info(a) -> int:
    info = shard_info(resolve(a.engine), data_paths(a))
    say(json.dumps(info, indent=1))
    return 0


TRAIN_OPTIONS = ("hidden", "epochs", "batch", "king_buckets", "output_buckets", "epoch_positions", "lr", "wd", "wdl",
                 "patience", "seed")


def cmd_train(a) -> int:
    pick(a, "train", "hidden", "epochs", "batch")
    py, paths, engine = trainer_python(), data_paths(a), resolve(a.engine)
    size = sum(os.path.getsize(p) - 128 for p in paths) // 40
    settings = {k: getattr(a, k) for k in TRAIN_OPTIONS} | {
        "mirror": a.mirror, "device": a.device, "data": [rel(p) for p in paths], "positions": size}
    run = Run(a.id, "train", settings)
    per_epoch = a.epoch_positions or size
    go = confirm_plan(a, [f"work       ({a.king_buckets}x768{'hm' if a.mirror else ''} -> {a.hidden})x2 -> "
                          f"{a.output_buckets}, {a.epochs} epochs of {per_epoch / 1e6:.1f} M from {size / 1e6:.1f} M "
                          f"positions in {len(paths)} shards",
                          "estimate   the first epoch shows the speed; memory stays under about 2 GB plus file cache"], run)
    if not go:
        return 0
    with run, keep_awake():
        run.info["argv"] = a.argv
        cmd = [py, "tools/trainer/train.py", "--out", rel(run.dir / "net"), "--device", a.device, "--engine", engine,
               *(x for p in paths for x in ("--data", rel(p)))]
        for k in TRAIN_OPTIONS:
            cmd += [f"--{k.replace('_', '-')}", getattr(a, k)]
        cmd += ["--mirror"] * a.mirror + ["--resume"] * (run.dir / "net.pt").exists()
        cmd += ["--threads", a.threads] if a.threads else []
        cmd += ["--max-seconds", max_seconds(a)] if a.max_hours else []
        code = stream(cmd, log=run.dir / "output.log")
        if code == 130:
            run.info["status"] = "interrupted"
            return 130
        if code:
            raise LabError(f"training failed with exit code {code}")
        info = read_json(run.dir / "net.json")
        stopped_early = a.patience and info["epochs_done"] - info["best"]["epoch"] >= a.patience
        if not info["finished"] and not stopped_early:
            run.info["status"] = "interrupted"
            return 130
        if stream([py, "tools/trainer/verify_net.py", rel(run.dir / "net.nnue"), engine], log=run.dir / "output.log"):
            raise LabError("the engine and the trainer disagree about this network")
        run.finish({**info, "source": run.info["source"]})
    return 0


def cmd_verify_net(a) -> int:
    py = trainer_python()
    return stream([py, "tools/trainer/verify_net.py", rel(net_file(a.net)), resolve(a.engine)])


# --- games -----------------------------------------------------------------------

def net_file(spec: str | None) -> str | None:
    """best | gen000 | registered name | run:<training run> | file"""
    if spec is None:
        return None
    return str(RUNS / spec[4:] / "net.nnue") if spec.startswith("run:") else nets.path_of(spec)


def options(pairs: list[str]) -> dict:
    out = {}
    for p in pairs:
        k, eq, v = p.partition("=")
        if not eq:
            raise LabError(f"option {p!r} is not NAME=VALUE")
        out[k] = v
    return out


def match_common(a, run_kind: str, players: list[Player], rounds: int, sprt: dict | None) -> int:
    most = max(int(p.options.get("Threads", a.threads)) for p in players)
    a.concurrency = a.concurrency or max(1, default_threads() // most)
    book = match.book_path(a.book)
    tc = None if a.nodes else a.tc
    settings = match.settings_of(players, book, tc=tc, nodes=a.nodes, rounds=rounds, hash_mb=a.hash, threads=a.threads,
                                 concurrency=a.concurrency, seed=a.seed, **({"sprt": sprt} if sprt else {}))
    run = Run(a.id, run_kind, settings)
    games = 2 * rounds * (len(players) - 1)
    est = match.estimate_seconds(tc, games, a.concurrency) if tc else None
    vs = " vs ".join(p.describe() for p in players)
    go = confirm_plan(a, [
        f"work       {vs}", f"games      {'up to ' if sprt else ''}{games:,} at {tc or str(a.nodes) + ' nodes'}, "
        f"{a.concurrency} at a time, {most} thread(s), {a.hash} MB hash, book {book.name}, seed {a.seed}",
        *([f"test       normalised Elo {sprt['elo0']} against {sprt['elo1']}, alpha {sprt['alpha']}, beta {sprt['beta']}"]
          if sprt else []),
        f"estimate   {'at most ' if sprt else ''}{duration(est) if est else 'unknown'}"], run)
    if a.concurrency * most > machine()["logical_cores"]:
        raise LabError("more engine threads than cores: results would be meaningless")
    if not go:
        if run.done:
            say(match.describe(run.result()))
            return 3 if run.result()["verdict"] not in ("passed", "played") else 0
        return 0
    with run:
        run.info["argv"] = a.argv
        run.info["fastchess"] = output([match.FASTCHESS, "--version"]).strip().splitlines()[0]
        r = match.play(run, players, tc=tc, nodes=a.nodes, rounds=rounds, concurrency=a.concurrency, hash_mb=a.hash,
                       threads=a.threads, book=book, seed=a.seed, sprt=sprt, max_seconds=max_seconds(a))
        say(match.describe(r))
        if not r["complete"]:
            return 130
        run.finish(r)
    if run_kind == "gauntlet":
        say(output([sys.executable, "tools/gauntlet/rate.py", run.dir / "games.pgn", "--engine", "dev"]))
    return 0 if r["verdict"] in ("passed", "played") else 3


def two_players(a) -> list[Player]:
    return [Player("dev", a.dev, net_file(a.dev_net), options(a.dev_opt)),
            Player("base", a.base, net_file(a.base_net), options(a.base_opt))]


def cmd_match(a) -> int:
    pick(a, "match", "rounds", "tc")
    return match_common(a, "match", two_players(a), a.rounds, None)


def cmd_sprt(a) -> int:
    pick(a, "sprt", "max_rounds", "tc")
    lo, hi = SPRT_BOUNDS[a.bounds]
    sprt = {"elo0": a.elo0 if a.elo0 is not None else lo, "elo1": a.elo1 if a.elo1 is not None else hi,
            "alpha": a.alpha, "beta": a.beta}
    return match_common(a, "sprt", two_players(a), a.max_rounds, sprt)


def cmd_gauntlet(a) -> int:
    pick(a, "match", "rounds", "tc")
    players = [Player("dev", a.dev, net_file(a.dev_net), options(a.dev_opt))]
    for o in a.opponents:
        players.append(Player(o, str(reference_engine(o))))
    return match_common(a, "gauntlet", players, a.rounds, None)


def cmd_tune(a) -> int:
    pick(a, "tune", "iterations", "pairs", "tc")
    a.concurrency = a.concurrency or default_threads()
    net = net_file(a.net)
    settings = {"engine": sha256(resolve(a.engine)), "net_sha256": sha256(net) if net else None, "params": a.params,
                "iterations": a.iterations, "pairs": a.pairs, "tc": a.tc, "seed": a.seed}
    run = Run(a.id, "tune", settings)
    games = 2 * a.pairs * a.iterations
    if not confirm_plan(a, [f"work       SPSA over {', '.join(a.params)}: {a.iterations} iterations of {2 * a.pairs} games",
                            f"estimate   {duration(match.estimate_seconds(a.tc, games, a.concurrency))}"], run):
        return 0
    with run:
        run.info["argv"] = a.argv
        r = tune.spsa(run, a.engine, a.params, a.iterations, a.pairs, a.tc, a.concurrency, a.seed, net,
                      match.book_path(a.book))
        if not r["complete"]:
            run.info["status"] = "interrupted"
            return 130
        run.finish(r)
        say(json.dumps(r["suggested"]))
    return 0


# --- experiments and records -------------------------------------------------------

def cmd_resume(a) -> int:
    info = read_json(RUNS / a.run / "run.json")
    if info["status"] == "completed":
        say(f"{a.run} is already completed")
        return 0
    if "argv" not in info:
        raise LabError(f"{a.run} never started: run its original command")
    argv = info["argv"] + (["--max-hours", str(a.max_hours)] if a.max_hours else [])
    return main(argv)


def experiment(name: str) -> dict:
    p = Path(name) if name.endswith(".json") else ROOT / "experiments" / f"{name}.json"
    e = read_json(p)
    missing = {"id", "title", "question", "hypothesis", "decision", "steps", "return"} - set(e)
    if missing:
        raise LabError(f"{rel(p)} lacks {', '.join(sorted(missing))}")
    return e


def expand(e: dict, smoke: bool) -> list[list[str]]:
    run_id = ("smoke-" if smoke else "") + e["id"]
    return [shlex.split(s.replace("{id}", run_id)) for s in e["steps"]]


def pin(argv: list[str], sha: str) -> list[str]:
    """Replaces HEAD by a commit, so that later commits don't change an experiment halfway."""
    out = [sha if x == "HEAD" else x for x in argv]
    return out + ["--engine", sha] if argv[0] in ("generate", "train", "tune") and "--engine" not in argv else out


def cmd_research_run(a) -> int:
    e = experiment(a.experiment)
    say(f"{e['title']}\nquestion   {e['question']}\nhypothesis {e['hypothesis']}\ndecision   {e['decision']}\n")
    steps = expand(e, a.smoke)
    head = RUNS / f"{'smoke-' if a.smoke else ''}{e['id']}.commit"
    sha = head.read_text().strip() if head.exists() else git_state()["commit"][:7]
    if not a.dry_run:
        RUNS.mkdir(exist_ok=True)
        head.write_text(sha + "\n")
    steps = [pin(s, sha) for s in steps]
    for i, argv in enumerate(steps, 1):
        say(f"=== step {i} of {len(steps)}: {' '.join(argv)}")
        if a.smoke and argv[0] in ("register", "promote"):
            say("skipped: a smoke run changes no records")
            continue
        run = RUNS / argv[argv.index("--id") + 1] / "run.json" if "--id" in argv else None
        if run and run.exists() and read_json(run)["status"] == "completed":
            verdict = read_json(run.with_name("result.json")).get("verdict")
            say(f"already completed{f': {verdict}' if verdict else ''}")
            if verdict in (None, "passed", "played") or a.smoke:
                continue
            say(f"stopped at step {i}: the hypothesis was not confirmed")
            return 3
        code = main(argv, smoke=a.smoke, dry=a.dry_run)
        if a.smoke and code == 3:
            say("(the outcome of a smoke test means nothing; going on)")
        elif code:
            say(f"stopped at step {i}" + (": the hypothesis was not confirmed" if code == 3 else ""))
            return code
    say("\nall steps done. Return: " + "; ".join(e["return"]))
    return 0


def cmd_register(a) -> int:
    nets.register(a.name, a.train_run)
    return 0


def cmd_promote(a) -> int:
    nets.promote(a.name, a.sprt_run)
    return 0


def cmd_status(a) -> int:
    rows = [(d, read_json(d / "run.json")) for d in sorted(RUNS.glob("*")) if (d / "run.json").exists()]
    for d, i in rows:
        spent = sum(s.get("seconds", 0) for s in i["sessions"])
        if effective_status(d, i) == "running":
            spent += time.time() - (d / "lock").stat().st_mtime
        say(f"{i['id']:<28} {i['kind']:<9} {effective_status(d, i):<12} {duration(spent):>8}  {i.get('error') or ''}".rstrip())
    if not rows:
        say("no runs yet")
    reg = nets.load()
    say(f"\nbest network: {reg['best']}; registered: {', '.join(reg['networks'])}")
    return 0


def record(run_id: str) -> dict:
    """The public record of a completed run: settings, machine and result, no paths outside the repository."""
    i = read_json(RUNS / run_id / "run.json")
    if i["status"] != "completed":
        raise LabError(f"{run_id} is not completed (status: {i['status']}); there is no result to record")
    r = {k: i.get(k) for k in ("id", "kind", "created", "source", "machine", "fastchess", "settings")}
    r["seconds"] = round(sum(s.get("seconds", 0) for s in i["sessions"]))
    r["result"] = read_json(RUNS / run_id / "result.json")
    text = json.dumps(r)
    if str(Path.home()) in text:
        raise LabError(f"{run_id} mentions your home directory; keep engines and networks inside the repository")
    return r


def cmd_export(a) -> int:
    RESULTS.mkdir(parents=True, exist_ok=True)
    for run_id in a.runs:
        write_json(RESULTS / f"{run_id}.json", record(run_id))
        say(f"wrote {rel(RESULTS / (run_id + '.json'))}")
    if a.zip:
        with zipfile.ZipFile(a.zip, "w", zipfile.ZIP_DEFLATED) as z:
            for run_id in a.runs:
                z.write(RESULTS / f"{run_id}.json", f"{run_id}/record.json")
                d = RUNS / run_id
                for name in ("net.nnue", "net.jsonl", "games.pgn", "spsa.json"):
                    if (d / name).exists():
                        z.write(d / name, f"{run_id}/{name}")
        say(f"wrote {a.zip} ({os.path.getsize(a.zip) / 1e6:.1f} MB)")
    return 0


def cmd_report(a) -> int:
    # Studies under research/ keep their own kind of record here; their READMEs report them.
    recs = [r for r in map(read_json, sorted(RESULTS.glob("*.json"))) if "settings" in r]
    if a.runs:
        recs = [record(r) for r in a.runs]
    out = ["| Run | Date | Kind | Setting | Result |", "|---|---|---|---|---|"]
    for r in sorted(recs, key=lambda r: r["created"]):
        s, x = r["settings"], r["result"]
        if r["kind"] in ("match", "sprt", "gauntlet"):
            where, what = s["tc"] or f"{s['nodes']} nodes", match.describe(x).replace("\n", ";")
        elif r["kind"] == "train":
            where = f"{x['architecture']}, {x['data']['positions'] / 1e6:.1f} M positions"
            what = f"validation loss {x['best']['val_loss_quantised']:.6f} at epoch {x['best']['epoch']}"
        elif r["kind"] == "generate":
            where, what = f"{s['nodes']} nodes, teacher {s['teacher']}", f"{x['positions']:,} positions, {x['games']:,} games"
        else:
            where, what = s.get("tc", ""), json.dumps(x.get("suggested", {}))
        out.append(f"| {r['id']} | {r['created'][:10]} | {r['kind']} | {where} | {what} |")
    text = "\n".join(out) + "\n"
    if a.out:
        Path(a.out).write_text(text)
    say(text)
    return 0


# --- parser --------------------------------------------------------------------------

def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="endgame.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="command", required=True, metavar="command")

    def add(name, fn, text, run=False):
        p = sub.add_parser(name, help=text, description=text)
        p.set_defaults(fn=fn)
        if run:
            p.add_argument("--id", required=True, help="name of the run; the same id continues it")
            p.add_argument("--profile", choices=PROFILES, default="quick", help="amount of work (default quick)")
            p.add_argument("--max-hours", type=float, help="stop cleanly after this long; resumable")
            p.add_argument("--dry-run", action="store_true", help="only show the plan")
            p.add_argument("--seed", type=int, default=1)
        return p

    def games(p):
        p.add_argument("--tc", help="time control, seconds+increment")
        p.add_argument("--nodes", type=int, help="fixed nodes a move instead of a clock")
        p.add_argument("--concurrency", type=int, help="games at once (default: all fast cores)")
        p.add_argument("--threads", type=int, default=1, help="threads per engine")
        p.add_argument("--hash", type=int, default=16)
        p.add_argument("--book", default=match.DEFAULT_BOOK)

    def dev(p):
        p.add_argument("dev", help="commit, branch or engine binary")
        p.add_argument("--dev-net", help="best, a registered name, run:<training run> or a file")
        p.add_argument("--dev-opt", action="append", default=[], metavar="NAME=VALUE")

    def base(p):
        p.add_argument("base", help="commit, branch or engine binary")
        p.add_argument("--base-net")
        p.add_argument("--base-opt", action="append", default=[], metavar="NAME=VALUE")

    def data(p):
        p.add_argument("--data-run", action="append", default=[], help="generate run (repeatable)")
        p.add_argument("--data", action="append", default=[], help="shard glob (repeatable)")
        p.add_argument("--engine", default="HEAD")

    add("doctor", cmd_doctor, "check this machine for everything the tools need")
    add("setup", cmd_setup, "download and build fastchess and opening books") \
        .add_argument("--train", action="store_true", help="also install PyTorch into tools/.venv")
    p = add("build", cmd_build, "build the engine")
    p.add_argument("--ref", help="build this commit into tools/engines instead of the working tree")
    p.add_argument("--arch", default="native")
    p = add("test", cmd_test, "build and run all tests")
    p.add_argument("--quick", action="store_true", help="without perft")
    p.add_argument("--arch", default="native")
    p = add("bench", cmd_bench, "speed and search signature of one or more engines")
    p.add_argument("engines", nargs="*")
    p.add_argument("--runs", type=int, default=5)
    p.add_argument("--net")

    p = add("generate", cmd_generate, "generate self-play training data", run=True)
    for o in ("games", "per-shard", "nodes", "threads"):
        p.add_argument(f"--{o}", type=int)
    p.add_argument("--engine", default="HEAD")
    p.add_argument("--teacher", default="best", help="network that plays and scores (default: best; gen000 = hand-written)")
    p.add_argument("--max-disk-gb", type=float)
    data(add("dataset-info", cmd_dataset_info, "verify and summarise training data"))
    p = add("train", cmd_train, "train a network and verify its inference", run=True)
    data(p)
    p.add_argument("--hidden", type=int)
    p.add_argument("--epochs", type=int)
    p.add_argument("--batch", type=int)
    p.add_argument("--mirror", action="store_true")
    p.add_argument("--king-buckets", type=int, default=1, choices=(1, 4, 8))
    p.add_argument("--output-buckets", type=int, default=1, choices=(1, 2, 4, 8))
    p.add_argument("--epoch-positions", type=int, default=0)
    p.add_argument("--lr", type=float, default=1e-3)
    p.add_argument("--wd", type=float, default=0.01)
    p.add_argument("--wdl", type=float, default=0.25)
    p.add_argument("--patience", type=int, default=0)
    p.add_argument("--device", default="auto", choices=("auto", "cpu", "mps", "cuda"))
    p.add_argument("--threads", type=int, default=0)
    p = add("verify-net", cmd_verify_net, "compare the engine's network inference with an independent one")
    p.add_argument("net")
    p.add_argument("--engine", default="HEAD")

    p = add("match", cmd_match, "play a fixed number of games", run=True)
    dev(p), base(p), games(p)
    p.add_argument("--rounds", type=int, help="game pairs")
    p = add("sprt", cmd_sprt, "sequential test: is dev stronger than base?", run=True)
    dev(p), base(p), games(p)
    p.add_argument("--bounds", choices=SPRT_BOUNDS, default="gainer")
    p.add_argument("--elo0", type=float)
    p.add_argument("--elo1", type=float)
    p.add_argument("--alpha", type=float, default=0.05)
    p.add_argument("--beta", type=float, default=0.05)
    p.add_argument("--max-rounds", type=int)
    p = add("gauntlet", cmd_gauntlet, "rate dev against engines with published ratings", run=True)
    dev(p), games(p)
    p.add_argument("opponents", nargs="+", help="e.g. stash-30.0 weiss-1.3")
    p.add_argument("--rounds", type=int, help="game pairs per opponent")
    p.set_defaults(book="8moves_v3.pgn")
    p = add("tune", cmd_tune, "SPSA-tune search constants", run=True)
    p.add_argument("params", nargs="+")
    p.add_argument("--engine", default="HEAD")
    p.add_argument("--net")
    p.add_argument("--iterations", type=int)
    p.add_argument("--pairs", type=int)
    p.add_argument("--tc")
    p.add_argument("--concurrency", type=int)
    p.add_argument("--book", default=match.DEFAULT_BOOK)

    p = add("resume", cmd_resume, "continue an interrupted run")
    p.add_argument("run")
    p.add_argument("--max-hours", type=float)
    p = add("research-run", cmd_research_run, "run all steps of experiments/<name>.json; repeat to continue")
    p.add_argument("experiment")
    p.add_argument("--smoke", action="store_true", help="tiny workload that only checks the steps work")
    p.add_argument("--dry-run", action="store_true")
    p = add("register", cmd_register, "add a trained network to the registry as a candidate")
    p.add_argument("name")
    p.add_argument("train_run")
    p = add("promote", cmd_promote, "make a candidate the best network, given a passed SPRT")
    p.add_argument("name")
    p.add_argument("sprt_run")
    p = add("export", cmd_export, "write shareable records of completed runs")
    p.add_argument("runs", nargs="+")
    p.add_argument("--zip", help="also bundle records, games and networks")
    p = add("report", cmd_report, "Markdown table of recorded results")
    p.add_argument("runs", nargs="*")
    p.add_argument("--out")
    add("status", cmd_status, "list runs and networks")
    return ap


def main(argv: list[str] | None = None, smoke: bool = False, dry: bool = False) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if smoke:  # later options win, so this shrinks whatever the step asked for
        group = PROFILES["smoke"].get("match" if argv[0] == "gauntlet" else argv[0], {})
        argv += [x for k, v in group.items() for x in (f"--{k.replace('_', '-')}", str(v))]
    a = parser().parse_args(argv)
    a.argv = argv
    if a.command in PLANNED and not dry:
        a.argv = pin(argv, output(["git", "rev-parse", "--short=7", "HEAD"]).strip())
    if dry:
        a.dry_run = True
        if a.command not in PLANNED:
            return 0
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # `kill` saves the state like Ctrl-C
    try:
        return a.fn(a)
    except LabError as e:
        if dry:
            say(f"(cannot be planned yet: {e})")
            return 0
        print(f"error: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\ninterrupted", file=sys.stderr)
        return 130
