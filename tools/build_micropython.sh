#!/usr/bin/env bash
# Erzeugt lib/micropython_embed/src aus MicroPython (Embed-Port). Die erzeugten Ordner sind nicht im
# Repo, PlatformIO ruft das Skript vor jedem Build auf (tools/pio_micropython.py), ebenso
# tools/mpy_host. Von Hand gepflegt bleiben mpconfigport.h und micropython_embed.h.
#
# Aufruf aus dem Repo-Root:
#   tools/build_micropython.sh               aus dem Submodul third_party/micropython erzeugen
#   tools/build_micropython.sh --if-needed   nur, wenn sich MicroPython-Commit, mpconfigport.h
#                                            oder die Build-Dateien seit dem letzten Mal geändert haben
#   tools/build_micropython.sh <Checkout>    aus einem anderen MicroPython-Checkout erzeugen
# Braucht make, python3 und einen C-Compiler für den Rechner (gcc), dazu git für das Submodul.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/lib/micropython_embed/src"
DIRS=(genhdr py shared port extmod)
STAMP="$DEST/.generated"
IF_NEEDED=0
MPY="$ROOT/third_party/micropython"

for arg in "$@"; do
  case "$arg" in
    --if-needed) IF_NEEDED=1 ;;
    -*) echo "Unbekannte Option: $arg" >&2; exit 1 ;;
    *) MPY="$arg" ;;
  esac
done

# Submodul beim ersten Build holen (flach, nur der festgelegte Commit, ohne dessen Submodule)
if [ "$MPY" = "$ROOT/third_party/micropython" ] && [ ! -f "$MPY/py/mpconfig.h" ]; then
  echo "Hole MicroPython (Submodul third_party/micropython) …"
  git -C "$ROOT" submodule update --init --depth 1 third_party/micropython
fi
[ -f "$MPY/py/mpconfig.h" ] || { echo "Kein MicroPython-Checkout in $MPY" >&2; exit 1; }
MPY="$(cd "$MPY" && pwd)"

COMMIT="$(git -C "$MPY" rev-parse HEAD)"
# Fingerabdruck aller Eingaben; passt er zum letzten Lauf, ist nichts zu tun
KEY="$COMMIT $(cat "$DEST/mpconfigport.h" "$0" "$ROOT/tools/micropython_embed.mk" | sha256sum | cut -c1-64)"
if [ "$IF_NEEDED" = 1 ] && [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$KEY" ]; then
  exit 0
fi
echo "Erzeuge MicroPython-Paket aus $MPY ($COMMIT) …"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Unsere Konfiguration ins Arbeitsverzeichnis, dort sucht der Embed-Port sie (-I.)
cp "$DEST/mpconfigport.h" "$WORK/"

# Paket erzeugen (qstr-Tabellen, Versionsheader usw.)
make -s -C "$WORK" -f "$ROOT/tools/micropython_embed.mk" \
  MICROPYTHON_TOP="$MPY" PACKAGE_DIR="$WORK/micropython_embed"

# Alte generierte Ordner ersetzen
rm -f "$STAMP"
for d in "${DIRS[@]}"; do
  rm -rf "${DEST:?}/$d"
  cp -r "$WORK/micropython_embed/$d" "$DEST/$d"
done

# Versionsheader reproduzierbar machen: ohne Build-Datum, und Tag und Hash aus dem Checkout selbst,
# denn ein flaches Submodul kennt keine Tags (git describe liefert dort nur den Hash)
version() { sed -n "s/^#define MICROPY_VERSION_$1 \([0-9]*\)$/\1/p" "$MPY/py/mpconfig.h"; }
TAG="v$(version MAJOR).$(version MINOR).$(version MICRO)"
[ "$(version PRERELEASE)" = 0 ] || TAG="$TAG-preview"
sed -i -E \
  -e 's/^(#define MICROPY_BUILD_DATE ).*/\1"reproducible"/' \
  -e "s/^(#define MICROPY_GIT_TAG ).*/\\1\"$TAG\"/" \
  -e "s/^(#define MICROPY_GIT_HASH ).*/\\1\"${COMMIT:0:9}\"/" \
  "$DEST/genhdr/mpversion.h"

# Lizenz von MicroPython mitliefern
cp "$MPY/LICENSE" "$ROOT/lib/micropython_embed/LICENSE"

echo "$KEY" > "$STAMP"
echo "MicroPython-Paket erzeugt in $DEST ($TAG)"
