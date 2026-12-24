#include "network.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <memory>

#include "../packed.h"
#include "simd.h"

namespace endgame::nnue {

namespace {

constexpr std::size_t HEADER_V1 = 8 + 4 + 4 + 8;
constexpr std::size_t HEADER_V2 = 8 + 4 * 4 + 64 + 8;

std::unique_ptr<Network> g_net;

std::size_t payload_size(const Architecture& a) {
    const std::size_t h = std::size_t(a.hidden), ob = std::size_t(a.output_buckets);
    return 2 * (std::size_t(a.king_buckets) * PIECE_INPUTS * h + h + ob * 2 * h) + 4 * ob;
}

int max_abs(const AlignedInts& v) {
    int m = 0;
    for (std::size_t i = 0; i < v.size(); ++i) m = std::max(m, std::abs(int(v[i])));
    return m;
}

int finish(const Network& net, std::int64_t sum, int bucket) {
    // sum is in QA*QA*QB units: one QA comes off first, then the bias (QA*QB).
    const std::int64_t v = sum / QA + net.out_bias[std::size_t(bucket)];
    return int(v * SCALE / (std::int64_t(QA) * QB));
}

}  // namespace

const char* simd::name() {
#if defined(ENDGAME_SIMD_AVX512)
    return "avx512";
#elif defined(ENDGAME_SIMD_AVX2)
    return "avx2";
#elif defined(ENDGAME_SIMD_NEON)
    return "neon";
#elif defined(ENDGAME_SIMD_SSE2)
    return "sse2";
#else
    return "scalar";
#endif
}

Network::Network(const Architecture& a)
    : arch(a),
      ft_weights(std::size_t(a.king_buckets) * PIECE_INPUTS * std::size_t(a.hidden)),
      ft_bias(std::size_t(a.hidden)),
      out_weights(std::size_t(a.output_buckets) * 2 * std::size_t(a.hidden)),
      out_bias(std::size_t(a.output_buckets)) {}

const Network* active() { return g_net.get(); }
std::uint64_t active_hash() { return g_net ? g_net->hash : 0; }
void unload() { g_net.reset(); }

std::string serialize(const Network& net) {
    const Architecture& a = net.arch;
    std::string payload;
    auto put = [](std::string& s, const void* p, std::size_t n) { s.append(static_cast<const char*>(p), n); };
    put(payload, net.ft_weights.data(), net.ft_weights.size() * 2);
    put(payload, net.ft_bias.data(), net.ft_bias.size() * 2);
    put(payload, net.out_weights.data(), net.out_weights.size() * 2);
    put(payload, net.out_bias.data(), net.out_bias.size() * 4);
    std::string out = "EGNNUE02";
    for (std::uint32_t v : {std::uint32_t(a.hidden), std::uint32_t(a.mirror), std::uint32_t(a.king_buckets),
                            std::uint32_t(a.output_buckets)})
        put(out, &v, 4);
    put(out, a.bucket_of.data(), 64);
    const std::uint64_t hash = fnv1a64(payload.data(), payload.size());
    put(out, &hash, 8);
    return out + payload;
}

bool load_memory(const void* data, std::size_t size, std::string* error) {
    auto fail = [&](const std::string& why) {
        if (error) *error = why;
        return false;
    };
    const auto* p = static_cast<const char*>(data);
    auto u32 = [&](std::size_t at) {
        std::uint32_t v;
        std::memcpy(&v, p + at, 4);
        return v;
    };

    Architecture a;
    std::size_t header;
    if (size >= HEADER_V2 && std::memcmp(p, "EGNNUE02", 8) == 0) {
        header = HEADER_V2;
        const std::uint32_t hidden = u32(8), mirror = u32(12), kb = u32(16), ob = u32(20);
        if (hidden == 0 || hidden > std::uint32_t(MAX_HIDDEN) || hidden % HIDDEN_STEP)
            return fail("unsupported hidden size " + std::to_string(hidden));
        if (mirror > 1 || kb == 0 || kb > std::uint32_t(MAX_KING_BUCKETS) || ob == 0 ||
            ob > std::uint32_t(MAX_OUTPUT_BUCKETS))
            return fail("unsupported architecture");
        a.hidden = int(hidden);
        a.mirror = mirror != 0;
        a.king_buckets = int(kb);
        a.output_buckets = int(ob);
        std::memcpy(a.bucket_of.data(), p + 24, 64);
        for (std::uint8_t b : a.bucket_of)
            if (b >= kb) return fail("king bucket out of range");
    } else if (size >= HEADER_V1 && std::memcmp(p, "EGNNUE01", 8) == 0) {
        header = HEADER_V1;
        if (u32(8) != 1 || u32(12) != 256) return fail("unsupported version 1 architecture");
    } else {
        return fail("not an endgame network (bad magic or truncated header)");
    }
    if (size != header + payload_size(a)) return fail("wrong file size " + std::to_string(size));

    std::uint64_t hash;
    std::memcpy(&hash, p + header - 8, 8);
    const char* payload = p + header;
    if (fnv1a64(payload, size - header) != hash) return fail("hash mismatch (corrupt file)");

    auto net = std::make_unique<Network>(a);
    auto take = [&](void* dst, std::size_t n) {
        std::memcpy(dst, payload, n);
        payload += n;
    };
    take(net->ft_weights.data(), net->ft_weights.size() * 2);
    take(net->ft_bias.data(), net->ft_bias.size() * 2);
    take(net->out_weights.data(), net->out_weights.size() * 2);
    take(net->out_bias.data(), net->out_bias.size() * 4);

    // Range checks that make every later integer operation overflow-free.
    if (max_abs(net->out_weights) > MAX_OUT_WEIGHT) return fail("output weight out of range");
    if (32 * max_abs(net->ft_weights) + max_abs(net->ft_bias) > 32767)
        return fail("feature weights could overflow the accumulator");
    net->hash = hash;
    g_net = std::move(net);
    return true;
}

bool load_file(const std::string& path, std::string* error) {
    std::ifstream in(path, std::ios::binary);
    if (!in) {
        if (error) *error = "cannot open " + path;
        return false;
    }
    std::vector<char> buf((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    return load_memory(buf.data(), buf.size(), error);
}

extern const unsigned char embedded_net[];
extern const std::size_t embedded_net_size;

bool has_embedded() { return embedded_net_size > 0; }
bool load_embedded() { return has_embedded() && load_memory(embedded_net, embedded_net_size); }

int evaluate_reference(const Network& net, const Position& pos) {
    const int h = net.arch.hidden;
    const int bucket = output_bucket(net.arch, popcount(pos.pieces()));
    const std::int16_t* w = net.out_weights.data() + std::size_t(bucket) * 2 * std::size_t(h);
    std::int64_t sum = 0;
    for (Color c : {pos.side_to_move(), ~pos.side_to_move()}) {
        const KingView view = king_view(net.arch, c, pos.king_square(c));
        for (int i = 0; i < h; ++i) {
            int v = net.ft_bias[std::size_t(i)];
            for (Bitboard b = pos.pieces(); b;) {
                const Square s = pop_lsb(b);
                v += net.feature(feature_index(view, c, pos.piece_on(s), s))[i];
            }
            v = std::clamp(v, 0, QA);
            sum += std::int64_t(v) * v * w[i];
        }
        w += h;
    }
    return finish(net, sum, bucket);
}

// ---------------------------------------------------------------------------
// AccumulatorStack
// ---------------------------------------------------------------------------
void AccumulatorStack::reset(const Network& net, int plies) {
    if (net_hash_ != net.hash || hidden_ != net.arch.hidden || entries_.size() != std::size_t(plies)) {
        net_hash_ = net.hash;
        hidden_ = net.arch.hidden;
        entries_.assign(std::size_t(plies), Entry{});
        values_.resize(std::size_t(plies) * 2 * std::size_t(hidden_));
        const std::size_t views = 2 * 2 * std::size_t(net.arch.king_buckets);
        cache_.assign(views, CacheEntry{});
        cache_values_.resize(views * std::size_t(hidden_));
        for (std::size_t v = 0; v < views; ++v)
            std::copy_n(net.ft_bias.data(), hidden_, cache_values_.data() + v * std::size_t(hidden_));
    }
    push(0);
}

// Rebuilds one perspective from the last position seen with the same king
// view: usually a handful of piece changes instead of up to 32 additions.
void AccumulatorStack::refresh(const Network& net, const Position& pos, int ply, Color c, KingView view) {
    const std::size_t slot =
        (std::size_t(c) * 2 + std::size_t((view.flip & 7) != 0)) * std::size_t(net.arch.king_buckets) +
        std::size_t(view.bucket);
    CacheEntry& cached = cache_[slot];
    std::int16_t* v = cache_values_.data() + slot * std::size_t(hidden_);

    const std::int16_t *adds[32], *subs[32];
    int n_add = 0, n_sub = 0;
    for (int p = 0; p < PIECE_NB; ++p) {
        const Bitboard now = pos.pieces(Piece(p)), before = cached.pieces[p];
        for (Bitboard b = now & ~before; b;) adds[n_add++] = net.feature(feature_index(view, c, Piece(p), pop_lsb(b)));
        for (Bitboard b = before & ~now; b;) subs[n_sub++] = net.feature(feature_index(view, c, Piece(p), pop_lsb(b)));
        cached.pieces[p] = now;
    }
    simd::apply(v, v, adds, n_add, subs, n_sub, hidden_);
    std::copy_n(v, hidden_, at(ply, c));
    entries_[std::size_t(ply)].valid[c] = true;
}

void AccumulatorStack::bring_up_to_date(const Network& net, const Position& pos, int ply, Color c) {
    if (entries_[std::size_t(ply)].valid[c]) return;
    const KingView view = king_view(net.arch, c, pos.king_square(c));
    const Piece king = make_piece(c, KING);

    // Walk back to the nearest valid ancestor, giving up if this side's king
    // changed its view on the way (or the root itself is not computed yet).
    int from = ply;
    while (!entries_[std::size_t(from)].valid[c]) {
        if (from == 0) return refresh(net, pos, ply, c, view);
        const StateInfo& st = pos.state_back(ply - from);
        for (int i = 0; i < st.dirty_count; ++i)
            if (st.dirty[i].piece == king && king_view(net.arch, c, st.dirty[i].from) != king_view(net.arch, c, st.dirty[i].to))
                return refresh(net, pos, ply, c, view);
        --from;
    }
    for (int k = from + 1; k <= ply; ++k) {
        const StateInfo& st = pos.state_back(ply - k);
        const std::int16_t *adds[3], *subs[3];
        int n_add = 0, n_sub = 0;
        for (int i = 0; i < st.dirty_count; ++i) {
            const DirtyPiece& d = st.dirty[i];
            if (d.to != SQ_NONE) adds[n_add++] = net.feature(feature_index(view, c, d.piece, d.to));
            if (d.from != SQ_NONE) subs[n_sub++] = net.feature(feature_index(view, c, d.piece, d.from));
        }
        simd::apply(at(k, c), at(k - 1, c), adds, n_add, subs, n_sub, hidden_);
        entries_[std::size_t(k)].valid[c] = true;
    }
}

int AccumulatorStack::evaluate(const Network& net, const Position& pos, int ply) {
    bring_up_to_date(net, pos, ply, WHITE);
    bring_up_to_date(net, pos, ply, BLACK);
    const Color stm = pos.side_to_move();
    const int bucket = output_bucket(net.arch, popcount(pos.pieces()));
    const std::int16_t* w = net.out_weights.data() + std::size_t(bucket) * 2 * std::size_t(hidden_);
    const std::int64_t sum = simd::screlu_dot(at(ply, stm), w, hidden_) +
                             simd::screlu_dot(at(ply, ~stm), w + hidden_, hidden_);
    return finish(net, sum, bucket);
}

}  // namespace endgame::nnue
