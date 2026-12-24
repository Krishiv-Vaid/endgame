#include "tt.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <new>
#include <vector>

#include "threads.h"

#if defined(__linux__) && !defined(__EMSCRIPTEN__)
#include <sys/mman.h>
#endif

namespace endgame {

namespace {

constexpr std::size_t PAGE = 2 * 1024 * 1024;

// Multiplicative rather than a plain XOR fold: related payloads (same move,
// opposite scores) must not cancel out.
std::uint16_t fold(std::uint64_t w) { return std::uint16_t((w * 0x9E3779B97F4A7C15ULL) >> 48); }

void* allocate(std::size_t bytes) {
#if defined(_WIN32)
    return _aligned_malloc(bytes, 64);
#else
    // 2 MB alignment lets Linux back the table with transparent huge pages,
    // which removes most TLB misses on random probes.
    const std::size_t align = bytes >= PAGE ? PAGE : 64;
    void* p = nullptr;
    if (posix_memalign(&p, align, bytes) != 0) return nullptr;
#if defined(__linux__) && !defined(__EMSCRIPTEN__) && defined(MADV_HUGEPAGE)
    if (align == PAGE) madvise(p, bytes, MADV_HUGEPAGE);  // a hint: failure is harmless
#endif
    return p;
#endif
}

void release(void* p) {
#if defined(_WIN32)
    _aligned_free(p);
#else
    std::free(p);
#endif
}

}  // namespace

TranspositionTable::~TranspositionTable() { release(clusters_); }

void TranspositionTable::resize(std::size_t mb) {
    const std::size_t count = std::max<std::size_t>(1, mb * 1024 * 1024 / sizeof(TTCluster));
    release(clusters_);
    clusters_ = static_cast<TTCluster*>(allocate(count * sizeof(TTCluster)));
    if (!clusters_) {
        cluster_count_ = 0;
        throw std::bad_alloc();
    }
    cluster_count_ = count;
    clear();
}

void TranspositionTable::clear(int threads) {
    generation_ = 0;
    auto wipe = [this](std::size_t from, std::size_t to) {
        std::memset(static_cast<void*>(clusters_ + from), 0, (to - from) * sizeof(TTCluster));
    };
    if (threads <= 1 || cluster_count_ < (std::size_t(1) << 21)) {  // < 64 MB
        wipe(0, cluster_count_);
        return;
    }
    std::vector<NativeThread> pool;
    const std::size_t step = cluster_count_ / std::size_t(threads) + 1;
    for (std::size_t from = 0; from < cluster_count_; from += step)
        pool.emplace_back([=, this]() { wipe(from, std::min(from + step, cluster_count_)); });
    for (NativeThread& t : pool) t.join();
}

TTProbe TranspositionTable::probe(Key key, int ply) const {
    const TTCluster& c = clusters_[index(key)];
    const std::uint16_t k16 = std::uint16_t(key);
    for (int i = 0; i < 3; ++i) {
        const std::uint64_t w = c.data[i].load(std::memory_order_relaxed);
        if (std::uint16_t(c.check[i].load(std::memory_order_relaxed) ^ fold(w)) != k16) continue;
        const TTData d = TTData::unpack(w);
        if (d.empty()) continue;
        return {true, score_from_tt(d.score, ply), d.eval, Move(d.move), d.depth(), d.bound(), d.is_pv()};
    }
    return {};
}

void TranspositionTable::store(Key key, int ply, int score, int eval, Move move, int depth,
                               Bound bound, bool pv) {
    TTCluster& c = clusters_[index(key)];
    const std::uint16_t k16 = std::uint16_t(key);

    // Prefer the slot holding this key; otherwise replace the entry that is
    // shallowest after penalising old generations.
    int slot = 0, worst = 1 << 30;
    TTData old;
    bool same = false;
    for (int i = 0; i < 3; ++i) {
        const std::uint64_t w = c.data[i].load(std::memory_order_relaxed);
        const TTData d = TTData::unpack(w);
        const bool match =
            !d.empty() && std::uint16_t(c.check[i].load(std::memory_order_relaxed) ^ fold(w)) == k16;
        if (match || d.empty()) {
            slot = i;
            old = d;
            same = match;
            break;
        }
        const int age = ((generation_ - (d.gen_bound & 0xF8)) & 0xF8) >> 3;
        const int value = d.depth() - 4 * age;
        if (value < worst) {
            worst = value;
            slot = i;
            old = d;
        }
    }

    TTData e;
    // Keep the old move if we have none for the same position.
    e.move = move || !same ? move.raw() : old.move;

    // Don't overwrite a deeper entry for the same key unless this one is exact
    // or the old one is from a previous search; just refresh its move.
    if (same && bound != BOUND_EXACT && depth + 3 < old.depth() && (old.gen_bound & 0xF8) == generation_) {
        old.move = e.move;
        e = old;
    } else {
        e.score = std::int16_t(score_to_tt(score, ply));
        e.eval = std::int16_t(eval);
        e.depth8 = std::uint8_t(depth - TTData::DEPTH_OFFSET);
        e.gen_bound = std::uint8_t(generation_ | (pv ? 4 : 0) | bound);
    }
    const std::uint64_t w = e.pack();
    c.data[slot].store(w, std::memory_order_relaxed);
    c.check[slot].store(std::uint16_t(k16 ^ fold(w)), std::memory_order_relaxed);
}

int TranspositionTable::hashfull() const {
    int used = 0;
    const std::size_t n = std::min<std::size_t>(1000, cluster_count_);
    for (std::size_t i = 0; i < n; ++i)
        for (const auto& slot : clusters_[i].data) {
            const TTData d = TTData::unpack(slot.load(std::memory_order_relaxed));
            used += !d.empty() && (d.gen_bound & 0xF8) == generation_;
        }
    return int(std::size_t(used) * 1000 / (n * 3));
}

}  // namespace endgame
