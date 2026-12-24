#pragma once

// Vector kernels for the NNUE. Every path must give bit-identical results to
// the scalar reference (checked by unit tests):
//   apply: dst = src + sum(adds) - sum(subs), int16 lane-wise
//   screlu_dot: sum over i of clamp(a[i], 0, QA)^2 * w[i], computed as
//     (clamp(a) * w) in int16 (exact: |w| <= 128), times clamp(a) into int32
//     lane sums, reduced in int64. A term is at most 255 * 32640, so a lane
//     may add 258 of them; hidden <= 1024 over >= 4 lanes adds at most 256.

#include <cstdint>

#include "arch.h"

#if defined(__AVX512BW__)
#define ENDGAME_SIMD_AVX512 1
#include <immintrin.h>
#elif defined(__AVX2__)
#define ENDGAME_SIMD_AVX2 1
#include <immintrin.h>
#elif defined(__ARM_NEON)
#define ENDGAME_SIMD_NEON 1
#include <arm_neon.h>
#elif defined(__SSE2__)  // also WebAssembly SIMD, through Emscripten's -msse2
#define ENDGAME_SIMD_SSE2 1
#include <emmintrin.h>
#endif

namespace endgame::nnue::simd {

const char* name();

namespace scalar {
inline void apply(std::int16_t* dst, const std::int16_t* src, const std::int16_t* const* adds, int n_add,
                  const std::int16_t* const* subs, int n_sub, int hidden) {
    for (int i = 0; i < hidden; ++i) {
        int v = src[i];
        for (int k = 0; k < n_add; ++k) v += adds[k][i];
        for (int k = 0; k < n_sub; ++k) v -= subs[k][i];
        dst[i] = std::int16_t(v);
    }
}
inline std::int64_t screlu_dot(const std::int16_t* a, const std::int16_t* w, int hidden) {
    std::int64_t sum = 0;
    for (int i = 0; i < hidden; ++i) {
        const int c = a[i] < 0 ? 0 : a[i] > QA ? QA : a[i];
        sum += std::int64_t(c * w[i]) * c;
    }
    return sum;
}
}  // namespace scalar

// One pass over memory whatever the number of rows, a few registers at a time.
inline void apply(std::int16_t* dst, const std::int16_t* src, const std::int16_t* const* adds, int n_add,
                  const std::int16_t* const* subs, int n_sub, int hidden) {
#if defined(ENDGAME_SIMD_AVX512)
    for (int i = 0; i < hidden; i += 32) {
        __m512i v = _mm512_load_si512(src + i);
        for (int k = 0; k < n_add; ++k) v = _mm512_add_epi16(v, _mm512_loadu_si512(adds[k] + i));
        for (int k = 0; k < n_sub; ++k) v = _mm512_sub_epi16(v, _mm512_loadu_si512(subs[k] + i));
        _mm512_store_si512(dst + i, v);
    }
#elif defined(ENDGAME_SIMD_AVX2)
    auto load = [](const std::int16_t* p) { return _mm256_loadu_si256(reinterpret_cast<const __m256i*>(p)); };
    for (int i = 0; i < hidden; i += 32) {
        __m256i v0 = load(src + i), v1 = load(src + i + 16);
        for (int k = 0; k < n_add; ++k) {
            v0 = _mm256_add_epi16(v0, load(adds[k] + i));
            v1 = _mm256_add_epi16(v1, load(adds[k] + i + 16));
        }
        for (int k = 0; k < n_sub; ++k) {
            v0 = _mm256_sub_epi16(v0, load(subs[k] + i));
            v1 = _mm256_sub_epi16(v1, load(subs[k] + i + 16));
        }
        _mm256_store_si256(reinterpret_cast<__m256i*>(dst + i), v0);
        _mm256_store_si256(reinterpret_cast<__m256i*>(dst + i + 16), v1);
    }
#elif defined(ENDGAME_SIMD_NEON)
    for (int i = 0; i < hidden; i += 32) {
        int16x8x4_t v = vld1q_s16_x4(src + i);
        for (int k = 0; k < n_add; ++k) {
            const int16x8x4_t w = vld1q_s16_x4(adds[k] + i);
            for (int j = 0; j < 4; ++j) v.val[j] = vaddq_s16(v.val[j], w.val[j]);
        }
        for (int k = 0; k < n_sub; ++k) {
            const int16x8x4_t w = vld1q_s16_x4(subs[k] + i);
            for (int j = 0; j < 4; ++j) v.val[j] = vsubq_s16(v.val[j], w.val[j]);
        }
        vst1q_s16_x4(dst + i, v);
    }
#else
    // Row by row vectorises well with the compiler's baseline vector unit.
    if (dst != src)
        for (int i = 0; i < hidden; ++i) dst[i] = src[i];
    for (int k = 0; k < n_add; ++k)
        for (int i = 0; i < hidden; ++i) dst[i] = std::int16_t(dst[i] + adds[k][i]);
    for (int k = 0; k < n_sub; ++k)
        for (int i = 0; i < hidden; ++i) dst[i] = std::int16_t(dst[i] - subs[k][i]);
#endif
}

inline std::int64_t screlu_dot(const std::int16_t* a, const std::int16_t* w, int hidden) {
#if defined(ENDGAME_SIMD_AVX512)
    const __m512i zero = _mm512_setzero_si512(), qa = _mm512_set1_epi16(QA);
    __m512i sum = _mm512_setzero_si512();
    for (int i = 0; i < hidden; i += 32) {
        __m512i c = _mm512_min_epi16(_mm512_max_epi16(_mm512_load_si512(a + i), zero), qa);
        __m512i cw = _mm512_mullo_epi16(c, _mm512_loadu_si512(w + i));
        sum = _mm512_add_epi32(sum, _mm512_madd_epi16(cw, c));
    }
    alignas(64) std::int32_t lanes[16];
    _mm512_store_si512(lanes, sum);
    std::int64_t total = 0;
    for (std::int32_t v : lanes) total += v;
    return total;
#elif defined(ENDGAME_SIMD_AVX2)
    const __m256i zero = _mm256_setzero_si256(), qa = _mm256_set1_epi16(QA);
    __m256i sum = _mm256_setzero_si256();
    for (int i = 0; i < hidden; i += 16) {
        __m256i x = _mm256_load_si256(reinterpret_cast<const __m256i*>(a + i));
        __m256i c = _mm256_min_epi16(_mm256_max_epi16(x, zero), qa);
        __m256i cw = _mm256_mullo_epi16(c, _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w + i)));
        sum = _mm256_add_epi32(sum, _mm256_madd_epi16(cw, c));
    }
    alignas(32) std::int32_t lanes[8];
    _mm256_store_si256(reinterpret_cast<__m256i*>(lanes), sum);
    std::int64_t total = 0;
    for (std::int32_t v : lanes) total += v;
    return total;
#elif defined(ENDGAME_SIMD_NEON)
    const int16x8_t zero = vdupq_n_s16(0), qa = vdupq_n_s16(QA);
    int32x4_t s0 = vdupq_n_s32(0), s1 = vdupq_n_s32(0);
    for (int i = 0; i < hidden; i += 8) {
        int16x8_t c = vminq_s16(vmaxq_s16(vld1q_s16(a + i), zero), qa);
        int16x8_t cw = vmulq_s16(c, vld1q_s16(w + i));
        s0 = vmlal_s16(s0, vget_low_s16(cw), vget_low_s16(c));
        s1 = vmlal_high_s16(s1, cw, c);
    }
    return std::int64_t(vaddlvq_s32(s0)) + std::int64_t(vaddlvq_s32(s1));
#elif defined(ENDGAME_SIMD_SSE2)
    const __m128i zero = _mm_setzero_si128(), qa = _mm_set1_epi16(QA);
    __m128i sum = _mm_setzero_si128();
    for (int i = 0; i < hidden; i += 8) {
        __m128i x = _mm_load_si128(reinterpret_cast<const __m128i*>(a + i));
        __m128i c = _mm_min_epi16(_mm_max_epi16(x, zero), qa);
        __m128i cw = _mm_mullo_epi16(c, _mm_loadu_si128(reinterpret_cast<const __m128i*>(w + i)));
        sum = _mm_add_epi32(sum, _mm_madd_epi16(cw, c));
    }
    alignas(16) std::int32_t lanes[4];
    _mm_store_si128(reinterpret_cast<__m128i*>(lanes), sum);
    return std::int64_t(lanes[0]) + lanes[1] + lanes[2] + lanes[3];
#else
    return scalar::screlu_dot(a, w, hidden);
#endif
}

}  // namespace endgame::nnue::simd
