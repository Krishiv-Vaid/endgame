# How likely is a win at a given score?

**Question.** Given the engine's score and the number of pieces, what are the chances of a win, a draw and a loss in games
of this engine against itself? This is what `UCI_ShowWDL` prints.

**Model.** With score `s` in centipawns for the side to move, piece count `p` and `x = (p − 17)/15`:

    P(win)  = σ((s − a(x)) / b(x)),
    P(loss) = σ((−s − a(x)) / b(x)),        P(draw) = 1 − P(win) − P(loss),

with `σ(t) = 1/(1 + e⁻ᵗ)` and `a, b` cubic polynomials. `a` is the score at which a win becomes an even bet, `b` how
sharply chances change around it. The form is symmetric for both sides, and wins and losses cannot add up to more than
one while `a ≥ 0`. This is the usual logistic model for engine scores (Stockfish documents one like it); the numbers
are fitted here.

**Method.** Maximum likelihood on self-play positions, one in ten games held out. Reported for the held-out games: log
loss against simpler models, and a reliability table (predicted against observed).

**Limits.** The labels are games between equal, imperfect engines at a few thousand nodes per move. At longer thinking
time draws are more likely. For human games the curve is much flatter, so the game review keeps the curve Lichess fitted
to human games.

`fit.py <shards> --name NAME` writes `NAME.md` and prints the C++ constants.

**In use:** [gen001-15k](gen001-15k.md), fitted to 15,000 games with the first network. On its held-out games the log loss
is 0.646; the constants fitted to the hand-written evaluation give 0.927 there, so a new default network needs a new fit.
