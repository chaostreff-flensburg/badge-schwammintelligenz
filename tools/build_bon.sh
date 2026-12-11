#!/bin/sh
# Baut docs/bon/bon.pdf: Bon für Thermodrucker mit 102-mm-Endlosrolle.
# Braucht qrencode und Chrome/Chromium.
set -e
cd "$(dirname "$0")/.."

qrencode -t SVG -l M -m 0 --svg-path -o docs/bon/qr.svg 'https://schwammhirn.c3fl.de/'

CHROME=$(command -v google-chrome || command -v chromium || command -v chromium-browser)
"$CHROME" --headless --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$PWD/docs/bon/bon.pdf" "file://$PWD/docs/bon/bon.html" 2>/dev/null
echo "docs/bon/bon.pdf"
