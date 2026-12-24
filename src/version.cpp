#include "version.h"

// Written into the build directory by cmake/version.cmake on every build.
#if __has_include("endgame_commit.h")
#include "endgame_commit.h"
#endif
#ifndef ENDGAME_COMMIT
#define ENDGAME_COMMIT "unknown"
#endif

namespace endgame {

const char* build_commit() { return ENDGAME_COMMIT; }

}  // namespace endgame
