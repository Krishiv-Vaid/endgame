#pragma once

namespace endgame {

// Git commit this binary was built from ("-dirty" with uncommitted changes),
// or "unknown" outside a git checkout. Recorded in training data and results.
const char* build_commit();

}  // namespace endgame
