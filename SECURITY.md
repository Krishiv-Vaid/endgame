# Security

The engine reads untrusted input in three places: UCI commands (including FEN), network files and training shards. All
three are validated, and tests feed them malformed input under AddressSanitizer. A crash, hang or out-of-bounds access
from any input is a bug worth reporting.

Please open an issue that says only that you found a security problem, without details, and a private channel will be
arranged. Only the latest release and `main` are maintained.

The browser extension has no background access to pages: it reads a tab's address only when you click its icon, and
contacts only Lichess or Chess.com to load the finished game you asked for.
