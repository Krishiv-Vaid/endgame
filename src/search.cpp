#include "search.h"

#include <algorithm>
#include <chrono>
#include <iostream>
#include <mutex>
#include <sstream>
#include <thread>

#include "eval_hce.h"
#include "movepick.h"
#include "params.h"
#include "wdl.h"

namespace endgame {

namespace {

constexpr int DELTA_VALUE[7] = {100, 320, 330, 500, 950, 0, 0};
constexpr int MAX_EVAL = VALUE_MATE_IN_MAX_PLY - 1;

// Can the stored bound replace a search with window (alpha, beta)?
bool bound_cuts(const TTProbe& t, int alpha, int beta) {
    if (!t.hit || t.score == VALUE_NONE) return false;
    return t.bound == BOUND_EXACT || (t.bound == BOUND_LOWER && t.score >= beta) ||
           (t.bound == BOUND_UPPER && t.score <= alpha);
}

}  // namespace

std::mutex& output_mutex() {
    static std::mutex m;
    return m;
}

void print_line(const std::string& line) {
    std::lock_guard<std::mutex> lock(output_mutex());
    std::cout << line << std::endl;
}

std::string score_to_uci(int v) {
    if (v >= VALUE_MATE_IN_MAX_PLY) return "mate " + std::to_string((VALUE_MATE - v + 1) / 2);
    if (v <= VALUE_MATED_IN_MAX_PLY) return "mate " + std::to_string(-(VALUE_MATE + v) / 2);
    return "cp " + std::to_string(v);
}

// ---------------------------------------------------------------------------
// Worker: setup, limits, output
// ---------------------------------------------------------------------------
Worker::Worker(Engine& engine, int id)
    : engine_(engine), id_(id), hist_(std::make_unique<Histories>()),
      acc_(std::make_unique<nnue::AccumulatorStack>()) {
    clear_history();
}

void Worker::prepare(const Position& root, const SearchLimits& limits, const TimeManager& tm) {
    pos_ = root;
    limits_ = limits;
    tm_ = tm;
    nodes_ = 0;
    next_check_ = 0;
    stop_flag_ = false;
    completed_depth_ = 0;
    null_min_ply_ = 0;
    for (StackEntry& e : stack_) {
        e = StackEntry{};
        e.cont = &hist_->no_move;
    }
    net_ = nnue::active();
    if (net_) acc_->reset(*net_, MAX_PLY + 8);

    // Root moves start in move-picker order.
    root_moves_.clear();
    const PieceToHistory* cont[3] = {&hist_->no_move, &hist_->no_move, &hist_->no_move};
    const TTProbe tte = engine_.tt().probe(pos_.key(), 0);
    MovePicker picker(pos_, tte.move, *hist_, nullptr, Move::none(), cont);
    while (Move m = picker.next()) {
        if (m == limits_.exclude) continue;
        if (!limits_.searchmoves.empty() &&
            std::find(limits_.searchmoves.begin(), limits_.searchmoves.end(), m) == limits_.searchmoves.end())
            continue;
        RootMove rm;
        rm.move = m;
        rm.pv = {m};
        root_moves_.push_back(std::move(rm));
    }
}

void Worker::count_node() {
    // Only this thread writes the counter, so no locked instruction is needed.
    const std::uint64_t n = nodes_.load(std::memory_order_relaxed) + 1;
    nodes_.store(n, std::memory_order_relaxed);
    if (n >= next_check_) check_limits();
}

void Worker::check_limits() {
    const std::uint64_t n = nodes();
    next_check_ = n + 1024;
    if (engine_.stop_requested.load(std::memory_order_relaxed) ||
        (id_ && engine_.helpers_stop.load(std::memory_order_relaxed))) {
        stop_flag_ = true;
        return;
    }
    if (id_) return;  // the main thread watches the limits for everyone
    if (limits_.nodes) {
        // Exact with one thread; checked every 1024 own nodes with more.
        const std::uint64_t used = engine_.threads() > 1 ? engine_.total_nodes() : n;
        if (used >= limits_.nodes && root_depth_ > 1) stop_flag_ = true;
        else if (limits_.nodes > used) next_check_ = std::min(next_check_, n + (limits_.nodes - used));
    }
    if (root_depth_ <= 1) return;  // always finish depth 1 so we have a move
    if (tm_.enabled() && !engine_.pondering.load(std::memory_order_relaxed) && tm_.elapsed() >= tm_.hard())
        stop_flag_ = true;
}

void Worker::update_pv(int ply, Move m) {
    pv_[ply][0] = m;
    const int child = pv_len_[ply + 1];
    for (int i = 0; i < child; ++i) pv_[ply][i + 1] = pv_[ply + 1][i];
    pv_len_[ply] = child + 1;
}

void Worker::print_info(int depth) const {
    const TimePoint elapsed = std::max<TimePoint>(0, tm_.elapsed());
    const std::uint64_t nodes = engine_.total_nodes();
    const std::uint64_t nps = nodes * 1000 / std::uint64_t(std::max<TimePoint>(1, elapsed));
    const int lines = std::min<int>(limits_.multipv, int(root_moves_.size()));
    for (int i = 0; i < lines; ++i) {
        const RootMove& rm = root_moves_[std::size_t(i)];
        const int score = rm.score != -VALUE_INF ? rm.score : rm.previous;
        if (score == -VALUE_INF) continue;
        std::ostringstream os;
        os << "info depth " << depth << " seldepth " << rm.seldepth << " multipv " << i + 1 << " score "
           << score_to_uci(score);
        if (engine_.show_wdl) {
            const Wdl w = win_draw_loss(score, popcount(pos_.pieces()));
            os << " wdl " << w.win << ' ' << w.draw << ' ' << w.loss;
        }
        os << " nodes " << nodes << " nps " << nps << " hashfull "
           << engine_.tt().hashfull() << " time " << elapsed << " pv";
        // Walk the PV on a copy so moves print in the right notation.
        Position p = pos_;
        for (Move m : rm.pv) {
            os << ' ' << p.move_to_uci(m);
            p.make_move(m);
        }
        print_line(os.str());
    }
}

// ---------------------------------------------------------------------------
// Iterative deepening
// ---------------------------------------------------------------------------
int Worker::search_root_window(int depth, int previous) {
    if (!params.Aspiration || depth < params.AspMinDepth || previous == -VALUE_INF || is_mate_score(previous))
        return search<PV>(-VALUE_INF, VALUE_INF, depth, 0, false);

    // Start with a narrow window around the last score and widen the side
    // that failed until the score fits.
    int delta = params.AspDelta;
    int alpha = std::max(previous - delta, -VALUE_INF);
    int beta = std::min(previous + delta, VALUE_INF);
    int reduction = 0;
    while (true) {
        const int score = search<PV>(alpha, beta, std::max(1, depth - reduction), 0, false);
        if (stop_flag_) return score;
        if (score <= alpha) {
            beta = (alpha + beta) / 2;
            alpha = std::max(score - delta, -VALUE_INF);
            reduction = 0;
        } else if (score >= beta) {
            beta = std::min(score + delta, VALUE_INF);
            reduction = std::min(reduction + 1, 3);  // a fail-high rarely needs full depth to resolve
        } else {
            return score;
        }
        delta += delta / 2;
        if (delta > 600) alpha = -VALUE_INF, beta = VALUE_INF;
        std::stable_sort(root_moves_.begin() + pv_index_, root_moves_.end(),
                         [](const RootMove& a, const RootMove& b) { return a.score > b.score; });
    }
}

void Worker::iterate(bool print) {
    const int max_depth = limits_.depth ? std::min(limits_.depth, MAX_PLY - 1) : MAX_PLY - 1;
    const int lines = std::min<int>(std::max(1, limits_.multipv), int(root_moves_.size()));
    auto by_score = [](const RootMove& a, const RootMove& b) { return a.score > b.score; };
    Move last_best = Move::none();
    int stability = 0;

    // Helper threads start one ply apart so they don't all repeat the main
    // thread's iterations in step.
    for (int depth = 1 + (id_ & 1); depth <= max_depth; ++depth) {
        root_depth_ = depth;
        for (RootMove& rm : root_moves_) {
            rm.previous = rm.score != -VALUE_INF ? rm.score : rm.previous;
            rm.score = -VALUE_INF;
        }
        const int previous_score = root_moves_[0].previous;
        const Move previous_best = root_moves_[0].move;

        for (pv_index_ = 0; pv_index_ < lines && !stop_flag_; ++pv_index_) {
            seldepth_ = 0;
            search_root_window(depth, root_moves_[std::size_t(pv_index_)].previous);
            // Also right after a stop: moves not finished this iteration have
            // score -INF and keep their old order behind those that were.
            std::stable_sort(root_moves_.begin() + pv_index_, root_moves_.end(), by_score);
        }
        std::stable_sort(root_moves_.begin(), root_moves_.begin() + lines, by_score);
        if (stop_flag_ && depth > 1) {
            if (print && root_moves_[0].move != previous_best) print_info(depth);
            break;
        }
        completed_depth_ = depth;
        if (print) print_info(depth);
        if (stop_flag_ || id_) continue;  // helpers run until told to stop

        const RootMove& best = root_moves_[0];
        stability = best.move == last_best ? stability + 1 : 0;
        last_best = best.move;

        if (limits_.mate && best.score >= VALUE_MATE_IN_MAX_PLY && VALUE_MATE - best.score <= 2 * limits_.mate) break;
        if (limits_.soft_nodes && nodes() >= limits_.soft_nodes) break;
        if (tm_.enabled() && !engine_.pondering.load(std::memory_order_relaxed)) {
            TimePoint soft = tm_.soft();
            if (params.DynamicTime && depth >= 5) {
                const double effort = double(best.nodes) / double(std::max<std::uint64_t>(1, nodes()));
                soft = tm_.adjusted_soft(stability, is_mate_score(best.score) ? 0 : previous_score - best.score, effort);
            }
            if (tm_.elapsed() >= soft) break;
            // One legal move: nothing to decide, just get a ponder move.
            if (root_moves_.size() == 1 && !limits_.movetime && depth >= 4) break;
        }
    }
}

// ---------------------------------------------------------------------------
// Evaluation and histories
// ---------------------------------------------------------------------------
int Worker::eval(int ply) {
    const int v = net_ ? acc_->evaluate(*net_, pos_, ply) : evaluate(pos_);
    return std::clamp(v, -MAX_EVAL, MAX_EVAL);
}

void Worker::make(Move m, int ply) {
    StackEntry& ss = stack_[ply + STACK_OFFSET];
    ss.move = m;
    ss.cont = params.ContHistory ? &hist_->continuation[pos_.piece_on(m.from())][m.to()] : &hist_->no_move;
    engine_.tt().prefetch(pos_.key_after(m));
    if (net_) acc_->push(ply + 1);
    pos_.make_move(m);
}

// The static evaluation is systematically off in some structures. These tables
// remember by how much the search result differed for this pawn structure and
// for each side's piece placement, and shift the evaluation by the average.
int Worker::corrected(int raw) const {
    if (!params.CorrHistory) return raw;
    const Color us = pos_.side_to_move();
    const int c = hist_->pawn_corr[us][pos_.pawn_key() & (CORR_SIZE - 1)] +
                  hist_->non_pawn_corr[us][WHITE][pos_.non_pawn_key(WHITE) & (CORR_SIZE - 1)] +
                  hist_->non_pawn_corr[us][BLACK][pos_.non_pawn_key(BLACK) & (CORR_SIZE - 1)];
    return std::clamp(raw + c / (2 * CORR_GRAIN), -MAX_EVAL, MAX_EVAL);
}

void Worker::update_correction(int depth, int diff) {
    const Color us = pos_.side_to_move();
    const int weight = std::min(depth + 1, 16);
    const int target = std::clamp(diff * CORR_GRAIN, -CORR_LIMIT, CORR_LIMIT);
    auto blend = [&](std::int16_t& e) { e = std::int16_t((int(e) * (256 - weight) + target * weight) / 256); };
    blend(hist_->pawn_corr[us][pos_.pawn_key() & (CORR_SIZE - 1)]);
    blend(hist_->non_pawn_corr[us][WHITE][pos_.non_pawn_key(WHITE) & (CORR_SIZE - 1)]);
    blend(hist_->non_pawn_corr[us][BLACK][pos_.non_pawn_key(BLACK) & (CORR_SIZE - 1)]);
}

int Worker::quiet_history(Move m, const StackEntry* ss) const {
    const Piece pc = pos_.piece_on(m.from());
    return 2 * hist_->main[pos_.side_to_move()][from_to(m)] + (*(ss - 1)->cont)[pc][m.to()] +
           (*(ss - 2)->cont)[pc][m.to()];
}

void Worker::update_quiet(Move m, StackEntry* ss, int bonus) {
    const Piece pc = pos_.piece_on(m.from());
    if (params.History) update_history(hist_->main[pos_.side_to_move()][from_to(m)], bonus);
    for (int back : {1, 2, 4}) {
        PieceToHistory* table = (ss - back)->cont;
        if (table != &hist_->no_move) update_history((*table)[pc][m.to()], bonus);
    }
}

void Worker::update_capture(Move m, int bonus) {
    if (params.CaptureHistory)
        update_history(hist_->capture[pos_.piece_on(m.from())][m.to()][captured_type(pos_, m)], bonus);
}

// ---------------------------------------------------------------------------
// Main search
// ---------------------------------------------------------------------------
template <Worker::NodeType NT>
int Worker::search(int alpha, int beta, int depth, int ply, bool cut_node) {
    constexpr bool pv_node = NT == PV;
    const bool root = pv_node && ply == 0;

    if (depth <= 0) return qsearch<NT>(alpha, beta, ply);

    pv_len_[ply] = 0;
    count_node();
    if (stop_flag_) return 0;
    seldepth_ = std::max(seldepth_, ply + 1);

    StackEntry* const ss = &stack_[ply + STACK_OFFSET];
    const bool in_check = pos_.in_check();
    const Move excluded = ss->excluded;

    if (!root) {
        if (pos_.is_draw(ply)) return 0;
        if (ply >= MAX_PLY - 1) return in_check ? 0 : corrected(eval(ply));
        // No line from here can beat a mate already found closer to the root.
        if (params.MateDistance) {
            alpha = std::max(alpha, mated_in(ply));
            beta = std::min(beta, mate_in(ply + 1));
            if (alpha >= beta) return alpha;
        }
    }

    const Key key = pos_.key();
    const TTProbe tte = engine_.tt().probe(key, ply);
    const bool tt_pv = pv_node || (tte.hit && tte.pv);
    const Move tt_move = root ? root_moves_[std::size_t(pv_index_)].move : tte.move;

    // Close to the fifty-move limit a stored score may hide a draw.
    if (params.TtCutoff && !pv_node && !excluded && tte.depth >= depth && pos_.rule50() < 90 &&
        bound_cuts(tte, alpha, beta)) {
        if (tte.score >= beta && tt_move && !tt_move.is_noisy() && pos_.is_legal(tt_move))
            update_quiet(tt_move, ss, std::min(params.HistBonusMul * depth, params.HistBonusMax));
        return tte.score;
    }

    // ----- static evaluation -----
    int raw_eval = VALUE_NONE;  // what the hash table stores
    int static_eval = VALUE_NONE;
    int node_eval = VALUE_NONE;  // static_eval, sharpened by the hash score when its bound allows
    if (!in_check) {
        raw_eval = tte.hit && tte.eval != VALUE_NONE ? tte.eval : eval(ply);
        static_eval = node_eval = corrected(raw_eval);
        if (params.TtEval && tte.hit && tte.score != VALUE_NONE && !is_mate_score(tte.score) &&
            (tte.bound & (tte.score > static_eval ? BOUND_LOWER : BOUND_UPPER)))
            node_eval = tte.score;
    }
    ss->static_eval = static_eval;
    ss->double_exts = (ss - 1)->double_exts;
    (ss + 2)->killers[0] = (ss + 2)->killers[1] = Move::none();

    // Is our position better than at our previous turn? Then expect a
    // fail-high and prune less against alpha, more against beta.
    bool improving = false;
    if (!in_check) {
        if ((ss - 2)->static_eval != VALUE_NONE) improving = static_eval > (ss - 2)->static_eval;
        else if ((ss - 4)->static_eval != VALUE_NONE) improving = static_eval > (ss - 4)->static_eval;
    }

    // ----- whole-node pruning -----
    if (!pv_node && !in_check && !excluded && !is_mate_score(beta)) {
        // Razoring: so far below alpha that only a tactic can help. Check for one.
        if (params.Razoring && depth <= params.RazorMaxDepth && node_eval + params.RazorMargin * depth <= alpha) {
            const int v = qsearch<NON_PV>(alpha, alpha + 1, ply);
            if (stop_flag_) return 0;
            if (v <= alpha) return v;
            pv_len_[ply] = 0;
        }

        // Reverse futility: so far above beta that a shallow search won't lose it all.
        if (params.Rfp && depth <= params.RfpMaxDepth && !is_mate_score(node_eval) &&
            node_eval - params.RfpMargin * (depth - improving) >= beta)
            return (node_eval + beta) / 2;

        // Null move: if passing still fails high, a real move will too. Not
        // without pieces, where passing may be better than any move (zugzwang).
        if (params.NullMove && depth >= params.NmpMinDepth && node_eval >= beta && static_eval >= beta - 20 * depth &&
            (ss - 1)->move != Move::null() && ply >= null_min_ply_ &&
            pos_.has_non_pawn_material(pos_.side_to_move())) {
            const int reduction =
                params.NmpBase + depth / params.NmpDepthDiv + std::min((node_eval - beta) / params.NmpEvalDiv, 3);
            ss->move = Move::null();
            ss->cont = &hist_->no_move;
            if (net_) acc_->push(ply + 1);
            pos_.make_null_move();
            int v = -search<NON_PV>(-beta, -beta + 1, depth - reduction, ply + 1, !cut_node);
            pos_.unmake_null_move();
            if (stop_flag_) return 0;
            if (v >= beta) {
                if (is_mate_score(v)) v = beta;  // a mate after passing proves nothing
                if (!params.NullVerify || null_min_ply_ || depth < params.NmpVerifyDepth) return v;
                // At high depth, confirm without null moves for a while.
                null_min_ply_ = ply + 3 * (depth - reduction) / 4;
                const int check = search<NON_PV>(beta - 1, beta, depth - reduction, ply, false);
                null_min_ply_ = 0;
                if (stop_flag_) return 0;
                if (check >= beta) return v;
                pv_len_[ply] = 0;
            }
        }

        // ProbCut: a capture that beats beta by a margin in a much shallower
        // search will almost certainly beat beta here.
        const int prob_beta = beta + params.ProbCutMargin;
        if (params.ProbCut && depth >= params.ProbCutMinDepth && !is_mate_score(prob_beta) &&
            !(tte.hit && tte.depth >= depth - 3 && tte.score != VALUE_NONE && tte.score < prob_beta)) {
            MovePicker picker(pos_, tt_move, *hist_, false);
            while (Move m = picker.next()) {
                if (!pos_.see_ge(m, prob_beta - static_eval)) continue;
                make(m, ply);
                int v = -qsearch<NON_PV>(-prob_beta, -prob_beta + 1, ply + 1);
                if (v >= prob_beta && depth > 4)
                    v = -search<NON_PV>(-prob_beta, -prob_beta + 1, depth - 4, ply + 1, !cut_node);
                unmake();
                if (stop_flag_) return 0;
                if (v >= prob_beta) {
                    engine_.tt().store(key, ply, v, raw_eval, m, depth - 3, BOUND_LOWER, tt_pv);
                    return v;
                }
            }
        }
    }

    // Internal iterative reduction: without a hash move the ordering is poor;
    // search shallower now and come back with a move next iteration.
    if (params.Iir && depth >= params.IirMinDepth && !tt_move && !excluded && (pv_node || cut_node)) --depth;

    // ----- moves -----
    Move counter = Move::none();
    Piece prev_piece = NO_PIECE;
    const Move prev = (ss - 1)->move;
    if (params.CounterMove && prev && prev != Move::null()) {
        // The piece that just moved; a castled king stands off the rook square
        // its move names.
        prev_piece = prev.is_castle() ? make_piece(~pos_.side_to_move(), KING) : pos_.piece_on(prev.to());
        counter = hist_->counter[prev_piece][prev.to()];
    }
    const PieceToHistory* const cont[3] = {(ss - 1)->cont, (ss - 2)->cont, (ss - 4)->cont};
    MovePicker picker(pos_, tt_move, *hist_, params.Killers ? ss->killers : nullptr, counter, cont);

    int best_score = -VALUE_INF;
    Move best_move = Move::none();
    int move_count = 0;
    Move quiets[64], captures[32];
    int n_quiets = 0, n_captures = 0;
    std::size_t root_next = std::size_t(pv_index_);

    while (true) {
        Move m;
        if (root) {
            if (root_next >= root_moves_.size()) break;
            m = root_moves_[root_next++].move;
        } else {
            m = picker.next();
            if (!m) break;
        }
        if (m == excluded) continue;
        ++move_count;

        const bool noisy = m.is_noisy();
        const bool gives_check = pos_.gives_check(m);
        const int hist = !noisy && params.LmrHistory ? quiet_history(m, ss) : 0;

        // ----- skip moves that are very unlikely to matter -----
        if (!root && best_score > VALUE_MATED_IN_MAX_PLY && !in_check) {
            // The depth this move would really get after reductions.
            const int lmr_depth =
                std::max(1, depth - (params.Lmr ? lmr_table[std::min(depth, 63)][std::min(move_count, 63)] / 1024 : 0));
            if (!noisy) {
                if (params.Lmp && depth <= params.LmpMaxDepth &&
                    move_count >= (params.LmpBase + depth * depth) / (2 - improving)) {
                    picker.skip_quiets();
                    continue;
                }
                if (params.Futility && !gives_check && lmr_depth <= params.FutMaxDepth && !is_mate_score(alpha) &&
                    static_eval + params.FutBase + params.FutMargin * lmr_depth <= alpha) {
                    picker.skip_quiets();
                    continue;
                }
                if (params.HistoryPruning && lmr_depth <= 4 &&
                    quiet_history(m, ss) < -params.HistPruneMargin * depth)
                    continue;
            }
            if (params.SeePruning && depth <= 8 &&
                !pos_.see_ge(m, noisy ? -params.SeeCapture * depth : -params.SeeQuiet * lmr_depth))
                continue;
        }

        // ----- extensions -----
        int extension = 0;
        if (!root && ply < 2 * root_depth_) {
            if (params.Singular && !excluded && m == tt_move && depth >= params.SingularMinDepth &&
                tte.depth >= depth - 3 && (tte.bound & BOUND_LOWER) && tte.score != VALUE_NONE &&
                !is_mate_score(tte.score)) {
                // Is the hash move the only good one? Search the others against
                // a slightly lower bar.
                const int bar = tte.score - params.SingularMargin * depth;
                ss->excluded = m;
                const int v = search<NON_PV>(bar - 1, bar, (depth - 1) / 2, ply, cut_node);
                ss->excluded = Move::none();
                if (stop_flag_) return 0;
                pv_len_[ply] = 0;
                if (v < bar) {
                    extension = 1;
                    if (params.DoubleExt && !pv_node && v < bar - params.DoubleExtMargin && ss->double_exts < 8) {
                        extension = 2;
                        ++ss->double_exts;
                    }
                } else if (params.MultiCut && bar >= beta) {
                    return bar;  // even without the hash move something fails high
                } else if (params.MultiCut && tte.score >= beta) {
                    extension = -1;
                }
            } else if (params.CheckExt && gives_check && pos_.see_ge(m, 0)) {
                extension = 1;
            }
        }
        const int new_depth = depth - 1 + extension;
        const std::uint64_t nodes_before = nodes();
        const bool refutation = m == ss->killers[0] || m == ss->killers[1] || m == counter;
        const int capture_hist =
            noisy && params.LmrHistory
                ? hist_->capture[pos_.piece_on(m.from())][m.to()][captured_type(pos_, m)] : 0;

        make(m, ply);

        // ----- principal variation search with late-move reductions -----
        int score = 0;
        bool full = !pv_node || move_count > 1;  // needs a zero-window search first
        if (params.Lmr && depth >= 2 && move_count > 1 + pv_node + root) {
            int r = lmr_table[std::min(depth, 63)][std::min(move_count, 63)];
            if (noisy) r = r / 2 - capture_hist * 1024 / params.LmrHistDiv;
            else r -= std::clamp(hist * 1024 / params.LmrHistDiv, -2048, 2048);
            r += !improving * 768;
            r += cut_node * 1024;
            r -= tt_pv * 768;
            r -= gives_check * 1024;
            r -= (refutation && !noisy) * 1024;
            const int reduced = std::clamp(new_depth - r / 1024, 1, std::max(1, new_depth));
            score = -search<NON_PV>(-alpha - 1, -alpha, reduced, ply + 1, true);
            full = score > alpha && reduced < new_depth;
        }
        if (full) score = -search<NON_PV>(-alpha - 1, -alpha, new_depth, ply + 1, !cut_node);
        if constexpr (pv_node)
            if (move_count == 1 || score > alpha) score = -search<PV>(-beta, -alpha, new_depth, ply + 1, false);

        unmake();
        if (stop_flag_) return 0;

        if (root) {
            RootMove& rm = root_moves_[root_next - 1];
            rm.nodes += nodes() - nodes_before;
            if (move_count == 1 || score > alpha) {
                rm.score = score;
                rm.seldepth = seldepth_;
                if (score > alpha || rm.pv.empty()) {
                    rm.pv.assign(1, m);
                    rm.pv.insert(rm.pv.end(), pv_[1], pv_[1] + pv_len_[1]);
                }
            } else {
                rm.score = -VALUE_INF;  // only known to be worse than the best
            }
        }

        if (score > best_score) {
            best_score = score;
            if (score > alpha) {
                best_move = m;
                if (pv_node) update_pv(ply, m);
                if (score >= beta) break;
                alpha = score;
            }
        }
        if (m != best_move) {
            if (noisy) {
                if (n_captures < 32) captures[n_captures++] = m;
            } else if (n_quiets < 64) {
                quiets[n_quiets++] = m;
            }
        }
    }

    // No legal move: mate or stalemate. In a singular search the only legal
    // move may be the excluded one, which simply means "nothing else works".
    if (!move_count) return excluded ? alpha : in_check ? mated_in(ply) : 0;

    if (best_score >= beta && best_move) {
        const int bonus = std::min(params.HistBonusMul * depth, params.HistBonusMax);
        if (!best_move.is_noisy()) {
            if (params.Killers && best_move != ss->killers[0]) {
                ss->killers[1] = ss->killers[0];
                ss->killers[0] = best_move;
            }
            if (prev_piece != NO_PIECE) hist_->counter[prev_piece][prev.to()] = best_move;
            update_quiet(best_move, ss, bonus);
            for (int i = 0; i < n_quiets; ++i) update_quiet(quiets[i], ss, -bonus);
        } else {
            update_capture(best_move, bonus);
        }
        for (int i = 0; i < n_captures; ++i) update_capture(captures[i], -bonus);
    }

    const Bound bound = best_score >= beta ? BOUND_LOWER : (pv_node && best_move) ? BOUND_EXACT : BOUND_UPPER;
    // A search that left moves out has the wrong score for this position.
    const bool partial_root =
        root && (pv_index_ > 0 || limits_.exclude || !limits_.searchmoves.empty());
    if (!excluded && !partial_root) {
        engine_.tt().store(key, ply, best_score, raw_eval, best_move, depth, bound, tt_pv);
        if (params.CorrHistory && !in_check && !is_mate_score(best_score) && !(best_move && best_move.is_noisy()) &&
            !(bound == BOUND_LOWER && best_score <= static_eval) &&
            !(bound == BOUND_UPPER && best_score >= static_eval))
            update_correction(depth, best_score - raw_eval);
    }
    return best_score;
}

// ---------------------------------------------------------------------------
// Quiescence: captures and queen promotions until the position is quiet
// ---------------------------------------------------------------------------
template <Worker::NodeType NT>
int Worker::qsearch(int alpha, int beta, int ply) {
    constexpr bool pv_node = NT == PV;

    pv_len_[ply] = 0;
    count_node();
    if (stop_flag_) return 0;
    seldepth_ = std::max(seldepth_, ply + 1);

    const bool in_check = pos_.in_check();
    if (pos_.is_draw(ply)) return 0;
    if (ply >= MAX_PLY - 1) return in_check ? 0 : corrected(eval(ply));

    const Key key = pos_.key();
    const TTProbe tte = engine_.tt().probe(key, ply);
    if (params.TtCutoff && !pv_node && bound_cuts(tte, alpha, beta)) return tte.score;

    int best_score = -VALUE_INF, raw_eval = VALUE_NONE, static_eval = VALUE_NONE;
    if (!in_check) {
        raw_eval = tte.hit && tte.eval != VALUE_NONE ? tte.eval : eval(ply);
        static_eval = best_score = corrected(raw_eval);
        if (params.TtEval && tte.hit && tte.score != VALUE_NONE && !is_mate_score(tte.score) &&
            (tte.bound & (tte.score > static_eval ? BOUND_LOWER : BOUND_UPPER)))
            best_score = tte.score;
        if (best_score >= beta) return best_score;
        alpha = std::max(alpha, best_score);
    }

    MovePicker picker(pos_, tte.move, *hist_, in_check);
    Move best_move = Move::none();
    int move_count = 0;
    while (Move m = picker.next()) {
        ++move_count;
        if (!in_check) {
            // Delta pruning: even winning the captured piece can't reach alpha.
            if (params.QsDelta && !m.is_promotion() &&
                static_eval + DELTA_VALUE[captured_type(pos_, m)] + params.DeltaMargin <= alpha)
                continue;
            // Captures that lose material can't help a quiet position.
            if (params.QsSee && (picker.in_bad_captures() || !pos_.see_ge(m, 0))) continue;
        }
        make(m, ply);
        const int score = -qsearch<NT>(-beta, -alpha, ply + 1);
        unmake();
        if (stop_flag_) return 0;

        if (score > best_score) {
            best_score = score;
            if (score > alpha) {
                best_move = m;
                if (pv_node) update_pv(ply, m);
                if (score >= beta) break;
                alpha = score;
            }
        }
    }
    if (in_check && !move_count) return mated_in(ply);

    const Bound bound = best_score >= beta ? BOUND_LOWER : BOUND_UPPER;
    engine_.tt().store(key, ply, best_score, raw_eval, best_move, 0, bound, pv_node || (tte.hit && tte.pv));
    return best_score;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
Engine::Engine() {
    tt_.resize(16);
    set_threads(1);
}

Engine::~Engine() { stop(); }

void Engine::set_hash(std::size_t mb) {
    wait();
    tt_.resize(mb);
}

void Engine::set_threads(int n) {
    wait();
    n = std::max(1, n);
    while (int(workers_.size()) > n) workers_.pop_back();
    while (int(workers_.size()) < n) workers_.push_back(std::make_unique<Worker>(*this, int(workers_.size())));
}

void Engine::new_game() {
    wait();
    tt_.clear(threads());
    for (auto& w : workers_) w->clear_history();
}

std::uint64_t Engine::total_nodes() const {
    std::uint64_t n = 0;
    for (const auto& w : workers_) n += w->nodes();
    return n;
}

SearchResult Engine::run(const Position& pos, const SearchLimits& limits, bool print) {
    TimeManager tm;
    tm.init(limits, pos.side_to_move(), limits.start_time ? limits.start_time : now_ms(), move_overhead);
    tt_.new_search();
    helpers_stop = false;
    for (auto& w : workers_) w->prepare(pos, limits, tm);

    SearchResult result;
    Worker& main = *workers_[0];
    if (main.root_moves_.empty()) {
        MoveList legal;
        generate<GEN_ALL>(pos, legal);
        if (!legal.size()) {
            result.score = pos.in_check() ? mated_in(0) : 0;
            if (print) print_line("info depth 0 score " + score_to_uci(result.score));
        }
        return result;
    }

    std::vector<NativeThread> helpers;
    for (std::size_t i = 1; i < workers_.size(); ++i)
        helpers.emplace_back([w = workers_[i].get()]() { w->iterate(false); });
    main.iterate(print);
    helpers_stop = true;
    for (NativeThread& t : helpers) t.join();

    // Threads vote with their depth and score: usually they agree, and when
    // they don't, a deeper thread that found something better should win.
    const Worker* best = &main;
    if (workers_.size() > 1 && limits.multipv <= 1 && !limits.depth) {
        auto value = [](const Worker& w) {
            const RootMove& rm = w.root_moves_[0];
            return rm.score != -VALUE_INF ? rm.score : rm.previous;
        };
        int lowest = VALUE_INF;
        for (const auto& w : workers_)
            if (w->completed_depth_) lowest = std::min(lowest, value(*w));
        auto votes = [&](Move m) {
            std::int64_t v = 0;
            for (const auto& w : workers_)
                if (w->completed_depth_ && w->root_moves_[0].move == m)
                    v += std::int64_t(value(*w) - lowest + 20) * w->completed_depth_;
            return v;
        };
        for (const auto& w : workers_) {
            if (!w->completed_depth_) continue;
            if (is_mate_score(value(*best)) || is_mate_score(value(*w))) {
                if (value(*w) > value(*best)) best = w.get();  // shortest mate, longest defence
            } else if (votes(w->root_moves_[0].move) > votes(best->root_moves_[0].move)) {
                best = w.get();
            }
        }
        if (best != &main && print) best->print_info(best->completed_depth_);
    }

    const RootMove& top = best->root_moves_[0];
    result.best = top.move;
    result.ponder = top.pv.size() > 1 ? top.pv[1] : Move::none();
    result.score = top.score != -VALUE_INF ? top.score : top.previous;
    if (result.score == -VALUE_INF) result.score = 0;  // stopped before anything was searched
    result.depth = best->completed_depth_;
    result.nodes = total_nodes();
    const auto lines = std::min(std::size_t(std::max(1, limits.multipv)), best->root_moves_.size());
    result.lines.assign(best->root_moves_.begin(), best->root_moves_.begin() + std::ptrdiff_t(lines));
    return result;
}

void Engine::go(const Position& pos, const SearchLimits& limits) {
    wait();
    stop_requested = false;
    pondering = limits.ponder;
    searching_ = true;
    thread_ = NativeThread([this, pos, limits]() {
        SearchResult r = run(pos, limits, true);
        // UCI: never send bestmove while pondering or in infinite mode until
        // the GUI says stop / ponderhit.
        while ((pondering || limits.infinite) && !stop_requested)
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        std::string out = "bestmove " + pos.move_to_uci(r.best);
        if (r.best && r.ponder) {
            Position after = pos;
            after.make_move(r.best);
            out += " ponder " + after.move_to_uci(r.ponder);
        }
        print_line(out);
        searching_ = false;
    });
}

void Engine::stop() {
    stop_requested = true;
    pondering = false;
    wait();
}

void Engine::ponderhit() { pondering = false; }

void Engine::wait() {
    if (thread_.joinable()) thread_.join();
}

SearchResult Engine::search(const Position& pos, const SearchLimits& limits, bool print) {
    wait();
    stop_requested = false;
    pondering = false;
    return run(pos, limits, print);
}

}  // namespace endgame
