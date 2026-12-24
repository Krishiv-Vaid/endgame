#include "movepick.h"

#include <utility>

#include "params.h"

namespace endgame {

namespace {
constexpr int VICTIM_VALUE[7] = {100, 300, 300, 500, 900, 0, 0};
constexpr int KILLER_BONUS = 1 << 20;
}  // namespace

MovePicker::MovePicker(const Position& pos, Move tt_move, const Histories& hist, const Move* killers,
                       Move counter, const PieceToHistory* const* cont)
    : pos_(pos), hist_(hist), tt_move_(tt_move), killers_(killers), counter_(counter), cont_(cont) {
    if (!pos.is_legal(tt_move)) tt_move_ = Move::none();
}

MovePicker::MovePicker(const Position& pos, Move tt_move, const Histories& hist, bool evasions)
    : pos_(pos), hist_(hist), tt_move_(tt_move), captures_only_(!evasions) {
    if ((captures_only_ && !tt_move.is_noisy()) || !pos.is_legal(tt_move)) tt_move_ = Move::none();
}

void MovePicker::score_captures() {
    for (int i = 0; i < list_.count; ++i) {
        const Move m = list_[i];
        const PieceType victim = captured_type(pos_, m);
        const Piece mover = pos_.piece_on(m.from());
        // Most valuable victim first. Without capture history ties go to the
        // least valuable attacker.
        int s = VICTIM_VALUE[victim] * 64 - int(type_of(mover));
        if (params.CaptureHistory) s += hist_.capture[mover][m.to()][victim];
        if (m.is_promotion()) s += m.promotion_type() == QUEEN ? 1000 * 64 : -2000 * 64;
        scores_[i] = s;
    }
}

void MovePicker::score_quiets() {
    const Color us = pos_.side_to_move();
    for (int i = 0; i < list_.count; ++i) {
        const Move m = list_[i];
        const Piece mover = pos_.piece_on(m.from());
        int s = 0;
        if (params.History) s += 2 * hist_.main[us][from_to(m)];
        if (cont_)
            s += 2 * (*cont_[0])[mover][m.to()] + (*cont_[1])[mover][m.to()] + (*cont_[2])[mover][m.to()];
        if (killers_) {
            if (m == killers_[0]) s += 3 * KILLER_BONUS;
            else if (m == killers_[1]) s += 2 * KILLER_BONUS;
            else if (m == counter_) s += KILLER_BONUS;
        }
        if (m.is_promotion()) s -= 4 * KILLER_BONUS;  // under-promotion without a capture
        scores_[i] = s;
    }
}

// Selection sort, one step at a time: most nodes cut off early.
Move MovePicker::pick() {
    if (next_ >= list_.count) return Move::none();
    int best = next_;
    for (int i = next_ + 1; i < list_.count; ++i)
        if (scores_[i] > scores_[best]) best = i;
    std::swap(list_.moves[best], list_.moves[next_]);
    std::swap(scores_[best], scores_[next_]);
    return list_.moves[next_++];
}

Move MovePicker::next() {
    switch (stage_) {
        case TT_MOVE:
            stage_ = GEN_CAPTURES;
            if (tt_move_) return tt_move_;
            [[fallthrough]];

        case GEN_CAPTURES:
            generate<GEN_NOISY>(pos_, list_);
            score_captures();
            stage_ = GOOD_CAPTURES;
            [[fallthrough]];

        case GOOD_CAPTURES:
            while (Move m = pick()) {
                if (m == tt_move_) continue;
                // Losing captures and under-promotions wait until after the quiets.
                if (!pos_.see_ge(m, 0) || (m.is_promotion() && m.promotion_type() != QUEEN)) {
                    bad_[bad_count_++] = m;
                    continue;
                }
                return m;
            }
            stage_ = captures_only_ ? BAD_CAPTURES : GEN_QUIETS;
            if (captures_only_) return next();
            [[fallthrough]];

        case GEN_QUIETS:
            list_.count = 0;
            next_ = 0;
            if (!skip_) {
                generate<GEN_QUIET>(pos_, list_);
                score_quiets();
            }
            stage_ = QUIETS;
            [[fallthrough]];

        case QUIETS:
            if (!skip_)
                while (Move m = pick())
                    if (m != tt_move_) return m;
            stage_ = BAD_CAPTURES;
            [[fallthrough]];

        case BAD_CAPTURES:
            if (bad_next_ < bad_count_) return bad_[bad_next_++];
            stage_ = DONE;
            [[fallthrough]];

        case DONE: break;
    }
    return Move::none();
}

}  // namespace endgame
