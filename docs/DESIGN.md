# Design and architecture

Walle the Worm is a single static Go binary that serves a browser game. The
game itself (rules, rendering, music, sound, input) runs entirely in the
browser; the server delivers the files, keeps the Top 10 lists and confines
itself as tightly as Linux allows.

```
 ┌──────────────────────────── browser ────────────────────────────┐
 │  index.html + ES modules (no framework, no build step)          │
 │                                                                 │
 │  input.js ──► game.js (fixed-step rules) ──events──► main.js    │
 │  keyboard     levels.js  difficulty.js                (screens, │
 │  gamepad                                               HUD,     │
 │  touch                    render.js ◄── themes.js      cards)   │
 │                           sprites.js    effects.js       │      │
 │                                                          │      │
 │  audio.js (sound effects) ◄── music.js (per-level songs) │      │
 │  settings.js (localStorage)          api.js ─────────────┘      │
 └───────────────────────────────────────┬─────────────────────────┘
                                         │ HTTPS / HTTP (JSON)
 ┌───────────────────────────── walle ───▼─────────────────────────┐
 │ cmd/walle        start-up: config → store → listeners → harden  │
 │ internal/config  defaults < JSON file < WALLE_* env < flags     │
 │ internal/server  routing, security headers, embedded assets,    │
 │                  TLS (hot reload), redirect + ACME listener,     │
 │                  JSON API, write checks, rate limiter           │
 │ internal/scores  Top N per difficulty, round tokens (HMAC),     │
 │                  plausibility checks, atomic JSON file          │
 │ internal/harden  user switch, capabilities, no_new_privs,       │
 │                  rlimits, Landlock, seccomp                     │
 │ web/             embedded client (go:embed)                     │
 └─────────────────────────────────────────────────────────────────┘
```

## Repository layout

| Path | Contents |
|------|----------|
| `cmd/walle/` | `main.go`: start-up order, signals, graceful shutdown |
| `internal/config/` | configuration struct, flags, environment, JSON file, validation |
| `internal/server/` | HTTP handlers, API, middleware, certificate holder |
| `internal/scores/` | high-score store and anti-cheat round tokens |
| `internal/harden/` | Linux sandbox (Landlock, seccomp, capabilities, ...) |
| `web/` | the browser client, embedded into the binary |
| `test/web/` | Node.js tests of the game logic and levels |
| `configs/` | example configuration files |
| `deploy/` | systemd units, SELinux module, AppArmor profile, arcade entry |
| `scripts/` | certificates (self-signed, Let's Encrypt) and installation |
| `docs/` | this documentation |

## Server

### Start-up order

The order matters for security: everything that needs privileges or wide
file system access happens first, then the process locks itself down,
then it starts serving.

1. **Configuration.** Defaults, then the JSON file (`-config` or
   `WALLE_CONFIG`), then `WALLE_*` environment variables, then command line
   flags. Unknown JSON fields are errors, so typos do not go unnoticed.
   Relative paths in the file are resolved against the file's directory.
2. **Score store.** Opens (or creates) `scores.json` and the HMAC key
   `round.key` in the data directory.
3. **TLS.** Loads and checks the certificate, if configured.
4. **Listeners.** Opens the main socket and, optionally, the plain HTTP
   redirect socket. Ports below 1024 need `CAP_NET_BIND_SERVICE` only for
   this step.
5. **Hardening** (`internal/harden`). Applied to every thread of the Go
   runtime (`syscall.AllThreadsSyscall`), see [SECURITY.md](SECURITY.md).
6. **Serve** until SIGINT/SIGTERM, then shut down gracefully
   (`shutdownTimeout`). SIGHUP reloads the certificate.

### HTTP

* `net/http` with the Go 1.22 method-aware `ServeMux`; no third-party web
  framework. The only dependency is `golang.org/x/sys`.
* Strict timeouts (`readTimeout`, `writeTimeout`, `idleTimeout`) and a
  header size limit protect against slow-loris clients.
* **Static files** are embedded with `go:embed`. At start-up every asset is
  gzip-compressed once in memory and gets a strong ETag, so requests cost a
  map lookup. Fonts are cached for a week; everything else is `no-cache`
  and revalidated by ETag (a 304 costs one round trip), so a new version
  is picked up at once. `-static-dir` serves a
  directory from disk instead, for development.
* **Security headers** on every response: a strict Content Security Policy
  (no inline script or style, `connect-src 'self'`, `object-src 'none'`,
  `base-uri 'none'`, configurable `frame-ancestors`), `X-Content-Type-Options`,
  `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy`,
  `Permissions-Policy`, `X-Frame-Options` (unless frame ancestors are
  configured) and HSTS over HTTPS.
* **TLS**: TLS 1.2 or newer, modern AEAD cipher suites, X25519MLKEM768 (post-quantum hybrid), X25519
  and P-256 key exchange. The
  certificate lives in a `CertHolder` used by `GetCertificate`; it is
  reloaded on SIGHUP and when the files' modification time changes
  (`tls.reloadInterval`). A broken new certificate is logged and the old one
  keeps working.
* **Redirect listener** (`tls.redirectPort`): answers
  `/.well-known/acme-challenge/` from `tls.acmeWebroot` (for certbot's webroot
  mode) and redirects everything else to HTTPS (301).

### API

| Method and path | Purpose |
|-----------------|---------|
| `GET /healthz` | liveness probe, `ok` |
| `GET /api/config` | game options for the client (title, defaults, levels, version) |
| `GET /api/scores?difficulty=D&limit=N` | one Top list; `difficulty=all` merges all six |
| `GET /api/scores/tables` | all lists at once |
| `POST /api/round` | starts a round, returns a single-use token |
| `POST /api/scores` | submits a finished round |

Details and examples are in [USAGE.md](USAGE.md#http-api).

### High scores and cheating

A browser game cannot prove a score is honest: the player controls the
client. The server therefore aims to make casual cheating (editing a request
in the developer tools, replaying requests, scripting thousands of
submissions) pointless while keeping the format simple.

* `POST /api/round` returns a token: `base64(difficulty, level, issue time,
  random nonce) + HMAC-SHA256` with a key that never leaves the data
  directory. It is not stored server-side.
* `POST /api/scores` must present a valid, unexpired token (`maxRound`) for
  the same difficulty. Every nonce is accepted once (the store remembers
  the nonces of live tokens), so a submission cannot be replayed.
* Plausibility: the round must have lasted at least `minRound`, the score
  must be below `5000 + pointsPerSecond × duration`, and level, length and
  fruit counts must be in range.
* Names are normalised (spaces trimmed and collapsed) and must be 1–16
  letters, digits, spaces, `-`, `_` or `.`; anything else is rejected.
* Writes need `Content-Type: application/json`, a same-origin `Origin` /
  `Sec-Fetch-Site`, a body under 4 KiB, and they are rate limited per client
  address (token bucket; `X-Forwarded-For` is only trusted from
  `trustedProxies`).
* The store keeps the top `perTable` entries per difficulty and writes
  `scores.json` atomically (temporary file, fsync, rename), so a crash never
  leaves a half-written file.

## Client

The client is plain ES modules: no framework, no bundler, no npm packages
at run time. Everything visual and audible is generated in code, so the
whole client is about 180 KB of code (about 50 KB gzipped) plus 90 KB of
fonts.

### Modules

| Module | Responsibility |
|--------|----------------|
| `main.js` | controller: screens (menu, levels, Top 10, settings, help), game loop, HUD, banners, pause/clear/game-over cards, name entry, spatial menu navigation |
| `game.js` | the rules: worm, fruit, bonus fruit, combos, lives, beetles, portals, wrap-around, level targets, phases; emits events, knows nothing about drawing |
| `levels.js` | 30 levels in 6 worlds on a 32×20 grid, built with a small `Grid` helper (borders, lines, rectangles, mirrors); portals, beetle paths, wrap |
| `difficulty.js` | the six difficulty settings |
| `render.js` | Canvas 2D renderer: themed backgrounds and walls, glow layer, weather particles, portals, fruit, beetles, the worm with eyes, blinking and mouth; level thumbnails |
| `sprites.js` | fruit and star sprites drawn once into offscreen canvases |
| `effects.js` | particles, floating text, rings, screen shake and flashes |
| `themes.js` | colour themes, worm skins, body patterns |
| `audio.js` | Web Audio engine and synthesised sound effects |
| `music.js` | procedural composer and look-ahead music scheduler |
| `input.js` | remappable keyboard, gamepads, swipe gestures, on-screen pad |
| `settings.js` | settings and progress in `localStorage` |
| `api.js` | the small JSON API client |
| `rng.js` | seeded random numbers (mulberry32), so levels, music and decorations are the same every time |

### Game loop

`requestAnimationFrame` drives the loop. The rules advance in fixed steps
(one cell per step; the step length comes from the current speed), and the
renderer interpolates between the previous and current position of every
segment, so the worm glides smoothly at any frame rate and the rules stay
deterministic. Direction changes are queued (three deep), so quick
"up-then-left" presses between two steps are not lost, and a turn into the
worm's own neck is ignored.

Speed is `min(max, base + step × (level − 1) + 0.04 × fruit eaten)` cells
per second, per difficulty.

### Rendering

* Canvas 2D at device pixel ratio, resized with the window; the board keeps
  its 32:20 aspect.
* The static parts of a level (background, tiles, walls, their shadows and
  glow) are drawn once into an offscreen canvas per level and theme, and
  copied each frame.
* Each world has its own wall style: hedges, sandstone, ice crystals,
  coral, cracked lava rock with glowing seams, and neon tubes. Ambient
  particles (pollen, sand, snow, bubbles, embers, data sparks) drift on top.
* The worm is drawn as a tapered tube with a gradient, a skin pattern,
  eyes that look in the travel direction, blinking, and an open mouth when
  fruit is near. Dying turns it grey with crossed-out eyes.
* Effects: particle bursts on eating, score pop-ups, combo text, rings for
  portals, screen shake on crashes and flashes on level clear, all
  reduced or off with `prefers-reduced-motion` or the particle setting.
* Behind the menu, a demo worm (a small path-finding AI, `aiDirection`)
  plays real levels.

### Audio

* **Sound effects** are synthesised with oscillators, filtered noise and
  envelopes: eat (pitch rises with the combo), bonus, portal, turn clicks,
  crash, level clear, game over, menu sounds.
* **Music** is composed procedurally for each level from a seed: the key,
  tempo, scale, chord progression, melody (A and B phrases), bass line,
  arpeggio and drum groove. Every world has its own style, for example
  major and mixolydian pop for the meadow, phrygian dominant for the
  desert, lydian pads for the glacier, driving minor rock for the volcano
  and four-on-the-floor synths for the neon world. A look-ahead scheduler
  queues notes on the Web Audio clock, so timing does not depend on the
  frame rate. The music ducks while the worm dies and while the
  level-clear fanfare plays, and while the game is paused.
* The audio context starts after the first user gesture, as browsers
  require.

### Persistence

Settings (keys, theme, skin, volumes, effects) and progress (unlocked level
and best score per difficulty) are stored in `localStorage`. The server
only stores the Top 10 lists.

## Levels

30 levels in six worlds of five levels each. Every world adds an idea:

| World | Levels | New idea |
|-------|--------|----------|
| Mellow Meadow | 1–5 | open fields, simple walls, the first wrap-around level |
| Sunburnt Dunes | 6–10 | pillars and combs, the first portals (Mirage Gates) and beetles (Scarab Run) |
| Glimmering Glacier | 11–15 | spirals, rooms, a wrap-around maze, beetles crossing the ice |
| Azure Abyss | 16–20 | coral mazes, whirlpool portals, swarms of jellyfish |
| Molten Mountain | 21–25 | lava rivers, chambers, fast beetles, a wrap-around caldera |
| Neon Nexus | 26–30 | circuits, critters, hyperloops: everything combined |

Each level needs a number of fruit to clear (the target scales with the
difficulty). `test/web/levels.test.mjs` checks every level: the start lane
must be free, every free cell must be reachable, and beetle paths must not
cross walls. `test/web/game.test.mjs` lets the AI play every level on every
difficulty.

## Configuration design

Every option exists in three forms, generated from one table in
`internal/config`: a JSON field, a `WALLE_*` environment variable and a
command line flag. The table also generates the `-h` text. See
[USAGE.md](USAGE.md#configuration) for the full list.

## Tests

* `go test ./...`: configuration precedence and validation, the score
  store (tokens, replays, plausibility, persistence), the HTTP layer
  (headers, write protection, rate limits, client address, redirect), and
  the sandbox. The sandbox test re-executes the test binary as a child,
  applies the full hardening and checks that reading `/etc/passwd`,
  binding a port, running a program and opening a netlink socket fail.
* `node --test test/web/*.test.mjs`: the levels and the game rules.
* `make test` runs both, plus `gofmt` and `go vet`.
