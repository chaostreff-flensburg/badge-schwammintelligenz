#!/usr/bin/env bash
# Lässt den Code aller Lektionen (Beispiel, Lösung, Startcode) mit dem Badge-Interpreter auf dem
# PC laufen und meldet jedes Programm, das mit "prog err" endet. Vergleicht außerdem PATH mit
# dem Browser. Aufruf aus dem Repo-Root: tools/mpy_host/run_lessons.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HOST="$ROOT/tools/mpy_host"
OUT="$HOST/out"

make -s -C "$HOST" >/dev/null
mkdir -p "$OUT"
find "$OUT" -name '*.py' -delete
(cd "$ROOT/web" && pnpm run -s export-lessons -- "$OUT")

failed=0
total=0
for file in "$OUT"/*.py; do
  total=$((total + 1))
  name="$(basename "$file")"
  # Lösungen mit Tastendrücken (selftest.presses) bekommen alle 700 ms einen Druck
  if [[ "$name" == *.presses.py ]]; then press=700; else press=0; fi
  if result="$("$HOST/mpy_host" "$file" 8000 "$press" 2>&1)"; then
    echo "ok     $name"
  else
    failed=$((failed + 1))
    echo "FEHLER $name: $(grep -m1 '^prog err' <<<"$result" || tail -n1 <<<"$result")"
  fi
done

if [ "$("$HOST/mpy_host" --path)" = "$(cat "$OUT/PATH.json")" ]; then
  echo "PATH gleich wie im Browser"
else
  echo "PATH UNTERSCHIEDLICH zum Browser"
  failed=$((failed + 1))
fi

echo "$((total - failed))/$total ohne Fehler"
[ "$failed" -eq 0 ]
