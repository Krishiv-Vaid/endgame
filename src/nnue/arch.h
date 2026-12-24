#pragma once

#include <array>
#include <cstdint>

#include "../types.h"

namespace endgame::nnue {

// Shape of a network, read from the file header, so nets of different shapes
// can be compared without rebuilding the engine:
//   (king_buckets x 768 -> hidden) x 2 perspectives -> output_buckets, SCReLU.
// An input is (king bucket, relative colour, piece type, square) seen from one
// side; black's view is flipped vertically so both sides share weights. With
// `mirror`, the board is also flipped left-right whenever that side's king is
// on files e-h, halving what the net has to learn.
struct Architecture {
    int hidden = 256;
    bool mirror = false;
    int king_buckets = 1;
    int output_buckets = 1;                  // chosen by piece count
    std::array<std::uint8_t, 64> bucket_of{};  // own king square (white's view) -> bucket

    bool operator==(const Architecture&) const = default;
};

constexpr int PIECE_INPUTS = 768;
constexpr int MAX_HIDDEN = 1024;  // int32 lane sums in the kernels stay exact up to here
constexpr int HIDDEN_STEP = 32;   // hidden must be a multiple of the widest vector
constexpr int MAX_KING_BUCKETS = 32;
constexpr int MAX_OUTPUT_BUCKETS = 8;

// Quantisation: feature transformer x QA, output layer x QB, eval x SCALE.
constexpr int QA = 255;
constexpr int QB = 64;
constexpr int SCALE = 400;
// Output weights must satisfy |w| <= MAX_OUT_WEIGHT so that clamp(a)*w fits
// in int16 inside the SIMD kernels (255 * 128 = 32640).
constexpr int MAX_OUT_WEIGHT = 128;

// How one side's king selects its half of the feature set. Two positions with
// the same view can share an accumulator; a king move that changes it cannot
// be applied incrementally.
struct KingView {
    int bucket = 0;
    int flip = 0;  // XOR applied to squares: 56 for black, 7 when mirrored
    bool operator==(const KingView&) const = default;
};

inline KingView king_view(const Architecture& a, Color perspective, Square ksq) {
    int flip = perspective == WHITE ? 0 : 56;
    int k = int(ksq) ^ flip;
    if (a.mirror && (k & 7) >= 4) {
        flip ^= 7;
        k ^= 7;
    }
    return {a.bucket_of[std::size_t(k)], flip};
}

inline int feature_index(KingView view, Color perspective, Piece p, Square s) {
    const int relative = color_of(p) != perspective;
    return (view.bucket * 12 + relative * 6 + type_of(p)) * 64 + (int(s) ^ view.flip);
}

// Output head for a position with `pieces` pieces on the board (2..32).
inline int output_bucket(const Architecture& a, int pieces) {
    return (pieces - 1) * a.output_buckets / 32;
}

}  // namespace endgame::nnue
