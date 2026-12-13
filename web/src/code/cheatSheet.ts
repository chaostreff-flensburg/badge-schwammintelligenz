import { icon } from '../shared/dom';

/** Line of the cheat sheet, shown from the level it is introduced in. */
export interface CheatSheetEntry {
  /** Id of the lesson that introduces it. */
  readonly lessonId: string;
  /** Code snippet, shown escaped. */
  readonly code: string;
  /** Explanation as HTML. */
  readonly description: string;
}

/** All cheat sheet lines in learning order. */
export const CHEAT_SHEET: readonly CheatSheetEntry[] = [
  {
    lessonId: 'licht',
    code: 'from schwamm import *',
    description: 'holt alle Schwammhirn-Befehle',
  },
  { lessonId: 'licht', code: 'led(nr)', description: 'LED nr (0 bis 109) an' },
  {
    lessonId: 'licht',
    code: '# Kommentar',
    description: 'Notiz für Menschen, Python ignoriert alles hinter #',
  },
  {
    lessonId: 'variablen',
    code: 'led(nr, hell)',
    description: 'Helligkeit 0 (aus) bis 255 (ganz hell)',
  },
  {
    lessonId: 'variablen',
    code: 'hell = 200',
    description: 'Variable: ein Wert in einer Kiste mit Namen',
  },
  { lessonId: 'variablen', code: '+  -  *  /', description: 'rechnen' },
  {
    lessonId: 'variablen',
    code: 'print(a, b)',
    description: 'schreibt in die Ausgabe unter der Platine',
  },
  { lessonId: 'zeit', code: 'from time import sleep', description: 'holt den Warte-Befehl' },
  { lessonId: 'zeit', code: 'sleep(0.5)', description: 'eine halbe Sekunde warten' },
  {
    lessonId: 'for',
    code: 'for nr in range(5):',
    description: 'wiederholt den eingerückten Code, nr ist 0, 1, 2, 3, 4',
  },
  {
    lessonId: 'mathe',
    code: 'range(0, 110, 3)',
    description: 'zählen mit Start, Ende und Schrittweite',
  },
  { lessonId: 'mathe', code: '17 % 5', description: 'Rest beim Teilen (hier 2)' },
  {
    lessonId: 'while',
    code: 'while True:',
    description: `wiederholt für immer, bis ${icon('i-mingcute-stop-line')} Stop`,
  },
  { lessonId: 'while', code: 'fill(255), clear()', description: 'alle LEDs an, alle aus' },
  {
    lessonId: 'listen',
    code: 'form = [3, 17]',
    description: 'Liste, form[0] ist der erste Eintrag, len(form) die Länge',
  },
  {
    lessonId: 'schlange',
    code: 'form.append(x), form.pop(0)',
    description: 'hinten anhängen, vorne herausnehmen',
  },
  {
    lessonId: 'schlange',
    code: 'PATH',
    description: 'alle LEDs als Weg, Nachbarn liegen nebeneinander',
  },
  { lessonId: 'zufall', code: 'import random', description: 'holt den Würfel' },
  { lessonId: 'zufall', code: 'random.randint(1, 6)', description: 'Zufallszahl von 1 bis 6' },
  { lessonId: 'zufall', code: 'get(nr)', description: 'wie hell LED nr gerade ist' },
  { lessonId: 'wuerfel', code: 'if a == b:  else:', description: 'wenn … sonst …' },
  {
    lessonId: 'wuerfel',
    code: '==  !=  <  >',
    description: 'gleich, ungleich, kleiner, größer',
  },
  {
    lessonId: 'taster',
    code: 'button()',
    description: 'True, wenn der Taster seit dem letzten Mal gedrückt wurde',
  },
  { lessonId: 'funktionen', code: 'def blink(nr):', description: 'eigenen Befehl bauen' },
  {
    lessonId: 'pythagoras',
    code: 'x, y = pos(nr)',
    description: 'Platz der LED, x und y von 0 bis 255',
  },
  { lessonId: 'pythagoras', code: 'import math', description: 'math.sqrt(x) ist die Wurzel' },
  { lessonId: 'pythagoras', code: 'LEDS', description: 'Anzahl der LEDs: 110' },
  {
    lessonId: 'areale',
    code: 'area("Kleinhirn")',
    description: 'LEDs eines Hirnareals, AREAS sind alle Namen',
  },
  { lessonId: 'laufschrift', code: 'scroll("HALLO")', description: 'Text durchlaufen lassen' },
  { lessonId: 'laufschrift', code: 'text("HI", x)', description: 'Text ab Pixel x zeigen' },
  { lessonId: 'statistik', code: '[0] * 13', description: 'Liste mit 13 Nullen, gut zum Zählen' },
  {
    lessonId: 'statistik',
    code: 'max(liste), liste.index(x)',
    description: 'größter Eintrag, Stelle von x in der Liste',
  },
  {
    lessonId: 'statistik',
    code: '"#" * 5, 17 // 5',
    description: 'Text wiederholen, teilen ohne Rest',
  },
  { lessonId: 'sortieren', code: 'a, b = b, a', description: 'zwei Werte tauschen' },
  {
    lessonId: 'morse',
    code: 'd = {"A": ".-"}',
    description: 'Wörterbuch, d["A"] schlägt nach, "A" in d prüft',
  },
  {
    lessonId: 'morse',
    code: 'text.split(" "), " ".join(liste)',
    description: 'Text in Liste zerlegen, Liste zu Text kleben',
  },
  { lessonId: 'morse', code: 'return wert', description: 'Funktion gibt ein Ergebnis zurück' },
  { lessonId: 'netz', code: 'nachbarn[nr]', description: 'Liste in einer Liste' },
  { lessonId: 'netz', code: 'random.random()', description: 'Zufallskommazahl von 0 bis 1' },
];
