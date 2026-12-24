#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "history.h"
#include "movegen.h"
#include "nnue/network.h"
#include "position.h"
#include "threads.h"
#include "timeman.h"
#include "tt.h"

namespace endgame {

struct RootMove {
    Move move = Move::none();
    int score = -VALUE_INF;           // from the current iteration
    int previous = -VALUE_INF;        // from the last finished one
    int seldepth = 0;
    std::uint64_t nodes = 0;          // spent below this move, all iterations
    std::vector<Move> pv;
};

struct SearchResult {
    Move best = Move::none();
    Move ponder = Move::none();
    int score = 0;
    int depth = 0;
    std::uint64_t nodes = 0;
    std::vector<RootMove> lines;      // the best `multipv` moves, best first
};

struct StackEntry {
    int static_eval = VALUE_NONE;     // corrected; VALUE_NONE when in check
    Move move = Move::none();         // move being searched from here
    Move excluded = Move::none();     // left out by a singular search
    Move killers[2] = {Move::none(), Move::none()};
    PieceToHistory* cont = nullptr;   // continuation table selected by `move`
    int double_exts = 0;
};

class Engine;

// One search thread: position, histories, accumulators and stack are its own;
// only the transposition table and the stop flags are shared.
class Worker {
public:
    Worker(Engine& engine, int id);

    void clear_history() { hist_->clear(); }
    void prepare(const Position& root, const SearchLimits& limits, const TimeManager& tm);
    void iterate(bool print);  // iterative deepening until a limit or a stop

    std::uint64_t nodes() const { return nodes_.load(std::memory_order_relaxed); }
    int completed_depth() const { return completed_depth_; }
    const std::vector<RootMove>& root_moves() const { return root_moves_; }

private:
    friend class Engine;
    enum NodeType { NON_PV, PV };
    static constexpr int STACK_OFFSET = 6;  // so ply - 4 is always addressable

    template <NodeType NT>
    int search(int alpha, int beta, int depth, int ply, bool cut_node);
    template <NodeType NT>
    int qsearch(int alpha, int beta, int ply);
    int search_root_window(int depth, int previous);

    // Static evaluation at `ply` (NNUE when a network is loaded, else HCE).
    int eval(int ply);
    int corrected(int raw_eval) const;
    void update_correction(int depth, int diff);
    void make(Move m, int ply);
    void unmake() { pos_.unmake_move(); }

    int quiet_history(Move m, const StackEntry* ss) const;
    void update_quiet(Move m, StackEntry* ss, int bonus);
    void update_capture(Move m, int bonus);

    void count_node();
    void check_limits();
    void update_pv(int ply, Move m);
    void print_info(int depth) const;

    Engine& engine_;
    const int id_;
    Position pos_;
    SearchLimits limits_;
    TimeManager tm_;
    std::vector<RootMove> root_moves_;
    int pv_index_ = 0;  // MultiPV line being searched

    std::atomic<std::uint64_t> nodes_{0};
    std::uint64_t next_check_ = 0;
    int seldepth_ = 0;
    bool stop_flag_ = false;
    int root_depth_ = 0;
    int completed_depth_ = 0;
    int null_min_ply_ = 0;  // null moves are off above this ply during verification

    StackEntry stack_[MAX_PLY + STACK_OFFSET + 8];
    std::unique_ptr<Histories> hist_;
    // NNUE accumulators per ply, brought up to date lazily from the nearest
    // computed ancestor when a position is evaluated.
    std::unique_ptr<nnue::AccumulatorStack> acc_;
    const nnue::Network* net_ = nullptr;
    Move pv_[MAX_PLY + 2][MAX_PLY + 2];
    int pv_len_[MAX_PLY + 2] = {};
};

// Owns the TT, options and the search threads; the UCI layer talks to this.
class Engine {
public:
    Engine();
    ~Engine();

    void set_hash(std::size_t mb);
    void set_threads(int n);
    int threads() const { return int(workers_.size()); }
    void new_game();
    int move_overhead = 10;
    int multipv = 1;
    bool show_wdl = false;

    // Asynchronous search for UCI: prints info lines and "bestmove".
    void go(const Position& pos, const SearchLimits& limits);
    void stop();       // request stop and wait for bestmove
    void ponderhit();  // switch from pondering to normal timing
    void wait();       // block until the current search finished
    bool searching() const { return searching_; }

    // Synchronous search (bench, datagen, WebAssembly). `print` controls info output.
    SearchResult search(const Position& pos, const SearchLimits& limits, bool print);

    std::uint64_t total_nodes() const;
    TranspositionTable& tt() { return tt_; }
    std::atomic<bool> stop_requested{false};
    std::atomic<bool> pondering{false};
    std::atomic<bool> helpers_stop{false};  // the main thread is done

private:
    SearchResult run(const Position& pos, const SearchLimits& limits, bool print);

    TranspositionTable tt_;
    std::vector<std::unique_ptr<Worker>> workers_;
    NativeThread thread_;
    std::atomic<bool> searching_{false};
};

// The UCI thread and the search thread both print. Whoever writes to stdout
// while a search may be running holds this lock; print_line takes it.
std::mutex& output_mutex();
void print_line(const std::string& line);

std::string score_to_uci(int v);

}  // namespace endgame
