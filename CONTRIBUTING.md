# Contributing

- **Original code only.** Ideas from papers and the Chess Programming Wiki are welcome, with a reference. Code, weights,
  evaluation tables or training data from other engines are not.
- **Evidence.** A change that affects play needs a passed SPRT against the current version (`docs/testing.md`), and its
  record in `experiments/results/`. Failed tests are recorded too. A change that should not affect play must leave the
  `bench` node count unchanged.
- **New search ideas** get a switch or constant in `src/params.h`, so they can be tested without two builds.
- **Tests.** `python3 tools/endgame.py test` must pass. Never weaken a test to make it pass.
- **Commits** say what changed and why, and `Bench: <nodes>` when the count changed.
- **Fair play.** Nothing that helps in a game in progress: no overlays, no reading of live games.
