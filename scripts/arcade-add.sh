#!/usr/bin/env bash
# Adds Walle the Worm to an arcade launcher (https://github.com/rom/arcadelauncher).
#
# Usage: scripts/arcade-add.sh [-c CONFIG] [-g GAMES_DIR] [-n] [-f] ARCADE_DIR
#   ARCADE_DIR    checkout of the arcade launcher
#   -c CONFIG     catalog to change      (default: ARCADE_DIR/configs/arcade.json)
#   -g GAMES_DIR  where the launcher looks for games (default: ARCADE_DIR/games)
#   -n            do not build and install the binary (the launcher's
#                 scripts/build-games.sh walle-the-worm can do it from the
#                 "source" block instead)
#   -f            replace an existing walle-the-worm entry
#
# It
#   1. adds deploy/arcade/catalog-entry.json to the "games" list of the
#      catalog (the rest of the file is left exactly as it is; a backup is
#      written next to it as CONFIG.bak),
#   2. copies the cover to ARCADE_DIR/web/img/covers/walle-the-worm.jpg,
#   3. builds bin/walle and installs it as GAMES_DIR/walle-the-worm/walle.
#
# Afterwards rebuild the launcher (the covers are embedded in it) and
# restart it: cd ARCADE_DIR && make build && make run
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
config="" games="" build=1 force=0
while getopts "c:g:nfh" o; do
  case "$o" in
    c) config=$OPTARG ;;
    g) games=$OPTARG ;;
    n) build=0 ;;
    f) force=1 ;;
    *) sed -n '2,21p' "$0"; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
[ $# -eq 1 ] || { sed -n '2,21p' "$0"; exit 1; }
arcade=$(cd "$1" && pwd)
config=${config:-$arcade/configs/arcade.json}
games=${games:-$arcade/games}
[ -f "$config" ] || { echo "catalog not found: $config" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is needed to edit the catalog" >&2; exit 1; }

# 1. catalog
cp -p "$config" "$config.bak"
python3 - "$config" "$here/deploy/arcade/catalog-entry.json" "$force" <<'PY'
import json, sys

path, entry_path, force = sys.argv[1], sys.argv[2], sys.argv[3] == "1"
text = open(path, encoding="utf-8").read()
cfg = json.loads(text)
entry = json.load(open(entry_path, encoding="utf-8"))
ids = [g.get("id") for g in cfg.get("games", [])]

if entry["id"] in ids:
    if not force:
        print("catalog: %s is already listed (use -f to replace it)" % entry["id"])
        sys.exit(0)
    # Replacing means rewriting the file; keep its two-space indentation.
    cfg["games"][ids.index(entry["id"])] = entry
    open(path, "w", encoding="utf-8").write(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")
    print("catalog: replaced %s (file reformatted)" % entry["id"])
    sys.exit(0)

# Insert as text before the "]" that closes "games", so the rest of the
# file (comments aside, the launcher reads plain JSON) keeps its layout.
def scan_value(s, i):
    """Return the index just after the JSON value starting at s[i]."""
    depth, in_str, esc = 0, False, False
    for j in range(i, len(s)):
        c = s[j]
        if in_str:
            if esc: esc = False
            elif c == "\\": esc = True
            elif c == '"': in_str = False
            continue
        if c == '"': in_str = True
        elif c in "[{": depth += 1
        elif c in "]}":
            depth -= 1
            if depth == 0:
                return j + 1
    raise SystemExit("catalog: cannot find the end of the games list")

key = text.find('"games"')
start = text.find("[", key)
if key < 0 or start < 0:
    raise SystemExit('catalog: no "games" list')
end = scan_value(text, start) - 1          # index of the closing "]"
body = text[start + 1:end]
indent = "    "
block = "\n".join(indent + l for l in json.dumps(entry, indent=2, ensure_ascii=False).split("\n"))
if body.strip():
    before = text[:end].rstrip()
    new = before + ",\n" + block + "\n  " + text[end:]
else:
    new = text[:start + 1] + "\n" + block + "\n  " + text[end:]
json.loads(new)                             # still valid?
open(path, "w", encoding="utf-8").write(new)
print("catalog: added %s to %s" % (entry["id"], path))
PY

# 2. cover
install -D -m 0644 "$here/deploy/arcade/walle-the-worm.jpg" "$arcade/web/img/covers/walle-the-worm.jpg"
echo "cover:   $arcade/web/img/covers/walle-the-worm.jpg"

# 3. binary
if [ "$build" = 1 ]; then
  make -C "$here" build >/dev/null
  install -D -m 0755 "$here/bin/walle" "$games/walle-the-worm/walle.new"
  mv "$games/walle-the-worm/walle.new" "$games/walle-the-worm/walle"
  echo "binary:  $games/walle-the-worm/walle ($("$games/walle-the-worm/walle" -version))"
fi

echo
echo "Now rebuild and restart the launcher:  cd $arcade && make build && make run"
