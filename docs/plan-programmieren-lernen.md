# Plan: Lernseite „Programmieren“ für das Schwammhirn (Python für Kinder)

## Kontext

Die Web-Seite (`web/index.html`) steuert das Badge bisher nur über Modi und Regler. Neu kommt
eine zweite, eigenständige Ansicht, auf der Kinder ab ca. 11 Jahren das Schwammhirn in Python
(MicroPython-Stil) programmieren: Texteditor mit Syntax-Highlighting, Simulation der Platine
daneben, Live-Anzeige auf dem echten Badge. Ein Lernpfad führt spielerisch Schritt für Schritt:
**Info/neues Konzept → Challenge → ausklappbare Hinweise → Lösung (erst nach 2 Minuten)**, mit
Programmier- und Mathe-Beispielen.

Entscheidungen aus der Rückfrage:
- **Sprache:** Python im MicroPython-Stil (`from time import sleep`, `import random`).
- **Ausführung:** Python läuft im Browser (Skulpt). Das Bild geht live per **Web Serial (USB)
  oder BLE** über das vorhandene Kommando `frame <220 Hex>` an das Badge. Keine
  Firmware-Änderung. Das Badge zeigt das Programm, solange die Seite verbunden ist.
  > Überholt seit Firmware 1.2.0: „Aufs Badge“ speichert das Programm auf dem Badge, dort läuft
  > es mit MicroPython auch ohne Computer (siehe README, „Programmieren lernen“).

## Schritt 0

Diesen Plan als `docs/plan-programmieren-lernen.md` ins Repo kopieren, damit die Arbeit nach
einem Neustart dort weitergehen kann.

## Aufbau der Seite (`web/code.html`)

Zweispaltig ab ~1000 px, darunter gestapelt (Tablet/Handy):

- **Kopf:** Titel, Link zurück zur Steuerung, Verbinden-Buttons „🔌 USB“ (Web Serial) und
  „📶 Bluetooth“, Fortschritt („Neuronen aktiviert: 5/14“).
- **Links, Lernpfad:** Level-Leiste (Kapitel mit Lektions-Chips, ✓ und ⭐ bei Erfolg), dann
  für die aktuelle Lektion untereinander:
  1. **Info-Box** „Neues Konzept“: kurze Erklärung + kleines Code-Beispiel mit Button „Beispiel ausprobieren“.
  2. **Challenge-Box**: Aufgabe, optional ⭐ Profi-Aufgabe. Erfolg wird automatisch erkannt.
  3. **Hinweise**: 1–3 `<details>`, nacheinander aufklappbar.
  4. **Lösung**: Button mit Countdown („Lösung in 1:23“), danach Lösung als Codeblock
     mit „In den Editor übernehmen“. Startzeit pro Lektion in `localStorage`, Reload setzt nicht zurück.
- **Rechts, Werkbank:** Editor (CodeMirror), Buttons ▶ Start, ■ Stop, ↺ Startcode,
  Simulation der Platine (Hover/Tippen zeigt „LED 42“, wichtig zum Formen-Malen),
  On-Screen-Taster (auch Leertaste außerhalb des Editors), Ausgabe-Konsole für `print()` und
  kindgerechte Fehlermeldungen.
- `?lehrer` in der URL schaltet alle Lösungen sofort frei (für Workshop-Leitung).
- Letzte Lektion „Freies Labor“: eigener Code ohne Aufgabe, gespeichert in `localStorage`.
- Editor-Inhalt wird pro Lektion in `localStorage` gespeichert.

## Python-API: Modul `schwamm`

Kurz, englisch wie in MicroPython, Erklärungen auf Deutsch. Das Bild ist ein Puffer mit 110
Helligkeiten. Er wird automatisch angezeigt (jeder Bildschirm-Frame in der Simulation,
ans Badge gedrosselt auf ~20 fps, nur das neueste Bild). Ein `show()` brauchen die Kinder nicht.

| Funktion | Bedeutung |
| --- | --- |
| `LEDS` | 110 |
| `led(nr, hell=255)` | LED setzen, 0–255. Falsche Nummer → deutscher Fehler („LED-Nummer muss 0 bis 109 sein, du hast 120 geschrieben“) |
| `get(nr)` | aktuelle Helligkeit |
| `fill(hell)` / `clear()` | alle setzen / alle aus |
| `pos(nr)` | `(x, y)` auf der Platine, 0–255 |
| `nearest(x, y)` | Nummer der LED, die am nächsten liegt |
| `area(name)` / `AREAS` | LEDs eines Hirnareals (aus `AREAS`/`LED_AREA` in `led_map.js`) |
| `button()` | `True`, wenn der Taster seit dem letzten Aufruf gedrückt wurde (Badge oder On-Screen) |
| `ticks_ms()` | Millisekunden seit Start (wie `time.ticks_ms` in MicroPython) |

Echter Badge-Taster: Die Firmware antwortet bei kurzem Druck mit `ok pulse` (Serial und BLE),
das wird als Tastendruck gewertet. Nebeneffekt: Das Badge zeichnet dabei seine Welle über das
Bild. Das ist erwünscht und kostet nichts.

## Laufzeit (Skulpt)

- `Sk.configure({ __future__: Sk.python3, output, read, yieldLimit: 100, killableWhile: true, killableFor: true })`,
  Start über `Sk.misceval.asyncToPromise(() => Sk.importMainWithBody('<stdin>', false, code, true), { '*': stopCheck })`.
  `time.sleep` von Skulpt gibt die Kontrolle ab, Stop und Taster funktionieren auch in `while True:`.
  Ohne `sleep` friert die Seite dank `yieldLimit` nicht ein.
- Modul `schwamm` als Skulpt-JS-Modul: `Sk.builtinFiles.files['src/lib/schwamm.js'] = 'var $builtinmodule = ' + fn.toString()`.
- Fehler: Zeile im Editor rot markieren. Häufige Fehler übersetzen (NameError → „Den Namen `x`
  kenne ich nicht, Tippfehler?“, IndentationError → „Einrückung stimmt nicht…“, SyntaxError,
  IndexError, TypeError, ZeroDivisionError).
- Bei Stop bleibt das letzte Bild stehen. Neustart löscht den Puffer.

## Automatische Prüfung (Gamification)

Jede Lektion hat `check(ctx)`, ausgewertet alle 250 ms während des Laufs und einmal am Ende.
`ctx = { frame, history (Ringpuffer gesampelter Frames, ~10 s), prints, code, elapsed }`.
Beispiele: `frame[42] > 0`; „genau eine LED gleichzeitig an und mindestens 20 verschiedene“;
„Code enthält `for`“. Bei Erfolg: ✓ im Level-Chip, Glückwunsch-Box, Welle in der Simulation
und `pulse` ans Badge. Fortschritt in `localStorage`.

## Lernpfad (`web/lessons.js`, Daten statt Code)

Pro Lektion: `{ id, chapter, title, info (HTML), example, challenge (HTML), bonus?, starter, hints[], solution, check }`.

1. **Licht an**: `led(0)`, Nummern auf der Platine finden. Challenge: LED 42 an.
2. **Helligkeit & Variablen**: `hell = 128`. Challenge: drei LEDs, drei Helligkeiten.
3. **Zeit**: `sleep`, Blinken. Challenge: eine LED blinkt 5-mal.
4. **for-Schleife & range**: Lauflicht. Challenge: nur eine LED gleichzeitig an.
5. **Mathe mit Schleifen**: Schrittweite, `%` (Rest). Challenge: jede 3. LED. ⭐ FizzBuzz-Licht mit `print`.
6. **while True**: Herzschlag, Helligkeit rauf und runter.
7. **Listen**: `form = [3, 17, 42]`. Challenge: eigene Form/Initiale malen (Hover zeigt Nummern).
8. **Listen verändern**: `append`, `pop(0)`, `len`. Challenge: Schlange aus 5 LEDs.
9. **Zufall**: `random.randint`. Challenge: Neuronenfeuer, das ausklingt.
10. **Würfel & Wahrscheinlichkeit**: `if`, Zählen mit Liste. Challenge: 600-mal würfeln, Häufigkeiten ausgeben und als Balken zeigen.
11. **Taster & if/else**: `button()`. Challenge: Reaktionsspiel mit `ticks_ms()`.
12. **Funktionen**: `def blink(nr, mal)`. Challenge: eigene Funktion mehrfach benutzen.
13. **Koordinaten & Pythagoras**: `pos`, `math.sqrt`. Challenge: Kreis wächst aus der Mitte.
14. **Hirnareale**: `area()`. Challenge: Cortex-Show, Areale nacheinander.
15. **Freies Labor**.

## Dateien

Neu:
- `web/code.html` – Seite, CSS im selben Stil (Variablen `--bg`, `--yel`, `--card` aus `index.html`), breiter (`max-width` ~1300 px).
- `web/code.js` – Lektion-Navigation, Editor, Runner, Prüfung, Timer, `localStorage`.
- `web/lessons.js` – Lernpfad-Inhalte (deutsch).
- `web/board.js` – Platinen-Zeichnen aus `index.html` herausgelöst (`boardPath`, `draw(frame, brightScale)`,
  `ledAt(e)`, `sx/sy`), genutzt von beiden Seiten.
- `web/link.js` – Verbindung zum Badge: BLE (UUIDs, Filter, `writeValueWithResponse`-Queue wie in
  `index.html`) und Web Serial (`navigator.serial`, 115200, Zeilen lesen/schreiben). `sendFrame(frame)`
  gedrosselt, `onLine(cb)` für Antworten (`ok pulse`).
- `web/vendor/skulpt/` (skulpt.min.js, skulpt-stdlib.js) und `web/vendor/codemirror/`
  (CodeMirror 5: Kern, Python-Mode, matchbrackets, closebrackets, CSS). Lokal abgelegt statt CDN,
  damit Workshops mit schlechtem WLAN funktionieren und die Seite ohne externe Abhängigkeit läuft.

Geändert:
- `web/index.html` – Link „🧑‍💻 Programmieren lernen“ im Kopf. Zeichencode auf `board.js` umstellen,
  sonst keine Änderung am Verhalten.
- `README.md` – Abschnitt „Programmieren lernen“ (API-Tabelle, wie Lektionen ergänzt werden).

Nicht geändert: Firmware, `led_map.js` (wird nur gelesen), `Dockerfile` (kopiert `web/` komplett).

## Verifikation

1. `python3 -m http.server -d web 8000`, `http://localhost:8000/code.html` in Chrome (localhost
   gilt als sicher für Web Serial und Web Bluetooth).
2. **Selbsttest:** `code.html#selftest` führt jede Musterlösung ~8 s aus (Taster wird simuliert)
   und meldet, ob ihr `check` besteht. Alle 14 müssen grün sein.
3. Von Hand: Fehler-Beispiele (Tippfehler, falsche Einrückung, `led(200)`) zeigen deutsche
   Meldungen und markieren die Zeile. `while True:` ohne `sleep` friert nicht ein, Stop greift.
   Lösungs-Countdown, Reload, `?lehrer`.
4. Mit Badge per USB: Lauflicht erscheint flüssig auf dem Badge, Badge-Taster löst `button()` aus.
   Prüfen, ob das Öffnen des Ports den ESP32-C3 zurücksetzt (USB-Serial-JTAG). Falls ja,
   auf die Statuszeile nach dem Boot warten, bevor gesendet wird.
5. Mit Badge per Bluetooth (Chrome Android/Desktop): dasselbe.
6. `index.html` sieht nach der `board.js`-Umstellung aus wie vorher (Simulation, Malen, Live-Bild).
7. Handy-Breite: Layout gestapelt, Editor bedienbar.

Commits, Staging und Push macht der Nutzer selbst.

## Stand (2026-12-09)

Umgesetzt, alles im Arbeitsbaum, nichts committet:

- [x] Schritt 0: Plan liegt hier
- [x] `web/board.js` herausgelöst, `web/index.html` nutzt es und verlinkt auf `code.html`
- [x] `web/link.js` (USB + BLE, gedrosselte `frame`-Kommandos, `ok pulse` als Taster)
- [x] `web/py.js` (Skulpt, Modul `schwamm`, `time` mit `sleep`/`ticks_ms`, Stop, Fehlermeldungen)
- [x] `web/lessons.js` (14 Lektionen + Labor, Prüfungen)
- [x] `web/code.html`, `web/code.js` (Lernpfad, Editor, Simulation, Ausgabe, Selbsttest)
- [x] `web/vendor/` Skulpt 1.2.0, CodeMirror 5.65.18
- [x] README-Abschnitt „Programmieren lernen“
- [x] Selbsttest `code.html#selftest` im Headless-Chrome: 29/29
- [x] Bedientest (Erfolg, Fehlerzeile, LED-Klick, Hinweise, Lösungssperre, Taster, Stop): 17/17
- [ ] Offen: Test mit echtem Badge per USB (setzt das Öffnen des Ports den ESP32-C3 zurück?
      Reichen 15 Bilder/s ohne verlorene Zeichen?) und per Bluetooth

## Runde 2 (2026-12-09)

- [x] „Lösung in den Editor übernehmen“ entfernt (Lösung nur ansehen und abtippen)
- [x] Level 1: Aufwärmübung „Beispiel abtippen“ vor der Challenge
- [x] Spickzettel immer offen, mit Kommentar `#` und Grundlagen
- [x] Taster: `ok pulse` ist in der geflashten Firmware (Binary aus 799d322). Nach jedem Puls
      sendet die Seite 2,2 s lang laufend Bilder, damit die Welle der Firmware keine Spuren lässt
- [x] Willkommen-Dialog mit Name und Avatar, Profil, Abmelden nur mit Haken und Namen
- [x] Level nacheinander freischalten, Level-Karte, Level-Kopf mit Schritten, 3 Sterne, XP,
      7 Ränge, 12 Abzeichen, Level-geschafft-Fenster mit Konfetti (`web/game.js`)
- [x] `text`, `textwidth`, `scroll` im Modul `schwamm`, Level 15 „Laufschrift: Dein Name“,
      Knopf „Namen aufs Badge“ (Firmware-Kommando `text`, bleibt gespeichert)
- [x] Fußzeilen: Chaos Computer Club Flensburg e. V.
- [x] Selbsttest 32/32, Bedientest Spielablauf 32/32
- [ ] Offen wie vorher: Test mit echtem Badge (USB und Bluetooth)

## Runde 3 (2026-12-09): Challenges vereinfacht

- [x] Grundsatz in `web/lessons.js`: Startcode bringt das Gerüst, Challenge in nummerierten
      Schritten mit 1 bis 3 Zeilen, großzügige Prüfung, Schweres in die Profi-Aufgabe
- [x] Level 1: drei beliebige verschiedene LEDs reichen, Aufwärmen prüft nur „eine LED leuchtet“
- [x] Aufwärmen und Challenge zählen im selben Lauf
- [x] Lauf ohne Erfolg: „Noch nicht geschafft. Ziel: …“ (Feld `goal` je Level)
- [x] gespeicherter Code unter neuem Schlüssel `code2.`, damit alte Stände die neuen Startcodes nicht verdecken
- [x] Node-Prüfung: alle Lösungen bestehen, kein Startcode und kein Beispiel löst die Challenge;
      Browser-Selbsttest 32/32

## Runde 4 (2026-12-09): Oberfläche vereinfacht

- [x] Ein Level zeigt nur einen Schritt (Lernen → Aufwärmen → Challenge) als Reiter, mit „Weiter“-Knopf
- [x] Kopf: kleine Spielerleiste (Avatar, Name, Rang, XP-Balken), Level, Sterne, ein Knopf „Badge verbinden“ (Dialog)
- [x] Level-Karte als schmale Leiste aus 16 Kreisen
- [x] Hinweise und Lösung in einer Box „Hilfe“, Lösung als letzter aufklappbarer Punkt mit Countdown
- [x] Mathe-Ecke eingeklappt, Profi-Aufgabe und „Namen aufs Badge“ erst nach dem Lösen
- [x] Spickzettel zeigt nur Befehle bis zum weitesten offenen Level
- [x] Taster-Knopf erst ab Level „Taster“, Abzeichen im Profil-Dialog
- [x] Selbsttest 32/32, Bedientest Schrittablauf 20/20
