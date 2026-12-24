#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "datagen.h"
#include "doctest.h"
#include "movegen.h"
#include "packed.h"

using namespace endgame;
namespace fs = std::filesystem;

namespace {

struct TempDir {
    fs::path path;
    explicit TempDir(const char* name) : path(fs::temp_directory_path() / (std::string("endgame-test-") + name)) {
        fs::remove_all(path);
        fs::create_directories(path);
    }
    ~TempDir() { fs::remove_all(path); }
};

std::string slurp(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    return {std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>()};
}

void spit(const fs::path& p, const std::string& s) { std::ofstream(p, std::ios::binary) << s; }

DatagenOptions tiny(const fs::path& dir, const char* name) {
    DatagenOptions o;
    o.output = (dir / name).string();
    o.games = 6;
    o.games_per_shard = 2;
    o.soft_nodes = 150;
    o.hard_nodes = 600;
    o.seed = 5;
    return o;
}

}  // namespace

TEST_CASE("packed positions round-trip through FEN") {
    for (const char* fen : {"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
                            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R b Kq - 7 1",
                            "rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1", "8/8/4k3/8/8/3K4/8/8 w - - 99 1"})
        CHECK(PackedPosition::pack(Position(fen), 12, 2).to_fen() == fen);
}

TEST_CASE("shards detect corruption, truncation and foreign files") {
    TempDir dir("shard");
    const std::string path = (dir.path / "a.bin").string();
    std::vector<PackedPosition> recs(10, PackedPosition::pack(Position(), -33, 0)), back;
    REQUIRE(write_shard(path, ShardHeader{}, recs));
    CHECK_FALSE(fs::exists(path + ".tmp"));
    REQUIRE(read_shard(path, back));
    CHECK(back.size() == 10);
    CHECK(back[3].score == -33);

    const std::string good = slurp(path);
    std::string err;
    std::string bad = good;
    bad[200] ^= 1;
    spit(path, bad);
    CHECK_FALSE(read_shard(path, back, &err));
    CHECK(err == "checksum mismatch");
    CHECK(back.size() == 10);  // nothing appended
    for (std::size_t cut : {std::size_t(0), std::size_t(50), std::size_t(128), good.size() - 1}) {
        spit(path, good.substr(0, cut));
        CHECK_FALSE(read_shard(path, back, &err));
    }
    bad = good;
    bad[16 + 7] = char(0x7F);  // absurd record count must not allocate
    spit(path, bad);
    CHECK_FALSE(read_shard(path, back, &err));
    CHECK_FALSE(read_shard((dir.path / "missing").string(), back, &err));
}

TEST_CASE("datagen is independent of thread count and resumes without duplicates") {
    TempDir dir("datagen");
    DatagenOptions one = tiny(dir.path, "one"), four = tiny(dir.path, "four");
    four.threads = 4;
    REQUIRE(run_datagen(one));
    REQUIRE(run_datagen(four));
    std::vector<PackedPosition> all;
    for (const char* n : {"-000000.bin", "-000001.bin", "-000002.bin"}) {
        const std::string a = slurp(one.output + n);
        CHECK(a.size() > 128);
        CHECK(a == slurp(four.output + n));
        REQUIRE(read_shard(one.output + n, all));
    }
    for (const PackedPosition& p : all) {
        Position pos;
        REQUIRE(pos.set(p.to_fen()));
        CHECK(pos.is_legal(Move(p.move)));
        CHECK_FALSE(pos.in_check());
        CHECK(p.result <= 2);
        CHECK(p.game < 6);
        CHECK(p.depth >= 1);
    }

    // Lose one shard and leave a half-written one: only that shard comes back.
    const std::string lost = one.output + "-000001.bin", before = slurp(lost);
    fs::remove(lost);
    spit(lost + ".tmp", "partial");
    const auto kept = fs::last_write_time(one.output + "-000000.bin");
    REQUIRE(run_datagen(one));
    CHECK(slurp(lost) == before);
    CHECK(fs::last_write_time(one.output + "-000000.bin") == kept);

    // Same name, other settings: refuse to mix.
    one.soft_nodes = 200;
    CHECK_FALSE(run_datagen(one));
    // A corrupt shard stops the run instead of being trusted or overwritten.
    one.soft_nodes = 150;
    spit(lost, before.substr(0, before.size() - 5));
    CHECK_FALSE(run_datagen(one));
}
