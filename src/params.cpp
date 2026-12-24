#include "params.h"

#include <algorithm>
#include <cctype>
#include <cmath>

namespace endgame {

SearchParams params;
int lmr_table[64][64];

SearchParams SearchParams::reference() {
    SearchParams p;
#define SWITCH(name, def) p.name = false;
    ENDGAME_SEARCH_SWITCHES(SWITCH)
#undef SWITCH
    return p;
}

const std::vector<ParamInfo>& param_list() {
    static const std::vector<ParamInfo> list = {
#define SWITCH(name, def) {#name, true, def, 0, 1},
#define VALUE(name, def, lo, hi) {#name, false, def, lo, hi},
        ENDGAME_SEARCH_SWITCHES(SWITCH) ENDGAME_SEARCH_VALUES(VALUE)
#undef SWITCH
#undef VALUE
    };
    return list;
}

namespace {
bool same_name(const std::string& a, const char* b) {
    std::size_t i = 0;
    for (; i < a.size() && b[i]; ++i)
        if (std::tolower(static_cast<unsigned char>(a[i])) != std::tolower(static_cast<unsigned char>(b[i])))
            return false;
    return i == a.size() && !b[i];
}
}  // namespace

bool set_param(const std::string& name, const std::string& value) {
    int number = 0;
    bool is_number = false;
    try {
        std::size_t used = 0;
        number = std::stoi(value, &used);
        is_number = used == value.size();
    } catch (...) {
    }
#define SWITCH(field, def)                                    \
    if (same_name(name, #field)) {                            \
        if (value != "true" && value != "false") return false; \
        params.field = value == "true";                       \
        return true;                                          \
    }
#define VALUE(field, def, lo, hi)                    \
    if (same_name(name, #field)) {                   \
        if (!is_number) return false;                \
        params.field = std::clamp(number, lo, hi);   \
        init_lmr();                                  \
        return true;                                 \
    }
    ENDGAME_SEARCH_SWITCHES(SWITCH)
    ENDGAME_SEARCH_VALUES(VALUE)
#undef SWITCH
#undef VALUE
    return false;
}

void init_lmr() {
    for (int d = 0; d < 64; ++d)
        for (int m = 0; m < 64; ++m)
            lmr_table[d][m] =
                d && m ? int(1024 * (params.LmrBase / 100.0 +
                                     std::log(double(d)) * std::log(double(m)) / (params.LmrDiv / 100.0)))
                       : 0;
}

}  // namespace endgame
