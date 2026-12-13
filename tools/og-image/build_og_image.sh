#!/bin/sh
# Baut web/public/og-image.png, das Vorschaubild für Links (og:image) aus tools/og-image/og-image.html.
# Braucht Chromium (anderer Browser: CHROME=/pfad/zum/browser tools/og-image/build_og_image.sh).
set -e
cd "$(dirname "$0")/../.."
ROOT=$PWD

CHROME=${CHROME:-$(command -v chromium || command -v chromium-browser)}
# file:// braucht unter Windows einen Laufwerkspfad (C:/...).
to_url() { if command -v cygpath >/dev/null; then echo "file:///$(cygpath -m "$1")"; else echo "file://$1"; fi; }
to_path() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }

"$CHROME" --headless --disable-gpu --hide-scrollbars --allow-file-access-from-files \
  --force-device-scale-factor=1 --window-size=1200,630 \
  --screenshot="$(to_path "$ROOT/web/public/og-image.png")" \
  "$(to_url "$ROOT/tools/og-image/og-image.html")" 2>/dev/null
echo "web/public/og-image.png"
