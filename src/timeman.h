#pragma once

#include <chrono>
#include <cstdint>
#include <vector>

#include "types.h"

namespace endgame {

using TimePoint = std::int64_t;  // milliseconds

inline TimePoint now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

struct SearchLimits {
    TimePoint time[COLOR_NB] = {0, 0};
    TimePoint inc[COLOR_NB] = {0, 0};
    int movestogo = 0;
    int depth = 0;
    TimePoint movetime = 0;
    std::uint64_t nodes = 0;       // hard node limit
    std::uint64_t soft_nodes = 0;  // no new iteration after this many nodes
    int mate = 0;                  // stop once a mate in this many moves is found
    int multipv = 1;
    bool infinite = false;
    bool ponder = false;
    TimePoint start_time = 0;  // when "go" arrived; 0 = when the search starts
    Move exclude = Move::none();  // root move to leave out (finds the second-best move)

    std::vector<Move> searchmoves;  // restrict the root to these moves (empty = all)
    // A clock was given, even one that reads zero or below: the engine must
    // then move at once, not think for ever.
    bool has_clock = false;

    bool use_time() const { return has_clock || time[WHITE] || time[BLACK] || movetime; }
};

// Soft limit: don't start another iteration after it. Hard limit: abort the
// search mid-iteration.
class TimeManager {
public:
    void init(const SearchLimits& limits, Color us, TimePoint start, int move_overhead);
    TimePoint elapsed() const { return now_ms() - start_; }
    TimePoint soft() const { return soft_; }
    TimePoint hard() const { return hard_; }
    bool enabled() const { return enabled_; }
    // Soft limit after an iteration: shorter when the best move has been stable
    // and took most of the effort, longer when it keeps changing or its score
    // is falling. Never beyond the hard limit.
    //   stability    iterations since the best move last changed
    //   score_drop   centipawns lost since the previous iteration
    //   best_effort  share of the nodes spent on the best move, 0..1
    TimePoint adjusted_soft(int stability, int score_drop, double best_effort) const;

private:
    TimePoint start_ = 0;
    TimePoint soft_ = 0;
    TimePoint hard_ = 0;
    bool enabled_ = false;
    bool fixed_ = false;  // movetime: use all of it
};

}  // namespace endgame
