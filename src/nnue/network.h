#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "../position.h"
#include "arch.h"

namespace endgame::nnue {

// 64-byte aligned int16 storage.
class AlignedInts {
public:
    AlignedInts() = default;
    explicit AlignedInts(std::size_t n) { resize(n); }
    AlignedInts(const AlignedInts& o) { *this = o; }
    AlignedInts& operator=(const AlignedInts& o) {
        blocks_ = o.blocks_;
        size_ = o.size_;
        return *this;
    }
    void resize(std::size_t n) {
        size_ = n;
        blocks_.assign((n + 31) / 32, Block{});
    }
    std::size_t size() const { return size_; }
    std::int16_t* data() { return blocks_.empty() ? nullptr : blocks_.front().v; }
    const std::int16_t* data() const { return blocks_.empty() ? nullptr : blocks_.front().v; }
    std::int16_t& operator[](std::size_t i) { return data()[i]; }
    std::int16_t operator[](std::size_t i) const { return data()[i]; }

private:
    struct alignas(64) Block {
        std::int16_t v[32];
    };
    std::vector<Block> blocks_;
    std::size_t size_ = 0;
};

// Quantised weights. File format (little endian):
//   magic "EGNNUE02" | hidden u32 | mirror u32 | king_buckets u32 |
//   output_buckets u32 | bucket_of u8[64] | hash u64 (FNV-1a 64 of payload)
//   payload: ft_weights int16[king_buckets][768][hidden] | ft_bias int16[hidden]
//            out_weights int16[output_buckets][2][hidden] (side to move first)
//            out_bias int32[output_buckets]
// "EGNNUE01" files (one bucket, no mirroring, hidden 256) are still read.
struct Network {
    Architecture arch;
    AlignedInts ft_weights;
    AlignedInts ft_bias;
    AlignedInts out_weights;
    std::vector<std::int32_t> out_bias;
    std::uint64_t hash = 0;

    explicit Network(const Architecture& a = {});
    const std::int16_t* feature(int index) const {
        return ft_weights.data() + std::size_t(index) * std::size_t(arch.hidden);
    }
};

// The loaded network, or nullptr when evaluation should use the HCE. Change it
// only while no search is running.
const Network* active();
std::uint64_t active_hash();

// Load from file / memory. On failure the previous network stays active and
// `error` says why.
bool load_file(const std::string& path, std::string* error = nullptr);
bool load_memory(const void* data, std::size_t size, std::string* error = nullptr);
void unload();

// The network built into the binary. Returns false if there is none, in which
// case the hand-written evaluation is used.
bool load_embedded();
bool has_embedded();

// Serialise a network (used by tests).
std::string serialize(const Network& net);

// Evaluates from scratch with plain scalar loops: the reference every faster
// path is tested against. Centipawns, side to move's view.
int evaluate_reference(const Network& net, const Position& pos);

// One accumulator pair per search ply. make() only marks a ply as stale; the
// work happens when a position is actually evaluated, from the nearest valid
// ancestor or, after a king changed its view, from a per-view cache.
class AccumulatorStack {
public:
    void reset(const Network& net, int plies);  // start of a search
    void push(int ply) { entries_[std::size_t(ply)].valid[0] = entries_[std::size_t(ply)].valid[1] = false; }
    int evaluate(const Network& net, const Position& pos, int ply);

    // For tests: the hidden values of one perspective at `ply`.
    const std::int16_t* values(int ply, Color c) const { return at(ply, c); }

private:
    struct Entry {
        bool valid[COLOR_NB] = {false, false};
    };
    struct CacheEntry {
        Bitboard pieces[PIECE_NB] = {};
    };

    std::int16_t* at(int ply, Color c) { return values_.data() + offset(ply, c); }
    const std::int16_t* at(int ply, Color c) const { return values_.data() + offset(ply, c); }
    std::size_t offset(int ply, Color c) const {
        return (std::size_t(ply) * 2 + std::size_t(c)) * std::size_t(hidden_);
    }
    void bring_up_to_date(const Network& net, const Position& pos, int ply, Color c);
    void refresh(const Network& net, const Position& pos, int ply, Color c, KingView view);

    std::uint64_t net_hash_ = 0;
    int hidden_ = 0;
    std::vector<Entry> entries_;
    AlignedInts values_;
    std::vector<CacheEntry> cache_;  // [perspective][mirrored][bucket]
    AlignedInts cache_values_;
};

}  // namespace endgame::nnue
