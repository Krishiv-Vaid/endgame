#pragma once

#include <atomic>
#include <cstddef>
#include <cstdint>

#include "types.h"

namespace endgame {

constexpr int VALUE_NONE = 32002;
constexpr int VALUE_INF = 32001;
constexpr int VALUE_MATE = 32000;
constexpr int VALUE_MATE_IN_MAX_PLY = VALUE_MATE - MAX_PLY;
constexpr int VALUE_MATED_IN_MAX_PLY = -VALUE_MATE_IN_MAX_PLY;

constexpr int mate_in(int ply) { return VALUE_MATE - ply; }
constexpr int mated_in(int ply) { return -VALUE_MATE + ply; }
constexpr bool is_mate_score(int v) { return v >= VALUE_MATE_IN_MAX_PLY || v <= VALUE_MATED_IN_MAX_PLY; }

enum Bound : std::uint8_t { BOUND_NONE = 0, BOUND_UPPER = 1, BOUND_LOWER = 2, BOUND_EXACT = 3 };

// Mate scores are stored relative to the node, not the root.
constexpr int score_to_tt(int v, int ply) {
    if (v == VALUE_NONE) return v;
    return v >= VALUE_MATE_IN_MAX_PLY ? v + ply : v <= VALUE_MATED_IN_MAX_PLY ? v - ply : v;
}
constexpr int score_from_tt(int v, int ply) {
    if (v == VALUE_NONE) return v;
    return v >= VALUE_MATE_IN_MAX_PLY ? v - ply : v <= VALUE_MATED_IN_MAX_PLY ? v + ply : v;
}

// The payload of one entry, packed into a single 64-bit word so it is always
// read and written whole:
//   score 0-15 | eval 16-31 | move 32-47 | depth8 48-55 | gen_bound 56-63
struct TTData {
    std::int16_t score = 0;
    std::int16_t eval = 0;
    std::uint16_t move = 0;
    std::uint8_t depth8 = 0;     // depth - DEPTH_OFFSET, 0 = empty
    std::uint8_t gen_bound = 0;  // generation (5 bits) | pv (1 bit) | bound (2 bits)

    static constexpr int DEPTH_OFFSET = -2;

    int depth() const { return int(depth8) + DEPTH_OFFSET; }
    Bound bound() const { return Bound(gen_bound & 3); }
    bool is_pv() const { return gen_bound & 4; }
    bool empty() const { return depth8 == 0; }

    std::uint64_t pack() const {
        return std::uint64_t(std::uint16_t(score)) | std::uint64_t(std::uint16_t(eval)) << 16 |
               std::uint64_t(move) << 32 | std::uint64_t(depth8) << 48 | std::uint64_t(gen_bound) << 56;
    }
    static TTData unpack(std::uint64_t w) {
        TTData d;
        d.score = std::int16_t(w & 0xFFFF);
        d.eval = std::int16_t((w >> 16) & 0xFFFF);
        d.move = std::uint16_t((w >> 32) & 0xFFFF);
        d.depth8 = std::uint8_t((w >> 48) & 0xFF);
        d.gen_bound = std::uint8_t(w >> 56);
        return d;
    }
};

// Three entries per 32-byte cluster (two clusters per cache line). Search
// threads share the table without locks: every field is a relaxed atomic, and
// the 16-bit key is stored XOR-ed with a fold of the payload, so an entry
// whose key and payload come from two different writers reads as a miss.
struct alignas(32) TTCluster {
    std::atomic<std::uint64_t> data[3];
    std::atomic<std::uint16_t> check[3];
    std::uint16_t padding;
};
static_assert(sizeof(TTCluster) == 32);

struct TTProbe {
    bool hit = false;
    int score = VALUE_NONE;
    int eval = VALUE_NONE;
    Move move = Move::none();
    int depth = 0;
    Bound bound = BOUND_NONE;
    bool pv = false;
};

class TranspositionTable {
public:
    TranspositionTable() = default;
    ~TranspositionTable();
    TranspositionTable(const TranspositionTable&) = delete;
    TranspositionTable& operator=(const TranspositionTable&) = delete;

    void resize(std::size_t mb);
    void clear(int threads = 1);
    void new_search() { generation_ = std::uint8_t((generation_ + 8) & 0xF8); }

    // The returned move is only as good as a 16-bit key check: callers must
    // test it for legality (Position::is_legal) before playing it.
    TTProbe probe(Key key, int ply) const;
    void store(Key key, int ply, int score, int eval, Move move, int depth, Bound bound, bool pv);

    void prefetch(Key key) const { __builtin_prefetch(&clusters_[index(key)]); }
    int hashfull() const;  // permille of entries from the current search
    std::size_t cluster_count() const { return cluster_count_; }
    std::uint8_t generation() const { return generation_; }

private:
    std::size_t index(Key key) const {
        return std::size_t((static_cast<unsigned __int128>(key) * cluster_count_) >> 64);
    }

    TTCluster* clusters_ = nullptr;
    std::size_t cluster_count_ = 0;
    std::uint8_t generation_ = 0;
};

}  // namespace endgame
