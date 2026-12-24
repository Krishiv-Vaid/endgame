#pragma once

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <cstring>

#include "position.h"

namespace endgame {

constexpr int HISTORY_MAX = 16384;

// Moves h towards +-HISTORY_MAX; the closer it already is, the smaller the
// step, so old results fade as new ones arrive (h' = h + b - h|b|/MAX).
inline void update_history(std::int16_t& h, int bonus) {
    bonus = std::clamp(bonus, -HISTORY_MAX, HISTORY_MAX);
    h = std::int16_t(h + bonus - h * std::abs(bonus) / HISTORY_MAX);
}

using PieceToHistory = std::int16_t[PIECE_NB][SQUARE_NB];

constexpr int CORR_SIZE = 16384;       // entries per side, a power of two
constexpr int CORR_GRAIN = 256;        // stored correction units per centipawn
constexpr int CORR_LIMIT = 64 * CORR_GRAIN;

// Everything one search thread has learnt about move quality. Private to the
// thread: sharing would need atomics in the hottest loops, and different
// histories are what make Lazy SMP threads explore different trees.
struct Histories {
    std::int16_t main[COLOR_NB][SQUARE_NB * SQUARE_NB];                    // [stm][from-to]
    std::int16_t capture[PIECE_NB][SQUARE_NB][PIECE_TYPE_NB + 1];          // [piece][to][victim]
    PieceToHistory continuation[PIECE_NB][SQUARE_NB];                      // [earlier move][this move]
    PieceToHistory no_move;                                                // stands in when there is none
    Move counter[PIECE_NB][SQUARE_NB];
    // Running average of (search score - static eval), keyed by structure.
    std::int16_t pawn_corr[COLOR_NB][CORR_SIZE];
    std::int16_t non_pawn_corr[COLOR_NB][COLOR_NB][CORR_SIZE];             // [stm][whose pieces]

    void clear() { std::memset(static_cast<void*>(this), 0, sizeof(*this)); }
};

inline int from_to(Move m) { return m.raw() & 4095; }

inline PieceType captured_type(const Position& pos, Move m) {
    if (m.is_en_passant()) return PAWN;
    return m.is_capture() ? type_of(pos.piece_on(m.to())) : NO_PIECE_TYPE;
}

}  // namespace endgame
