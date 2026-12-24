#include <atomic>
#include <memory>
#include <thread>
#include <vector>

#include "doctest.h"
#include "tt.h"

using namespace endgame;

namespace {
// Keys that map to the same cluster of any table: the index comes from the
// high bits, the stored check from the low 16.
Key same_cluster(std::uint16_t low) { return 0x1234567800000000ULL | low; }
}  // namespace

TEST_CASE("TT payload packs and unpacks without loss") {
    for (int score : {-32000, -1, 0, 1, 31999})
        for (int depth : {-1, 0, 1, 200, 245}) {
            TTData d;
            d.score = std::int16_t(score);
            d.eval = std::int16_t(-score);
            d.move = 0xBEEF;
            d.depth8 = std::uint8_t(depth - TTData::DEPTH_OFFSET);
            d.gen_bound = 0xF8 | 4 | BOUND_EXACT;
            const TTData e = TTData::unpack(d.pack());
            CHECK(e.score == score);
            CHECK(e.eval == -score);
            CHECK(e.move == 0xBEEF);
            CHECK(e.depth() == depth);
            CHECK(e.is_pv());
            CHECK(e.bound() == BOUND_EXACT);
        }
}

TEST_CASE("TT stores, finds and resizes") {
    TranspositionTable tt;
    tt.resize(1);
    CHECK(tt.cluster_count() == 32768);
    const Key k = 0xABCDEF0123456789ULL;
    CHECK_FALSE(tt.probe(k, 0).hit);
    tt.store(k, 0, 55, -20, Move(SQ_E2, SQ_E4, MF_DOUBLE_PUSH), 9, BOUND_LOWER, true);
    const TTProbe p = tt.probe(k, 0);
    REQUIRE(p.hit);
    CHECK(p.score == 55);
    CHECK(p.eval == -20);
    CHECK(p.move == Move(SQ_E2, SQ_E4, MF_DOUBLE_PUSH));
    CHECK(p.depth == 9);
    CHECK(p.bound == BOUND_LOWER);
    CHECK(p.pv);
    CHECK_FALSE(tt.probe(k ^ 1, 0).hit);
    tt.resize(2);
    CHECK_FALSE(tt.probe(k, 0).hit);  // resizing clears
    CHECK(tt.cluster_count() == 65536);
}

TEST_CASE("TT mate scores are relative to the node") {
    TranspositionTable tt;
    tt.resize(1);
    // A mate 7 plies from the root found at ply 3 is 4 plies from that node;
    // reached again at ply 10 it is 14 from the root.
    tt.store(42, 3, mate_in(7), 0, Move::none(), 5, BOUND_EXACT, false);
    CHECK(tt.probe(42, 10).score == mate_in(14));
    tt.store(43, 3, mated_in(7), 0, Move::none(), 5, BOUND_EXACT, false);
    CHECK(tt.probe(43, 10).score == mated_in(14));
    tt.store(44, 3, 123, 0, Move::none(), 5, BOUND_EXACT, false);
    CHECK(tt.probe(44, 10).score == 123);
    CHECK(score_from_tt(score_to_tt(VALUE_NONE, 9), 4) == VALUE_NONE);
}

TEST_CASE("TT replacement keeps deep and recent entries") {
    TranspositionTable tt;
    tt.resize(1);
    tt.new_search();
    tt.store(same_cluster(1), 0, 1, 0, Move::none(), 10, BOUND_EXACT, false);
    tt.store(same_cluster(2), 0, 2, 0, Move::none(), 3, BOUND_EXACT, false);
    tt.store(same_cluster(3), 0, 3, 0, Move::none(), 8, BOUND_EXACT, false);
    tt.store(same_cluster(4), 0, 4, 0, Move::none(), 5, BOUND_EXACT, false);  // evicts depth 3
    CHECK(tt.probe(same_cluster(1), 0).hit);
    CHECK_FALSE(tt.probe(same_cluster(2), 0).hit);
    CHECK(tt.probe(same_cluster(3), 0).hit);
    CHECK(tt.probe(same_cluster(4), 0).hit);

    // Three searches later the old deep entries give way to a shallow new one.
    for (int i = 0; i < 3; ++i) tt.new_search();
    tt.store(same_cluster(5), 0, 5, 0, Move::none(), 1, BOUND_EXACT, false);
    CHECK(tt.probe(same_cluster(5), 0).hit);

    // A much shallower bound doesn't replace a deep entry of the same position,
    // but its move is still picked up.
    const Move m(SQ_G1, SQ_F3);
    tt.store(777, 0, 50, 0, Move::none(), 12, BOUND_EXACT, false);
    tt.store(777, 0, -50, 0, m, 2, BOUND_UPPER, false);
    CHECK(tt.probe(777, 0).depth == 12);
    CHECK(tt.probe(777, 0).score == 50);
    CHECK(tt.probe(777, 0).move == m);
}

TEST_CASE("TT generation wraps around") {
    TranspositionTable tt;
    tt.resize(1);
    const std::uint8_t first = tt.generation();
    for (int i = 0; i < 31; ++i) tt.new_search();
    tt.store(99, 0, 1, 0, Move::none(), 4, BOUND_EXACT, false);
    CHECK(tt.hashfull() >= 0);
    tt.new_search();  // 32nd: back to the start
    CHECK(tt.generation() == first);
    // The entry of the previous search has age 1, not -31: it still beats an
    // entry of equal depth in a full cluster only by losing to newer ones.
    tt.store(same_cluster(1), 0, 1, 0, Move::none(), 4, BOUND_EXACT, false);
    for (int i = 0; i < 32; ++i) tt.new_search();
    CHECK(tt.probe(same_cluster(1), 0).hit);
}

TEST_CASE("TT rejects torn entries under concurrent writers") {
    TranspositionTable tt;
    tt.resize(1);
    // Four threads hammer one cluster; every payload encodes its key, so a mix
    // of two writers would show up as a mismatch.
    std::atomic<int> torn{0}, hits{0};
    std::vector<std::thread> pool;
    for (int t = 0; t < 4; ++t)
        pool.emplace_back([&, t]() {
            for (int i = 0; i < 200000; ++i) {
                const auto low = std::uint16_t((i * 7 + t * 13) % 64 + 1);
                tt.store(same_cluster(low), 0, low, -int(low), Move(std::uint16_t(low)), i % 20, BOUND_EXACT, false);
                const auto want = std::uint16_t((i * 3 + t) % 64 + 1);
                const TTProbe p = tt.probe(same_cluster(want), 0);
                if (!p.hit) continue;
                ++hits;
                if (p.score != want || p.eval != -int(want) || p.move.raw() != want) ++torn;
            }
        });
    for (auto& th : pool) th.join();
    CHECK(hits > 0);
    // The check has 16 bits, so a mix can still pass about once in 65536 (which
    // is why hash moves are tested for legality before use), but no more often.
    CHECK(std::int64_t(torn) * 1000 <= hits);
}
