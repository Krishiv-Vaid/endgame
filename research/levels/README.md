# How strong is each level of the website?

**Question.** What is the rating of each of the eight levels, on the CCRL Blitz scale?

**Method.** Each level plays through `level.mjs`, which loads the website's own WebAssembly engine, level settings and
rules, and adds the random moves as the page does. `run.py` lists the matches and the number of games, fixed before they
were played. Opponents are Stash versions with published CCRL ratings, at 10+0.1. The lowest levels are too weak for any
of them, so they are linked through matches against the next levels. All ratings are fitted together.

**Change to the plan.** Stash 9, 11 and 13 were meant to be the lowest opponents. Their games against level 3 showed that
they sometimes stop answering: all 23 wins of level 3 in 100 games against Stash 9 were such forfeits. In a check with
up to 480 positions each, Stash 11, 12, 13 and 14 failed to answer 21, 18, 13 and 9 times, and Stash 17, 21, 25 and 28
never did. No game against a version before 17 is used. Levels 4 and 5 are linked through matches between levels and
against Stash 17 instead. 
**Change to the scoring.** One game of level 6 against Stash 17 reached bare kings, a draw, but Stash then overran its
clock and the match runner scored a win for level 6. The script first refused any such match. It now leaves such games
out, and refuses a match in which more than 2% of them ended that way. Counting that game as the win it was scored as
would move no rating by more than one point.

**Limits.**
- Random moves and a fixed depth are unlike anything on the CCRL list, so levels 1 to 3 are the least certain. They have no
  rated opponent of their own, and matches between versions of one engine tend to exaggerate differences.
- These are ratings among engines. They are not Chess.com, Lichess or FIDE ratings.
- Levels 7 and 8 think for a fixed time, so they are weaker on a slower device and stronger on a faster one.
- Games start from an 8-move opening book, which spares the levels their own openings.
- The opponents play faster here than on the CCRL list, and the error bars do not include that.

**Result.** Not played yet.

`python3 research/levels/run.py` repeats it. It needs Node, the WebAssembly build and the Stash versions from
`tools/gauntlet/build_engine.sh`.
