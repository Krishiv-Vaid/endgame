"""Paths, processes, machine facts and resumable run directories."""
from __future__ import annotations

import contextlib
import datetime
import hashlib
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUNS = ROOT / "runs"
EXE = ".exe" if os.name == "nt" else ""


class LabError(Exception):
    """A problem the user can act on. Printed without a traceback; exit code 1."""


def say(msg: str = "") -> None:
    print(msg, flush=True)


def rel(path) -> str:
    """Path relative to the repository when inside it: no home directories in records."""
    p = Path(path).resolve()
    try:
        return p.relative_to(ROOT).as_posix()
    except ValueError:
        return str(p)


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def write_json(path: Path, obj) -> None:
    """Never leaves a half-written file behind."""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, indent=1) + "\n")
    os.replace(tmp, path)


def read_json(path: Path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        raise LabError(f"{rel(path)} does not exist") from None
    except json.JSONDecodeError as e:
        raise LabError(f"{rel(path)} is not valid JSON: {e}") from None


def output(cmd, **kw) -> str:
    """Runs a short command and returns its stdout; failure is an error."""
    cmd = [str(c) for c in cmd]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT, **kw)
    except FileNotFoundError:
        raise LabError(f"{cmd[0]} is not installed or not built") from None
    except subprocess.TimeoutExpired:
        raise LabError(f"no answer within {kw.get('timeout')} s: {' '.join(cmd)}") from None
    if p.returncode:
        raise LabError(f"{' '.join(cmd)} failed with exit code {p.returncode}:\n{(p.stdout + p.stderr)[-2000:]}")
    return p.stdout


def stream(cmd, log: Path | None = None, echo: bool = True, watch=None, stop=None) -> int:
    """Runs a long command, echoing and logging its output. Ctrl-C is passed on
    as a polite interrupt, so the command can save its state. `watch(line)` sees
    every line; when `stop()` returns true the command is interrupted."""
    cmd = [str(c) for c in cmd]
    flags = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    out = open(log, "a", buffering=1) if log else contextlib.nullcontext()
    with out as f:
        try:
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=ROOT,
                                 errors="replace", bufsize=1, **flags)
        except FileNotFoundError:
            raise LabError(f"{cmd[0]} is not installed or not built") from None
        interrupted = False

        def interrupt():
            p.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
        try:
            while True:
                try:
                    line = p.stdout.readline()
                    if not line:
                        break
                    if f:
                        f.write(line)
                    if echo:
                        print(line, end="", flush=True)
                    if watch:
                        watch(line)
                    if stop and not interrupted and stop():
                        interrupted = True
                        interrupt()
                except KeyboardInterrupt:
                    if interrupted:
                        p.kill()
                        raise
                    interrupted = True
                    say("\ninterrupted: letting it save its state (press Ctrl-C again to kill it)")
                    interrupt()
            code = p.wait()
        finally:
            if p.poll() is None:
                p.kill()
    return 130 if interrupted else code


# --- machine ---------------------------------------------------------------

def _sysctl(name: str) -> str:
    try:
        return subprocess.run(["sysctl", "-n", name], capture_output=True, text=True).stdout.strip()
    except OSError:
        return ""


def machine() -> dict:
    """Hardware facts that matter for results. No host or user names."""
    cpu, fast, ram = platform.processor() or platform.machine(), os.cpu_count() or 1, 0
    if sys.platform == "darwin":
        cpu = _sysctl("machdep.cpu.brand_string") or cpu
        fast = int(_sysctl("hw.perflevel0.physicalcpu") or _sysctl("hw.physicalcpu") or fast)
        ram = int(_sysctl("hw.memsize") or 0)
    elif sys.platform.startswith("linux"):
        with contextlib.suppress(OSError):
            m = re.search(r"model name\s*: (.*)", Path("/proc/cpuinfo").read_text())
            cpu = m.group(1) if m else cpu
        with contextlib.suppress(OSError, ValueError):
            ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
        with contextlib.suppress(AttributeError):
            fast = len(os.sched_getaffinity(0))
    return {"cpu": cpu, "logical_cores": os.cpu_count() or 1, "fast_cores": fast, "ram_gb": round(ram / 2**30, 1),
            "os": f"{platform.system()} {platform.release()}", "arch": platform.machine(),
            "python": platform.python_version()}


def default_threads() -> int:
    """All performance cores. Efficiency cores would make games uneven."""
    return max(1, machine()["fast_cores"])


def free_gb(path: Path = ROOT) -> float:
    return shutil.disk_usage(path).free / 2**30


@contextlib.contextmanager
def keep_awake():
    """Stops the machine from sleeping during a run, where the OS has a tool for it."""
    cmd = None
    if sys.platform == "darwin" and shutil.which("caffeinate"):
        cmd = ["caffeinate", "-ims", "-w", str(os.getpid())]
    elif shutil.which("systemd-inhibit") and Path("/run/systemd/system").exists():
        cmd = ["systemd-inhibit", "--what=idle:sleep", "--why=endgame run", "sleep", "infinity"]
    p = None
    if cmd:
        with contextlib.suppress(OSError):
            p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        yield
    finally:
        if p:
            p.terminate()


def git_state() -> dict:
    return {"commit": output(["git", "rev-parse", "HEAD"]).strip(),
            "dirty": bool(output(["git", "status", "--porcelain", "--untracked-files=no"]).strip())}


def duration(seconds: float) -> str:
    seconds = int(seconds)
    if seconds < 90:
        return f"{seconds} s"
    return f"{seconds // 60} min" if seconds < 5400 else f"{seconds / 3600:.1f} h"


# --- runs ------------------------------------------------------------------

def _alive(pid: int) -> bool:
    if os.name == "nt":
        return str(pid) in subprocess.run(["tasklist", "/FI", f"PID eq {pid}"], capture_output=True, text=True).stdout
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    return True


class Run:
    """runs/<id>/: run.json (what was asked, on what, how it went) and result.json
    (only for a completed run). Starting an existing id continues it, and is
    refused if the settings differ: one id never mixes two experiments."""

    def __init__(self, run_id: str, kind: str, settings: dict):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", run_id):
            raise LabError(f"bad run id {run_id!r}: use letters, digits, '.', '_' and '-'")
        self.id, self.dir = run_id, RUNS / run_id
        self.file = self.dir / "run.json"
        self.resumed = self.file.exists()
        if self.resumed:
            self.info = read_json(self.file)
            old = self.info["settings"]
            if self.info["kind"] != kind or old != settings:
                diff = sorted(k for k in {*old, *settings} if old.get(k) != settings.get(k))
                raise LabError(f"run {run_id} already exists with other settings ({', '.join(diff) or 'kind'}): "
                               f"choose another --id")
        else:
            self.info = {"id": run_id, "kind": kind, "settings": settings, "status": "new", "created": now(),
                         "source": git_state(), "machine": machine(), "sessions": []}
        self.lock = self.dir / "lock"

    @property
    def done(self) -> bool:
        return self.info["status"] == "completed"

    def result(self) -> dict:
        return read_json(self.dir / "result.json")

    def __enter__(self):
        self.dir.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(self.lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            pid = int(self.lock.read_text() or 0)
            if pid and _alive(pid):
                raise LabError(f"run {self.id} is in use by process {pid}") from None
            self.lock.unlink()  # its owner died
            fd = os.open(self.lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        self.started = time.time()
        self.info["status"] = "running"
        self.info["sessions"].append({"started": now()})
        self.save()
        return self

    def save(self):
        write_json(self.file, self.info)

    def finish(self, result: dict) -> None:
        write_json(self.dir / "result.json", result)
        self.info["status"] = "completed"

    def __exit__(self, kind, exc, tb):
        if self.info["status"] == "running":
            self.info["status"] = "failed" if isinstance(exc, Exception) else "interrupted"
        self.info["error"] = str(exc) if isinstance(exc, Exception) else None
        self.info["sessions"][-1].update(ended=now(), seconds=round(time.time() - self.started, 1))
        self.save()
        self.lock.unlink(missing_ok=True)

    @property
    def seconds(self) -> float:
        return sum(s.get("seconds", 0) for s in self.info["sessions"])


def effective_status(run_dir: Path, info: dict) -> str:
    """`running` in the file is only true while its process lives."""
    if info["status"] != "running":
        return info["status"]
    with contextlib.suppress(OSError, ValueError):
        if _alive(int((run_dir / "lock").read_text())):
            return "running"
    return "interrupted"
