# How strong is each level of the website?

**Question.** What is the rating of each of the eight levels, on the CCRL Blitz scale?

**Method.** Each level plays through `level.mjs`, which loads the website's own WebAssembly engine, level settings and
rules, and adds the random moves as the page does. `run.py` lists the matches and the number of games, fixed before they
were played. Opponents are Stash versions with published CCRL ratings, at 10+0.1. The lowest levels are too weak for any
of them, so they are linked through matches against the next levels. All ratings are fitted together.

**Limits.**
- Random moves and a fixed depth are unlike anything on the CCRL list, so levels 1 to 3 are the least certain.
- These are ratings among engines. They are not Chess.com, Lichess or FIDE ratings.
- Levels 7 and 8 think for a fixed time, so they are weaker on a slower device and stronger on a faster one.
- Games start from an 8-move opening book, which spares the levels their own openings.
- The opponents play faster here than on the CCRL list, and the error bars do not include that.

**Result.** Not played yet.

`python3 research/levels/run.py` repeats it. It needs Node, the WebAssembly build and the Stash versions from
`tools/gauntlet/build_engine.sh`.
