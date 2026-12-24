#!/usr/bin/env python3
"""Trains an endgame evaluation network on the engine's own self-play data.

    train.py --data 'data/gen000/*.bin' --out runs/gen001/net [options]

The network predicts the game from the mover's side. Its target mixes the game
result r and the search score s:   t = wdl * r + (1 - wdl) * sigmoid(s / 400)
and the loss is (sigmoid(net) - t)^2.

Writes next to --out:
    .pt        checkpoint, resumable with --resume (bit-exact on the CPU)
    .nnue      quantised network of the best epoch by validation loss
    .jsonl     one line of metrics per epoch
    .json      architecture, configuration, data provenance, final metrics

A lower validation loss is not proof of a stronger engine: that takes games.
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import math
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch
import torch.nn.functional as F

import netfile
from dataset import Dataset, decode
from netfile import QA, QB, SCALE, Arch

# Weight clip keeps quantised values in range: |ft| * QA * 32 fits int16 and
# |out| * QB <= 128 (the engine's MAX_OUT_WEIGHT).
CLIP = 127 / 64
BIAS_CLIP = 60.0


def pick_device(name: str) -> torch.device:
    if name != "auto":
        return torch.device(name)
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


class Model(torch.nn.Module):
    def __init__(self, arch: Arch):
        super().__init__()
        self.arch = arch
        h = arch.hidden
        # Row `inputs` is the padding row (kept at zero).
        self.ft = torch.nn.Parameter(torch.randn(arch.inputs + 1, h) * 0.05)
        # With king buckets most (bucket, feature) pairs are rare. A shared
        # table learns what all buckets have in common; export folds it in.
        self.shared = torch.nn.Parameter(torch.zeros(netfile.PIECE_INPUTS + 1, h)) if arch.king_buckets > 1 else None
        self.ft_bias = torch.nn.Parameter(torch.zeros(h))
        self.out = torch.nn.Parameter(torch.randn(arch.output_buckets, 2 * h) * 0.05)
        self.out_bias = torch.nn.Parameter(torch.zeros(arch.output_buckets))
        self.clip()

    def feature_table(self) -> torch.Tensor:
        if self.shared is None:
            return self.ft
        base = self.shared[:-1].repeat(self.arch.king_buckets, 1)
        return self.ft + torch.cat([base, self.shared[-1:]])

    def forward(self, own, their, bucket):  # -> eval / SCALE
        table = self.feature_table()
        acc = [torch.clamp(F.embedding_bag(f, table, mode="sum", padding_idx=self.arch.inputs) + self.ft_bias, 0, 1) ** 2
               for f in (own, their)]
        return (torch.cat(acc, 1) * self.out[bucket]).sum(1) + self.out_bias[bucket]

    @torch.no_grad()
    def clip(self):
        limit = CLIP if self.shared is None else CLIP / 2  # the sum must stay in range
        self.ft.clamp_(-limit, limit)
        self.ft[-1].zero_()
        if self.shared is not None:
            self.shared.clamp_(-limit, limit)
            self.shared[-1].zero_()
        self.ft_bias.clamp_(-BIAS_CLIP, BIAS_CLIP)
        self.out.clamp_(-CLIP, CLIP)

    @torch.no_grad()
    def quantise(self) -> netfile.Net:
        def q(t, scale, dtype):
            return np.round(t.detach().cpu().double().numpy() * scale).astype(dtype)
        net = netfile.Net(self.arch, q(self.feature_table()[:-1], QA, np.int16), q(self.ft_bias, QA, np.int16),
                          q(self.out, QB, np.int16), q(self.out_bias, QA * QB, np.int32))
        net.check_ranges()
        return net


def target(score, result, wdl):
    return wdl * result + (1 - wdl) * torch.sigmoid(score / SCALE)


def tensors(rec, arch, dev):
    return [torch.from_numpy(x).to(dev) for x in decode(rec, arch)]


@torch.no_grad()
def validate(model, val, wdl, dev, batch=16384) -> dict:
    """Float loss, plus the loss and centipawn error of the integer network."""
    q = model.quantise()
    ft = torch.from_numpy(np.vstack([q.ft, np.zeros((1, q.arch.hidden), np.int16)]).astype(np.float64))
    out, bias = torch.from_numpy(q.out.astype(np.float64)), torch.from_numpy(q.out_bias.astype(np.float64))
    ft_bias = torch.from_numpy(q.ft_bias.astype(np.float64))
    n = loss = qloss = err = 0.0
    worst = 0.0
    for at in range(0, len(val), batch):
        own, their, bucket, score, result = tensors(val[at:at + batch], model.arch, dev)
        p = model(own, their, bucket)
        t = target(score, result, wdl)
        loss += float(((torch.sigmoid(p) - t) ** 2).sum())
        # Exact integer arithmetic (doubles hold these sums without rounding).
        c = torch.cat([torch.clamp(F.embedding_bag(f.cpu(), ft, mode="sum", padding_idx=q.arch.inputs) + ft_bias, 0, QA)
                       for f in (own, their)], 1)
        b = bucket.cpu()
        cp = torch.trunc((torch.trunc((c * c * out[b]).sum(1) / QA) + bias[b]) * SCALE / (QA * QB))
        qloss += float(((torch.sigmoid(cp / SCALE) - t.cpu().double()) ** 2).sum())
        d = (cp - p.cpu().double() * SCALE).abs()
        err += float(d.sum())
        worst = max(worst, float(d.max()))
        n += len(own)
    return {"val_loss": loss / n, "val_loss_quantised": qloss / n, "quantisation_mean_cp": err / n,
            "quantisation_max_cp": worst}


def sha256(path: str) -> str:
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def save_json(path: str, obj) -> None:
    with open(path + ".tmp", "w") as f:
        json.dump(obj, f, indent=1)
        f.write("\n")
    os.replace(path + ".tmp", path)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", action="append", required=True, help="shard glob (repeatable)")
    ap.add_argument("--out", required=True, help="output prefix")
    ap.add_argument("--hidden", type=int, default=256)
    ap.add_argument("--mirror", action="store_true", help="flip the board so the own king is on files a-d")
    ap.add_argument("--king-buckets", type=int, default=1, choices=sorted(netfile.KING_LAYOUTS))
    ap.add_argument("--output-buckets", type=int, default=1, choices=(1, 2, 4, 8))
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--epoch-positions", type=int, default=0, help="per epoch; 0 = size of the data")
    ap.add_argument("--batch", type=int, default=16384)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--final-lr", type=float, default=0.01, help="last learning rate as a fraction of --lr")
    ap.add_argument("--wd", type=float, default=0.01)
    ap.add_argument("--grad-clip", type=float, default=1.0)
    ap.add_argument("--wdl", type=float, default=0.25, help="weight of the game result in the target")
    ap.add_argument("--val-permille", type=int, default=20)
    ap.add_argument("--val-max", type=int, default=200_000)
    ap.add_argument("--patience", type=int, default=0, help="stop after this many epochs without improvement (0 = off)")
    ap.add_argument("--max-seconds", type=float, default=0, help="stop cleanly after an epoch once this is exceeded")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--device", default="auto", choices=("auto", "cpu", "mps", "cuda"))
    ap.add_argument("--threads", type=int, default=0, help="CPU threads (0 = PyTorch's choice)")
    ap.add_argument("--engine", help="engine binary: verify every shard's checksum first (recommended)")
    ap.add_argument("--resume", action="store_true")
    a = ap.parse_args()

    if a.threads:
        torch.set_num_threads(a.threads)
    if a.king_buckets > 1 and not a.mirror:
        ap.error("--king-buckets needs --mirror")
    try:
        arch = Arch(a.hidden, a.mirror, a.king_buckets, a.output_buckets, netfile.king_layout(a.king_buckets))
    except ValueError as e:
        ap.error(str(e))
    dev = pick_device(a.device)
    paths = [p for g in a.data for p in glob.glob(g)]
    for i in range(0, len(paths) if a.engine else 0, 100):
        p = subprocess.run([a.engine, "shardinfo", *paths[i:i + 100]], capture_output=True, text=True)
        if p.returncode:
            sys.exit("damaged training data:\n" + "\n".join(l for l in p.stdout.splitlines() if "INVALID" in l))
    data = Dataset(paths, a.val_permille)
    val, leaked = data.validation(a.val_max)
    if not len(val):
        sys.exit("the validation split is empty: generate more games or raise --val-permille")
    steps = max(1, math.ceil((a.epoch_positions or data.total) / a.batch))
    # What must not change between a run and its resumption.
    config = {k: v for k, v in vars(a).items() if k not in ("resume", "max_seconds", "threads", "out", "data", "patience", "engine")}
    config["shards"] = hashlib.sha256(
        "".join(f"{s.seed}:{s.first_game}:{s.checksum:x};" for s in data.shards).encode()).hexdigest()
    print(f"{arch.describe()} on {dev}; {len(data.shards)} shards, {data.total:,} positions; validation {len(val):,} "
          f"({leaked:,} dropped because training games contain them); {steps} steps of {a.batch} per epoch", flush=True)

    torch.manual_seed(a.seed)
    model = Model(arch).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=a.wd)
    total = a.epochs * steps
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: a.final_lr + (1 - a.final_lr) * 0.5 * (1 + math.cos(math.pi * min(s, total) / total)))
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    ckpt, history, best, first = a.out + ".pt", [], {"val_loss_quantised": math.inf, "epoch": 0}, 0
    if os.path.exists(ckpt):
        if not a.resume:
            sys.exit(f"{ckpt} exists: pass --resume to continue it or choose another --out")
        st = torch.load(ckpt, map_location=dev, weights_only=True)
        if st["config"] != config:
            changed = [k for k in config if st["config"].get(k) != config[k]]
            sys.exit(f"cannot resume: these settings differ from the checkpoint: {', '.join(changed)}")
        model.load_state_dict(st["model"])
        opt.load_state_dict(st["opt"])
        sched.load_state_dict(st["sched"])
        history, best, first = st["history"], st["best"], st["epoch"]
        print(f"resumed after epoch {first}", flush=True)

    start = time.time()
    with ThreadPoolExecutor(2) as pool:
        def load(epoch: int, i: int):
            # Seeded per batch, so a resumed run sees exactly the same data.
            return decode(data.batch(np.random.default_rng([a.seed, epoch, i]), a.batch), arch)

        for epoch in range(first, a.epochs):
            if a.patience and epoch - best["epoch"] >= a.patience and epoch:
                print(f"early stop: no improvement since epoch {best['epoch']}", flush=True)
                break
            t0, run = time.time(), 0.0
            pending = [pool.submit(load, epoch, i) for i in range(min(4, steps))]
            for i in range(steps):
                own, their, bucket, score, result = (torch.from_numpy(x).to(dev) for x in pending.pop(0).result())
                if i + 4 < steps:
                    pending.append(pool.submit(load, epoch, i + 4))
                loss = torch.mean((torch.sigmoid(model(own, their, bucket)) - target(score, result, a.wdl)) ** 2)
                opt.zero_grad(set_to_none=True)
                loss.backward()
                if a.grad_clip:
                    torch.nn.utils.clip_grad_norm_(model.parameters(), a.grad_clip)
                opt.step()
                sched.step()
                model.clip()
                run += loss.item()
            if not math.isfinite(run):
                sys.exit("training diverged (loss is not finite); the last checkpoint is intact")
            m = {"epoch": epoch + 1, "train_loss": run / steps, **validate(model, val, a.wdl, dev),
                 "lr": sched.get_last_lr()[0], "positions_per_s": round(steps * a.batch / (time.time() - t0))}
            history.append(m)
            improved = m["val_loss_quantised"] < best["val_loss_quantised"]
            if improved:
                best = m
                netfile.save(model.quantise(), a.out + ".nnue")
            state = {"model": model.state_dict(), "opt": opt.state_dict(), "sched": sched.state_dict(),
                     "history": history, "best": best, "epoch": epoch + 1, "config": config}
            torch.save(state, ckpt + ".tmp")
            os.replace(ckpt + ".tmp", ckpt)
            with open(a.out + ".jsonl", "w") as f:
                f.writelines(json.dumps(x) + "\n" for x in history)
            print(f"epoch {epoch + 1}/{a.epochs} train {m['train_loss']:.6f} val {m['val_loss']:.6f} "
                  f"int {m['val_loss_quantised']:.6f} (off by {m['quantisation_mean_cp']:.2f} cp, max "
                  f"{m['quantisation_max_cp']:.0f}) lr {m['lr']:.1e} {m['positions_per_s']:,} pos/s"
                  f"{' *' if improved else ''}", flush=True)
            if a.max_seconds and time.time() - start > a.max_seconds and epoch + 1 < a.epochs:
                print(f"time limit: stopped after epoch {epoch + 1}; continue with --resume", flush=True)
                break

    save_json(a.out + ".json", {
        "architecture": arch.describe(), "network": os.path.basename(a.out) + ".nnue",
        "sha256": sha256(a.out + ".nnue"), "config": config, "best": best, "epochs_done": len(history),
        "finished": len(history) == a.epochs, "torch": torch.__version__, "device": str(dev),
        "data": {"positions": data.total, "validation_positions": len(val), "validation_leaks_removed": leaked,
                 "shards": len(data.shards), "games": sum(s.games for s in data.shards),
                 "seeds": sorted({s.seed for s in data.shards}), "engines": sorted({s.engine for s in data.shards}),
                 "teacher_nets": sorted({f"{s.net_hash:016x}" for s in data.shards}),
                 "soft_nodes": sorted({s.soft_nodes for s in data.shards})}})
    print(f"best epoch {best['epoch']}: {a.out}.nnue", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
