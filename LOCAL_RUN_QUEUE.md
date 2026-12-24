# Local run queue

Runs that need your own machine. **None of them has been run yet**; nothing in this repository claims a result from
them. Each is defined in `experiments/<name>.json` (question, hypothesis, decision rule, exact steps).

## Once

```sh
git fetch && git switch claude/lucid-shannon-9cin2i
python3 tools/endgame.py doctor
python3 tools/endgame.py setup --train      # fastchess, opening books, PyTorch in tools/.venv (about 1.5 GB)
python3 tools/endgame.py test               # send the last lines if anything fails
python3 tools/endgame.py bench --runs 10    # speed on your machine
```

Keep the machine on mains power with the lid open: macOS sleeps on battery with the lid closed whatever a program asks
for, and every running game is then lost on time (the tools will call such a match *unreliable*).

## The queue, most useful first

Times are for 8 games at once on an Apple M4 class machine and are estimates. The plan printed at the start uses the
speed measured on yours. Add `--dry-run` to see it without starting.

| # | Command | Answers | Estimate |
|---|---|---|---|
| 1 | `python3 tools/endgame.py research-run local-gauntlet` | rating on the CCRL Blitz scale | 3–4 h |
| 2 | `python3 tools/endgame.py research-run local-gen002` | is a larger second-generation network better | data 6–10 h, training 1–4 h, test 1–12 h |
| 3 | `python3 tools/endgame.py research-run local-ltc-v1` | does the gain over v1.0 hold at 40+0.4 | under 1 h if the gain is large |
| 4 | `python3 tools/endgame.py research-run local-tune-lmr` | better search constants | 15 h |
| 5 | `python3 tools/endgame.py research-run local-smp` | value of 4 threads | 4 h |

- **Stop and continue:** press Ctrl-C once, any time. The same command continues. `--max-hours 8` on a single
  `generate`, `train`, `sprt` or `resume` command stops by itself.
- **Status:** `python3 tools/endgame.py status`
- **Disk:** run 2 needs about 2 GB, the others a few MB. **Memory:** under 4 GB.
- **Limits:** `--threads` or `--concurrency` set how many cores are used.

## What to send back

Each run ends by printing what to return. In general:

```sh
python3 tools/endgame.py export <run ids> --zip results.zip
```

The zip holds settings, hashes, machine type, results, games and networks. It contains no user name, host name or path
outside the repository, and no training data. Attach it to the next session, or commit `experiments/results/`.
