# MicroPython (Embed-Port)

Quelle ist das Submodul `third_party/micropython`, festgelegt auf MicroPython **v1.29.0**, Commit
`0fd6c573ea815774668bbb16b8e197c8822368b2` (https://github.com/micropython/micropython), Lizenz MIT
(siehe `LICENSE`).

Im Repo liegen nur die von Hand gepflegten Dateien: `src/mpconfigport.h` (unsere Konfiguration),
`src/micropython_embed.h`, `library.properties`, diese Datei. Die Ordner `src/genhdr`, `src/py`,
`src/shared`, `src/port` und `src/extmod` erzeugt `tools/build_micropython.sh`; sie sind in
`.gitignore` und werden nie von Hand geändert.

## Erzeugen

Passiert von selbst: `pio run` ruft vorher `tools/pio_micropython.py` auf, das wiederum
`tools/build_micropython.sh --if-needed`. Beim ersten Build holt das Skript das Submodul (flach,
nur dieser Commit) und erzeugt das Paket, danach nur wieder, wenn sich der MicroPython-Commit,
`src/mpconfigport.h` oder die Build-Dateien geändert haben. `tools/mpy_host` macht es genauso.

Gebraucht werden `git`, `make`, `python3` und ein C-Compiler für den Rechner (`gcc`). Ein
`mpy-cross` wird nicht gebraucht. Die Ausgabe ist reproduzierbar (ohne Build-Datum, Tag und Hash
kommen aus dem Checkout).

## Neues MicroPython-Release

```sh
git -C third_party/micropython fetch --depth 1 origin tag v1.30.0
git -C third_party/micropython checkout v1.30.0
git add third_party/micropython   # dann Version hier und in library.properties eintragen
pio run
```

Muss für ein neues Release etwas an der Konfiguration geändert werden, dann nur in
`src/mpconfigport.h` (Funktion abschalten), nie in den erzeugten Dateien.
