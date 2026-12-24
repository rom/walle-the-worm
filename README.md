# Walle the Worm

A classic worm game, the kind everyone played on their phone, rebuilt for
the browser. Steer Walle to the fruit, grow longer and faster, and don't
hit the walls, the beetles or your own tail.

![Walle the Worm](docs/images/menu.jpg)

| | |
|---|---|
| ![Azure Abyss](docs/images/play-abyss.jpg) | ![Molten Mountain](docs/images/play-volcano.jpg) |
| ![Levels](docs/images/levels.jpg) | ![Top 10](docs/images/top10.jpg) |

## Features

* **30 levels** in six worlds (meadow, desert, glacier, abyss, volcano,
  neon), with portals, wrap-around edges and wandering beetles.
* **Six difficulties**: Super Easy, Easy, Normal, Hard, Super Hard and
  Insane, each with its own Top 10 list on the server.
* **High-quality graphics** drawn in code: themed walls and boards, glow
  and weather effects, a smoothly gliding worm with eyes that follow the
  fruit, particles, screen shake, level-clear fanfares and an AI demo
  behind the menu.
* **Music for every level**, composed procedurally in the style of its
  world, and synthesised **sound effects**.
* **Settings**: remap every key, nine colour themes, eight worm skins
  plus one in your own colours, effects, volumes. Keyboard, gamepad and touch
  (swipes or an on-screen pad).
* **English and Swedish**: follows the browser, or pick a flag in the top
  right corner.
* **One static Go binary** with the client embedded. Configure it with
  flags, environment variables or a JSON file; any port, HTTP or HTTPS,
  certificate hot reload, HTTP→HTTPS redirect with ACME support.
* **Hardened**: privilege drop, capabilities, `no_new_privs`, Landlock,
  seccomp, a locked-down systemd unit, SELinux and AppArmor policies.
* **Arcade ready**: one command adds it to
  [arcadelauncher](https://github.com/rom/arcadelauncher).

## Quick start

```bash
make build
./bin/walle                 # http://localhost:8080/
./bin/walle -port 9000      # any port
./bin/walle -h              # all options
```

Needs Go 1.24+ to build; the binary runs on any Linux without
dependencies.

Install as a hardened service with HTTPS (self-signed certificate):

```bash
sudo scripts/install.sh -c -e
```

For a Let's Encrypt certificate:

```bash
sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com
```

Add it to the arcade launcher:

```bash
scripts/arcade-add.sh ../arcadelauncher
```

## Documentation

* [Usage](docs/USAGE.md): playing, every configuration option, the HTTP API
* [Installation](docs/INSTALL.md): systemd, TLS, ports 80/443, reverse proxies
* [Security](docs/SECURITY.md): the hardening layers
* [Design](docs/DESIGN.md): architecture of the server and the client
* [Arcade](docs/ARCADE.md): running in the arcade launcher

## Repository

```
cmd/walle/         server entry point
internal/config    flags, environment, JSON file
internal/server    HTTP, TLS, API, security headers
internal/scores    Top 10 store, signed round tokens
internal/harden    Landlock, seccomp, capabilities, user switch
web/               the game (HTML, CSS, JavaScript modules), embedded
test/web/          tests of the game logic and the levels (Node.js)
configs/           example configuration
deploy/            systemd, SELinux, AppArmor, arcade catalog entry
scripts/           certificates, installation, arcade integration
docs/              documentation
```

`make test` runs the Go and JavaScript tests; `make dev` serves the client
from disk for quick changes.

## License

GPL-3.0, see [LICENSE](LICENSE). The bundled fonts (Orbitron, Inter) are
under the SIL Open Font License; their licences are in `web/fonts/`.
