# What is each search technique worth?

**Question.** How much strength does the engine lose when one technique is switched off, all else equal?

**Method** (fixed on 2026-12-24, before any game)

- Engine: one binary, hand-written evaluation. "Dev" has one switch off, "base" is the default.
- 20,000 nodes per move, no clock. This measures the quality of the search tree, and is independent of the machine and
  of other load. It leaves out what a technique costs in time per node.
- 200 game pairs per switch, UHO_Lichess_4852_v1 openings, each played with both colours, seed 100.
- Reported: Elo difference with its 95% interval from the pentanomial counts.
- With 26 comparisons about one interval in twenty misses the true value. A technique counts as *useful here* only if
  its whole interval is below −10 Elo, as *harmful here* only if it is above 0. Everything else is "not shown".
- Techniques interact. The loss from removing one is not what it would add to a bare engine, and the losses do not add
  up.

**Expectations.** Late move reductions, null move, history and the hash cutoff cost the most. Several others will not
show a clear effect with 400 games: the interval is about ±30 Elo.

Run it: `python3 research/ablation/run.py <commit>` (resumable, about an hour on 4 cores).
