#include "uci.h"

#include <algorithm>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>
#include <type_traits>

#include "bench.h"
#include "datagen.h"
#include "eval_hce.h"
#include "init.h"
#include "nnue/network.h"
#include "nnue/simd.h"
#include "packed.h"
#include "params.h"
#include "perft.h"
#include "position.h"
#include "search.h"
#include "version.h"

namespace endgame {

namespace {

constexpr int MAX_THREADS = 256;

// Set by `endgame --tune`: list every search switch and constant as an option.
bool g_tune = false;

// "" or "<builtin>": the built-in network (or the hand-written evaluation in a
// build without one); "hce": the hand-written evaluation; otherwise a file.
bool load_eval(const std::string& value, std::string* error) {
    if (value == "hce") {
        nnue::unload();
        return true;
    }
    if (value.empty() || value == "<builtin>" || value == "<empty>") {
        if (!nnue::load_embedded()) nnue::unload();
        return true;
    }
    return nnue::load_file(value, error);
}

std::string eval_name() {
    if (!nnue::active()) return "hce";
    std::ostringstream s;
    s << "nnue " << std::hex << nnue::active_hash();
    return s.str();
}

struct UciState {
    Engine engine;
    Position pos;
    bool chess960 = false;
    bool failed = false;  // exit code of one-shot commands
};

// position [startpos | fen <fen>] [moves <m1> ...]
void cmd_position(UciState& u, std::istringstream& is) {
    std::string token, fen;
    is >> token;
    if (token == "startpos") {
        fen = Position::START_FEN;
        is >> token;  // consume "moves" if present
    } else if (token == "fen") {
        while (is >> token && token != "moves") fen += token + ' ';
    } else {
        return;
    }
    Position p;
    if (!p.set(fen, u.chess960)) {
        std::cout << "info string invalid fen" << std::endl;
        return;
    }
    while (is >> token) {
        Move m = p.uci_to_move(token);
        if (!m) {
            std::cout << "info string illegal move " << token << std::endl;
            break;
        }
        p.make_move(m);
    }
    u.pos = p;
}

SearchLimits parse_go(const UciState& u, std::istringstream& is) {
    SearchLimits l;
    l.start_time = now_ms();  // clock starts when the command arrives
    l.multipv = u.engine.multipv;
    std::string token;
    auto read = [&is](auto& v) {
        long long x = 0;
        if (is >> x) v = std::remove_reference_t<decltype(v)>(std::max(0LL, x));
    };
    bool limited = false, in_moves = false;
    while (is >> token) {
        if (in_moves) {
            if (Move m = u.pos.uci_to_move(token)) {
                l.searchmoves.push_back(m);
                continue;
            }
            in_moves = false;  // the move list ended: this is the next keyword
        }
        if (token == "wtime") read(l.time[WHITE]), l.has_clock = true;
        else if (token == "btime") read(l.time[BLACK]), l.has_clock = true;
        else if (token == "winc") read(l.inc[WHITE]);
        else if (token == "binc") read(l.inc[BLACK]);
        else if (token == "movestogo") read(l.movestogo);
        else if (token == "depth") read(l.depth), limited = true;
        else if (token == "nodes") read(l.nodes), limited = true;
        else if (token == "mate") read(l.mate);
        else if (token == "movetime") {
            read(l.movetime);
            l.movetime = std::max<TimePoint>(1, l.movetime);
        }
        else if (token == "infinite") l.infinite = true;
        else if (token == "ponder") l.ponder = true;
        else if (token == "searchmoves") in_moves = true;
    }
    if (!l.use_time() && !limited && !l.mate) l.infinite = true;
    return l;
}

void cmd_setoption(UciState& u, std::istringstream& is) {
    std::string name, value, t;
    is >> t;  // "name"
    while (is >> t && t != "value") name += (name.empty() ? "" : " ") + t;
    while (is >> t) value += (value.empty() ? "" : " ") + t;
    std::string lower = name;
    std::transform(lower.begin(), lower.end(), lower.begin(), ::tolower);

    auto as_int = [&](int lo, int hi, int def) {
        try {
            return std::clamp(std::stoi(value), lo, hi);
        } catch (...) {
            return def;
        }
    };
    if (lower == "hash") u.engine.set_hash(std::size_t(as_int(1, 65536, 16)));
    else if (lower == "move overhead") u.engine.move_overhead = as_int(0, 5000, 10);
    else if (lower == "uci_chess960") u.chess960 = value == "true";
    else if (lower == "uci_showwdl") u.engine.show_wdl = value == "true";
    else if (lower == "evalfile") {
        std::string err;
        if (load_eval(value, &err)) std::cout << "info string evaluation: " << eval_name() << std::endl;
        else std::cout << "info string could not load " << value << ": " << err << std::endl;
        u.engine.new_game();  // TT evals came from the old evaluator
    }
    else if (lower == "threads") u.engine.set_threads(as_int(1, MAX_THREADS, 1));
    else if (lower == "multipv") u.engine.multipv = as_int(1, MAX_MOVES, 1);
    else if (lower == "clear hash") u.engine.new_game();
    else if (lower == "ponder") {
        // Nothing to set: the GUI decides with `go ponder`.
    } else if (!set_param(name, value))
        std::cout << "info string unknown option or bad value: " << name << std::endl;
}

// Returns false when the loop should terminate.
bool handle_command(UciState& u, const std::string& line) {
    std::istringstream is(line);
    std::string token;
    if (!(is >> token)) return true;

    // These answer without stopping a search, which may be printing too.
    std::unique_lock<std::mutex> lock(output_mutex(), std::defer_lock);
    if (token == "uci" || token == "d" || token == "eval" || token == "version") lock.lock();

    if (token == "uci") {
        std::cout << "id name " << ENGINE_NAME << ' ' << ENGINE_VERSION << '\n'
                  << "id author " << ENGINE_AUTHOR << '\n'
                  << "option name Hash type spin default 16 min 1 max 65536\n"
                  << "option name Threads type spin default 1 min 1 max " << MAX_THREADS << "\n"
                  << "option name Move Overhead type spin default 10 min 0 max 5000\n"
                  << "option name Ponder type check default false\n"
                  << "option name MultiPV type spin default 1 min 1 max " << MAX_MOVES << "\n"
                  << "option name Clear Hash type button\n"
                  << "option name UCI_Chess960 type check default false\n"
                  << "option name UCI_ShowWDL type check default false\n"
                  << "option name EvalFile type string default " << (nnue::has_embedded() ? "<builtin>" : "hce") << "\n";
        if (g_tune)
            for (const ParamInfo& p : param_list()) {
                std::cout << "option name " << p.name;
                if (p.is_switch) std::cout << " type check default " << (p.def ? "true" : "false") << '\n';
                else std::cout << " type spin default " << p.def << " min " << p.lo << " max " << p.hi << '\n';
            }
        std::cout << "uciok" << std::endl;
    } else if (token == "isready") {
        print_line("readyok");
    } else if (token == "quit") {
        u.engine.stop();
        return false;
    } else if (token == "stop") {
        u.engine.stop();
    } else if (token == "ponderhit") {
        u.engine.ponderhit();
    } else if (token == "ucinewgame") {
        u.engine.stop();
        u.engine.new_game();
        u.pos.set(Position::START_FEN, u.chess960);
    } else if (token == "setoption") {
        u.engine.stop();
        cmd_setoption(u, is);
    } else if (token == "position") {
        u.engine.stop();
        cmd_position(u, is);
    } else if (token == "go") {
        u.engine.stop();
        u.engine.go(u.pos, parse_go(u, is));
    } else if (token == "d") {
        std::cout << u.pos.pretty() << std::flush;
    } else if (token == "eval") {
        std::cout << "hce  (side to move): " << evaluate(u.pos) << " cp" << std::endl;
        if (const nnue::Network* net = nnue::active()) {
            // The scalar reference and the vectorised path; they must agree.
            nnue::AccumulatorStack acc;
            acc.reset(*net, 1);
            std::cout << "nnue (side to move): " << nnue::evaluate_reference(*net, u.pos) << " cp, simd "
                      << acc.evaluate(*net, u.pos, 0) << " cp" << std::endl;
        }
    } else if (token == "perft" || token == "divide") {
        int depth = 1;
        is >> depth;
        u.engine.stop();
        Position copy = u.pos;
        divide(copy, depth, std::cout, token == "divide");
    } else if (token == "datagen") {
        // datagen [out PREFIX] [games N] [per-shard N] [threads N] [nodes N] [hardnodes N]
        //         [seed N] [plies N] [seconds N] [format bin|txt] [net FILE|hce]
        DatagenOptions o;
        std::string key;
        while (is >> key) {
            if (key == "out") is >> o.output;
            else if (key == "threads") is >> o.threads;
            else if (key == "games") is >> o.games;
            else if (key == "per-shard") is >> o.games_per_shard;
            else if (key == "seconds") is >> o.max_seconds;
            else if (key == "nodes") is >> o.soft_nodes;
            else if (key == "hardnodes") is >> o.hard_nodes;
            else if (key == "plies") is >> o.random_plies;
            else if (key == "seed") is >> o.seed;
            else if (key == "format") {
                std::string f;
                is >> f;
                o.binary = f != "txt";
            } else if (key == "net") {
                std::string f, err;
                is >> f;
                if (!load_eval(f, &err)) {
                    std::cout << "datagen: error: " << f << ": " << err << std::endl;
                    u.failed = true;
                    return true;
                }
            } else {
                std::cout << "datagen: error: unknown argument " << key << std::endl;
                u.failed = true;
                return true;
            }
        }
        u.engine.stop();
        u.failed |= !run_datagen(o);
    } else if (token == "shardinfo") {
        // shardinfo <file>...: verify every byte; one line per shard, exit code 1
        // from the command line if any is bad.
        u.engine.stop();
        std::string path;
        std::uint64_t total = 0;
        while (is >> path) {
            std::vector<PackedPosition> recs;
            std::string err;
            ShardHeader h{};
            if (read_shard(path, recs, &err, &h)) {
                std::cout << path << " ok positions " << recs.size() << " games " << h.games << " seed " << h.seed
                          << " first_game " << h.first_game << " nodes " << h.soft_nodes << " engine " << h.engine
                          << " net " << std::hex << h.net_hash << " checksum " << h.checksum << std::dec << '\n';
                total += recs.size();
            } else {
                std::cout << path << " INVALID " << err << '\n';
                u.failed = true;
            }
        }
        std::cout << "total " << total << " positions" << std::endl;
    } else if (token == "version") {
        std::cout << ENGINE_NAME << ' ' << ENGINE_VERSION << " commit " << build_commit() << " simd "
                  << nnue::simd::name() << " eval " << eval_name() << std::endl;
    } else if (token == "bench") {
        int depth = 0;
        is >> depth;
        u.engine.stop();
        run_bench(u.engine, depth);
    } else if (token == "debug" || token == "register") {
        // Part of the protocol; nothing to do.
    } else {
        print_line("info string unknown command: " + token);
    }
    return true;
}

}  // namespace

int uci_main(int argc, char** argv) {
    std::ios::sync_with_stdio(false);
    // By default every read from cin flushes cout. That flush takes no lock, so
    // it can collide with the search thread's output and send a line twice.
    std::cin.tie(nullptr);
    init_all();
    nnue::load_embedded();
    auto u = std::make_unique<UciState>();

    if (argc > 1 && std::string(argv[1]) == "--tune") {
        g_tune = true;
        --argc, ++argv;
    }
    if (argc > 1) {
        std::string cmd;
        for (int i = 1; i < argc; ++i) {
            if (i > 1) cmd += ' ';
            cmd += argv[i];
        }
        handle_command(*u, cmd);
        u->engine.wait();
        return u->failed ? 1 : 0;
    }

    std::string line;
    while (std::getline(std::cin, line)) {
        if (!handle_command(*u, line)) break;
    }
    u->engine.stop();
    return 0;
}

}  // namespace endgame
