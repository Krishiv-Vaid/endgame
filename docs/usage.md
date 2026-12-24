# Using the engine

Endgame speaks UCI, so it runs in any UCI chess program: Cute Chess, En Croissant, Arena, Banksia and others. Add the
binary there as a UCI engine. Standard chess and Chess960 are supported.

## Downloads

[Releases](https://github.com/Krishiv-Vaid/endgame/releases) has binaries of version 1.0. Pick the first one your
processor supports:

| File | CPUs |
|---|---|
| `endgame-1.0-macos-arm64` | Apple Silicon Macs (M1 and later) |
| `endgame-1.0-linux-x86-64-avx512` / `windows-x86-64-avx512` | x86-64 with AVX-512 (e.g. Intel Ice Lake and later, AMD Zen 4 and later) |
| `endgame-1.0-linux-x86-64-avx2` / `windows-x86-64-avx2` | x86-64 with AVX2 and BMI1/2 (most CPUs since 2013–2015) |
| `endgame-1.0-linux-x86-64-v2` / `windows-x86-64-v2` | Any x86-64 CPU with SSE4.2 and POPCNT |

Linux and Windows binaries are statically linked, and each file has a `.sha256` next to it. On macOS, the first run may
need `xattr -d com.apple.quarantine endgame-1.0-macos-arm64`, because the binary is not notarised. Version 2.0 is not
released yet: build it from source.

## Building

Needs CMake 3.20 or later, Ninja and a C++20 compiler (GCC, Clang or Apple Clang).

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/endgame bench
```

| CMake option | |
|---|---|
| `ENDGAME_ARCH` | `native` (default), `armv8-neon`, `x86-64-v2`, `avx2`, `bmi2` (AVX2 with PEXT) or `avx512` |
| `ENDGAME_STATIC=ON` | a binary without library dependencies |
| `ENDGAME_LTO` | link-time optimisation, on by default |
| `ENDGAME_SANITIZE=ON` | AddressSanitizer and UBSan |
| `ENDGAME_PGO=generate`, `use` | profile-guided optimisation |

## UCI options

| Option | Default | Description |
|---|---|---|
| `Hash` | 16 | Hash table size in MB (1 – 65536) |
| `Threads` | 1 | Search threads (1 – 256) |
| `Move Overhead` | 10 | Milliseconds reserved per move for communication delays |
| `Ponder` | false | Accepted; the GUI controls pondering with `go ponder` / `ponderhit` |
| `MultiPV` | 1 | Number of best lines to show |
| `Clear Hash` | | Empties the hash table and the learned tables |
| `UCI_Chess960` | false | Chess960 castling notation (king takes rook) |
| `UCI_ShowWDL` | false | Adds win/draw/loss chances to the score ([how they were fitted](research/win-probability/README.md)) |
| `EvalFile` | `hce` | A network file, `<builtin>` (the network compiled in, if there is one), or `hce` for the hand-written evaluation |

`endgame --tune` also lists every search switch and constant.

## Extra commands

| Command | What it does |
|---|---|
| `bench [depth]` | Searches 50 fixed positions; prints `<nodes> nodes <nps> nps`. The node count identifies the search. |
| `perft <depth>` / `divide <depth>` | Leaf-node count for the current position (divide: per move) |
| `d` | Prints the board, FEN, key and checkers |
| `eval` | Static evaluation of the current position |
| `datagen ...`, `shardinfo <files>` | Self-play training data, and checking it (see [docs/training.md](docs/training.md)) |
| `version` | Commit, vector code and evaluation in use |

`endgame bench` on the command line runs one command and exits.
