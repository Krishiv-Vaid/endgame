#pragma once

#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

#include "position.h"

namespace endgame {

// One training position in 40 bytes (endgame's own format, little endian).
//   occ       occupancy bitboard, bit 0 = a1
//   pieces    4-bit piece codes (Piece enum, 0..11) for each occupied square
//             in ascending square order; low nibble first
//   score     search score in centipawns from white's point of view
//   result    game result for white: 0 = loss, 1 = draw, 2 = win
//   stm       side to move (0 = white, 1 = black)
//   ep        en-passant square or 64
//   castling  CastlingRight bits
//   rule50    half-move clock (saturated at 255)
//   depth     completed search depth (saturated at 255)
//   game      game index within the run; train/validation splits use it
//   move      best move found (Move encoding)
//   ply       plies since the start of the game
struct PackedPosition {
    std::uint64_t occ;
    std::uint8_t pieces[16];
    std::int16_t score;
    std::uint8_t result;
    std::uint8_t stm;
    std::uint8_t ep;
    std::uint8_t castling;
    std::uint8_t rule50;
    std::uint8_t depth;
    std::uint32_t game;
    std::uint16_t move;
    std::uint16_t ply;

    static PackedPosition pack(const Position& pos, int white_score, int white_result);
    // Rebuilds piece placement, side to move, castling bits (standard rook
    // squares), ep square and rule50 as a FEN. Enough for training and tests.
    std::string to_fen() const;
};
static_assert(sizeof(PackedPosition) == 40, "PackedPosition must be 40 bytes");

// A shard is a 128-byte header followed by `count` records. The header says
// how the data was made, so a shard explains itself without its manifest.
struct ShardHeader {
    char magic[8];                 // "EGDATA02"
    std::uint32_t record_size;     // 40
    std::uint32_t random_plies;
    std::uint64_t count;
    std::uint64_t checksum;        // FNV-1a 64 over the records
    std::uint64_t seed;
    std::uint64_t first_game;
    std::uint64_t games;
    std::uint64_t soft_nodes;
    std::uint64_t hard_nodes;
    std::uint64_t net_hash;        // 0 = hand-crafted evaluation
    char engine[40];               // git commit of the generating build
    std::uint64_t reserved;
};
static_assert(sizeof(ShardHeader) == 128, "ShardHeader must be 128 bytes");

constexpr char SHARD_MAGIC[8] = {'E', 'G', 'D', 'A', 'T', 'A', '0', '2'};

std::uint64_t fnv1a64(const void* data, std::size_t len, std::uint64_t h = 0xcbf29ce484222325ULL);

// Writes a complete shard under a temporary name and renames it into place, so
// a file with the final name is always whole. Fills in magic, record_size,
// count and checksum. Returns false (leaving no final file) on any I/O error.
bool write_shard(const std::string& path, ShardHeader header, const std::vector<PackedPosition>& records);

// Reads and verifies a whole shard, appending to `out`. Returns false on bad
// magic, a short or overlong file, or a checksum mismatch.
bool read_shard(const std::string& path, std::vector<PackedPosition>& out, std::string* error = nullptr,
                ShardHeader* header = nullptr);

}  // namespace endgame
