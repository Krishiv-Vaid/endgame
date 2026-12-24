#pragma once

#include <algorithm>
#include <cmath>

#include "types.h"

namespace endgame {

struct Wdl {
    int win, draw, loss;  // permille, sum 1000
};

// Chances of the side to move in games of this engine against itself, from its
// score and the number of pieces. Model, fit and limits:
// research/win-probability.
inline Wdl win_draw_loss(int score, int pieces) {
    if (score >= VALUE_MATE_IN_MAX_PLY) return {1000, 0, 0};
    if (score <= VALUE_MATED_IN_MAX_PLY) return {0, 0, 1000};
    constexpr double A[4] = {152.20, -171.56, 663.52, -568.52};
    constexpr double B[4] = {142.24, 108.54, 161.62, -258.45};
    const double x = (pieces - 17) / 15.0;
    const double a = A[0] + x * (A[1] + x * (A[2] + x * A[3]));
    const double b = B[0] + x * (B[1] + x * (B[2] + x * B[3]));
    const int win = int(std::lround(1000 / (1 + std::exp((a - score) / b))));
    const int loss = int(std::lround(1000 / (1 + std::exp((a + score) / b))));
    return {win, std::max(0, 1000 - win - loss), loss};
}

}  // namespace endgame
