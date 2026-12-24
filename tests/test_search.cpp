#include <algorithm>
#include <cctype>
#include <chrono>
#include <memory>
#include <set>
#include <thread>
#include <fstream>
#include <sstream>
#include <string>

#include "doctest.h"
#include "eval_hce.h"
#include "movepick.h"
#include "params.h"
#include "search.h"
#include "wdl.h"

using namespace endgame;

namespace {

// Colour-flipped FEN: mirror ranks, swap piece case, side, castling and ep.
std::string flip_fen(const std::string& fen) {
    std::istringstream is(fen);
    std::string board, side, castle, ep, r50 = "0", full = "1";
    is >> board >> side >> castle >> ep >> r50 >> full;
    std::string ranks[8];
    int i = 0;
    std::istringstream bs(board);
    while (std::getline(bs, ranks[i], '/')) ++i;
    std::string out;
    for (int r = 7; r >= 0; --r) {
        for (char c : ranks[r]) out += std::isalpha((unsigned char)c) ? char(c ^ 32) : c;
        if (r) out += '/';
    }
    std::string cr;
    for (char c : castle) cr += c == '-' ? c : char(c ^ 32);
    if (ep != "-") ep[1] = ep[1] == '3' ? '6' : '3';
    return out + (side == "w" ? " b " : " w ") + cr + " " + ep + " " + r50 + " " + full;
}

// Restores the search parameters when a test ends.
struct ParamGuard {
    SearchParams saved = params;
    ~ParamGuard() { params = saved; }
};

// Independent brute force: every legal move, no pruning of any kind, written
// without reference to the engine's search code.
int brute_quiesce(Position& pos, int alpha, int beta, int ply) {
    if (pos.is_draw(ply)) return 0;
    MoveList all;
    generate<GEN_ALL>(pos, all);
    if (pos.in_check()) {
        if (!all.size()) return mated_in(ply);
    }
    int best = pos.in_check() ? -VALUE_INF : evaluate(pos);
    if (best >= beta) return best;
    for (Move m : all) {
        if (!pos.in_check() && !m.is_noisy()) continue;
        pos.make_move(m);
        const int v = -brute_quiesce(pos, -beta, -std::max(alpha, best), ply + 1);
        pos.unmake_move();
        best = std::max(best, v);
        if (best >= beta) break;
    }
    return best;
}

int brute_minimax(Position& pos, int depth, int ply) {
    if (ply && pos.is_draw(ply)) return 0;
    if (depth == 0) return brute_quiesce(pos, -VALUE_INF, VALUE_INF, ply);
    MoveList all;
    generate<GEN_ALL>(pos, all);
    if (!all.size()) return pos.in_check() ? mated_in(ply) : 0;
    int best = -VALUE_INF;
    for (Move m : all) {
        pos.make_move(m);
        best = std::max(best, -brute_minimax(pos, depth - 1, ply + 1));
        pos.unmake_move();
    }
    return best;
}

const char* const MIDDLEGAME = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/4P3/3P1NP1/PPPN1PBP/R1BQR1K1 b - - 2 8";

}  // namespace

TEST_CASE("reference search equals brute-force minimax") {
    ParamGuard guard;
    Engine engine;
    int n = 0;
    for (const char* fen :
         {"8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", "4k3/8/4p3/3n4/8/2N5/8/3RK3 w - - 0 1",
          "8/5pk1/6p1/8/8/6P1/5PK1/8 w - - 0 1", "8/P6k/8/8/8/8/6p1/K7 w - - 0 1", "k7/8/8/8/8/8/8/K5RR w - - 0 1",
          "3k4/8/8/2pP4/8/8/8/3K4 w - c6 0 2", "8/8/8/8/8/k7/p7/K7 w - - 0 1", "r3k3/8/8/8/8/8/8/4K2R w Kq - 98 60"}) {
        for (int depth = 1; depth <= 3; ++depth) {
            SearchLimits limits;
            limits.depth = depth;
            Position pos(fen);
            const int expected = brute_minimax(pos, depth, 0);
            params = SearchParams::reference();
            // Also each value-preserving feature on its own, then together.
            for (int mode = 0; mode < 6; ++mode) {
                params = SearchParams::reference();
                params.MateDistance = mode == 1 || mode == 5;
                params.Aspiration = mode == 2 || mode == 5;
                params.Killers = params.History = params.CounterMove = mode == 3 || mode == 5;
                params.ContHistory = params.CaptureHistory = mode == 4 || mode == 5;
                engine.new_game();
                const SearchResult r = engine.search(pos, limits, false);
                CHECK_MESSAGE(r.score == expected, fen, " depth ", depth, " mode ", mode);
                ++n;
            }
        }
    }
    CHECK(n == 8 * 3 * 6);
}

TEST_CASE("the full search finds what the reference search finds in tactics") {
    struct { const char* fen; const char* best; } cases[] = {
        {"r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", "h5f7"},   // mate in 1
        {"6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "a1a8"},                                   // back rank
        {"kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1", "a1a6"},                                      // mate in 2 by zugzwang: blind spot of null move
        {"8/8/8/8/8/6k1/4p3/7K b - - 0 1", "e2e1q"},                                        // a rook mates too
    };
    Engine engine;
    for (const auto& c : cases) {
        // Selective search may need extra depth, so the budget is nodes.
        SearchLimits limits;
        limits.nodes = 5'000'000;
        limits.mate = 2;
        engine.new_game();
        Position pos(c.fen);
        const SearchResult r = engine.search(pos, limits, false);
        CHECK(is_mate_score(r.score));
        const std::string got = pos.move_to_uci(r.best);
        CHECK_MESSAGE((got == c.best || got == "e2e1r"), c.fen, " got ", got);
    }
}

TEST_CASE("null move does not lose zugzwang positions") {
    // Only kings and pawns: null move must stay off. White wins by
    // outflanking; the side to move is in reciprocal zugzwang.
    Engine engine;
    SearchLimits limits;
    limits.depth = 18;
    Position win("8/8/1p1k4/1P6/2K5/8/8/8 w - - 0 1");   // the side pawn falls
    CHECK(engine.search(win, limits, false).score >= 0);
    // Trebuchet: whoever is to move loses the pawn and the game.
    Position trebuchet("8/8/8/3pK3/2kP4/8/8/8 w - - 0 1");
    CHECK(engine.search(trebuchet, limits, false).score < -200);
}

TEST_CASE("move picker returns every legal move exactly once") {
    std::ifstream in(std::string(ENDGAME_TEST_DATA_DIR) + "/perft/standard.epd");
    auto hist = std::make_unique<Histories>();
    hist->clear();
    // Arbitrary history values must not lose or repeat moves.
    for (int i = 0; i < 4096; ++i) hist->main[i & 1][i] = std::int16_t((i * 7919) % 30000 - 15000);
    const PieceToHistory* cont[3] = {&hist->no_move, &hist->no_move, &hist->no_move};
    std::string line;
    while (std::getline(in, line)) {
        if (line.empty()) continue;
        Position pos(line.substr(0, line.find(';')));
        MoveList list;
        generate<GEN_ALL>(pos, list);
        std::vector<Move> hash_moves(list.begin(), list.end());
        hash_moves.push_back(Move::none());
        hash_moves.push_back(Move(std::uint16_t(0x3A5C)));  // garbage from a key collision
        for (Move tt : hash_moves) {
            const Move killers[2] = {list.size() ? list[0] : Move::none(), list.size() > 1 ? list[1] : Move::none()};
            MovePicker picker(pos, tt, *hist, killers, Move::none(), cont);
            std::set<std::uint16_t> seen;
            int n = 0;
            while (Move m = picker.next()) {
                CHECK(list.contains(m));
                if (n == 0 && list.contains(tt)) CHECK(m == tt);
                seen.insert(m.raw());
                ++n;
            }
            CHECK(n == list.size());
            CHECK(int(seen.size()) == n);
        }
    }
}

TEST_CASE("fixed-depth single-thread search is deterministic") {
    Engine engine;
    SearchLimits limits;
    limits.depth = 11;
    Position pos(MIDDLEGAME);
    const SearchResult a = engine.search(pos, limits, false);
    engine.new_game();
    const SearchResult b = engine.search(pos, limits, false);
    CHECK(a.nodes == b.nodes);
    CHECK(a.best == b.best);
    CHECK(a.score == b.score);
}

TEST_CASE("MultiPV returns distinct moves in order and line 1 is unaffected in kind") {
    Engine engine;
    SearchLimits limits;
    limits.depth = 9;
    limits.multipv = 5;
    Position pos(MIDDLEGAME);
    const SearchResult r = engine.search(pos, limits, false);
    REQUIRE(r.lines.size() == 5);
    std::set<std::uint16_t> moves;
    for (std::size_t i = 0; i < r.lines.size(); ++i) {
        const RootMove& rm = r.lines[i];
        moves.insert(rm.move.raw());
        REQUIRE_FALSE(rm.pv.empty());
        CHECK(rm.pv[0] == rm.move);
        if (i) CHECK(r.lines[i - 1].score >= rm.score);
        Position p = pos;  // every line must be playable
        for (Move m : rm.pv) {
            REQUIRE(p.is_legal(m));
            p.make_move(m);
        }
    }
    CHECK(moves.size() == 5);
    limits.multipv = 200;  // more lines than legal moves
    limits.depth = 3;
    Position few("7k/8/8/8/8/8/8/K7 w - - 0 1");
    CHECK(engine.search(few, limits, false).lines.size() == 3);
}

TEST_CASE("searchmoves and exclude restrict the root") {
    Engine engine;
    SearchLimits limits;
    limits.depth = 8;
    Position pos("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1");
    limits.searchmoves = {pos.uci_to_move("h2h3"), pos.uci_to_move("a1b1")};
    Move best = engine.search(pos, limits, false).best;
    CHECK((best == limits.searchmoves[0] || best == limits.searchmoves[1]));
    limits.searchmoves.clear();
    CHECK(pos.move_to_uci(engine.search(pos, limits, false).best) == "a1a8");
    limits.exclude = pos.uci_to_move("a1a8");
    const SearchResult r = engine.search(pos, limits, false);
    CHECK(r.best);
    CHECK(r.best != limits.exclude);
}

TEST_CASE("node limit is exact with one thread") {
    Engine engine;
    for (std::uint64_t n : {500u, 1000u, 5000u, 33333u}) {
        SearchLimits limits;
        limits.nodes = n;
        engine.new_game();
        const SearchResult r = engine.search(Position(MIDDLEGAME), limits, false);
        CHECK(r.nodes == n);
        CHECK(r.best);
    }
}

TEST_CASE("mate search stops at the requested mate") {
    Engine engine;
    SearchLimits limits;
    limits.mate = 2;
    const SearchResult r = engine.search(Position("k7/8/8/8/8/8/8/K5RR w - - 0 1"), limits, false);
    CHECK(r.score == mate_in(3));
    CHECK(r.depth < 20);
}

TEST_CASE("Lazy SMP: every thread works, stops promptly and the result is sane") {
    Engine engine;
    engine.set_threads(4);
    CHECK(engine.threads() == 4);
    SearchLimits limits;
    limits.depth = 12;
    Position mate("k7/8/8/8/8/8/8/K5RR w - - 0 1");
    CHECK(engine.search(mate, limits, false).score == mate_in(3));

    // Start, stop and restart at awkward moments.
    limits.depth = 0;
    limits.infinite = true;
    Position pos(MIDDLEGAME);
    for (int i = 0; i < 30; ++i) {
        engine.go(pos, limits);
        if (i % 3) std::this_thread::sleep_for(std::chrono::milliseconds(i % 7));
        const auto t0 = std::chrono::steady_clock::now();
        engine.stop();
        CHECK(std::chrono::steady_clock::now() - t0 < std::chrono::seconds(2));
        CHECK_FALSE(engine.searching());
    }
    engine.set_threads(2);
    engine.new_game();
    limits.infinite = false;
    limits.nodes = 200000;
    const SearchResult r = engine.search(pos, limits, false);
    CHECK(pos.is_legal(r.best));
    CHECK(r.nodes >= 200000);
    CHECK(r.nodes < 260000);
}

TEST_CASE("ponder: thinks past the clock until ponderhit, then answers") {
    Engine engine;
    SearchLimits limits;
    limits.time[WHITE] = limits.time[BLACK] = 100;
    limits.has_clock = limits.ponder = true;
    limits.start_time = now_ms();
    engine.go(Position(), limits);
    std::this_thread::sleep_for(std::chrono::milliseconds(150));
    CHECK(engine.searching());
    engine.ponderhit();
    engine.wait();
    CHECK_FALSE(engine.searching());
}

TEST_CASE("time manager never plans past the clock") {
    for (TimePoint left : {0, 1, 5, 20, 100, 1000, 60000, 600000})
        for (TimePoint inc : {0, 10, 1000, 10000})
            for (int mtg : {0, 1, 2, 40})
                for (int overhead : {0, 10, 500}) {
                    SearchLimits l;
                    l.time[WHITE] = left;
                    l.inc[WHITE] = inc;
                    l.movestogo = mtg;
                    l.has_clock = true;
                    TimeManager tm;
                    tm.init(l, WHITE, now_ms(), overhead);
                    REQUIRE(tm.enabled());  // even at 0 ms: never "infinite"
                    CHECK(tm.hard() >= 1);
                    CHECK(tm.soft() <= tm.hard());
                    CHECK(tm.hard() <= std::max<TimePoint>(1, left - overhead));
                    for (int stability : {0, 3, 50})
                        for (int drop : {-500, 0, 40, 5000})
                            for (double effort : {0.0, 0.5, 1.0}) {
                                const TimePoint s = tm.adjusted_soft(stability, drop, effort);
                                CHECK(s >= 1);
                                CHECK(s <= tm.hard());
                            }
                }
}

TEST_CASE("search parameters can be set by name") {
    ParamGuard guard;
    CHECK(set_param("nullmove", "false"));
    CHECK_FALSE(params.NullMove);
    CHECK(set_param("RfpMargin", "99999"));
    CHECK(params.RfpMargin == 200);  // clamped
    CHECK_FALSE(set_param("RfpMargin", "abc"));
    CHECK_FALSE(set_param("NullMove", "maybe"));
    CHECK_FALSE(set_param("NoSuchThing", "1"));
}

TEST_CASE("HCE is colour symmetric") {
    std::ifstream in(std::string(ENDGAME_TEST_DATA_DIR) + "/perft/standard.epd");
    std::string line;
    int n = 0;
    while (std::getline(in, line)) {
        if (line.empty()) continue;
        std::string fen = line.substr(0, line.find(';'));
        Position a(fen), b(flip_fen(fen));
        INFO(fen);
        CHECK(evaluate(a) == evaluate(b));
        ++n;
    }
    CHECK(n > 100);
}

TEST_CASE("HCE trace reproduces the evaluation") {
    for (const char* fen : {Position::START_FEN,
                            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
                            "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1"}) {
        Position pos(fen);
        hce::Trace tr;
        int white_view = evaluate_trace(pos, tr);
        long mg = 0, eg = 0;
        for (int i = 0; i < hce::PARAM_COUNT; ++i) {
            mg += long(tr.coef[i]) * hce::params[i].mg;
            eg += long(tr.coef[i]) * hce::params[i].eg;
        }
        int rebuilt = int((mg * tr.phase + eg * (PHASE_MAX - tr.phase)) / PHASE_MAX);
        CHECK(rebuilt == white_view);
        CHECK(white_view == (pos.side_to_move() == WHITE ? evaluate(pos) : -evaluate(pos)));
    }
}

TEST_CASE("search finds short mates and avoids stalemate") {
    Engine engine;
    SearchLimits limits;
    limits.depth = 12;

    // Mate in 2 (rook ladder): 1. Rg7 Kb8 2. Rh8#.
    Position m2("k7/8/8/8/8/8/8/K5RR w - - 0 1");
    SearchResult r = engine.search(m2, limits, false);
    CHECK(r.score == mate_in(3));

    Position m1("7k/8/6K1/8/8/8/8/R7 w - - 0 1");
    r = engine.search(m1, limits, false);
    CHECK(m1.move_to_uci(r.best) == "a1a8");
    CHECK(r.score == mate_in(1));

    // Black to move is checkmated.
    Position mated("R6k/8/6K1/8/8/8/8/8 b - - 0 1");
    r = engine.search(mated, limits, false);
    CHECK_FALSE(r.best);
    CHECK(r.score == mated_in(0));

    // Stalemate is a draw.
    Position stale("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    r = engine.search(stale, limits, false);
    CHECK(r.score == 0);
}

TEST_CASE("search wins hanging material and respects node limits") {
    Engine engine;
    SearchLimits limits;
    limits.depth = 4;
    Position pos("4k3/8/8/3q4/8/8/3R4/3K4 w - - 0 1");
    SearchResult r = engine.search(pos, limits, false);
    CHECK(pos.move_to_uci(r.best) == "d2d5");

    SearchLimits nodes;
    nodes.nodes = 20000;
    r = engine.search(Position(), nodes, false);
    CHECK(r.best);
    CHECK(r.nodes < 30000);
}

TEST_CASE("deep iterative deepening on a search thread does not overflow the stack") {
    // Regression: in this mate-in-1 position iterative deepening reaches
    // depth ~228 within milliseconds; with the default 512 KB macOS thread
    // stack the engine crashed (SIGBUS) during the sanity match.
    Engine engine;
    Position pos("5Q2/1Q6/8/1k1N4/8/7P/7K/1q1R4 b - - 1 65");
    SearchLimits limits;
    limits.depth = MAX_PLY - 1;
    engine.go(pos, limits);
    engine.wait();
    CHECK_FALSE(engine.searching());
}

TEST_CASE("win/draw/loss: a distribution, symmetric, monotonic in the score") {
    for (int pieces = 2; pieces <= 32; ++pieces) {
        int last = -1;
        for (int cp = -3000; cp <= 3000; cp += 7) {
            const Wdl w = win_draw_loss(cp, pieces), m = win_draw_loss(-cp, pieces);
            CHECK(w.win + w.draw + w.loss == 1000);
            CHECK(std::min({w.win, w.draw, w.loss}) >= 0);
            CHECK((w.win == m.loss && w.loss == m.win));
            CHECK(w.win >= last);
            last = w.win;
        }
        CHECK(win_draw_loss(VALUE_MATE - 3, pieces).win == 1000);
        CHECK(win_draw_loss(-VALUE_MATE + 4, pieces).loss == 1000);
    }
}
