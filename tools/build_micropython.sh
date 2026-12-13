#!/usr/bin/env bash
# Erzeugt lib/micropython_embed/src neu aus einem MicroPython-Checkout (Embed-Port).
# Aufruf aus dem Repo-Root: tools/build_micropython.sh /tmp/micropython
# Von Hand gepflegt bleiben mpconfigport.h und micropython_embed.h, alles andere wird ersetzt.
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Aufruf: $0 <Pfad zum MicroPython-Checkout>" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MPY="$(cd "$1" && pwd)"
DEST="$ROOT/lib/micropython_embed/src"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Unsere Konfiguration ins Arbeitsverzeichnis, dort sucht der Embed-Port sie (-I.)
cp "$DEST/mpconfigport.h" "$WORK/"

# Paket erzeugen (qstr-Tabellen, Versionsheader usw.)
make -s -C "$WORK" -f "$ROOT/tools/micropython_embed.mk" \
  MICROPYTHON_TOP="$MPY" PACKAGE_DIR="$WORK/micropython_embed"

# Alte generierte Ordner ersetzen
for d in genhdr py shared port extmod; do
  rm -rf "${DEST:?}/$d"
  cp -r "$WORK/micropython_embed/$d" "$DEST/$d"
done

# Das Versionsheader enthält Build-Datum und Rechnername; ohne sie bleibt die Ausgabe reproduzierbar
sed -i -E 's/^(#define MICROPY_BUILD_DATE ).*/\1"reproducible"/' "$DEST/genhdr/mpversion.h"

# Lizenz von MicroPython mitliefern
cp "$MPY/LICENSE" "$ROOT/lib/micropython_embed/LICENSE"

echo "MicroPython-Paket erzeugt in $DEST"
