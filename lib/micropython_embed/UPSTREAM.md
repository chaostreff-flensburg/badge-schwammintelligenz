# MicroPython (Embed-Port)

Generiert aus MicroPython **v1.29.0**, Commit `0fd6c573ea815774668bbb16b8e197c8822368b2`
(https://github.com/micropython/micropython), Lizenz MIT (siehe `LICENSE`).

Von Hand gepflegt: `src/mpconfigport.h` (unsere Konfiguration), `src/micropython_embed.h`,
`library.properties`, diese Datei. Alles andere unter `src/` ist generiert, nicht von Hand ändern.

## Neu erzeugen

```sh
git clone https://github.com/micropython/micropython.git /tmp/micropython
git -C /tmp/micropython checkout v1.29.0   # oder neueres Release, dann hier und in library.properties eintragen
tools/build_micropython.sh /tmp/micropython
```

Das Skript ist reproduzierbar: zweimal ausgeführt gibt es keinen Diff. Ein `mpy-cross` wird nicht
gebraucht.

Muss für ein neues Release etwas an der Konfiguration geändert werden, dann nur in
`src/mpconfigport.h` (Funktion abschalten), nie in den generierten Dateien.
