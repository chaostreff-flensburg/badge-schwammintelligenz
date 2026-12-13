#!/bin/sh
# Testet das Docker-Image der Web-Seite lokal: baut es aus dem Arbeitsstand, startet es auf
# http://localhost:<Port>/ und löscht Container und Image wieder, sobald es stoppt (Strg+C).
# Aufruf: tools/docker_test.sh [Port]   (Standard 8080)
# Nimmt docker, wenn es erreichbar ist, sonst podman. Fest wählen: DOCKER=podman tools/docker_test.sh
# Web Serial und Web Bluetooth gehen nur auf localhost oder per HTTPS, also über localhost öffnen.
set -e
cd "$(dirname "$0")/.."
PORT=${1:-8080}

if [ -z "$DOCKER" ]; then
  if docker info >/dev/null 2>&1; then DOCKER=docker
  elif command -v podman >/dev/null 2>&1; then DOCKER=podman
  else
    echo "Weder docker (erreichbar) noch podman gefunden." >&2
    exit 1
  fi
fi

# Eindeutiger Name, damit nur das hier gebaute Image gelöscht wird
TAG=schwammhirn-web-test:$(date +%s)-$$
NAME=schwammhirn-web-test-$$

cleanup() {
  trap - EXIT INT TERM
  "$DOCKER" rm -f "$NAME" >/dev/null 2>&1 || true
  "$DOCKER" rmi "$TAG" >/dev/null 2>&1 || true
  echo "Container und Image $TAG gelöscht."
}
trap cleanup EXIT
trap 'exit 130' INT TERM

"$DOCKER" build -t "$TAG" .
echo "Läuft auf http://localhost:$PORT/ – Strg+C beendet und räumt auf."
"$DOCKER" run --rm --name "$NAME" -p "127.0.0.1:$PORT:80" "$TAG"
