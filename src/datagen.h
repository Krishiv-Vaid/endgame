#pragma once

#include <cstdint>
#include <string>

namespace endgame {

// Self-play data generation: the engine plays itself at a fixed node budget
// and records every quiet position (not in check, best move not a capture or
// queen promotion, no mate score) with the search score and the game's result.
//
// Game g of a run depends only on (seed, g, engine, network, node budget), and
// shard k always holds games [k * games_per_shard, (k + 1) * games_per_shard).
// So the output doesn't depend on the number of threads, and a run that was
// interrupted continues by producing only the shards that don't exist yet.
struct DatagenOptions {
    std::string output = "data/selfplay";  // writes <output>-<shard>.bin (or .txt)
    int threads = 1;
    std::uint64_t games = 1000;
    std::uint64_t games_per_shard = 500;
    std::uint64_t soft_nodes = 5000;
    std::uint64_t hard_nodes = 20000;
    std::uint64_t seed = 1;
    std::uint64_t max_seconds = 0;  // start no new shard after this long (0 = no limit)
    int random_plies = 8;           // 8 or 9 random opening moves (chosen per game)
    int max_opening_score = 600;    // skip openings one side already wins
    bool binary = true;             // EGDATA02 shards; false = "fen | score | result" for Texel
};

// Returns false if a shard could not be written or an existing one is corrupt
// or was made with different settings.
bool run_datagen(const DatagenOptions& opts);

}  // namespace endgame
