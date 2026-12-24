# Endgame on Lichess

[lichess-bot](https://github.com/lichess-bot-devs/lichess-bot) connects the engine to a Lichess bot account. It is a
separate program (AGPL-3.0): you download it yourself, and nothing of it is part of this repository. The settings are in
[`lichess/config.yml`](../lichess/config.yml).

It starts carefully: casual games only, one at a time, 3 to 30 minutes each, no opening book, no online help, and it never
challenges anyone.

## 1. A new account

Create a new account on [lichess.org](https://lichess.org) and **do not play a single game on it**. Only an account
without games can become a bot account, and the change cannot be undone. Never use your own playing account.

## 2. A token

Signed in as the bot, open
[this page](https://lichess.org/account/oauth/token/create?scopes%5B%5D=bot:play&description=lichess-bot). It selects the
only permission needed, *Play games with the bot API* (`bot:play`). Lichess shows the token once.

The token is the key to the account. Don't put it in a file in this repository, in `config.yml`, in a chat or in a
screenshot. If it ever leaks, delete it on Lichess under *Preferences → API access tokens* and make a new one.

## 3. Install

Needs Python 3.11 or later. In a terminal, from the folder that contains `endgame/`:

```sh
git clone https://github.com/lichess-bot-devs/lichess-bot
cd lichess-bot
git checkout 3049dc984a70ecd98bfd0f397279279165c1da20   # the version this was tested with
python3 -m venv venv
venv/bin/pip install -r requirements.txt

cmake -S ../endgame -B ../endgame/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build ../endgame/build
cp ../endgame/build/endgame engines/endgame
cp ../endgame/lichess/config.yml config.yml
```

## 4. Start it

```sh
read -rs LICHESS_BOT_TOKEN && export LICHESS_BOT_TOKEN   # paste the token, press Enter; nothing is shown
venv/bin/python lichess-bot.py -u                         # first time only: turns the account into a bot, for good
```

Later starts, from a new terminal, need the first line again and then:

```sh
caffeinate -is venv/bin/python lichess-bot.py             # caffeinate: a Mac must not sleep during a game
```

The Mac has to stay plugged in with the lid open. Ctrl-C lets the current game finish and then stops. Close the terminal
afterwards; that also forgets the token.

## 5. Try it

From your own account, open the bot's profile and send it a **casual** challenge of 5+3. Check that it

- accepts, plays at a normal pace and never loses on time,
- declines a rated challenge and a one-minute game,
- is offline after Ctrl-C.

Its games are saved in `game_records/`.

## Later

Rated games: after some 20 casual games without a time loss or a crash, add `- rated` below `- casual` in `config.yml`.
Its Lichess rating will compare it with the players and bots there. It can't be compared with a CCRL rating.

lichess-bot warns that a bot may play at most 100 games a day against other bots. Lichess can change its rules; the
current ones are in its [API documentation](https://lichess.org/api#tag/Bot).
