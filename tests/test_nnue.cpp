#include <cstring>
#include <fstream>
#include <string>
#include <utility>
#include <vector>

#include "doctest.h"
#include "movegen.h"
#include "nnue/network.h"
#include "nnue/simd.h"
#include "search.h"

using namespace endgame;
using namespace endgame::nnue;

namespace {

struct Rng {
    std::uint64_t s;
    std::uint64_t next() {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        return s;
    }
    int range(int lo, int hi) { return lo + int(next() % std::uint64_t(hi - lo + 1)); }
};

std::vector<Architecture> shapes() {
    Architecture plain;  // the version 1 network
    Architecture small;
    small.hidden = 64;
    small.output_buckets = 8;
    Architecture bucketed;
    bucketed.hidden = 128;
    bucketed.mirror = true;
    bucketed.king_buckets = 4;
    bucketed.output_buckets = 8;
    for (int s = 0; s < 64; ++s) bucketed.bucket_of[std::size_t(s)] = std::uint8_t((s / 8 ? 2 : 0) + (s % 8 >= 2));
    return {plain, small, bucketed};
}

// A random network with weights in realistic quantised ranges.
Network random_net(std::uint64_t seed, const Architecture& arch) {
    Network net(arch);
    Rng r{seed};
    for (std::size_t i = 0; i < net.ft_weights.size(); ++i) net.ft_weights[i] = std::int16_t(r.range(-180, 180));
    for (std::size_t i = 0; i < net.ft_bias.size(); ++i) net.ft_bias[i] = std::int16_t(r.range(-60, 200));
    for (std::size_t i = 0; i < net.out_weights.size(); ++i)
        net.out_weights[i] = std::int16_t(r.range(-MAX_OUT_WEIGHT, MAX_OUT_WEIGHT));
    for (auto& b : net.out_bias) b = r.range(-5000, 5000);
    return net;
}

bool load_random(std::uint64_t seed, const Architecture& arch) {
    const std::string bytes = serialize(random_net(seed, arch));
    return load_memory(bytes.data(), bytes.size());
}

std::vector<std::pair<std::string, bool>> suite() {  // fen, chess960
    std::vector<std::pair<std::string, bool>> fens;
    std::string line;
    std::ifstream in(std::string(ENDGAME_TEST_DATA_DIR) + "/perft/standard.epd");
    while (std::getline(in, line))
        if (!line.empty()) fens.emplace_back(line.substr(0, line.find(';')), false);
    std::ifstream in960(std::string(ENDGAME_TEST_DATA_DIR) + "/perft/chess960.epd");
    for (int n = 0; n < 100 && std::getline(in960, line); ++n)
        fens.emplace_back(line.substr(0, line.find(';')), true);
    return fens;
}

}  // namespace

TEST_CASE("NNUE SIMD kernels match the scalar reference") {
    Rng r{42};
    for (int hidden : {32, 64, 256, MAX_HIDDEN}) {
        const auto n = std::size_t(hidden);
        AlignedInts a(n), got(n), want(n), w(n);
        std::vector<AlignedInts> rows(6, AlignedInts(n));
        for (int trial = 0; trial < 100; ++trial) {
            for (std::size_t i = 0; i < n; ++i) {
                a[i] = std::int16_t(r.range(-600, 600));
                w[i] = std::int16_t(r.range(-MAX_OUT_WEIGHT, MAX_OUT_WEIGHT));
                for (auto& row : rows) row[i] = std::int16_t(r.range(-500, 500));
            }
            // Extremes that would overflow a careless implementation.
            if (trial % 10 == 0)
                for (std::size_t i = 0; i < n; ++i) a[i] = QA, w[i] = std::int16_t(trial % 20 ? MAX_OUT_WEIGHT : -MAX_OUT_WEIGHT);
            CHECK(simd::screlu_dot(a.data(), w.data(), hidden) == simd::scalar::screlu_dot(a.data(), w.data(), hidden));

            const std::int16_t* adds[3] = {rows[0].data(), rows[1].data(), rows[2].data()};
            const std::int16_t* subs[3] = {rows[3].data(), rows[4].data(), rows[5].data()};
            const int na = r.range(0, 3), ns = r.range(0, 3);
            simd::apply(got.data(), a.data(), adds, na, subs, ns, hidden);
            simd::scalar::apply(want.data(), a.data(), adds, na, subs, ns, hidden);
            CHECK(std::memcmp(got.data(), want.data(), n * 2) == 0);
        }
    }
    MESSAGE("SIMD path: " << std::string(simd::name()));
}

TEST_CASE("NNUE file round-trip and validation") {
    for (const Architecture& arch : shapes()) {
        const Network net = random_net(7, arch);
        const std::string bytes = serialize(net);
        std::string err;
        REQUIRE(load_memory(bytes.data(), bytes.size(), &err));
        CHECK(active()->arch == arch);
        CHECK(serialize(*active()) == bytes);

        std::string corrupt = bytes;
        corrupt[1000] ^= 1;
        CHECK_FALSE(load_memory(corrupt.data(), corrupt.size(), &err));
        CHECK(err.find("hash") != std::string::npos);
        for (std::size_t cut : {std::size_t(0), std::size_t(5), std::size_t(20), std::size_t(90), bytes.size() - 1})
            CHECK_FALSE(load_memory(bytes.data(), cut, &err));
        for (int at : {8, 12, 16, 20}) {  // absurd architecture fields
            std::string bad = bytes;
            bad[std::size_t(at) + 3] = char(0x7F);
            CHECK_FALSE(load_memory(bad.data(), bad.size(), &err));
        }
        std::string bad_bucket = bytes;
        bad_bucket[24 + 63] = char(200);
        CHECK_FALSE(load_memory(bad_bucket.data(), bad_bucket.size(), &err));
        CHECK(active()->arch == arch);  // failures keep the old network
    }

    Network bad = random_net(8, {});
    bad.out_weights[3] = MAX_OUT_WEIGHT + 1;
    std::string b = serialize(bad), err;
    CHECK_FALSE(load_memory(b.data(), b.size(), &err));
    bad = random_net(8, {});
    bad.ft_weights[3] = 2000;  // 32 of these overflow int16
    b = serialize(bad);
    CHECK_FALSE(load_memory(b.data(), b.size(), &err));
    unload();
    CHECK(active() == nullptr);
}

TEST_CASE("NNUE version 1 files still load") {
    const Network net = random_net(3, {});
    const std::string v2 = serialize(net);
    std::string v1 = "EGNNUE01";
    const std::uint32_t arch = 1, hidden = 256;
    v1.append(reinterpret_cast<const char*>(&arch), 4);
    v1.append(reinterpret_cast<const char*>(&hidden), 4);
    v1 += v2.substr(88);  // same hash and payload
    REQUIRE(load_memory(v1.data(), v1.size()));
    CHECK(serialize(*active()) == v2);
    unload();
}

TEST_CASE("NNUE lazy accumulators equal a full recomputation") {
    // Random walks that go down and back up like a search does, evaluating
    // only some of the positions, over every special move type and Chess960.
    const auto fens = suite();
    int checked = 0, castles = 0, en_passants = 0, promotions = 0, king_moves = 0, nulls = 0;
    for (const Architecture& arch : shapes()) {
        REQUIRE(load_random(99, arch));
        const Network& net = *active();
        AccumulatorStack acc;
        Rng r{1234};
        for (const auto& [fen, frc] : fens) {
            Position pos(fen, frc);
            acc.reset(net, 64);
            int ply = 0;
            std::vector<Move> line;
            for (int step = 0; step < 80; ++step) {
                MoveList list;
                generate<GEN_ALL>(pos, list);
                if (ply && (ply == 60 || !list.size() || r.next() % 4 == 0)) {
                    if (line.back() == Move::null()) pos.unmake_null_move();
                    else pos.unmake_move();
                    line.pop_back();
                    --ply;
                } else if (!list.size()) {
                    break;
                } else {
                    Move m = list[int(r.next() % std::uint64_t(list.size()))];
                    // Prefer rare moves when there are any.
                    for (Move x : list)
                        if ((x.is_castle() || x.is_en_passant() || x.is_promotion()) && r.next() % 3 == 0) m = x;
                    acc.push(ply + 1);
                    if (!pos.in_check() && r.next() % 8 == 0) {
                        m = Move::null();
                        pos.make_null_move();
                        ++nulls;
                    } else {
                        castles += m.is_castle();
                        en_passants += m.is_en_passant();
                        promotions += m.is_promotion();
                        king_moves += type_of(pos.piece_on(m.from())) == KING;
                        pos.make_move(m);
                    }
                    line.push_back(m);
                    ++ply;
                }
                if (r.next() % 3) {
                    REQUIRE(acc.evaluate(net, pos, ply) == evaluate_reference(net, pos));
                    ++checked;
                }
            }
        }
    }
    CHECK(castles > 100);
    CHECK(en_passants > 20);
    CHECK(promotions > 100);
    CHECK(king_moves > 1000);
    CHECK(nulls > 1000);
    MESSAGE(checked << " lazy evaluations checked");
    unload();
}

TEST_CASE("search runs with a loaded network and is deterministic") {
    for (const Architecture& arch : shapes()) {
        REQUIRE(load_random(5, arch));
        Engine engine;
        SearchLimits limits;
        limits.depth = 7;
        Position pos("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
        SearchResult a = engine.search(pos, limits, false);
        engine.new_game();
        SearchResult b = engine.search(pos, limits, false);
        CHECK(a.best);
        CHECK(a.nodes == b.nodes);
        CHECK(a.best == b.best);
    }
    unload();
}
