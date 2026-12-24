"""Network registry (networks/registry.json).

Generation 0 is the hand-written evaluation. A network is registered after
training as a `candidate`; only a passed SPRT against the current best, with
exactly that file, makes it `best`."""
from __future__ import annotations

import shutil
from pathlib import Path

from .common import ROOT, LabError, Run, now, read_json, rel, say, sha256, write_json, RUNS

DIR = ROOT / "networks"
FILE = DIR / "registry.json"


def load() -> dict:
    return read_json(FILE) if FILE.exists() else {
        "best": "gen000", "networks": {"gen000": {"kind": "hand-written evaluation", "sha256": None, "status": "best"}}}


def register(name: str, train_run: str) -> None:
    reg = load()
    info = read_json(RUNS / train_run / "result.json")
    net = RUNS / train_run / "net.nnue"
    if sha256(net) != info["sha256"]:
        raise LabError(f"{rel(net)} is not the file the training run produced")
    old = reg["networks"].get(name)
    if old:
        if old["sha256"] == info["sha256"]:
            say(f"{name} is already registered")
            return
        raise LabError(f"{name} is taken by another network")
    reg["networks"][name] = {
        "kind": "nnue", "architecture": info["architecture"], "sha256": info["sha256"], "status": "candidate",
        "registered": now(), "train_run": train_run, "data": info["data"], "validation": info["best"],
        "training": info["config"], "source": info.get("source")}
    DIR.mkdir(exist_ok=True)
    shutil.copyfile(net, DIR / f"{name}.nnue")
    write_json(FILE, reg)
    say(f"registered {name} ({info['architecture']}) as a candidate")


def path_of(name: str) -> str:
    """File of a registered network, or "hce" for the hand-written evaluation."""
    reg = load()
    name = reg["best"] if name == "best" else name
    if name not in reg["networks"]:
        return name  # a plain path
    want = reg["networks"][name]["sha256"]
    if want is None:
        return "hce"
    return str(path_of_checked(name, want))


def path_of_checked(name: str, want: str) -> Path:
    """The file, preferably from networks/; the best one is also there as default.nnue."""
    found = [p for p in (DIR / f"{name}.nnue", DIR / "default.nnue") if p.exists()]
    for p in found:
        if sha256(p) == want:
            return p
    raise LabError(f"no file in {rel(DIR)}/ matches the registry's checksum of {name}; only the best network is in "
                   f"git, others come from their training run")


def promote(name: str, sprt_run: str) -> None:
    reg = load()
    net = reg["networks"].get(name)
    if not net:
        raise LabError(f"{name} is not registered")
    if reg["best"] == name:
        say(f"{name} is already the best network")
        return
    info, result = read_json(RUNS / sprt_run / "run.json"), read_json(RUNS / sprt_run / "result.json")
    if info["kind"] != "sprt" or info["status"] != "completed" or result["verdict"] != "passed":
        raise LabError(f"{sprt_run} is not a passed SPRT (verdict: {result.get('verdict')})")
    dev, base = (info["settings"]["players"][k] for k in ("dev", "base"))
    best = reg["networks"][reg["best"]]["sha256"]
    if dev["net_sha256"] != net["sha256"] or base["net_sha256"] != best:
        raise LabError(f"{sprt_run} did not test {name} against the current best network {reg['best']}")
    if result["sprt"]["elo0"] < 0:
        raise LabError("a non-regression test is not evidence of improvement")
    if dev["binary_sha256"] != base["binary_sha256"] or dev["options"] != base["options"]:
        raise LabError("the test changed more than the network")
    reg["networks"][reg["best"]]["status"] = "superseded"
    net.update(status="best", promoted=now(), evidence={
        "sprt_run": sprt_run, "against": reg["best"], "engine_commit": dev["commit"],
        "time_control": info["settings"]["tc"], "games": result["games"], "pentanomial": result["pentanomial"],
        "elo": result["statistics"]["elo"], "elo_95": [result["statistics"]["elo_low"], result["statistics"]["elo_high"]],
        "llr": result["sprt"]["llr"], "nelo_bounds": [result["sprt"]["elo0"], result["sprt"]["elo1"]]})
    reg["best"] = name
    shutil.copyfile(path_of_checked(name, net["sha256"]), DIR / "default.nnue")
    write_json(FILE, reg)
    say(f"{name} is the new best network and will be built into the engine (networks/default.nnue)")
