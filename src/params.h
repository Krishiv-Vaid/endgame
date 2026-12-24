#pragma once

#include <string>
#include <vector>

namespace endgame {

// Every search technique is a switch and every constant is a number in this
// one table, so any technique can be A/B-tested, tuned or turned off without
// a rebuild. `endgame --tune` advertises them all as UCI options; a normal
// start keeps the option list short but still accepts them by name.
//
//   SWITCH(name, default)            on/off technique
//   VALUE(name, default, min, max)   tunable constant (centipawns unless noted)
#define ENDGAME_SEARCH_SWITCHES(SWITCH) \
    SWITCH(TtCutoff, true)              \
    SWITCH(MateDistance, true)          \
    SWITCH(Killers, true)               \
    SWITCH(CounterMove, true)           \
    SWITCH(History, true)               \
    SWITCH(CaptureHistory, true)        \
    SWITCH(ContHistory, true)           \
    SWITCH(CorrHistory, true)           \
    SWITCH(TtEval, true)                \
    SWITCH(Aspiration, true)            \
    SWITCH(NullMove, true)              \
    SWITCH(NullVerify, true)            \
    SWITCH(Lmr, true)                   \
    SWITCH(LmrHistory, true)            \
    SWITCH(Lmp, true)                   \
    SWITCH(Rfp, true)                   \
    SWITCH(Futility, true)              \
    SWITCH(HistoryPruning, true)        \
    SWITCH(Razoring, true)              \
    SWITCH(ProbCut, true)               \
    SWITCH(Iir, true)                   \
    SWITCH(Singular, true)              \
    SWITCH(DoubleExt, true)             \
    SWITCH(MultiCut, true)              \
    SWITCH(CheckExt, false)             \
    SWITCH(SeePruning, true)            \
    SWITCH(QsDelta, true)               \
    SWITCH(QsSee, true)                 \
    SWITCH(DynamicTime, true)

#define ENDGAME_SEARCH_VALUES(VALUE)     \
    VALUE(HistBonusMul, 150, 10, 500)    \
    VALUE(HistBonusMax, 1500, 100, 4000) \
    VALUE(AspDelta, 15, 5, 100)          \
    VALUE(AspMinDepth, 4, 2, 12)         \
    VALUE(NmpMinDepth, 3, 1, 8)          \
    VALUE(NmpBase, 3, 1, 6)              \
    VALUE(NmpDepthDiv, 3, 2, 8)          \
    VALUE(NmpEvalDiv, 200, 50, 500)      \
    VALUE(NmpVerifyDepth, 14, 6, 30)     \
    VALUE(LmrBase, 80, 0, 200)           \
    VALUE(LmrDiv, 230, 120, 400)         \
    VALUE(LmrHistDiv, 16384, 2048, 65536) \
    VALUE(LmpBase, 3, 1, 10)             \
    VALUE(LmpMaxDepth, 8, 2, 12)         \
    VALUE(RfpMargin, 80, 20, 200)        \
    VALUE(RfpMaxDepth, 8, 2, 12)         \
    VALUE(FutBase, 100, 0, 400)          \
    VALUE(FutMargin, 90, 20, 250)        \
    VALUE(FutMaxDepth, 8, 2, 12)         \
    VALUE(HistPruneMargin, 4000, 500, 10000) \
    VALUE(RazorMargin, 250, 100, 600)    \
    VALUE(RazorMaxDepth, 3, 1, 5)        \
    VALUE(ProbCutMargin, 180, 60, 400)   \
    VALUE(ProbCutMinDepth, 5, 3, 10)     \
    VALUE(IirMinDepth, 4, 2, 10)         \
    VALUE(SingularMinDepth, 8, 5, 12)    \
    VALUE(SingularMargin, 2, 1, 6)       \
    VALUE(DoubleExtMargin, 20, 0, 100)   \
    VALUE(SeeQuiet, 50, 10, 150)         \
    VALUE(SeeCapture, 100, 20, 250)      \
    VALUE(DeltaMargin, 200, 50, 500)

struct SearchParams {
#define SWITCH(name, def) bool name = def;
#define VALUE(name, def, lo, hi) int name = def;
    ENDGAME_SEARCH_SWITCHES(SWITCH)
    ENDGAME_SEARCH_VALUES(VALUE)
#undef SWITCH
#undef VALUE

    // Plain alpha-beta with quiescence: same values as full minimax, no
    // speculative pruning, reductions, extensions or hash cutoffs. Used to
    // check the search and as a debugging reference.
    static SearchParams reference();
};

// Read by every search thread; only changed while no search is running.
extern SearchParams params;

// Describes one entry for the UCI layer.
struct ParamInfo {
    std::string name;
    bool is_switch;
    int def, lo, hi;
};
const std::vector<ParamInfo>& param_list();

// Sets a parameter by (case-insensitive) name. False if the name is unknown
// or the text is not a valid value.
bool set_param(const std::string& name, const std::string& value);

// Late-move-reduction table in 1/1024 plies; rebuilt when LmrBase/LmrDiv change.
extern int lmr_table[64][64];
void init_lmr();

}  // namespace endgame
