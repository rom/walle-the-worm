# Usage

* [Playing](#playing)
* [Running the server](#running-the-server)
* [Configuration](#configuration)
* [HTTP API](#http-api)
* [Logs and signals](#logs-and-signals)

## Playing

Open the server's address in a browser (for example
<http://localhost:8080/>). Any current desktop or mobile browser works:
Chrome, Edge, Firefox and Safari.

![Menu](images/menu.jpg)

Pick a difficulty on the menu and press **Play** (or Enter). Walle the worm
starts after a short countdown. Steer it to the fruit; every fruit makes it
longer and a little faster. When the counter at the top reaches the
level's target, the level is cleared and the next one unlocks.

![Gameplay in the Azure Abyss](images/play-abyss.jpg)

You lose a life when Walle hits a wall, its own body, or a beetle's head.
Beetles that cross the body bite off the tail instead (costing a few
points). Some levels have **portals** (whirlpools, rings): enter one and
Walle comes out of its twin. On **wrap-around** levels, marked ↔, the edges
of the board lead to the opposite side.

### Scoring

* Fruit is worth `10 + 2 × level` points, times the **combo**: eat the next
  fruit within a few seconds (shorter on harder difficulties) and the
  multiplier goes up, to ×5 at most.
* A **bonus star** sometimes appears and shrinks away; the faster you get
  it, the more it is worth (up to `50 + 5 × level`).
* Clearing a level gives a **time bonus**, and a **perfect** bonus when no
  life was lost on it.
* Everything is multiplied by the difficulty's score factor.

### Difficulties

| Difficulty | Lives | Speed (cells/s) | Growth per fruit | Own tail | Score ×  |
|------------|------:|-----------------|-----------------:|----------|---------:|
| 🐣 Super Easy | 5 | 4.2 → 6.5 | 1 | can be crossed | 0.5 |
| 🌱 Easy | 4 | 5.4 → 8 | 1 | deadly | 0.75 |
| 🐛 Normal | 3 | 6.8 → 10.5 | 2 | deadly | 1 |
| 🔥 Hard | 3 | 8.2 → 12.5 | 3 | deadly | 1.5 |
| 💀 Super Hard | 2 | 10 → 14.5 | 3 | deadly | 2 |
| ☄️ Insane | 1 | 12 → 17 | 4 | deadly | 3 |

Harder difficulties also need more fruit per level, give a shorter combo
window, make bonus stars rarer and shorter-lived, and speed up the beetles.
Progress (unlocked levels, best score) is kept per difficulty.

### Levels

30 levels in six worlds, each with its own look, weather and music:
Mellow Meadow (1–5), Sunburnt Dunes (6–10), Glimmering Glacier (11–15),
Azure Abyss (16–20), Molten Mountain (21–25) and Neon Nexus (26–30).
**Levels** on the menu shows them all; unlocked ones can be started
directly. The server option `-unlock-all` unlocks every level for
everyone.

![Level select](images/levels.jpg)

### Controls

| Action | Keyboard (default) | Gamepad | Touch |
|--------|--------------------|---------|-------|
| Steer | Arrow keys, W A S D | D-pad, left stick | swipe, or the on-screen pad |
| Start / confirm | Enter, Space | A | tap |
| Pause / resume / back | P, Esc | Start (pause), B (back) | ❚❚ button |
| Music on/off | M | Select | ♪ button |
| Restart the round | R (while paused or on game over) | | |

Every key can be changed in **Settings → Controls**: click a slot, then
press the new key (Backspace clears the slot). Each action has two slots.
Menus can be used entirely with the keyboard or a gamepad.

### Top 10

When a round ends with a score good enough for the list, the game asks for
a name (1–16 letters, digits, spaces, `-`, `_` or `.`) and submits it.
**Top 10** on the menu shows one list per difficulty.

![Top 10](images/top10.jpg)

### Settings

![Settings](images/settings-look.jpg)

* **Controls**: key bindings, touch mode (automatic, swipe and on-screen
  pad, swipe only, off), gamepad information.
* **Look**: theme (Auto follows the world; or Mellow Meadow, Sunburnt
  Dunes, Glimmering Glacier, Azure Abyss, Molten Mountain, Neon Nexus,
  Retro LCD, Candy Land, High Contrast), worm skin (eight designs plus a
  custom one with your own head and tail colours and a pattern), particles
  (high, low, off), screen shake, board grid, CRT scanlines, eyes that
  follow the fruit, reduced motion, FPS counter.
* **Sound**: music on/off and volume, sound effects on/off and volume, a
  click on every turn.
* **Game**: your name for the Top 10, default difficulty, reset progress,
  reset all settings.

Settings are stored in the browser (`localStorage`). The server sets the
defaults for new players (`-default-theme`, `-default-difficulty`,
`-music`, `-sounds`).

## Running the server

```bash
make build                 # → bin/walle (static, client embedded)
./bin/walle                # http://localhost:8080/
./bin/walle -port 9000     # another port
./bin/walle -h             # every option
```

The binary has no run-time dependencies: copy it anywhere and run it. It
creates its data directory (`./data` by default) for the high scores.

Common setups:

```bash
# HTTPS on 8443 with a self-signed certificate
scripts/gen-selfsigned.sh -o certs localhost
./bin/walle -port 8443 -tls-cert certs/fullchain.pem -tls-key certs/privkey.pem

# HTTPS on 443, HTTP on 80 redirecting to it and answering ACME challenges
sudo ./bin/walle -port 443 -redirect-port 80 -user walle \
     -tls-cert /etc/walle/tls/fullchain.pem -tls-key /etc/walle/tls/privkey.pem \
     -acme-webroot /var/lib/walle-acme -data-dir /var/lib/walle

# behind a reverse proxy (nginx, Caddy, Traefik) on the same host
./bin/walle -listen 127.0.0.1 -port 8080 -trusted-proxies 127.0.0.1/32,::1/128

# development: serve web/ from disk, all levels unlocked, debug log
make dev
```

For a permanent installation as a hardened service see
[INSTALL.md](INSTALL.md).

## Configuration

Every option can be given in four ways. Later sources override earlier ones:

1. the built-in **defaults**,
2. a **JSON file** given with `-config FILE` (or `WALLE_CONFIG=FILE`),
3. **environment variables** `WALLE_*`,
4. **command line flags**.

```bash
walle -config /etc/walle/walle.json                  # file
WALLE_PORT=9000 walle -config /etc/walle/walle.json  # env overrides the file
walle -config /etc/walle/walle.json -port 9001       # flag overrides both
walle -config /etc/walle/walle.json -print-config    # show the result
walle -config /etc/walle/walle.json -check-config    # validate and exit
```

Formats:

* durations: Go syntax, for example `500ms`, `10s`, `5m`, `1h30m`;
* booleans: `true`/`false` (also `1`/`0`); a bare flag such as
  `-unlock-all` means true, and `-landlock=false` turns an option off;
* lists (`trustedProxies`, `frameAncestors`): JSON arrays in the file,
  comma-separated in flags and environment variables.

In the JSON file, unknown fields are errors (typos do not go unnoticed),
and relative paths are resolved against the file's directory.
[`configs/walle.json`](../configs/walle.json) is a complete example for
HTTPS; [`configs/walle-plain.json`](../configs/walle-plain.json) a minimal
one for plain HTTP.

### Options

| Flag | JSON field | Environment | Default | Description |
|------|------------|-------------|---------|-------------|
| `-listen` | `listen` | `WALLE_LISTEN` |  | address to listen on (empty = all interfaces) |
| `-port` | `port` | `WALLE_PORT` | `8080` | TCP port (HTTP, or HTTPS when a certificate is configured) |
| `-data-dir` | `dataDir` | `WALLE_DATA_DIR` | `data` | directory for the high scores |
| `-static-dir` | `staticDir` | `WALLE_STATIC_DIR` |  | serve the web client from this directory instead of the embedded copy |
| `-log-level` | `logLevel` | `WALLE_LOG_LEVEL` | `info` | debug, info, warn or error |
| `-log-format` | `logFormat` | `WALLE_LOG_FORMAT` | `text` | text or json |
| `-access-log` | `accessLog` | `WALLE_ACCESS_LOG` | `false` | log every HTTP request |
| `-trusted-proxies` | `trustedProxies` | `WALLE_TRUSTED_PROXIES` |  | comma separated CIDRs whose X-Forwarded-* headers are trusted |
| `-frame-ancestors` | `frameAncestors` | `WALLE_FRAME_ANCESTORS` |  | comma separated origins allowed to embed the game in a frame |
| `-read-timeout` | `readTimeout` | `WALLE_READ_TIMEOUT` | `10s` | HTTP read timeout |
| `-write-timeout` | `writeTimeout` | `WALLE_WRITE_TIMEOUT` | `30s` | HTTP write timeout |
| `-idle-timeout` | `idleTimeout` | `WALLE_IDLE_TIMEOUT` | `2m0s` | HTTP keep-alive idle timeout |
| `-shutdown-timeout` | `shutdownTimeout` | `WALLE_SHUTDOWN_TIMEOUT` | `10s` | grace period for open requests on shutdown |
| `-max-header-bytes` | `maxHeaderBytes` | `WALLE_MAX_HEADER_BYTES` | `16384` | maximum size of request headers |
| `-tls-cert` | `tls.certFile` | `WALLE_TLS_CERT` |  | PEM certificate (chain) file; enables HTTPS |
| `-tls-key` | `tls.keyFile` | `WALLE_TLS_KEY` |  | PEM private key file |
| `-redirect-port` | `tls.redirectPort` | `WALLE_REDIRECT_PORT` | `0` | plain HTTP port that redirects to HTTPS and answers ACME challenges (0 = off) |
| `-public-port` | `tls.publicPort` | `WALLE_PUBLIC_PORT` | `0` | HTTPS port clients use, for redirects, when port forwarding maps it to port (0 = port) |
| `-acme-webroot` | `tls.acmeWebroot` | `WALLE_ACME_WEBROOT` |  | directory with .well-known/acme-challenge/ (certbot --webroot) |
| `-hsts` | `tls.hsts` | `WALLE_HSTS` | `true` | send Strict-Transport-Security over HTTPS |
| `-tls-reload-interval` | `tls.reloadInterval` | `WALLE_TLS_RELOAD_INTERVAL` | `5m0s` | how often to check the certificate files for changes (0 = only on SIGHUP) |
| `-user` | `hardening.user` | `WALLE_USER` |  | when started as root: user to switch to after binding |
| `-group` | `hardening.group` | `WALLE_GROUP` |  | when started as root: group to switch to (default: the user's group) |
| `-no-new-privs` | `hardening.noNewPrivs` | `WALLE_NO_NEW_PRIVS` | `true` | set PR_SET_NO_NEW_PRIVS |
| `-drop-caps` | `hardening.dropCapabilities` | `WALLE_DROP_CAPS` | `true` | drop all Linux capabilities after binding |
| `-landlock` | `hardening.landlock` | `WALLE_LANDLOCK` | `true` | confine file system and network access with Landlock |
| `-seccomp` | `hardening.seccomp` | `WALLE_SECCOMP` | `true` | install the seccomp system call filter |
| `-strict-hardening` | `hardening.strict` | `WALLE_STRICT_HARDENING` | `false` | refuse to start if a hardening layer is unavailable |
| `-max-file-size` | `hardening.maxFileSize` | `WALLE_MAX_FILE_SIZE` | `67108864` | RLIMIT_FSIZE in bytes (0 = unchanged) |
| `-scores-per-table` | `scores.perTable` | `WALLE_SCORES_PER_TABLE` | `10` | entries kept per difficulty |
| `-min-round` | `scores.minRound` | `WALLE_MIN_ROUND` | `3s` | shortest accepted round |
| `-max-round` | `scores.maxRound` | `WALLE_MAX_ROUND` | `6h0m0s` | how long a round token stays valid |
| `-points-per-second` | `scores.pointsPerSecond` | `WALLE_POINTS_PER_SECOND` | `1500` | plausibility bound for scores |
| `-rate-limit` | `rateLimit.perMinute` | `WALLE_RATE_LIMIT` | `30` | API writes per minute and client address |
| `-rate-burst` | `rateLimit.burst` | `WALLE_RATE_BURST` | `10` | burst size of the rate limit |
| `-title` | `game.title` | `WALLE_TITLE` | `Walle the Worm` | title shown in the browser |
| `-default-difficulty` | `game.defaultDifficulty` | `WALLE_DEFAULT_DIFFICULTY` | `normal` | super-easy, easy, normal, hard, super-hard, insane |
| `-default-theme` | `game.defaultTheme` | `WALLE_DEFAULT_THEME` | `auto` | auto, meadow, desert, glacier, abyss, volcano, neon, lcd, candy, contrast |
| `-unlock-all` | `game.unlockAll` | `WALLE_UNLOCK_ALL` | `false` | make every level selectable from the start |
| `-music` | `game.music` | `WALLE_MUSIC` | `true` | background music on by default |
| `-sounds` | `game.sounds` | `WALLE_SOUNDS` | `true` | sound effects on by default |

Action flags (command line only):

| Flag | Effect |
|------|--------|
| `-config FILE` | read the JSON configuration file (also `WALLE_CONFIG`) |
| `-check-config` | validate the configuration (including the certificate and the data directory) and exit |
| `-print-config` | print the effective configuration as JSON and exit |
| `-version` | print the version and exit |
| `-h` | list all options |

Notes on some options:

* **`trustedProxies`**: only requests from these networks may set the
  client address with `X-Forwarded-For` (used for the rate limit and the
  log). Set it when a reverse proxy or the arcade launcher is in front;
  leave it empty otherwise.
* **`frameAncestors`**: origins that may show the game in an `<iframe>`, for
  example `https://arcade.example.com`. The default allows only the game's
  own origin.
* **`hardening.*`**: see [SECURITY.md](SECURITY.md). All layers are on by
  default. `user`/`group` only matter when the server is started as root.
* **`scores.minRound`, `scores.pointsPerSecond`**: the plausibility checks
  for submitted scores. The defaults suit the game; raise
  `pointsPerSecond` only if you change the scoring.

## HTTP API

All responses are JSON. Write requests (`POST`) must send
`Content-Type: application/json`, come from the game's own origin, stay
under 4 KiB and are rate limited per client (`rateLimit`). Errors look like
`{"error": "unknown difficulty"}`.

### `GET /healthz`

`200 ok` while the server runs. For load balancers, systemd and the arcade
launcher.

### `GET /api/config`

The options the client needs:

```json
{"title":"Walle the Worm","version":"1.0.0","levels":30,"perTable":10,
 "difficulties":["super-easy","easy","normal","hard","super-hard","insane"],
 "defaultDifficulty":"normal","defaultTheme":"auto","unlockAll":false,
 "music":true,"sounds":true}
```

### `GET /api/scores?difficulty=D&limit=N`

One Top list. `D` is a difficulty, or `all` for every difficulty merged and
sorted by score; `limit` cuts the list (default: `perTable`, with `all`
six times that).

```json
{"difficulty":"insane","scores":[
  {"name":"Hero","score":91500,"level":30,"difficulty":"insane",
   "length":120,"fruits":360,"completed":true,"date":"2026-12-09T14:41:31Z"}]}
```

### `GET /api/scores/tables`

All lists at once: `{"difficulties":[...],"tables":{"easy":[...],...}}`.

### `POST /api/round`

Called by the client when a round starts.

```json
→ {"difficulty":"normal","level":1}
← {"token":"…"}
```

### `POST /api/scores`

Called when a round ends.

```json
→ {"name":"Ada","score":12345,"level":7,"difficulty":"normal",
   "length":31,"fruits":82,"completed":false,"token":"…"}
← 201 {"accepted":true,"rank":3,"difficulty":"normal","scores":[…]}
```

`rank` is the 1-based position, or 0 with status 200 when the score did not
make the list. `completed` (the player finished level 30) is left out
when false. A missing, reused, expired or foreign token, or an
implausible score, is answered with `422`; a bad name or difficulty with
`400`; too many requests with `429`.

## Logs and signals

The server logs to standard error, as text or JSON (`logFormat`), at
`logLevel`. `accessLog` adds one line per request. Start-up logs the
effective listeners, the certificate and every hardening layer applied or
skipped.

| Signal | Effect |
|--------|--------|
| `SIGHUP` | reload the TLS certificate and key (no connections are dropped) |
| `SIGINT`, `SIGTERM` | graceful shutdown: stop accepting, finish open requests (`shutdownTimeout`) |

The exit code is `0` after a normal shutdown and `1` on any error (bad
option or configuration, port in use, unreadable certificate, a hardening
layer missing with `strict`); the reason is printed on standard error.
