#include "datagen.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <sstream>
#include <thread>
#include <vector>

#include "movegen.h"
#include "packed.h"
#include "search.h"
#include "threads.h"
#include "version.h"

namespace endgame {

namespace {

constexpr int WIN_ADJ_SCORE = 2000, WIN_ADJ_PLIES = 4;
constexpr int DRAW_ADJ_SCORE = 10, DRAW_ADJ_PLIES = 8, DRAW_ADJ_MIN_PLY = 80;

std::uint64_t mix(std::uint64_t z) {  // SplitMix64 finaliser
    z += 0x9E3779B97F4A7C15ULL;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

struct Rng {
    std::uint64_t s;
    std::uint64_t next() { return mix(s += 0x9E3779B97F4A7C15ULL); }
};

struct Run {
    const DatagenOptions& opts;
    std::uint64_t shards;
    std::atomic<std::uint64_t> next_shard{0};
    std::atomic<std::uint64_t> positions{0}, games{0}, reused{0};
    std::atomic<bool> failed{false};
    std::chrono::steady_clock::time_point start = std::chrono::steady_clock::now();

    double seconds() const {
        return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    }
};

// Random moves from the start position. False if the game ended or one side
// is already winning.
bool random_opening(Position& pos, Engine& engine, Rng& rng, const DatagenOptions& o) {
    pos.set(Position::START_FEN);
    const int plies = o.random_plies + int(rng.next() % 2);
    for (int i = 0; i <= plies; ++i) {
        MoveList list;
        generate<GEN_ALL>(pos, list);
        if (!list.size()) return false;
        if (i < plies) pos.make_move(list[int(rng.next() % std::uint64_t(list.size()))]);
    }
    SearchLimits l;
    l.nodes = 4 * o.soft_nodes;
    return std::abs(engine.search(pos, l, false).score) <= o.max_opening_score;
}

// Plays game `index` and appends its positions with the result filled in.
void play_game(Engine& engine, const DatagenOptions& o, std::uint64_t index, std::vector<PackedPosition>& out) {
    Rng rng{mix(o.seed) ^ mix(~index)};
    Position pos;
    do engine.new_game();  // also resets histories, so games are independent
    while (!random_opening(pos, engine, rng, o));

    const std::size_t first = out.size();
    int result = -1;  // white's: 0, 1 (draw), 2
    int win_streak = 0, draw_streak = 0;
    for (int ply = 0; result < 0; ++ply) {
        MoveList list;
        generate<GEN_ALL>(pos, list);
        if (!list.size()) {
            result = !pos.in_check() ? 1 : pos.side_to_move() == WHITE ? 0 : 2;
            break;
        }
        if (pos.is_draw(0)) {
            result = 1;
            break;
        }
        SearchLimits l;
        l.soft_nodes = o.soft_nodes;
        l.nodes = o.hard_nodes;
        const SearchResult r = engine.search(pos, l, false);
        const int white_score = pos.side_to_move() == WHITE ? r.score : -r.score;

        if (!pos.in_check() && !r.best.is_noisy() && !is_mate_score(r.score)) {
            PackedPosition p = PackedPosition::pack(pos, white_score, 1);
            p.depth = std::uint8_t(std::min(r.depth, 255));
            p.game = std::uint32_t(index);
            p.move = r.best.raw();
            p.ply = std::uint16_t(std::min(pos.game_ply(), 65535));
            out.push_back(p);
        }

        // Stop games that are decided or dead drawn.
        win_streak = std::abs(white_score) > WIN_ADJ_SCORE ? win_streak + 1 : 0;
        draw_streak = ply >= DRAW_ADJ_MIN_PLY && std::abs(white_score) < DRAW_ADJ_SCORE ? draw_streak + 1 : 0;
        if (win_streak >= WIN_ADJ_PLIES) result = white_score > 0 ? 2 : 0;
        else if (draw_streak >= DRAW_ADJ_PLIES) result = 1;
        else pos.make_move(r.best);
    }
    for (std::size_t i = first; i < out.size(); ++i) out[i].result = std::uint8_t(result);
}

ShardHeader make_header(const DatagenOptions& o, std::uint64_t first, std::uint64_t games) {
    ShardHeader h{};
    h.random_plies = std::uint32_t(o.random_plies);
    h.seed = o.seed;
    h.first_game = first;
    h.games = games;
    h.soft_nodes = o.soft_nodes;
    h.hard_nodes = o.hard_nodes;
    h.net_hash = nnue::active_hash();
    std::strncpy(h.engine, build_commit(), sizeof(h.engine) - 1);
    return h;
}

// Text shards carry no header; existing ones are trusted by name.
bool write_text(const std::string& path, const std::vector<PackedPosition>& records) {
    static constexpr const char* RESULT[3] = {"0.0", "0.5", "1.0"};
    const std::string tmp = path + ".tmp";
    {
        std::ofstream f(tmp);
        for (const PackedPosition& r : records)
            f << r.to_fen() << " | " << r.score << " | " << RESULT[r.result] << '\n';
        if (!f.flush()) return false;
    }
    std::error_code ec;
    std::filesystem::rename(tmp, path, ec);
    return !ec;
}

void worker(Run& run) {
    const DatagenOptions& o = run.opts;
    auto engine = std::make_unique<Engine>();
    engine->set_hash(4);  // plenty for a few thousand nodes, and it stays in cache
    std::vector<PackedPosition> records;
    while (!run.failed) {
        if (o.max_seconds && run.seconds() >= double(o.max_seconds)) return;
        const std::uint64_t k = run.next_shard++;
        if (k >= run.shards) return;
        const std::uint64_t first = k * o.games_per_shard;
        const std::uint64_t games = std::min(o.games_per_shard, o.games - first);
        const ShardHeader header = make_header(o, first, games);

        char number[24];
        std::snprintf(number, sizeof(number), "-%06llu", static_cast<unsigned long long>(k));
        const std::string path = o.output + number + (o.binary ? ".bin" : ".txt");
        records.clear();
        if (std::filesystem::exists(path)) {
            std::string why;
            ShardHeader old{};
            if (o.binary) {
                if (read_shard(path, records, &why, &old)) {
                    if (old.seed != header.seed || old.first_game != first || old.games != games ||
                        old.soft_nodes != o.soft_nodes || old.hard_nodes != o.hard_nodes ||
                        old.random_plies != header.random_plies || old.net_hash != header.net_hash ||
                        std::strncmp(old.engine, header.engine, sizeof(old.engine)) != 0)
                        why = "made with different settings, engine or network; use another output name";
                }
                if (!why.empty()) {
                    print_line("datagen: error: " + path + ": " + why);
                    run.failed = true;
                    return;
                }
            }
            ++run.reused;
            continue;
        }
        for (std::uint64_t g = 0; g < games && !run.failed; ++g) {
            const std::size_t before = records.size();
            play_game(*engine, o, first + g, records);
            run.positions += records.size() - before;
            ++run.games;
        }
        if (run.failed) return;
        if (!(o.binary ? write_shard(path, header, records) : write_text(path, records))) {
            print_line("datagen: error: cannot write " + path);
            run.failed = true;
        }
    }
}

}  // namespace

bool run_datagen(const DatagenOptions& in) {
    DatagenOptions o = in;
    o.threads = std::max(1, o.threads);
    o.games_per_shard = std::max<std::uint64_t>(1, o.games_per_shard);
    o.soft_nodes = std::max<std::uint64_t>(1, o.soft_nodes);
    o.hard_nodes = std::max(o.hard_nodes, o.soft_nodes);
    const auto dir = std::filesystem::path(o.output).parent_path();
    std::error_code ec;
    if (!dir.empty()) std::filesystem::create_directories(dir, ec);

    Run run{o, (o.games + o.games_per_shard - 1) / o.games_per_shard};
    std::ostringstream head;
    head << "datagen: " << o.games << " games in " << run.shards << " shards, " << o.threads << " threads, nodes "
         << o.soft_nodes << "/" << o.hard_nodes << ", seed " << o.seed << ", engine " << build_commit() << ", net "
         << std::hex << nnue::active_hash() << std::dec << ", output " << o.output << "-*"
         << (o.binary ? ".bin" : ".txt");
    print_line(head.str());

    std::vector<NativeThread> threads;
    for (int i = 0; i < o.threads; ++i) threads.emplace_back([&run]() { worker(run); });
    std::atomic<bool> done{false};
    auto report = [&run, &o](const char* what) {
        const double secs = std::max(run.seconds(), 1e-3);
        std::ostringstream os;
        os << "datagen: " << what << ' ' << run.positions << " positions, " << run.games << " games, "
           << std::uint64_t(double(run.positions) / secs) << " pos/s, " << std::uint64_t(secs) << " s, "
           << run.reused << " shards already there, " << o.games << " games requested";
        print_line(os.str());
    };
    std::thread progress([&]() {
        for (int tick = 1; !done; ++tick) {
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
            if (tick % 300 == 0 && !done) report("so far");
        }
    });
    for (auto& t : threads) t.join();
    done = true;
    progress.join();
    report(run.failed ? "FAILED after" : run.next_shard >= run.shards ? "done," : "time limit reached,");
    return !run.failed;
}

}  // namespace endgame
