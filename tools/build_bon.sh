#!/bin/sh
# Baut docs/bon/bon.pdf: Bon für Thermodrucker mit 102-mm-Endlosrolle.
# Quelle ist die Vite-Seite web/bon.html (Stil in web/src/styles/bon.scss, Länge misst web/src/bon.ts).
# Braucht qrencode, Node und Chromium (anderer Browser: CHROME=/pfad/zum/browser tools/build_bon.sh).
set -e
cd "$(dirname "$0")/.."
ROOT=$PWD
PORT=4174

qrencode -t SVG -l M -m 0 --svg-path -o web/src/assets/bon/qr.svg 'https://schwammhirn.c3fl.de/'

cd web
pnpm run build >/dev/null
# Die gebaute Seite lädt ihr Skript als Modul aus /assets/, das geht nicht über file://.
pnpm exec vite preview --port "$PORT" --strictPort >/dev/null 2>&1 &
SERVER=$!
trap 'kill "$SERVER"' EXIT
until curl -fs -o /dev/null "http://localhost:$PORT/bon.html"; do sleep 0.2; done

CHROME=${CHROME:-$(command -v chromium || command -v chromium-browser || command -v google-chrome)}
"$CHROME" --headless --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$ROOT/docs/bon/bon.pdf" "http://localhost:$PORT/bon.html" 2>/dev/null
echo "docs/bon/bon.pdf"
