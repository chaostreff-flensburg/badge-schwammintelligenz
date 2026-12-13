# badge-schwammintelligenz

## Ideensammlung
- PCB mit Gehirn-Form und Schwamm-Farbe
  - gelber Lötstopplack
  - nacktes FR4 als Kontrastfarbe für Porösität des Schwammes
  - Konturlinien in schwarzem oder weißem Bestückungsdruck
- viele sehr kleine LEDs auf der Vorderseite
  - blitzen auf, um Neuronen zu mimen
  - mit [Charlieplexing](https://en.wikipedia.org/wiki/Charlieplexing#Origin) kann man 110 LEDs mit nur 11 Pins einzeln ansteuern
    - (`nLedsMax = nGpio * (nGpio - 1)`)
    - [Beispielcode für Charlieplexing](https://goodarduinocode.com/guides/charlieplexing) -> Zeilenweise ansteuern
  - [XINGLIGHT XL0201UWC](https://jlcpcb.com/partdetail/XINGLIGHT-XL0201UWC/C965789) wäre z.B. nur 0,7 mm * 0,4 mm groß (Pads komplett unter dem Package) und kostet nur 0,0326 USD / St. bei 5000 St. Abnahme
- Kompatibilität zu Mesh-Cat-Ears?
  - [Rudelblinken](https://github.com/zebreus/rudelblinken)
  - Die laufen mit BLE auf einem ESP32-C3
  - Wir könnten denselben Controller nutzen, um mit den Katzenohren meshen zu können
- ein Taster auf der Rückseite, um einen Puls auszulösen
  - erstmal an den eigenen LEDs
  - langfristig sonst auch auf Gehirnen in der Nähe
  - evtl. jeder Mesh-Teilnehmer eine eigene LED?
  - 3-4 Taster (Soft touch) (Typ [Alps SKPM](https://tech.alpsalpine.com/e/products/detail/SKPMANE010/)?)

## Implementierung der Farben

Die Platine wird mit **gelbem Lötstopplack** und **weißem Bestückungsdruck** gefertigt.

Kupfer auf der Rückseite minimal halten und wo möglich unter dem Kupfer der Oberseite verlegen.

Der Entwurf sieht folgendermaßen aus:

![von vorne](./pcb/Front.png)

![von hinten](./pcb/Back.png)

### Farbaufbau

| Farbe | Objekte | Beteiligte Lagen | Notizen |
| --- | --- | --- | --- |
| weiß | ??? | F.Silkscreen | Bestückungsdruck (muss auf Lötstopplack liegen) |
| silber | ??? | F.Cu, F.Mask | freies Kupfer mit HASL Finish |
| hellergelb | Schwammoberfläche | F.Mask | blankes FR4 (kein Kupfer auf der Rückseite) - ca. `e9d645ff` |
| hellgelb | Vertiefung flach | none | Lötstopplack auf FR4 (kein Kupfer auf der Rückseite) - ca. `f6c50eff` |
| dunkelgelb | Vertiefung tief | F.Cu | Lötstopplack auf Kupfer - ca. `e8b203ff` |
| grüngelb | --- | F.Cu, F.Mask | blankes FR4 mit Kupfer auf der Rückseite |

### Lagenaufbau

| Lage | Objekte |
| --- | --- |
| F.Cu | union( silber, dunkelgelb ) |
| F.Mask | invert( union( weiß, hellgelb, dunkelgelb ) ) |
| F.Silkscreen | weiß |


## BOM

Die folgenden Preise beziehen sich auf ein einzelnes Badge wenn wir Material für 50 Stück kaufen.

- JLCPCB Preis vom 2026-06-15
  - PCB ca. 100 mm x 100 mm
  - Silkscreen gleb
  - 1,6 mm dick
  - LeadFree HASL
  - je 110 St. XINGLIGHT XL-0201UWC (LCSC C965789) von JLCPCB auf der Vorderseite bestückt
  - 258,80 € (Material und Produktion) + 48,03 € (Versand EuroPacket) = 306,83 €
  - Es ist mit 2 Wochen Lieferzeit zu rechnen, wenn es keine Rücksprachen braucht

| Anzahl | Preis | Bezeichnung |
| --- | --- | --- |
| 1 | 6,14 € | PCB mit LEDs (Stand 2026-06-15 von JLCPCB teilbestückt) |
| 1 | ca. 4 € | ESP32-C3 |
| ? | ??? | ??? |

## Firmware

Liegt in `firmware/` und läuft auf dem Waveshare ESP32-C3-Zero.

**Für alle, die einfach ein Badge haben:** Auf https://schwammhirn.c3fl.de/ gibt es alles in
einer Seite. Badge per USB anstecken, „Firmware flashen“ klicken, Port wählen. Danach per
Bluetooth verbinden und steuern. Keine Installation nötig, Chrome oder Edge am Desktop reicht
(zum Steuern auch Chrome auf Android, auf dem iPhone der Browser „Bluefy“).

**Zum Mitentwickeln:** Bauen mit PlatformIO im Repo-Root: `pio run -t upload`. Der erste Build
holt MicroPython als Submodul (`third_party/micropython`) und erzeugt daraus
`lib/micropython_embed`; dafür werden `git`, `make`, `python3` und `gcc` gebraucht. Beim Klonen
kann man das Submodul gleich mitnehmen: `git clone --recurse-submodules --shallow-submodules …`.

- `firmware/led_map.h` wird von `tools/gen_led_map.py` aus `pcb/pcb.kicad_pcb` erzeugt
  (Pin-Paar, Position und Hirnareal jeder LED, die Areale aus den Beschriftungen auf
  Cmts.User). Nach Layoutänderungen neu ausführen, das Skript schreibt auch `web/src/shared/ledMap.ts`.
- Ein Timer-Interrupt scannt die Charlieplex-Matrix mit 4 Bit Helligkeit, `loop()`
  rendert Animationen in einen Framebuffer.
- Taster: kurz drücken löst eine Welle aus (auch auf Badges in Reichweite), lang drücken
  wechselt den Modus (Neuronen, Wellen, Cortex, Suche, Laufschrift, Löt-Test, Eigenes Programm,
  wenn eins gespeichert ist). Im Löt-Test startet kurz drücken den Durchlauf von vorne, im eigenen
  Programm zählt er zusätzlich als `button()`. Alle drei Taster liegen auf demselben Eingang.
- Python auf dem Badge: MicroPython (Embed-Port, in `lib/micropython_embed`) läuft in einem
  eigenen FreeRTOS-Task mit 48 KB GC-Heap (`firmware/badge_python.c`, Module `schwamm`, `time`
  und `random` in `firmware/badge_python_modules.c`). Programme liegen mit Namen als
  `/p/<Name>.py` im LittleFS-Dateisystem der `spiffs`-Partition, der Name des aktiven Programms
  steht in den Preferences. Der Embed-Port wird vor jedem
  Build aus dem Submodul `third_party/micropython` erzeugt (`tools/build_micropython.sh`, nur
  wenn sich etwas geändert hat), Details in `lib/micropython_embed/UPSTREAM.md`.
  Die Konfiguration steht in `lib/micropython_embed/src/mpconfigport.h`.
- Host-Test ohne Hardware: `tools/mpy_host/run_lessons.sh` baut den Interpreter für den PC und
  lässt den Code aller Level durchlaufen (mit künstlicher Uhr, `sleep` dauert keine Zeit). Es
  meldet jedes Programm, das mit einem Fehler endet, und vergleicht `PATH` mit dem Browser.
- Sync: Badges senden Modus, Tempo, Helligkeit, Schriftlayout und Phase per BLE-Advertising.
  Die höchste Änderungsgeneration gewinnt, bei Gleichstand die kleinere ID. Kein
  Verbindungsaufbau nötig. Der Text selbst wird nicht übertragen.
- BLE-Anzeigename ist standardmäßig `Schwammhirn-<ID>` aus der Bluetooth-MAC, änderbar.
  Die Web-Seite findet Badges über die Herstellerkennung im Werbepaket, unabhängig vom Namen.

### Modi

| Modus | Kommando | Was passiert |
| --- | --- | --- |
| Neuronen | `mode neurons` | zufällige Blitze, die ausklingen (Standard) |
| Wellen | `mode pulse` | Ringe laufen von einem zufälligen Punkt nach außen |
| Suche | `mode radar` | Radarstrahl kreist um die Mitte. Je Badge in Reichweite ein Herzschlag-Ring von innen nach außen, schneller und heller je näher (Signalstärke der Werbepakete, −95 dBm weit bis −65 dBm direkt daneben) |
| Cortex | `mode cortex` | ein Hirnareal (Frontal-, Parietal-, Temporal-, Okzipitallappen, Kleinhirn, Stammhirn, aus den Beschriftungen im PCB) blitzt auf, schwächere Wellen laufen von dort in den Rest |
| Laufschrift | `mode text` | Text läuft durch, Größe und Abstand oben einstellbar |
| Löt-Test | `mode test` | füllt jede Zeile LED für LED, dann dunkel, nächste Zeile; danach dasselbe spaltenweise. Jede neue LED wird gemeldet. Fehlt eine LED, ist es die Lötstelle; fehlt eine Zeile oder Spalte, der GPIO oder sein 10-Ω-Widerstand. Wird nicht synchronisiert und nicht gespeichert. |
| Malen | `mode remote` | zeigt ein Rohbild, das per `frame` gesendet wurde (Web-Seite: LEDs antippen) |
| Eigenes Programm | `mode code` | läuft das Python-Programm, das von der Programmieren-Seite gespeichert wurde. Startet nach dem Einschalten automatisch, wenn es zuletzt lief. |

### Kommandos (Serial und BLE)

Dieselben Textkommandos gehen über Serial (115200 Baud, USB) und über BLE. BLE nutzt den
Nordic-UART-Service (Schreiben auf `6E400002-…`, Antworten als Notify auf `6E400003-…`),
jede BLE-Terminal-App funktioniert also, zum Beispiel „Serial Bluetooth Terminal“ auf Android.
Eine Zeile pro Kommando, Antwort beginnt mit `ok` oder `err`.

| Kommando | Bedeutung |
| --- | --- |
| `mode <name>` oder `mode <0-7>` | Modus wählen: `neurons`, `pulse`, `cortex`, `radar`, `text`, `test`, `remote`, `code` (ohne gespeichertes Programm: `err mode no program`) |
| `text <Text>` | Laufschrift setzen, max. 63 Zeichen, Umlaute werden ersetzt, schaltet auf Laufschrift |
| `tsize <1-5>` | Schriftgröße (Leinwand-Pixel pro Font-Pixel), Standard 3 |
| `ty <0-30>` | Abstand der Schrift vom oberen Rand, Standard 6 |
| `speed <0-100>` | Tempo aller Animationen, Standard 4 |
| `bright <1-15>` | Helligkeit, Standard 15 |
| `pulse` oder `pulse <LED 0-109>` | Welle auslösen, auch auf Badges in Reichweite. Im Löt-Test: Durchlauf neu starten |
| `frame <220 Hex-Zeichen>` | Rohbild, ein Byte Helligkeit pro LED in D-Reihenfolge, schaltet auf Malen |
| `name <Name>` | BLE-Anzeigename, max. 20 Zeichen, leer = Standard `Schwammhirn-<ID>` |
| `sync on` / `sync off` | Einstellungen von Badges in der Nähe übernehmen oder ignorieren |
| `mirror on` / `mirror off` | Framebuffer etwa 10-mal pro Sekunde als `F<220 Hex>` streamen (Live-Bild der Web-Seite), auf dem Weg, auf dem das Kommando kam: BLE-Notify oder Serial (Serial ab Firmware 1.1.0) |
| `peers` | Badges in Reichweite mit ID, Signalstärke, Nähe und Alter des letzten Pakets auflisten |
| `status` | Zustand ausgeben: Modus, Tempo, Helligkeit, Schriftlayout, Text, Sync, Generation, ID, Badges in Reichweite, Name |
| `version` | Firmware- und Protokollversion ausgeben, z. B. `version fw=1.1.0 proto=2`. Firmware vor 1.1.0 antwortet `err unknown: version` (Protokoll 1) |
| `prog begin <Bytes> [Name]` | Upload eines Python-Programms beginnen (1–16384 Bytes), hält ein laufendes Programm an. Ein Programm gleichen Namens wird beim Abschluss ersetzt. Antwort `ok prog begin <Bytes>`, sonst `err prog name` (ungültiger Name), `err prog size`, `err prog full` (mehr als 32 Programme oder Speicher voll) |
| `prog data <Offset> <Hex>` | ein Stück des Programms, höchstens 128 Bytes (256 Hex-Zeichen). Antwort `ok prog data <neuer Offset>`, bei falschem Offset `err prog offset <erwartet>` |
| `prog end <CRC-32>` | Upload abschließen (CRC-32 wie zlib, 8 Hex-Zeichen), als `/p/<Name>.py` speichern, zum aktiven Programm machen und im Modus `code` starten. Antwort `ok prog saved <Bytes> <CRC> <Name>`. Kommt 5 s lang nichts, wird der Upload verworfen |
| `prog run [Name]` / `prog stop` | Programm aktiv machen und von vorn starten (`ok prog run <Name>`) oder anhalten |
| `prog press` | Tastendruck für `button()` (ohne Antwort) |
| `prog get [Name]` | Programm auslesen: Zeilen `prog src <Offset> <Hex>`, dann `prog src end <Bytes> <CRC>` |
| `prog list` | je Programm `prog item <Bytes> <*\|-> <Name>` (`*` = aktiv), dann `prog list end <Anzahl> <freie Bytes>` |
| `prog del [Name]` | Programm löschen (`ok prog del <Name>`); war es das aktive, im Modus `code` zurück zu `neurons` |
| `prog clear` | alle Programme löschen, Antwort `ok prog clear <Anzahl>` |
| `prog info` | aktives Programm: `prog info size=… crc=… state=none\|idle\|running\|done\|error\|stopped\|crashed heap=… sys=… count=<Programme> name=<Name>` (freier Speicher von MicroPython und System) |

Programmnamen sind 1–24 Bytes UTF-8 ohne `/`, `\` und Steuerzeichen, ohne Leerzeichen am Rand,
dürfen innen aber Leerzeichen enthalten; `[Name]` steht deshalb immer am Ende. Ohne Namen ist das
aktive Programm gemeint, das zuletzt gespeicherte oder gestartete. Es läuft im Modus `code`.
Das laufende Programm meldet sich mit `prog out <Text>` (eine Zeile von `print()`),
`prog err <Zeile> <Typ>: <Meldung>`, `prog done` und `prog stopped`. `status` endet mit
`prog=<Zustand>`. Ist das Badge mit laufendem Programm abgestürzt (Watchdog, Panic), startet es
das Programm beim nächsten Einschalten nicht, blinkt dreimal rot und `prog info` meldet `crashed`.

Modus, Tempo, Helligkeit, Text, Schriftlayout, Name und das gespeicherte Programm bleiben über
Neustarts erhalten.

### Web-Steuerung

Unter https://schwammhirn.c3fl.de/ oder lokal mit `npm run dev` (siehe „Web-Entwicklung“).
„Per Bluetooth verbinden“ oder „Per USB verbinden“ drücken, dann Modi, Text, Regler und Umbenennen.
Zeigt live das Bild des Badges (über USB ab Firmware 1.1.0), im Modus
„Malen“ lassen sich LEDs antippen. Ohne Verbindung läuft dieselbe Animation als Simulation
1:1 auf der Platinenkontur, so lässt sich zum Beispiel Laufschrift vorab beurteilen.
Web Bluetooth und Web Serial (USB, nur Chrome/Edge am Computer) brauchen HTTPS oder localhost, der Vite-Entwicklungsserver läuft auf localhost.

### Programmieren lernen

Unter https://schwammhirn.c3fl.de/code programmieren Kinder ab
etwa 11 Jahren das Schwammhirn in Python. Beim ersten Besuch fragt die Seite nach Name und
Avatar. Dann geht es durch 19 Level in 6 Welten (LED an, Variablen, `sleep`, Schleifen, Listen,
Zufall, Taster, Funktionen, Pythagoras, Hirnareale, Laufschrift mit dem eigenen Namen) und ein
freies Labor. Welt 6 „Großprojekte“ hat vier mehrteilige Aufgaben: Würfel-Statistik als
Balkendiagramm, Bubblesort zum Zuschauen, Morse-Geheimcode mit Wörterbüchern und als Finale ein
Neuronennetz mit Erregungswellen. Jedes Level hat ein neues Konzept mit Beispiel, oft eine Mathe-Ecke, eine
Challenge mit Profi-Aufgabe, aufklappbare Hinweise und eine Lösung, die erst nach zwei Minuten
erscheint. Level 1 beginnt mit einer Aufwärmübung: das Beispiel abtippen.

Gamification: Ein Level öffnet sich erst, wenn das vorige geschafft ist. Pro Level gibt es drei
Sterne (gelöst, ohne die Lösung anzusehen, Profi-Aufgabe), dazu XP, sieben Ränge vom
Schwamm-Neuling zum Schwamm-Meister und dreizehn Abzeichen. Ob eine Challenge gelöst ist, prüft die
Seite automatisch. Name, Spielstand und Code stehen im localStorage des Browsers. „Abmelden“ im
Profil löscht alles, aber erst nach Haken und Eintippen des Namens. `code?lehrer` öffnet
alle Level und Lösungen sofort.

Rechts stehen Editor, Simulation und Ausgabe. Mit „Start“ läuft Python im Browser
([Skulpt](https://skulpt.org/)), das Bild geht live per USB (Web Serial) oder Bluetooth über
das Kommando `frame` an das Badge, solange die Seite verbunden ist. Ein kurzer Druck auf einen Badge-Taster kommt als `ok pulse`
zurück und zählt als `button()`. „Badge freigeben“ schaltet zurück auf `mode neurons`,
„Namen aufs Badge“ setzt den eigenen Namen dauerhaft als Laufschrift (`text`).

„Aufs Badge“ (ab Firmware 1.2.0) speichert das Programm dagegen unter einem Namen auf dem Badge
(Kommandos `prog …`). Die Seite fragt nach dem Namen (Vorschlag: der zuletzt für dieses Level
benutzte, sonst der Level-Titel) und fragt nach, bevor sie ein Programm gleichen Namens
überschreibt. Dort läuft es mit MicroPython direkt auf dem Badge, ohne `frame`-Streaming und auch
ohne Computer, nach dem Einschalten wieder von vorn. Lang drücken wechselt zu den anderen Modi und
wieder zurück. Ist die Seite verbunden, kommen `print()`-Ausgaben und Fehler (mit Zeilennummer,
kindgerecht übersetzt) zurück in die Ausgabe, Stop und der Taster auf der Seite wirken auf das
Badge. „Start“ holt das Programm wieder in den Browser. „Badge-Programme“ (in der
Werkzeugleiste und im Verbinden-Dialog) listet alle Programme auf dem Badge: einzeln starten, in
den Editor holen oder löschen, oder alle auf einmal löschen. Das zuletzt gespeicherte oder
gestartete ist das aktive, es läuft im Modus „Eigenes Programm“ und nach dem Einschalten. Firmware
flashen mit „Erase“ (alles löschen) löscht auch die gespeicherten Programme. Badges mit älterer Firmware bekommen einen
Hinweis zum Update.

| Python | Bedeutung |
| --- | --- |
| `from schwamm import *` | holt die Befehle unten |
| `led(nr, hell=255)`, `get(nr)` | LED 0–109 setzen (0–255) oder lesen |
| `fill(hell=255)`, `clear()` | alle LEDs setzen, alle aus |
| `LEDS`, `PATH` | 110, Liste aller LEDs als Weg (Nachbarn nebeneinander) |
| `pos(nr)`, `nearest(x, y)` | Position 0–255 einer LED, nächste LED zu einem Punkt |
| `AREAS`, `area(name)` | Namen der Hirnareale, LEDs eines Areals |
| `button()` | `True`, wenn seit dem letzten Aufruf gedrückt wurde |
| `text(s, x=0, y=6, size=3)`, `textwidth(s)` | Text ab Pixel x zeigen (Leinwand 48 × 40, gleiche Schrift wie die Laufschrift), Breite in Pixeln |
| `scroll(s, speed=1)` | Text einmal durchlaufen lassen |
| `from time import sleep, sleep_ms, ticks_ms, ticks_diff` | wie in MicroPython |

Dateien in `web/src/code/`: `main.ts` (Bedienung), `game.ts` (Profil, Sterne, XP, Ränge,
Abzeichen), `lessons.ts` (Level als Daten, hier Level ergänzen), `python.ts` und
`schwammModule.ts` (Python-Laufzeit, Modul `schwamm`, kindgerechte Fehlermeldungen),
`connection.ts` (Verbinden-Dialog), `badgeProgram.ts` (Programm aufs Badge und zurück).
Gemeinsam mit der Steuerung (`web/src/control/`) genutzt: `web/src/shared/badgeLink.ts`
(USB/Bluetooth) und `board.ts` (Platine zeichnen). Skulpt, CodeMirror 5 und ESP Web Tools kommen
aus npm und werden beim Build mitgebündelt, damit die Seite auch bei schlechtem Workshop-WLAN
ohne CDN läuft.

Nach Änderungen am Lernpfad `code#selftest` öffnen: Jede Musterlösung muss ihre Prüfung
bestehen und jedes Beispiel fehlerfrei laufen. `code#selftest-badge` macht dasselbe auf einem
verbundenen Badge (Upload, Live-Bild per `mirror on`, Taster per `prog press`); ohne Hardware
prüft `tools/mpy_host/run_lessons.sh`, dass alle Level auch unter MicroPython laufen.

Firmware flashen ohne Toolchain: Button „Firmware flashen“ (ESP Web Tools, Chrome/Edge am
Desktop). Die Binaries liegen in `web/public/flash/`, die Seite zeigt die Version.

Neue Firmware veröffentlichen:

1. `FIRMWARE_VERSION` in `firmware/version.h` hochzählen (bei neuen oder geänderten Kommandos
   auch `PROTOCOL_VERSION`).
2. In `firmware/CHANGELOG.yml` oben einen Eintrag für die Version anlegen. Format und Regeln
   stehen im Kopf der Datei. Gruppen: `neu`, `verbessert`, `geaendert`, `behoben`, große
   Änderungen als `highlight`. Text kann **fett**, *kursiv* und Links enthalten.
3. `pio run`, Code committen, dann `tools/export_firmware.sh` und die Binaries als eigenen Commit
   nachschieben.

Verbindet sich ein Badge mit älterer Firmware, zeigt die Web-Steuerung einmal pro Seitenaufruf das
Popup „Neue Firmware“ mit allen Änderungen seit seiner Version und einem Button zum Flashen.
„Was ist neu“ neben dem Flash-Button zeigt den ganzen Changelog. Der Web-Build und das
Export-Skript brechen ab, wenn der Changelog fehlerhaft ist oder nicht zu `version.h` passt.

### Web-Entwicklung

Die Seiten sind ein Vite-Projekt in `web/` (TypeScript 7 strict, SCSS, Icons aus MingCute über
UnoCSS, nur die benutzten Icons landen im Build). Node 22 oder neuer:

```sh
cd web
npm install
npm run dev        # Entwicklungsserver auf http://localhost:5173
npm run build      # Typprüfung, dann statische Dateien nach web/dist/
npm run lint       # Oxlint (typbewusst)
npm run format     # Oxfmt
```

Icons immer mit vollem Klassennamen schreiben, zum Beispiel `icon('i-mingcute-play-line')`,
sonst findet UnoCSS sie nicht. Namen: https://www.mingcute.com

Der Bon für den Thermodrucker (102-mm-Rolle, liegt dem Bausatz bei) ist die Seite `web/bon.html`
(Stil `web/src/styles/bon.scss`, `web/src/bon.ts` setzt die Seitenlänge auf die Inhaltshöhe).
`tools/build_bon.sh` baut daraus `docs/bon/bon.pdf`.

Deployment: Das `Dockerfile` im Repo-Root baut `web/` mit Node und liefert nur `web/dist/` per
nginx aus (`nginx.conf`: eigene 404-Seite, `/code` ohne `.html`, alte `.html`-Links leiten um,
`/assets/` 7 Tage im Cache, HTML und Firmware immer frisch). In Coolify eine
Ressource vom Typ „Public Repository“ mit Build Pack „Dockerfile“ anlegen, Port 80, Domain
eintragen. HTTPS macht Coolify per Let's Encrypt. Nach jedem Merge einmal redeployen.
