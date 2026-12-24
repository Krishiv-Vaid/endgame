# Neural evaluation

Code: `src/nnue/` (inference), `tools/trainer/` (training and an independent NumPy implementation of the inference).
The idea of an efficiently updatable network is Yu Nasu's (2018). Architecture notation: `(4x768hm -> 512)x2 -> 8`
means 4 king buckets of 768 inputs with horizontal mirroring, 512 hidden values per side, 8 output buckets.

## Function

For each side `c`, every piece on the board is one active input

    index = (bucket(king of c)·12 + 6·[piece is the opponent's] + type)·64 + square,

with squares seen from `c`'s side of the board and, with mirroring, flipped so that `c`'s king is on files a–d. The
*accumulator* of `c` is `a_c = b + Σ W[index]` over all pieces. With `f(x) = clamp(x, 0, 1)²` (SCReLU) the evaluation
for the side to move is

    y = Σᵢ f(a_us[i])·v_us[i] + Σᵢ f(a_them[i])·v_them[i] + v₀,      centipawns = 400·y,

with one output row `v` per piece-count bucket `⌊(pieces − 1)·B/32⌋`.

## Integers

Weights are rounded to integers: `W, b` with scale `QA = 255`, `v` with `QB = 64`. Then with `c = clamp(a, 0, 255)`

    S = Σ c²·v          scale QA²·QB = 4 161 600
    cp = trunc((trunc(S / QA) + v₀)·400 / (QA·QB)),      v₀ stored with scale QA·QB.

**Why nothing overflows.**
- Accumulator: at most 32 pieces, and the loader checks `max|b| + 32·max|W| ≤ 32767`. So every partial sum fits
  int16, in any order of updates.
- `c·v` fits int16 because `|v| ≤ 128` gives `255·128 = 32 640`. The kernel computes `c·v` in int16 and multiplies by `c`
  with a pairwise multiply-add into int32: `(c·v)·c` instead of `c²·v`, which would need 32-bit factors.
- One term is at most `32 640·255 ≈ 8.32·10⁶`, so an int32 lane holds 258 of them. With at most 1024 hidden values over
  at least 4 lanes a lane adds at most 256. Lanes are summed in int64.

The loader refuses files that break these limits; training clips weights so that they never do. The score is finally
clamped below the mate range.

Rounding error is measured during training on the validation set, not assumed: both the integer and the float network
are evaluated, and the *integer* loss selects the best epoch.

## Incremental update

A move changes 2 to 4 inputs per side, so `a` is updated by adding and subtracting a few rows instead of summing 32.
Updates are lazy: making a move only marks the entry stale, and an evaluation walks back to the nearest computed
ancestor. When a king move changes the king's bucket or mirroring, that side's inputs all change. Then the accumulator is
rebuilt from a cache which keeps, for each (side, mirroring, bucket), the last accumulator with its position, so only the
difference is applied.

## Vector code

AVX-512, AVX2, SSE2 (also WebAssembly), NEON and a scalar fallback. All give the same integers.

## How it is checked

1. Kernels against the scalar version on random and extreme values, for each compiled path.
2. 36 000+ evaluations along random games: lazy accumulators against `evaluate_reference`, a from-scratch loop.
3. `verify_net.py`: scalar, vector and NumPy results for a trained file on 400 positions. `endgame.py train` runs it
   and fails the run on any difference.
4. The NEON code runs under emulation in the cloud and natively in CI on macOS.

## File

`EGNNUE02`, described in `src/nnue/network.h`: architecture, bucket layout, FNV-1a checksum, weights. `EvalFile` accepts
a path, `<builtin>` (the network compiled into the binary, `networks/default.nnue`) or `hce` (the hand-written
evaluation).
