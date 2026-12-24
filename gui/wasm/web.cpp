// WebAssembly entry points for the browser GUI.
//
// The browser has no threads here, so this calls the engine's synchronous
// search from a Web Worker. Info lines go to stdout (Module.print) in the
// usual UCI format; the return value is the best move in UCI notation.

#include <emscripten/emscripten.h>

#include <memory>
#include <sstream>
#include <string>

#include "init.h"
#include "nnue/network.h"
#include "position.h"
#include "search.h"

using namespace endgame;

namespace {
std::unique_ptr<Engine> g_engine;
std::string g_result;
}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE void eg_init(int hash_mb) {
    init_all();
    nnue::load_embedded();
    g_engine = std::make_unique<Engine>();
    g_engine->set_hash(std::size_t(hash_mb));
}

EMSCRIPTEN_KEEPALIVE void eg_new_game() {
    if (g_engine) g_engine->new_game();
}

EMSCRIPTEN_KEEPALIVE void eg_set_multipv(int lines) {
    if (g_engine) g_engine->multipv = lines < 1 ? 1 : lines;
}

// moves: space-separated UCI moves played from `fen`. exclude: a root move to
// leave out ("" for none), to find the best alternative. Returns "" on bad input
// or when no other move is left.
EMSCRIPTEN_KEEPALIVE const char* eg_search(const char* fen, const char* moves, int depth, int movetime,
                                           const char* exclude) {
    g_result.clear();
    Position pos;
    if (!g_engine || !pos.set(fen)) return g_result.c_str();
    std::istringstream is(moves);
    std::string token;
    while (is >> token) {
        Move m = pos.uci_to_move(token);
        if (!m) return g_result.c_str();
        pos.make_move(m);
    }
    SearchLimits limits;
    if (exclude && *exclude && !(limits.exclude = pos.uci_to_move(exclude))) return g_result.c_str();
    limits.start_time = now_ms();
    limits.multipv = g_engine->multipv;
    if (depth > 0) limits.depth = depth;
    if (movetime > 0) limits.movetime = movetime;
    if (!limits.depth && !limits.movetime) limits.movetime = 1000;
    SearchResult r = g_engine->search(pos, limits, true);
    g_result = r.best ? pos.move_to_uci(r.best) : "";
    return g_result.c_str();
}

}  // extern "C"
