#pragma once

#include "history.h"
#include "movegen.h"

namespace endgame {

// Hands out the legal moves of a position one at a time, best guess first:
//   hash move, winning captures, quiet moves (killers and history first),
//   losing captures.
// Each group is generated and scored only when it is reached, so a cutoff on
// the hash move costs no move generation at all.
class MovePicker {
public:
    // Main search. `cont` are the continuation tables of the moves 1, 2 and 4
    // plies back.
    MovePicker(const Position& pos, Move tt_move, const Histories& hist, const Move* killers, Move counter,
               const PieceToHistory* const* cont);
    // Captures and queen promotions only (quiescence, ProbCut), or everything
    // when `evasions` is set.
    MovePicker(const Position& pos, Move tt_move, const Histories& hist, bool evasions);

    Move next();                          // Move::none() when finished
    void skip_quiets() { skip_ = true; }  // late-move pruning
    // The move last returned came from the losing-captures group.
    bool in_bad_captures() const { return stage_ == BAD_CAPTURES; }

private:
    enum Stage { TT_MOVE, GEN_CAPTURES, GOOD_CAPTURES, GEN_QUIETS, QUIETS, BAD_CAPTURES, DONE };

    void score_captures();
    void score_quiets();
    Move pick();

    const Position& pos_;
    const Histories& hist_;
    Move tt_move_;
    const Move* killers_ = nullptr;
    Move counter_ = Move::none();
    const PieceToHistory* const* cont_ = nullptr;
    bool captures_only_ = false;
    bool skip_ = false;
    Stage stage_ = TT_MOVE;

    MoveList list_;
    int scores_[MAX_MOVES];
    int next_ = 0;
    Move bad_[MAX_MOVES];
    int bad_count_ = 0, bad_next_ = 0;
};

}  // namespace endgame
