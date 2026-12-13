import { icon } from '../shared/dom';
import type { IconClass } from '../shared/dom';
import { LED_AREA, LED_XY } from '../shared/ledMap';
import { PATH } from './python';

/** Snapshot of a program run that lesson checks look at. */
export interface CheckContext {
  /** Current frame, one brightness from 0 to 255 per LED. */
  readonly frame: Uint8Array;
  /** Frames captured at every `sleep()` and at the end of the run. */
  readonly history: readonly Uint8Array[];
  /** Everything the program printed. */
  readonly prints: string;
  /** The code in the editor. */
  readonly code: string;
  /** How often the button was pressed during the run. */
  readonly presses: number;
}

/**
 * Decides whether a run solves a task. Checks should be generous.
 * @param run The run to look at.
 * @returns True if the task is solved.
 */
export type LessonCheck = (run: CheckContext) => boolean;

/** Optional exercise before the challenge, for example typing the example by hand. */
export interface Warmup {
  /** Task description as HTML. */
  readonly task: string;
  /** One sentence about the expected result, shown when a run did not succeed yet. */
  readonly goal: string;
  readonly check: LessonCheck;
}

/**
 * A level of the learning path: a new concept (`info`, `example`), a task (`challenge`), hints
 * that open one after the other and a solution that unlocks after {@link SOLUTION_DELAY_S}.
 * `{{NAME}}` in `starter`, `example` and `solution` is replaced with the player name.
 */
export interface Lesson {
  /** Stable id, used in URLs and in stored progress. */
  readonly id: string;
  /** Index into {@link CHAPTERS}. */
  readonly chapter: number;
  readonly icon: IconClass;
  readonly title: string;
  /** Explanation as HTML. */
  readonly info: string;
  /** Optional math corner as HTML. */
  readonly math?: string;
  /** Runnable example code. */
  readonly example: string;
  readonly warmup?: Warmup;
  /** Task description as HTML. */
  readonly challenge?: string;
  /** One sentence about the expected result, shown when a run did not succeed yet. */
  readonly goal?: string;
  /** Optional harder task as HTML, ticked off by the player. */
  readonly bonus?: string;
  /** Code the editor starts with. */
  readonly starter: string;
  readonly hints?: readonly string[];
  readonly solution?: string;
  readonly check?: LessonCheck;
  /** HTML below the challenge. Buttons with `data-action` are handled by the page. */
  readonly extra?: string;
  /** True for the free lab without a task. */
  readonly free?: boolean;
  /** Self test options: `presses` keeps pressing the button during the test run. */
  readonly selftest?: { readonly presses: boolean };
}

/** Seconds until the solution of an unsolved level can be opened. */
export const SOLUTION_DELAY_S = 120;

/** Names of the worlds, indexed by {@link Lesson.chapter}. */
export const CHAPTERS: readonly string[] = [
  'Licht an',
  'Schleifen',
  'Listen',
  'Zufall & Entscheidungen',
  'Profi-Werkzeuge',
  'Großprojekte',
  'Labor',
];

const IMPORTS = 'from schwamm import *\nfrom time import sleep\n';
const LED_INDICES: readonly number[] = LED_XY.map((_point, index) => index);

function countLit(frame: Uint8Array): number {
  return frame.reduce((count, value) => count + (value > 0 ? 1 : 0), 0);
}

function litIndices(frame: Uint8Array): number[] {
  return LED_INDICES.filter((index) => (frame[index] ?? 0) > 0);
}

function stripComments(code: string): string {
  return code
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n');
}

function uses(run: CheckContext, pattern: RegExp): boolean {
  return pattern.test(stripComments(run.code));
}

function numbersIn(text: string): number[] {
  return (text.match(/-?\d+/g) ?? []).map(Number);
}

function countSnapshots(
  history: readonly Uint8Array[],
  predicate: (litCount: number) => boolean,
): number {
  return history.filter((snapshot) => predicate(countLit(snapshot))).length;
}

function countRises(history: readonly Uint8Array[], ledIndex: number): number {
  let rises = 0;
  let previous = 0;
  for (const snapshot of history) {
    const value = snapshot[ledIndex] ?? 0;
    if (value > 0 && previous === 0) {
      rises += 1;
    }
    previous = value;
  }
  return rises;
}

function countEverLit(history: readonly Uint8Array[]): number {
  const lit = new Set<number>();
  for (const snapshot of history) {
    for (const index of litIndices(snapshot)) {
      lit.add(index);
    }
  }
  return lit.size;
}

function countBlinkingLeds(history: readonly Uint8Array[], minimumRises: number): number {
  return LED_INDICES.filter((index) => countRises(history, index) >= minimumRises).length;
}

function countShownAreas(history: readonly Uint8Array[]): number {
  const areaSizes = new Map<number, number>();
  for (const area of LED_AREA) {
    areaSizes.set(area, (areaSizes.get(area) ?? 0) + 1);
  }
  const shown = new Set<number>();
  for (const snapshot of history) {
    const lit = litIndices(snapshot);
    const firstLit = lit[0];
    if (firstLit === undefined) continue;
    const area = LED_AREA[firstLit] ?? -1;
    const onlyThisArea = lit.every((index) => LED_AREA[index] === area);
    if (onlyThisArea && lit.length >= 0.6 * (areaSizes.get(area) ?? 0)) {
      shown.add(area);
    }
  }
  return shown.size;
}

function averageBrightness(frame: Uint8Array): number {
  return frame.reduce((sum, value) => sum + value, 0) / frame.length;
}

function countBrightnessFlips(history: readonly Uint8Array[]): number {
  const averages = history.map((snapshot) => averageBrightness(snapshot));
  let flips = 0;
  for (let index = 1; index < averages.length; index += 1) {
    if ((averages[index - 1] ?? 0) < 128 !== (averages[index] ?? 0) < 128) {
      flips += 1;
    }
  }
  return flips;
}

function isGrowingCircle(history: readonly Uint8Array[]): boolean {
  const distinctCounts = new Set(history.map((snapshot) => countLit(snapshot)));
  const firstSmall = history.find((snapshot) => {
    const lit = countLit(snapshot);
    return lit > 0 && lit <= 15;
  });
  if (firstSmall === undefined || distinctCounts.size < 5) return false;
  const lit = litIndices(firstSmall);
  const totalDistance = lit.reduce((sum, index) => {
    const [x, y] = LED_XY[index] ?? [0, 0];
    return sum + Math.hypot(x - 128, y - 128);
  }, 0);
  return totalDistance / lit.length < 60;
}

/** Column 0 to 10 of the dice chart, one per sum from 2 to 12. */
function chartColumn(ledIndex: number): number {
  return Math.floor(((LED_XY[ledIndex]?.[0] ?? 0) * 11) / 256);
}

function litShare(frame: Uint8Array, columns: readonly number[]): number {
  const leds = LED_INDICES.filter((index) => columns.includes(chartColumn(index)));
  return leds.filter((index) => (frame[index] ?? 0) > 0).length / Math.max(1, leds.length);
}

/** True for a bar chart of two dice: tall bars in the middle, short ones at the edges. */
function isDiceChart(frame: Uint8Array): boolean {
  const count = countLit(frame);
  return (
    count >= 10 && count < 100 && litShare(frame, [4, 5, 6]) >= litShare(frame, [0, 1, 9, 10]) + 0.3
  );
}

function countLines(text: string, pattern: RegExp): number {
  return text.split('\n').filter((line) => pattern.test(line)).length;
}

function isSortedAlongPath(frame: Uint8Array): boolean {
  const values = PATH.map((ledIndex) => frame[ledIndex] ?? 0);
  const rising = values.every((value, index) => index === 0 || value >= (values[index - 1] ?? 0));
  const falling = values.every((value, index) => index === 0 || value <= (values[index - 1] ?? 0));
  return rising || falling;
}

function countDistinct(frame: Uint8Array): number {
  return new Set(frame).size;
}

/** True if a run starts with shuffled brightnesses and ends sorted along {@link PATH}. */
function isSortShow(history: readonly Uint8Array[], frame: Uint8Array): boolean {
  const shuffled = history.some(
    (snapshot) => countDistinct(snapshot) >= 20 && !isSortedAlongPath(snapshot),
  );
  return shuffled && countDistinct(frame) >= 20 && isSortedAlongPath(frame);
}

const MORSE: Readonly<Record<string, string>> = {
  A: '.-',
  B: '-...',
  C: '-.-.',
  D: '-..',
  E: '.',
  F: '..-.',
  G: '--.',
  H: '....',
  I: '..',
  J: '.---',
  K: '-.-',
  L: '.-..',
  M: '--',
  N: '-.',
  O: '---',
  P: '.--.',
  Q: '--.-',
  R: '.-.',
  S: '...',
  T: '-',
  U: '..-',
  V: '...-',
  W: '.--',
  X: '-..-',
  Y: '-.--',
  Z: '--..',
  '0': '-----',
  '1': '.----',
  '2': '..---',
  '3': '...--',
  '4': '....-',
  '5': '.....',
  '6': '-....',
  '7': '--...',
  '8': '---..',
  '9': '----.',
};

const FROM_MORSE: ReadonlyMap<string, string> = new Map(
  Object.entries(MORSE).map(([letter, code]) => [code, letter]),
);

function decodeMorse(code: string): string {
  return code
    .trim()
    .split(/\s+/)
    .map((part) => (part === '/' ? ' ' : (FROM_MORSE.get(part) ?? '')))
    .join('')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** True if the prints hold a line of Morse code and, in another line, the same text decoded. */
function printsMorseRoundTrip(prints: string): boolean {
  const lines = prints.split('\n').map((line) => line.trim());
  return lines.some((line) => {
    if (!/^[./\s-]+$/.test(line) || line.replaceAll(/[^.-]/g, '').length < 2) return false;
    const decoded = decodeMorse(line);
    return (
      decoded !== '' &&
      lines.some((other) => other.toUpperCase().replaceAll(/\s+/g, ' ').includes(decoded))
    );
  });
}

/** Drops snapshots equal to the one before, so every entry is a new picture. */
function withoutRepeats(history: readonly Uint8Array[]): Uint8Array[] {
  return history.filter((snapshot, index) => {
    const previous = history[index - 1];
    return previous === undefined || snapshot.some((value, led) => value !== previous[led]);
  });
}

/**
 * True if a few lit LEDs grow step by step to a big wave. A wave that jumps across the board in
 * one step, for example because the new round overwrote `zustand` while reading it, does not count.
 */
function hasSpreadingWave(history: readonly Uint8Array[]): boolean {
  const counts = withoutRepeats(history).map((snapshot) => countLit(snapshot));
  return counts.some((count, index) => {
    if (count === 0 || count > 12) return false;
    let current = count;
    for (const later of counts.slice(index + 1, index + 11)) {
      if (later < current || later - current > 12) return false;
      if (later >= 20) return true;
      current = later;
    }
    return false;
  });
}

function countBright(frame: Uint8Array): number {
  return frame.reduce((count, value) => count + (value >= 200 ? 1 : 0), 0);
}

function hasDimLeds(history: readonly Uint8Array[]): boolean {
  return history.some((snapshot) => snapshot.some((value) => value > 0 && value < 200));
}

export const LESSONS: readonly Lesson[] = [
  {
    id: 'licht',
    chapter: 0,
    icon: 'i-mingcute-bulb-line',
    title: 'Licht an!',
    info: `<p>Das Schwammhirn hat <b>110 LEDs</b>. Jede hat eine Nummer von <b>0 bis 109</b>.
      Computer fangen beim Zählen nämlich bei 0 an!</p>
      <p>Mit <code>led(nummer)</code> schaltest du eine LED an. Die erste Zeile
      <code>from schwamm import *</code> holt alle Schwammhirn-Befehle in dein Programm.</p>
      <p>${icon('i-mingcute-hand-finger-line')} Fahr mit der Maus über die Platine rechts: Unten steht, welche Nummer eine LED hat.
      Ein Klick schreibt die Nummer in deinen Code.</p>`,
    example: `from schwamm import *

led(0)`,
    warmup: {
      task: `Die erste Zeile <code>from schwamm import *</code> steht schon im Editor.
        Tippe darunter <code>led(0)</code> <b>selbst</b> ab (nicht kopieren!) und drück <b>${icon('i-mingcute-play-line')} Start</b>.
        Leuchtet eine LED auf der Platine?`,
      goal: 'Tippe unter die erste Zeile led(0) und drück auf Start.',
      check: (run) => countLit(run.frame) > 0 && uses(run, /from\s+schwamm\s+import/),
    },
    challenge: `Schalte <b>drei verschiedene LEDs</b> an. Welche, darfst du dir aussuchen!
      <ol><li>Schreib unter <code>led(0)</code> eine zweite Zeile mit <code>led(…)</code> und einer anderen Nummer.</li>
      <li>Dann noch eine dritte.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Drei verschiedene LEDs sollen leuchten.',
    bonus: `Schalte die LED ganz links und die ganz rechts auf der Platine an. Finde ihre Nummern mit der Maus.`,
    starter: `from schwamm import *

# Tippe hier led(0) ab:
`,
    hints: [
      `Jede LED braucht eine eigene Zeile: <code>led(0)</code>, darunter <code>led(5)</code>, darunter <code>led(50)</code>.`,
      `Achte auf die runden Klammern und darauf, dass jede Zeile ganz links anfängt.`,
    ],
    solution: `from schwamm import *

led(0)
led(42)
led(99)`,
    check: (run) => countLit(run.frame) >= 3,
  },
  {
    id: 'variablen',
    chapter: 0,
    icon: 'i-mingcute-settings-6-line',
    title: 'Helligkeit & Variablen',
    info: `<p>LEDs können auch gedimmt leuchten: <code>led(nummer, helligkeit)</code>.
      Die Helligkeit geht von <b>0</b> (aus) bis <b>255</b> (ganz hell).</p>
      <p>Eine <b>Variable</b> ist wie eine Kiste mit Namensschild, in die du einen Wert legst:
      <code>hell = 200</code>. Danach kannst du überall <code>hell</code> schreiben statt 200.
      Und du kannst damit rechnen: <code>hell - 150</code> ist 50.</p>`,
    math: `Rechenzeichen in Python: <code>+</code> plus, <code>-</code> minus,
      <code>*</code> mal, <code>/</code> geteilt. Also ist <code>255 / 2</code> = 127,5.
      Kommazahlen rundet das Schwammhirn selbst.`,
    example: `from schwamm import *

hell = 200
led(10, hell)
print(hell - 150)
print(hell * 2)`,
    challenge: `Eine LED leuchtet schon ganz hell. Lass eine <b>zweite LED halb so hell</b> leuchten.
      <ol><li>Schreib unter die letzte Zeile <code>led(21, hell / 2)</code>.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b> und vergleich die beiden LEDs.</li></ol>`,
    goal: 'Zwei LEDs sollen unterschiedlich hell leuchten.',
    bonus: `Baue eine Treppe aus 5 LEDs: Jede ist halb so hell wie die davor.`,
    starter: `${IMPORTS}
hell = 255
led(20, hell)
# Jetzt eine zweite LED, halb so hell:
`,
    hints: [
      `Halb so hell heißt: durch 2 teilen. Das geht mit <code>/</code>.`,
      `Die Zeile heißt <code>led(21, hell / 2)</code>.`,
    ],
    solution: `${IMPORTS}
hell = 255
led(20, hell)
led(21, hell / 2)`,
    check: (run) => new Set(run.frame.filter((value) => value > 0)).size >= 2,
  },
  {
    id: 'zeit',
    chapter: 0,
    icon: 'i-mingcute-stopwatch-line',
    title: 'Zeit & Blinken',
    info: `<p>Computer sind superschnell. Damit du etwas siehst, muss dein Programm manchmal
      <b>warten</b>: <code>sleep(1)</code> wartet eine Sekunde, <code>sleep(0.5)</code> eine halbe.</p>
      <p>Den Befehl holst du mit <code>from time import sleep</code>.
      Und <code>led(nummer, 0)</code> schaltet eine LED wieder aus.</p>
      <p>Blinken heißt also: <b>an, warten, aus, warten</b>.</p>`,
    example: `${IMPORTS}
led(55)
sleep(1)
led(55, 0)
sleep(1)
led(55)`,
    challenge: `Im Editor blinkt LED 7 schon <b>einmal</b>. Lass sie <b>dreimal</b> blinken.
      <ol><li>Markiere die vier Zeilen des Blinkens und kopiere sie (Strg+C).</li>
      <li>Füge sie zweimal darunter ein (Strg+V).</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b> und zähl mit!</li></ol>`,
    goal: 'Eine LED soll dreimal blinken.',
    bonus: `Morse <b>SOS</b>: dreimal kurz, dreimal lang, dreimal kurz.`,
    starter: `${IMPORTS}
# Einmal blinken:
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)
`,
    hints: [
      `Ein Blinken sind diese vier Zeilen: <code>led(7)</code>, <code>sleep(0.3)</code>, <code>led(7, 0)</code>, <code>sleep(0.3)</code>.`,
      `Kopieren und Einfügen ist hier ausdrücklich erlaubt! In der nächsten Welt lernst du, wie es kürzer geht.`,
    ],
    solution: `${IMPORTS}
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)`,
    check: (run) => countBlinkingLeds(run.history, 3) >= 1,
  },
  {
    id: 'for',
    chapter: 1,
    icon: 'i-mingcute-repeat-line',
    title: 'for-Schleife: Lauflicht',
    info: `<p>Statt Code zu kopieren, kann der Computer ihn <b>wiederholen</b>:</p>
      <pre class="py">for nr in range(5):
    print(nr)</pre>
      <p><code>range(5)</code> zählt <b>0, 1, 2, 3, 4</b>. Bei jeder Runde steht die aktuelle Zahl in <code>nr</code>.</p>
      <p>Wichtig: Der <b>Doppelpunkt</b> am Ende und die <b>Einrückung</b> (Tab-Taste) darunter.
      Alles, was eingerückt ist, wird wiederholt.</p>`,
    example: `${IMPORTS}
for nr in range(110):
    led(nr)
    sleep(0.05)`,
    challenge: `Im Editor gehen alle LEDs nacheinander an und bleiben an. Mach daraus ein <b>Lauflicht</b>,
      bei dem immer nur eine LED leuchtet.
      <ol><li>Schreib in die leere Zeile unter dem Kommentar <code>led(nr, 0)</code>.
        Lass die Einrückung davor stehen!</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Ein Lichtpunkt soll wandern, es leuchtet immer nur eine LED.',
    bonus: `Lass das Lauflicht rückwärts laufen. Tipp: <code>range(109, -1, -1)</code> zählt von 109 runter bis 0.
      Oder benutze <code>PATH</code>, eine Liste aller LEDs, bei der Nachbarn nebeneinander liegen: <code>for nr in PATH:</code>`,
    starter: `${IMPORTS}
for nr in range(110):
    led(nr)
    sleep(0.05)
    # LED nr wieder ausschalten:

`,
    hints: [
      `Die neue Zeile muss genauso weit eingerückt sein wie <code>sleep(0.05)</code>, sonst gehört sie nicht zur Schleife.`,
      `Die Zeile heißt <code>    led(nr, 0)</code>.`,
    ],
    solution: `${IMPORTS}
for nr in range(110):
    led(nr)
    sleep(0.05)
    led(nr, 0)`,
    check: (run) =>
      countSnapshots(run.history, (lit) => lit > 3) <= 2 && countEverLit(run.history) >= 15,
  },
  {
    id: 'mathe',
    chapter: 1,
    icon: 'i-mingcute-percentage-line',
    title: 'Rechnen mit Schleifen',
    info: `<p><code>range</code> kann auch in Schritten zählen: <code>range(0, 110, 10)</code>
      ergibt 0, 10, 20, … 100. Die erste Zahl ist der Start, die zweite das Ende (kommt selbst nicht mehr dran),
      die dritte die <b>Schrittweite</b>.</p>`,
    math: `<code>%</code> ist der <b>Rest beim Teilen</b>: <code>17 % 5</code> ist 2, denn 17 = 3 · 5 + <b>2</b>.
      Wenn der Rest 0 ist, ist die Zahl <b>teilbar</b>. <code>if nr % 2 == 0:</code> heißt
      „wenn nr gerade ist“. Mit <code>==</code> vergleichst du, <code>=</code> legt etwas in eine Variable.`,
    example: `${IMPORTS}
for nr in range(0, 110, 10):
    led(nr)

print(17 % 5)
for zahl in range(10):
    if zahl % 2 == 0:
        print(zahl, "ist gerade")`,
    challenge: `Im Editor leuchtet jede zehnte LED. Ändere das Programm so, dass <b>jede dritte</b> LED leuchtet.
      <ol><li>Such die Schrittweite (die letzte Zahl in <code>range</code>).</li>
      <li>Mach aus der 10 eine 3 und drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Jede dritte LED soll leuchten (0, 3, 6, 9, …).',
    bonus: `Zähle mit einer Variable mit, wie viele LEDs leuchten, und gib die Zahl mit <code>print</code> aus.
      Rechne vorher im Kopf: Wie viele müssten es sein?`,
    starter: `${IMPORTS}
for nr in range(0, 110, 10):
    led(nr)
`,
    hints: [
      `<code>range(0, 110, 10)</code>: Start 0, Ende 110, Schrittweite 10.`,
      `Die Zeile heißt dann <code>for nr in range(0, 110, 3):</code>`,
    ],
    solution: `${IMPORTS}
for nr in range(0, 110, 3):
    led(nr)`,
    check: (run) =>
      litIndices(run.frame).join() === LED_INDICES.filter((ledIndex) => ledIndex % 3 === 0).join(),
  },
  {
    id: 'while',
    chapter: 1,
    icon: 'i-mingcute-heartbeat-line',
    title: 'Für immer: while True',
    info: `<p><code>while True:</code> wiederholt den eingerückten Code <b>für immer</b>, bis du auf ${icon('i-mingcute-stop-line')} Stop drückst.</p>
      <p>Neu: <code>fill(255)</code> schaltet alle 110 LEDs auf einmal an, <code>clear()</code> macht alle aus.</p>`,
    math: `Wie schnell schlägt dein Herz? Wenn eine Runde 0,8 Sekunden dauert, sind das
      60 / 0,8 = <b>75 Schläge pro Minute</b>. Das ist ungefähr ein echter Ruhepuls.`,
    example: `${IMPORTS}
while True:
    led(60)
    sleep(0.5)
    led(60, 0)
    sleep(0.5)`,
    challenge: `Lass das <b>ganze Gehirn blinken</b>, für immer. Das Anschalten steht schon da.
      <ol><li>Schreib unter den Kommentar <code>clear()</code>.</li>
      <li>Darunter noch einmal <code>sleep(0.4)</code>.</li>
      <li>Beide Zeilen eingerückt lassen und <b>${icon('i-mingcute-play-line')} Start</b> drücken.</li></ol>`,
    goal: 'Das ganze Gehirn soll immer wieder an- und ausgehen.',
    bonus: `Herzschlag: Lass das Gehirn <b>sanft</b> heller und dunkler werden.
      Tipp: <code>for hell in range(0, 256, 5):</code> mit <code>fill(hell)</code> und <code>sleep(0.02)</code>, dann dasselbe rückwärts.`,
    starter: `${IMPORTS}
while True:
    fill(255)
    sleep(0.4)
    # alles aus und warten:

`,
    hints: [
      `<code>clear()</code> macht alle LEDs aus. Danach muss das Programm kurz warten, sonst siehst du das Dunkle nicht.`,
      `Die beiden Zeilen heißen <code>    clear()</code> und <code>    sleep(0.4)</code>, mit Einrückung.`,
    ],
    solution: `${IMPORTS}
while True:
    fill(255)
    sleep(0.4)
    clear()
    sleep(0.4)`,
    check: (run) => uses(run, /\bwhile\b/) && countBrightnessFlips(run.history) >= 3,
  },
  {
    id: 'listen',
    chapter: 2,
    icon: 'i-mingcute-list-ordered-line',
    title: 'Listen: Formen malen',
    info: `<p>Eine <b>Liste</b> speichert viele Werte in einer Variable:
      <code>augen = [93, 11]</code>. Mit <code>for nr in augen:</code> gehst du sie der Reihe nach durch.</p>
      <p><code>augen[0]</code> ist der erste Eintrag (wieder ab 0 gezählt!), <code>len(augen)</code> sagt, wie viele es sind.</p>
      <p>${icon('i-mingcute-hand-finger-line')} Klick auf eine LED in der Platine: Ihre Nummer landet im Editor, dort wo der Cursor steht.</p>`,
    example: `${IMPORTS}
augen = [93, 11]
for nr in augen:
    led(nr)
print("Erstes Auge:", augen[0])
print("Anzahl Augen:", len(augen))`,
    challenge: `Male eine eigene Form aus <b>mindestens 5 LEDs</b>, zum Beispiel einen Smiley oder einen Buchstaben.
      <ol><li>Klick in die eckigen Klammern <code>[]</code> hinter <code>form =</code>.</li>
      <li>Klick nacheinander auf 5 LEDs in der Platine. Die Nummern landen mit Komma in der Liste.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>. Die Schleife darunter ist schon fertig.</li></ol>`,
    goal: 'Mindestens 5 LEDs aus deiner Liste sollen leuchten.',
    bonus: `Mach eine Animation: zwei Formen (zwei Listen), die sich immer wieder abwechseln.`,
    starter: `${IMPORTS}
form = []
for nr in form:
    led(nr)
`,
    hints: [
      `Die Liste sieht danach etwa so aus: <code>form = [93, 11, 20, 70, 101]</code>. Komma zwischen den Zahlen!`,
      `Du kannst die Zahlen auch selbst tippen, jede von 0 bis 109.`,
    ],
    solution: `${IMPORTS}
form = [93, 11, 0, 20, 70, 101, 91, 51]
for nr in form:
    led(nr)`,
    check: (run) => uses(run, /\[\s*\d/) && countLit(run.frame) >= 5,
  },
  {
    id: 'schlange',
    chapter: 2,
    icon: 'i-mingcute-route-line',
    title: 'Listen verändern: Die Schlange',
    info: `<p>Listen können wachsen und schrumpfen:</p>
      <ul><li><code>liste.append(x)</code> hängt <code>x</code> hinten an,</li>
      <li><code>liste.pop(0)</code> nimmt den ersten Eintrag heraus und gibt ihn dir,</li>
      <li><code>len(liste)</code> sagt, wie lang sie ist.</li></ul>
      <p><code>PATH</code> ist eine fertige Liste aller 110 LEDs, sortiert als Weg: Nachbarn in der Liste liegen auch auf der Platine nebeneinander.</p>`,
    example: `zahlen = [1, 2, 3]
zahlen.append(4)
erstes = zahlen.pop(0)
print(zahlen)
print(erstes)
print(len(zahlen))`,
    challenge: `Im Editor wächst eine Schlange über das Gehirn und wird immer länger. Sie soll aber
      <b>nur 5 LEDs lang</b> bleiben: Wird sie zu lang, muss das Schwanzende weg.
      <ol><li>Ersetze <code>pass</code> durch <code>ende = schlange.pop(0)</code>.</li>
      <li>Darunter, gleich weit eingerückt: <code>led(ende, 0)</code>.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Die Schlange soll höchstens 5 LEDs lang sein und über das Gehirn kriechen.',
    bonus: `Gib der Schlange einen hellen Kopf und einen dunkleren Körper. Und lass sie für immer kriechen.`,
    starter: `${IMPORTS}
schlange = []
for nr in PATH:
    led(nr)
    schlange.append(nr)
    if len(schlange) > 5:
        # Schwanzende aus der Liste nehmen und ausschalten:
        pass
    sleep(0.1)
`,
    hints: [
      `<code>schlange.pop(0)</code> nimmt die älteste LED aus der Liste. In <code>ende</code> merkst du dir, welche es war.`,
      `Die beiden Zeilen stehen unter dem <code>if</code>, also 8 Leerzeichen eingerückt: <code>ende = schlange.pop(0)</code> und <code>led(ende, 0)</code>.`,
    ],
    solution: `${IMPORTS}
schlange = []
for nr in PATH:
    led(nr)
    schlange.append(nr)
    if len(schlange) > 5:
        ende = schlange.pop(0)
        led(ende, 0)
    sleep(0.1)`,
    check: (run) =>
      countSnapshots(run.history, (lit) => lit > 7) <= 2 &&
      countSnapshots(run.history, (lit) => lit >= 4) > 0 &&
      countEverLit(run.history) >= 12,
  },
  {
    id: 'zufall',
    chapter: 3,
    icon: 'i-mingcute-firework-line',
    title: 'Zufall: Neuronenfeuer',
    info: `<p>Mit <code>import random</code> würfelt dein Programm:
      <code>random.randint(1, 6)</code> gibt eine Zufallszahl von 1 bis 6 (beide mit dabei).
      <code>random.choice(liste)</code> zieht einen zufälligen Eintrag.</p>`,
    example: `${IMPORTS}import random

while True:
    nr = random.randint(0, 109)
    led(nr)
    sleep(0.1)`,
    challenge: `<b>Neuronenfeuer:</b> Zufällige LEDs sollen kurz aufblitzen und wieder ausgehen.
      Die Zufallszahl wird schon gewürfelt.
      <ol><li>Schreib unter den Kommentar <code>led(nr)</code>, dann <code>sleep(0.1)</code>, dann <code>led(nr, 0)</code>.</li>
      <li>Alle drei Zeilen eingerückt, dann <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Zufällige LEDs sollen nacheinander kurz aufblitzen und wieder ausgehen.',
    bonus: `Wie im echten Gehirn: Die LEDs sollen <b>langsam</b> ausgehen. Mach in jeder Runde alle LEDs etwas dunkler:
      <code>for i in range(LEDS): led(i, get(i) * 0.8)</code>. <code>get(nr)</code> sagt, wie hell eine LED gerade ist.`,
    starter: `${IMPORTS}import random

while True:
    nr = random.randint(0, 109)
    # LED nr kurz anschalten und wieder aus:

`,
    hints: [
      `An, warten, aus, wie beim Blinken in Welt 1.`,
      `Die drei Zeilen: <code>    led(nr)</code>, <code>    sleep(0.1)</code>, <code>    led(nr, 0)</code>.`,
    ],
    solution: `${IMPORTS}import random

while True:
    nr = random.randint(0, 109)
    led(nr)
    sleep(0.1)
    led(nr, 0)`,
    check: (run) =>
      uses(run, /random/) &&
      countEverLit(run.history) >= 10 &&
      countSnapshots(run.history, (lit) => lit > 5) <= 2,
  },
  {
    id: 'wuerfel',
    chapter: 3,
    icon: 'i-mingcute-shuffle-line',
    title: 'Würfeln & Wahrscheinlichkeit',
    info: `<p><code>if</code> entscheidet: Nur wenn die Bedingung stimmt, läuft der eingerückte Code.
      <code>elif</code> heißt „sonst, wenn …“, <code>else</code> heißt „sonst“.</p>
      <p>Zum Vergleichen gibt es <code>==</code> (gleich), <code>!=</code> (ungleich), <code>&lt;</code> und <code>&gt;</code>.</p>`,
    math: `<b>Wahrscheinlichkeit:</b> Eine Sechs kommt mit der Chance 1/6. Bei 60 Würfen erwartest du also
      ungefähr 60 / 6 = <b>10</b> Sechsen. Genau 10 kommt aber selten heraus. Probier es mehrmals aus!`,
    example: `import random

wurf = random.randint(1, 6)
if wurf == 6:
    print("Sechs! Nochmal würfeln!")
elif wurf == 1:
    print("Pech, eine Eins.")
else:
    print("Du hast eine", wurf)`,
    challenge: `Das Programm würfelt 60-mal. <b>Zähle, wie oft eine Sechs kommt.</b>
      <ol><li>Ersetze <code>pass</code> durch <code>if wurf == 6:</code></li>
      <li>Darunter, noch weiter eingerückt: <code>sechsen = sechsen + 1</code></li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>. Wie nah bist du an 10?</li></ol>`,
    goal: 'Am Ende soll ausgegeben werden, wie viele Sechsen gewürfelt wurden (mehr als 0).',
    bonus: `Zähle alle Zahlen von 1 bis 6 mit einer Liste: <code>zaehler = [0, 0, 0, 0, 0, 0, 0]</code> und
      <code>zaehler[wurf] = zaehler[wurf] + 1</code>. Welche Zahl kam am häufigsten?`,
    starter: `from schwamm import *
import random

sechsen = 0
for i in range(60):
    wurf = random.randint(1, 6)
    # wenn wurf eine 6 ist, sechsen um 1 erhöhen:
    pass

print("Sechsen:", sechsen)
`,
    hints: [
      `Vergleichen geht mit zwei Gleichheitszeichen: <code>wurf == 6</code>. Hinter das <code>if</code> gehört ein Doppelpunkt.`,
      `So sieht es aus:<br><code>    if wurf == 6:</code><br><code>        sechsen = sechsen + 1</code>`,
    ],
    solution: `from schwamm import *
import random

sechsen = 0
for i in range(60):
    wurf = random.randint(1, 6)
    if wurf == 6:
        sechsen = sechsen + 1

print("Sechsen:", sechsen)`,
    check: (run) =>
      uses(run, /\bfor\b/) &&
      uses(run, /\bif\b/) &&
      numbersIn(run.prints).some((value) => value > 0),
  },
  {
    id: 'taster',
    chapter: 3,
    icon: 'i-mingcute-finger-press-line',
    title: 'Taster',
    info: `<p><code>button()</code> ist <code>True</code> (wahr), wenn der Taster seit der letzten Frage gedrückt wurde,
      sonst <code>False</code>. Auf dem Badge ist das einer der drei Taster (kurz drücken),
      hier im Simulator der Knopf <b>Taster</b> unter der Platine oder die <b>Leertaste</b>.</p>`,
    example: `${IMPORTS}
gedrueckt = 0
while True:
    if button():
        gedrueckt = gedrueckt + 1
        print("Gedrückt!", gedrueckt)
        led(gedrueckt)
    sleep(0.05)`,
    challenge: `Immer wenn du den Taster drückst, soll das <b>ganze Gehirn kurz aufleuchten</b>.
      <ol><li>Ersetze <code>pass</code> durch <code>fill(255)</code>, darunter <code>sleep(0.3)</code>, darunter <code>clear()</code>.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b> und dann ein paarmal den Taster (Knopf unter der Platine oder Leertaste).</li></ol>`,
    goal: 'Wenn du den Taster drückst, soll das ganze Gehirn aufleuchten. Start drücken, dann Taster!',
    bonus: `<b>Reaktionsspiel:</b> Warte eine zufällige Zeit, dann geht das Gehirn an. Miss mit
      <code>ticks_ms()</code> (aus <code>time</code>), wie schnell der Taster gedrückt wird, und gib die Millisekunden aus.`,
    starter: `${IMPORTS}
while True:
    if button():
        # alles an, kurz warten, alles aus:
        pass
    sleep(0.05)
`,
    hints: [
      `Die drei Zeilen stehen unter dem <code>if</code>, also 8 Leerzeichen eingerückt.`,
      `<code>        fill(255)</code><br><code>        sleep(0.3)</code><br><code>        clear()</code>`,
    ],
    solution: `${IMPORTS}
while True:
    if button():
        fill(255)
        sleep(0.3)
        clear()
    sleep(0.05)`,
    selftest: { presses: true },
    check: (run) =>
      uses(run, /button\(/) &&
      run.presses > 0 &&
      countSnapshots(run.history, (lit) => lit >= 100) > 0,
  },
  {
    id: 'funktionen',
    chapter: 4,
    icon: 'i-mingcute-plugin-2-line',
    title: 'Eigene Befehle: Funktionen',
    info: `<p>Mit <code>def</code> baust du dir <b>eigene Befehle</b>. In den Klammern stehen die
      <b>Parameter</b>, das sind Variablen, die beim Aufruf mitgegeben werden.</p>
      <p>Der eingerückte Teil läuft erst, wenn du die Funktion aufrufst, zum Beispiel <code>blitz(5)</code>.</p>`,
    example: `${IMPORTS}
def blitz(nr):
    led(nr)
    sleep(0.2)
    led(nr, 0)

blitz(5)
blitz(50)`,
    challenge: `Im Editor steht schon eine fertige Funktion <code>blink(nr)</code>. Benutze sie!
      <ol><li>Schreib unten (ganz links, ohne Einrückung) <code>blink(10)</code>.</li>
      <li>Dann noch zweimal mit anderen LED-Nummern.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Drei verschiedene LEDs sollen nacheinander mit deiner Funktion blinken.',
    bonus: `Erweitere die Funktion zu <code>blink(nr, mal)</code>, die eine LED <code>mal</code>-mal blinken lässt.
      Tipp: <code>for i in range(mal):</code> in der Funktion.`,
    starter: `${IMPORTS}
def blink(nr):
    led(nr)
    sleep(0.3)
    led(nr, 0)
    sleep(0.3)

# Ruf blink für drei verschiedene LEDs auf:
`,
    hints: [
      `Eine Funktion ruft man mit ihrem Namen und Klammern auf: <code>blink(10)</code>.`,
      `Drei Zeilen ganz links: <code>blink(10)</code>, <code>blink(50)</code>, <code>blink(90)</code>.`,
    ],
    solution: `${IMPORTS}
def blink(nr):
    led(nr)
    sleep(0.3)
    led(nr, 0)
    sleep(0.3)

blink(10)
blink(50)
blink(90)`,
    check: (run) =>
      uses(run, /\bdef\b/) &&
      (stripComments(run.code).match(/blink\s*\(/g) ?? []).length >= 4 &&
      countBlinkingLeds(run.history, 1) >= 3,
  },
  {
    id: 'pythagoras',
    chapter: 4,
    icon: 'i-mingcute-triangle-line',
    title: 'Koordinaten & Pythagoras',
    info: `<p>Jede LED hat einen Platz auf der Platine: <code>x, y = pos(nr)</code>.
      <code>x</code> geht von 0 (links) bis 255 (rechts), <code>y</code> von 0 (oben) bis 255 (unten).
      Die Mitte ist ungefähr bei (128, 128).</p>
      <p><code>nearest(x, y)</code> findet die LED, die am nächsten an einem Punkt liegt.</p>`,
    math: `<b>Satz des Pythagoras:</b> Gehst du <code>dx</code> nach rechts und <code>dy</code> nach unten,
      dann ist der direkte Weg <code>c</code> so lang: c² = dx² + dy², also
      <code>c = math.sqrt(dx * dx + dy * dy)</code>. <code>sqrt</code> ist die Wurzel.
      Beispiel: 3 nach rechts, 4 nach unten, Abstand √(9 + 16) = √25 = <b>5</b>.`,
    example: `from schwamm import *
import math

x, y = pos(42)
print("LED 42 liegt bei", x, y)
dx = x - 128
dy = y - 128
print("Abstand zur Mitte:", math.sqrt(dx * dx + dy * dy))
led(nearest(128, 128))`,
    challenge: `Ein <b>Kreis soll aus der Mitte wachsen</b>. Das Programm rechnet für jede LED schon den Abstand zur Mitte aus.
      Es fehlt nur die Entscheidung:
      <ol><li>Ersetze <code>pass</code> durch <code>if abstand &lt; r:</code></li>
      <li>Darunter, weiter eingerückt: <code>led(nr)</code></li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Ein Kreis soll aus der Mitte immer größer werden.',
    bonus: `Mach eine <b>Welle</b> daraus: Nur die LEDs mit Abstand zwischen <code>r - 20</code> und <code>r</code> leuchten,
      alle anderen gehen aus. Und alles in <code>while True:</code>, damit es nie aufhört.`,
    starter: `${IMPORTS}import math

for r in range(0, 180, 5):
    for nr in range(LEDS):
        x, y = pos(nr)
        dx = x - 128
        dy = y - 128
        abstand = math.sqrt(dx * dx + dy * dy)
        # wenn abstand kleiner als r ist, LED an:
        pass
    sleep(0.05)
`,
    hints: [
      `„Kleiner als“ schreibt man <code>&lt;</code>. Hinter das <code>if</code> gehört ein Doppelpunkt.`,
      `<code>        if abstand &lt; r:</code><br><code>            led(nr)</code>`,
    ],
    solution: `${IMPORTS}import math

for r in range(0, 180, 5):
    for nr in range(LEDS):
        x, y = pos(nr)
        dx = x - 128
        dy = y - 128
        abstand = math.sqrt(dx * dx + dy * dy)
        if abstand < r:
            led(nr)
    sleep(0.05)`,
    check: (run) => isGrowingCircle(run.history),
  },
  {
    id: 'areale',
    chapter: 4,
    icon: 'i-mingcute-brain-line',
    title: 'Hirnareale',
    info: `<p>Ein echtes Gehirn hat Bereiche für verschiedene Aufgaben. Auf der Platine sind sie eingezeichnet:</p>
      <ul><li><b>Frontallappen</b>: denken und planen</li>
      <li><b>Temporallappen</b>: hören und erinnern</li>
      <li><b>Stammhirn</b>: atmen und Herzschlag</li>
      <li><b>Parietallappen</b>: fühlen und tasten</li>
      <li><b>Kleinhirn</b>: Gleichgewicht und Bewegung</li>
      <li><b>Okzipitallappen</b>: sehen</li></ul>
      <p><code>area(name)</code> gibt dir die Liste der LEDs in einem Areal, <code>AREAS</code> ist die Liste aller Namen.</p>`,
    example: `from schwamm import *

print(AREAS)
for nr in area("Okzipitallappen"):
    led(nr)`,
    challenge: `Erst leuchtet der Frontallappen, dann soll das <b>Kleinhirn</b> leuchten.
      <ol><li>Schreib unter den Kommentar <code>for nr in area("Kleinhirn"):</code></li>
      <li>Darunter, eingerückt: <code>led(nr)</code></li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Erst der Frontallappen, dann das Kleinhirn sollen leuchten.',
    bonus: `<b>Cortex-Show:</b> Lass mit <code>for name in AREAS:</code> alle Areale nacheinander leuchten und schreib mit
      <code>print</code>, was das Gehirn gerade tut.`,
    starter: `${IMPORTS}
for nr in area("Frontallappen"):
    led(nr)
sleep(1)
clear()
# Jetzt das Kleinhirn:
`,
    hints: [
      `Mach es genau wie oben beim Frontallappen, nur mit einem anderen Namen.`,
      `<code>for nr in area("Kleinhirn"):</code><br><code>    led(nr)</code>`,
    ],
    solution: `${IMPORTS}
for nr in area("Frontallappen"):
    led(nr)
sleep(1)
clear()
for nr in area("Kleinhirn"):
    led(nr)`,
    check: (run) => uses(run, /area\s*\(/) && countShownAreas(run.history) >= 2,
  },
  {
    id: 'laufschrift',
    chapter: 4,
    icon: 'i-mingcute-idcard-line',
    title: 'Laufschrift: Dein Name',
    info: `<p>Das Schwammhirn kann auch schreiben!</p>
      <ul><li><code>scroll("HALLO")</code> lässt einen Text einmal durchlaufen, <code>scroll("HALLO", 2)</code> doppelt so schnell.</li>
      <li><code>text("HI", x)</code> zeigt einen Text ab Pixel <code>x</code> (0 ist der linke Rand, die Platine ist 48 Pixel breit).</li>
      <li><code>textwidth("HI")</code> sagt, wie viele Pixel breit ein Text ist.</li></ul>
      <p>Es gibt nur Großbuchstaben, Zahlen und Satzzeichen. Kleinbuchstaben werden groß, Umlaute ohne Punkte.</p>`,
    math: `Jeder Buchstabe ist 15 Pixel breit, dazu 3 Pixel Abstand: <b>18 Pixel pro Buchstabe</b>.
      Ein Name mit 4 Buchstaben ist 4 · 18 − 3 = <b>69</b> Pixel breit (hinter dem letzten Buchstaben braucht es keinen Abstand).`,
    example: `${IMPORTS}
text("HI", 8)
sleep(1)
scroll("HALLO")`,
    challenge: `Lass <b>deinen Namen</b> über das Gehirn laufen. Er steht schon in der Variable <code>name</code>.
      <ol><li>Schreib unter den Kommentar <code>scroll(name)</code>.</li>
      <li>Drück <b>${icon('i-mingcute-play-line')} Start</b>.</li></ol>`,
    goal: 'Dein Name soll über das Gehirn laufen.',
    bonus: `Baue die Laufschrift selbst, ohne <code>scroll</code>: <code>for x in range(48, -textwidth(name), -1):</code>,
      darin <code>text(name, x)</code> und <code>sleep(0.03)</code>.`,
    extra: `<button data-action="badge-name">${icon('i-mingcute-idcard-line')} Meinen Namen dauerhaft aufs Badge</button>
      <p class="hint extra-note">Mit verbundenem Badge: Es zeigt deinen Namen dann als Laufschrift, auch ohne Computer.</p>`,
    starter: `${IMPORTS}
name = "{{NAME}}"
print(name, "ist", textwidth(name), "Pixel breit")
# Lass den Namen durchlaufen:
`,
    hints: [
      `In den Klammern steht die Variable <code>name</code>, ohne Anführungszeichen.`,
      `Die Zeile heißt <code>scroll(name)</code>.`,
    ],
    solution: `${IMPORTS}
name = "{{NAME}}"
print(name, "ist", textwidth(name), "Pixel breit")
scroll(name)`,
    check: (run) =>
      uses(run, /\b(scroll|text)\s*\(\s*name\b/) &&
      new Set(run.history.map((snapshot) => snapshot.join())).size >= 15,
  },
  {
    id: 'statistik',
    chapter: 5,
    icon: 'i-mingcute-chart-bar-line',
    title: 'Großprojekt: Würfel-Statistik',
    info: `<p>Willkommen bei den <b>Großprojekten</b>! Ab jetzt baust du ganze Programme aus mehreren Teilen.
      Nimm dir Zeit, teste jeden Teil einzeln mit <code>print</code> und mach erst dann weiter.</p>
      <p>Neue Werkzeuge für Listen und Texte:</p>
      <ul><li><code>[0] * 13</code> ist eine Liste mit 13 Nullen, perfekt zum Zählen.</li>
      <li><code>max(liste)</code> ist der größte Eintrag, <code>liste.index(wert)</code> sagt, an welcher Stelle er steht.</li>
      <li><code>"#" * 5</code> wiederholt einen Text: <code>#####</code>.</li>
      <li><code>17 // 5</code> teilt ohne Rest und ergibt <b>3</b>.</li></ul>`,
    math: `Warum kommt die <b>7</b> mit zwei Würfeln am häufigsten? Es gibt 6 · 6 = 36 Möglichkeiten, wie die Würfel fallen.
      Eine 7 geht auf <b>6</b> Arten (1+6, 2+5, 3+4, 4+3, 5+2, 6+1), eine 2 nur auf <b>eine</b> (1+1).
      Bei 1000 Würfen erwartest du also ungefähr 1000 · 6/36 ≈ <b>167</b> Siebenen, aber nur 1000 / 36 ≈ <b>28</b> Zweien.`,
    example: `from schwamm import *

striche = "#" * 5
print(striche)
zaehler = [0] * 4
zaehler[2] = zaehler[2] + 1
zaehler[2] = zaehler[2] + 1
print(zaehler)
print("Größter Wert:", max(zaehler), "an Stelle", zaehler.index(max(zaehler)))
print("17 // 5 =", 17 // 5)`,
    challenge: `Wirf <b>1000-mal zwei Würfel</b> und zeig, wie oft jede Summe kam: als Tabelle in der Ausgabe
      und als <b>Balkendiagramm auf dem Gehirn</b>. Das Programm hat vier Teile:
      <ol><li><b>Würfeln:</b> Wirf in einer Schleife 1000-mal zwei Würfel und zähle jede Summe (2 bis 12) in <code>zaehler</code>.
        Die Summe ist gleich die Stelle in der Liste.</li>
      <li><b>Tabelle:</b> Gib für jede Summe von 2 bis 12 eine Zeile aus: Summe, ein <code>#</code> pro 10 Würfe und die Anzahl,
        zum Beispiel <code>7 ################ 167</code>.</li>
      <li><b>Sieger:</b> Finde mit <code>max</code> und <code>index</code> die häufigste Summe und gib sie aus.</li>
      <li><b>Balken:</b> Teile das Gehirn von links nach rechts in 11 Spalten, eine pro Summe:
        <code>summe = x * 11 // 256 + 2</code>. Eine LED leuchtet, wenn sie tief genug liegt, also im Balken ihrer Spalte.
        Der höchste Balken geht über das ganze Gehirn (von y = 255 bis 0).</li></ol>`,
    goal: 'In der Ausgabe soll eine Tabelle mit 11 Zeilen stehen und das Gehirn soll ein Balkendiagramm zeigen: in der Mitte hohe Balken, außen niedrige.',
    bonus: `Lass das Diagramm <b>live wachsen</b>: Pack Teil 4 in eine Funktion <code>balken()</code> und ruf sie nach jedem 50. Wurf auf
      (Tipp: <code>if i % 50 == 0:</code>). Profi: Probier es mit <b>drei</b> Würfeln, das sind 16 Summen von 3 bis 18.`,
    starter: `${IMPORTS}import random

WUERFE = 1000
zaehler = [0] * 13

# Teil 1: 1000-mal zwei Würfel werfen und jede Summe zählen


# Teil 2: Tabelle ausgeben, eine Zeile pro Summe von 2 bis 12


# Teil 3: Die häufigste Summe finden und ausgeben


# Teil 4: Balkendiagramm auf dem Gehirn
for nr in range(LEDS):
    x, y = pos(nr)
    # Zu welcher Summe gehört die Spalte? Liegt die LED im Balken?
    pass
`,
    hints: [
      `<b>Teil 1:</b> <code>for i in range(WUERFE):</code>, darin
        <code>summe = random.randint(1, 6) + random.randint(1, 6)</code> und
        <code>zaehler[summe] = zaehler[summe] + 1</code>. Die Plätze 0 und 1 bleiben leer, diese Summen gibt es mit zwei Würfeln nie.`,
      `<b>Teil 2:</b> <code>for summe in range(2, 13):</code>, darin
        <code>print(summe, "#" * (zaehler[summe] // 10), zaehler[summe])</code>.`,
      `<b>Teil 3:</b> <code>meiste = max(zaehler)</code>, dann ist <code>zaehler.index(meiste)</code> die Summe, die am häufigsten kam.
        Teil 4 braucht <code>meiste</code> auch!`,
      `<b>Teil 4:</b> <code>anteil = zaehler[summe] / meiste</code> liegt zwischen 0 und 1. Der Balken wächst von unten (y = 255) nach oben,
        also leuchtet die LED, wenn <code>y &gt; 255 - anteil * 255</code> ist.`,
    ],
    solution: `${IMPORTS}import random

WUERFE = 1000
zaehler = [0] * 13

# Teil 1: 1000-mal zwei Würfel werfen und jede Summe zählen
for i in range(WUERFE):
    summe = random.randint(1, 6) + random.randint(1, 6)
    zaehler[summe] = zaehler[summe] + 1

# Teil 2: Tabelle ausgeben, eine Zeile pro Summe von 2 bis 12
for summe in range(2, 13):
    print(summe, "#" * (zaehler[summe] // 10), zaehler[summe])

# Teil 3: Die häufigste Summe finden und ausgeben
meiste = max(zaehler)
print("Am häufigsten:", zaehler.index(meiste), "mit", meiste, "Würfen")

# Teil 4: Balkendiagramm auf dem Gehirn
for nr in range(LEDS):
    x, y = pos(nr)
    summe = x * 11 // 256 + 2
    anteil = zaehler[summe] / meiste
    if y > 255 - anteil * 255:
        led(nr)`,
    check: (run) =>
      uses(run, /random/) && countLines(run.prints, /\d/) >= 11 && isDiceChart(run.frame),
  },
  {
    id: 'sortieren',
    chapter: 5,
    icon: 'i-mingcute-sort-ascending-line',
    title: 'Großprojekt: Sortier-Maschine',
    info: `<p>Computer sortieren ständig: Highscores, Suchergebnisse, Playlists. Hier baust du einen echten
      Sortier-Algorithmus selbst, den <b>Bubblesort</b>:</p>
      <ul><li>Geh die Liste von vorne nach hinten durch und vergleiche immer zwei <b>Nachbarn</b>.</li>
      <li>Steht der größere vorne, <b>tausch</b> die beiden.</li>
      <li>Nach einem Durchgang ist der größte Wert ganz hinten angekommen, wie eine Blase, die aufsteigt.</li>
      <li>Wiederhole Durchgänge, bis in einem Durchgang <b>nichts mehr getauscht</b> wurde. Dann ist alles sortiert.</li></ul>
      <p>Tauschen geht in Python in einer Zeile: <code>a, b = b, a</code>.
      Python kann zwar schon <code>sorted()</code>, aber hier ist das verboten: Du bist die Maschine!</p>`,
    math: `Wie viel Arbeit ist das? Im schlimmsten Fall vergleicht Bubblesort bei n Werten
      n · (n − 1) / 2 Paare. Bei 110 LEDs sind das 110 · 109 / 2 = <b>5995</b> Vergleiche.
      Doppelt so viele Werte bedeuten ungefähr <b>viermal</b> so viel Arbeit. Profi-Verfahren wie Mergesort
      schaffen 110 Werte mit nur etwa 110 · 7 ≈ <b>770</b> Vergleichen.`,
    example: `zahlen = [5, 2, 8, 1, 9, 3]

# Tauschen in einer Zeile:
zahlen[0], zahlen[1] = zahlen[1], zahlen[0]
print(zahlen)

# Ein Durchgang: Nachbarn vergleichen, wenn nötig tauschen
for i in range(len(zahlen) - 1):
    if zahlen[i] > zahlen[i + 1]:
        zahlen[i], zahlen[i + 1] = zahlen[i + 1], zahlen[i]
    print(zahlen)
print("Die 9 ist nach hinten geblubbert!")`,
    challenge: `Baue eine <b>Sortier-Maschine</b>: Alle 110 LEDs bekommen eine zufällige Helligkeit, dann sortiert dein
      Programm sie, bis das Gehirn entlang <code>PATH</code> von dunkel nach hell leuchtet. Und man kann dabei zuschauen!
      <ol><li><b>Mischen:</b> Füll die Liste <code>werte</code> mit 110 zufälligen Helligkeiten von 0 bis 255.
        Die Funktion <code>zeigen()</code> ist schon fertig.</li>
      <li><b>Sortieren:</b> Bau Bubblesort mit <code>while</code>, <code>for</code> und einer Variable
        <code>getauscht</code>, die sich merkt, ob im Durchgang etwas getauscht wurde.</li>
      <li><b>Zuschauen:</b> Ruf nach jedem Durchgang <code>zeigen()</code> auf und warte kurz (<code>sleep(0.03)</code>).</li>
      <li><b>Messen:</b> Zähle in <code>vergleiche</code> und <code>tausche</code> mit und gib beide am Ende aus.
        Wie nah bist du an 5995?</li></ol>
      <code>sort()</code> und <code>sorted()</code> sind verboten!`,
    goal: 'Am Ende sollen die LEDs entlang PATH von dunkel nach hell sortiert sein, ohne sort() oder sorted().',
    bonus: `<b>Turbo:</b> Nach jedem Durchgang ist ein Wert mehr ganz hinten richtig. Zähl die Durchgänge in <code>runden</code>
      und vergleiche nur noch bis <code>LEDS - 1 - runden</code>. Wie viele Vergleiche sparst du?
      Profi: Bau einen zweiten Algorithmus, den <b>Selectionsort</b>: Such jedes Mal den kleinsten Wert im unsortierten Rest
      und tausch ihn nach vorne.`,
    starter: `${IMPORTS}import random

# Teil 1: 110 zufällige Helligkeiten von 0 bis 255
werte = []


def zeigen():
    for i in range(len(werte)):
        led(PATH[i], werte[i])

zeigen()
sleep(1)

vergleiche = 0
tausche = 0

# Teil 2 und 3: Bubblesort! Durchgänge wiederholen, bis nichts mehr getauscht wird.
# Nach jedem Durchgang zeigen() und kurz warten.


# Teil 4: Ausgeben, wie viele Vergleiche und Tausche es waren
`,
    hints: [
      `<b>Teil 1:</b> <code>for i in range(LEDS):</code>, darin <code>werte.append(random.randint(0, 255))</code>.`,
      `<b>Teil 2, das Gerüst:</b><br><code>getauscht = True</code><br><code>while getauscht:</code><br>
        <code>&nbsp;&nbsp;&nbsp;&nbsp;getauscht = False</code><br>
        <code>&nbsp;&nbsp;&nbsp;&nbsp;for i in range(LEDS - 1):</code><br>
        Warum <code>LEDS - 1</code>? Die letzte LED hat keinen rechten Nachbarn mehr.`,
      `<b>In der for-Schleife:</b> <code>vergleiche</code> um 1 erhöhen. Dann
        <code>if werte[i] &gt; werte[i + 1]:</code>, darin tauschen mit
        <code>werte[i], werte[i + 1] = werte[i + 1], werte[i]</code>, <code>tausche</code> um 1 erhöhen und
        <code>getauscht = True</code> setzen.`,
      `<b>Teil 3 und 4:</b> <code>zeigen()</code> und <code>sleep(0.03)</code> stehen nach der for-Schleife,
        aber noch in der while-Schleife (4 Leerzeichen eingerückt). Die beiden <code>print</code> stehen ganz am Ende, ohne Einrückung.`,
    ],
    solution: `${IMPORTS}import random

# Teil 1: 110 zufällige Helligkeiten von 0 bis 255
werte = []
for i in range(LEDS):
    werte.append(random.randint(0, 255))

def zeigen():
    for i in range(len(werte)):
        led(PATH[i], werte[i])

zeigen()
sleep(1)

vergleiche = 0
tausche = 0

# Teil 2 und 3: Bubblesort mit Zuschauen
getauscht = True
while getauscht:
    getauscht = False
    for i in range(LEDS - 1):
        vergleiche = vergleiche + 1
        if werte[i] > werte[i + 1]:
            werte[i], werte[i + 1] = werte[i + 1], werte[i]
            tausche = tausche + 1
            getauscht = True
    zeigen()
    sleep(0.03)

# Teil 4: Messen
print("Vergleiche:", vergleiche)
print("Tausche:", tausche)`,
    check: (run) =>
      uses(run, /random/) &&
      !uses(run, /\bsort(ed)?\s*\(/) &&
      uses(run, /\bwhile\b/) &&
      isSortShow(run.history, run.frame),
  },
  {
    id: 'morse',
    chapter: 5,
    icon: 'i-mingcute-safe-lock-line',
    title: 'Großprojekt: Geheimcode Morse',
    info: `<p>Ein <b>Wörterbuch</b> (englisch <i>dictionary</i>) ordnet jedem <b>Schlüssel</b> einen <b>Wert</b> zu,
      wie ein echtes Wörterbuch einem Wort seine Übersetzung:</p>
      <pre class="py">tiere = {"Katze": "miau", "Hund": "wuff"}</pre>
      <ul><li><code>tiere["Katze"]</code> schlägt nach und ergibt <code>"miau"</code>.</li>
      <li><code>tiere["Kuh"] = "muh"</code> trägt etwas Neues ein.</li>
      <li><code>"Hund" in tiere</code> ist <code>True</code>, wenn es den Schlüssel gibt.</li>
      <li><code>for tier in tiere:</code> geht alle Schlüssel durch.</li></ul>
      <p>Und für Texte: <code>for b in "HALLO":</code> geht Buchstabe für Buchstabe durch,
      <code>"A B".split(" ")</code> zerlegt einen Text in die Liste <code>["A", "B"]</code> und
      <code>" ".join(liste)</code> klebt eine Liste wieder zu einem Text zusammen.
      Mit <code>return</code> gibt eine Funktion ihr Ergebnis zurück.</p>`,
    math: `Beim Morsen hat alles eine feste Länge, gemessen in <b>Dits</b>: Punkt 1, Strich 3, Pause im Buchstaben 1,
      Pause zwischen Buchstaben 3, Pause zwischen Wörtern 7. Häufige Buchstaben haben kurze Codes:
      <b>E</b> ist nur <code>.</code> und <b>T</b> nur <code>-</code>. Dieselbe Idee steckt in Programmen, die Dateien zippen.`,
    example: `tiere = {"Katze": "miau", "Hund": "wuff"}
print(tiere["Katze"])
tiere["Kuh"] = "muh"
for tier in tiere:
    print(tier, "macht", tiere[tier])
print("Hund" in tiere)

for buchstabe in "HI":
    print(buchstabe)
print("A B C".split(" "))
print("-".join(["X", "Y", "Z"]))`,
    challenge: `Baue eine <b>Geheimcode-Maschine</b>, die deinen Namen in Morsecode übersetzt, wieder zurück übersetzt
      und ihn mit dem ganzen Gehirn <b>funkt</b>. Das Wörterbuch <code>MORSE</code> steht schon im Editor.
      Schreib die drei Funktionen:
      <ol><li><code>verschluesseln(text)</code>: Schlag jeden Buchstaben in <code>MORSE</code> nach.
        Zwischen zwei Buchstaben kommt ein Leerzeichen, für ein Leerzeichen im Text ein <code>/</code>.
        Aus <code>"SOS"</code> wird <code>"... --- ..."</code>. Zeichen, die nicht im Wörterbuch stehen, lässt du weg.</li>
      <li><code>entschluesseln(code)</code>: Bau ein <b>Rückwärts-Wörterbuch</b> von Code zu Buchstabe,
        zerleg den Code mit <code>split</code> und übersetze jeden Teil zurück.</li>
      <li><code>funken(code)</code>: Punkt heißt das ganze Gehirn eine Dit-Länge an, Strich drei Dits.
        Nach jedem Zeichen eine Dit-Länge aus, bei Leerzeichen und <code>/</code> zwei Dits extra Pause.</li></ol>
      Die letzten Zeilen rufen alles auf und geben Code und Klartext aus.`,
    goal: 'In der Ausgabe soll der Morsecode und darunter wieder der Klartext stehen, und das Gehirn soll den Code blinken.',
    bonus: `<b>Doppelt geheim:</b> Verschlüssle den Text vorher mit der <b>Caesar-Verschiebung</b>: Jeder Buchstabe rückt 3 Plätze
      im Alphabet weiter (A wird D, Z wird C). <code>ord("A")</code> ist 65, <code>chr(68)</code> ist <code>"D"</code>.
      Tipp: <code>chr((ord(b) - 65 + 3) % 26 + 65)</code>.`,
    starter: `${IMPORTS}
MORSE = {
    "A": ".-", "B": "-...", "C": "-.-.", "D": "-..", "E": ".", "F": "..-.",
    "G": "--.", "H": "....", "I": "..", "J": ".---", "K": "-.-", "L": ".-..",
    "M": "--", "N": "-.", "O": "---", "P": ".--.", "Q": "--.-", "R": ".-.",
    "S": "...", "T": "-", "U": "..-", "V": "...-", "W": ".--", "X": "-..-",
    "Y": "-.--", "Z": "--..", "0": "-----", "1": ".----", "2": "..---",
    "3": "...--", "4": "....-", "5": ".....", "6": "-....", "7": "--...",
    "8": "---..", "9": "----.",
}
DIT = 0.1

def verschluesseln(text):
    # Jeden Buchstaben nachschlagen, mit Leerzeichen zusammenkleben
    pass

def entschluesseln(code):
    # Rückwärts-Wörterbuch bauen, dann jeden Teil des Codes nachschlagen
    pass

def funken(code):
    # Punkt kurz an, Strich lang an, dazwischen aus
    pass

geheim = verschluesseln("{{NAME}}")
print(geheim)
print(entschluesseln(geheim))
funken(geheim)
`,
    hints: [
      `<b>verschluesseln:</b> Sammle die Codes in einer Liste <code>zeichen = []</code>.
        In <code>for buchstabe in text:</code> prüfst du <code>if buchstabe == " ":</code> (dann <code>"/"</code> anhängen) und
        <code>elif buchstabe in MORSE:</code> (dann <code>MORSE[buchstabe]</code> anhängen).
        Am Ende <code>return " ".join(zeichen)</code>.`,
      `<b>entschluesseln, Rückwärts-Wörterbuch:</b><br><code>zurueck = {}</code><br><code>for buchstabe in MORSE:</code><br>
        <code>&nbsp;&nbsp;&nbsp;&nbsp;zurueck[MORSE[buchstabe]] = buchstabe</code><br>
        Jetzt ist <code>zurueck["..."]</code> gleich <code>"S"</code>.`,
      `<b>entschluesseln, Übersetzen:</b> <code>text = ""</code>, dann <code>for teil in code.split(" "):</code>.
        Ist <code>teil == "/"</code>, kommt ein Leerzeichen dazu: <code>text = text + " "</code>.
        Sonst <code>text = text + zurueck[teil]</code>. Am Ende <code>return text</code>.`,
      `<b>funken:</b> <code>for zeichen in code:</code>, dann <code>if zeichen == ".":</code> mit
        <code>fill(255)</code>, <code>sleep(DIT)</code>, <code>clear()</code>, <code>sleep(DIT)</code>.
        Beim Strich genauso, nur <code>sleep(3 * DIT)</code>. Bei <code>" "</code> oder <code>"/"</code> nur <code>sleep(2 * DIT)</code>.`,
    ],
    solution: `${IMPORTS}
MORSE = {
    "A": ".-", "B": "-...", "C": "-.-.", "D": "-..", "E": ".", "F": "..-.",
    "G": "--.", "H": "....", "I": "..", "J": ".---", "K": "-.-", "L": ".-..",
    "M": "--", "N": "-.", "O": "---", "P": ".--.", "Q": "--.-", "R": ".-.",
    "S": "...", "T": "-", "U": "..-", "V": "...-", "W": ".--", "X": "-..-",
    "Y": "-.--", "Z": "--..", "0": "-----", "1": ".----", "2": "..---",
    "3": "...--", "4": "....-", "5": ".....", "6": "-....", "7": "--...",
    "8": "---..", "9": "----.",
}
DIT = 0.1

def verschluesseln(text):
    zeichen = []
    for buchstabe in text:
        if buchstabe == " ":
            zeichen.append("/")
        elif buchstabe in MORSE:
            zeichen.append(MORSE[buchstabe])
    return " ".join(zeichen)

def entschluesseln(code):
    zurueck = {}
    for buchstabe in MORSE:
        zurueck[MORSE[buchstabe]] = buchstabe
    text = ""
    for teil in code.split(" "):
        if teil == "/":
            text = text + " "
        elif teil in zurueck:
            text = text + zurueck[teil]
    return text

def funken(code):
    for zeichen in code:
        if zeichen == ".":
            fill(255)
            sleep(DIT)
            clear()
            sleep(DIT)
        elif zeichen == "-":
            fill(255)
            sleep(3 * DIT)
            clear()
            sleep(DIT)
        else:
            sleep(2 * DIT)

geheim = verschluesseln("{{NAME}}")
print(geheim)
print(entschluesseln(geheim))
funken(geheim)`,
    check: (run) =>
      uses(run, /\bdef\b/) &&
      printsMorseRoundTrip(run.prints) &&
      countBrightnessFlips(run.history) >= 6,
  },
  {
    id: 'netz',
    chapter: 5,
    icon: 'i-mingcute-trophy-line',
    title: 'Finale: Das lebende Neuronennetz',
    info: `<p>Das Endspiel! Du baust ein <b>Netz aus 110 Neuronen</b>, in dem echte Erregungswellen laufen, wie in einem Gehirn.
      Jedes Neuron hat einen <b>Zustand</b>, eine Zahl:</p>
      <ul><li><b>0</b>: ruhig, bereit zum Feuern</li>
      <li><b>1</b>: feuert gerade</li>
      <li><b>2, 3, 4</b>: erholt sich (Fachwort: <b>Refraktärzeit</b>). In dieser Zeit kann es nicht feuern.</li></ul>
      <p>Die Regeln für die nächste Runde: Ein feuerndes oder sich erholendes Neuron geht eine Stufe weiter, nach der
      letzten Stufe ist es wieder ruhig. Ein ruhiges Neuron <b>feuert</b>, wenn mindestens ein <b>Nachbar</b> gerade feuert.</p>
      <p>Neu: <b>Listen in Listen</b>. <code>nachbarn[5]</code> ist selbst eine Liste, die Nachbarn von LED 5.
      Und <code>random.random()</code> ist eine Zufallskommazahl zwischen 0 und 1.</p>
      <p><b>Wichtig:</b> Rechne die neue Runde in einer <b>neuen Liste</b> aus. Würdest du <code>zustand</code> direkt ändern,
      würden manche Neuronen schon auf Nachbarn aus der nächsten Runde reagieren, und die Welle wäre sofort überall.</p>`,
    math: `So ein Netz aus Zellen mit einfachen Regeln heißt <b>zellulärer Automat</b>. Für die Nachbarn rechnest du
      110 · 110 = <b>12 100</b> Abstände mit Pythagoras aus, aber nur einmal am Anfang. Die Erholungszeit ist lebenswichtig:
      Ohne sie können Wellen im Kreis laufen und hören nie mehr auf. Im Herzen heißt so etwas <b>Kammerflimmern</b>.`,
    example: `${IMPORTS}import random
import math

# Listen in Listen
nachbarn = [[1, 2], [0], [0]]
print("Nachbarn von 0:", nachbarn[0])
for andere in nachbarn[0]:
    print(andere, "ist ein Nachbar von 0")

# Welche LEDs liegen näher als 30 an LED 60?
x1, y1 = pos(60)
for nr in range(LEDS):
    x2, y2 = pos(nr)
    if math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2) < 30:
        led(nr, 60)
led(60)
print("Zufallskommazahl:", random.random())`,
    challenge: `Erwecke das Gehirn zum Leben! Die Hauptschleife unten ist fertig: Der Taster (oder ab und zu der Zufall)
      lässt ein ruhiges Neuron feuern. Du baust das Netz in drei Teilen:
      <ol><li><b>Verdrahten:</b> Bau die Liste <code>nachbarn</code>. Für jede LED kommt eine Liste aller <b>anderen</b> LEDs hinein,
        die näher als <code>REICHWEITE</code> liegen. Gib danach aus, wie viele Nachbarn eine LED <b>im Schnitt</b> hat
        (es sind etwas mehr als 5).</li>
      <li><b>Die Regeln:</b> Ergänze <code>schritt()</code>, sodass jede LED nach den Regeln oben ihren neuen Zustand <code>z</code> bekommt.</li>
      <li><b>Anzeigen:</b> Schreib <code>zeigen()</code>: Jede LED leuchtet so hell, wie die Liste <code>HELL</code> für ihren Zustand sagt.
        Dann ziehen die Wellen einen Schweif hinter sich her.</li></ol>
      Drück <b>${icon('i-mingcute-play-line')} Start</b> und dann den Taster: Von jedem Reiz läuft eine Welle über das ganze Gehirn.`,
    goal: 'Wellen sollen sich von einzelnen Neuronen aus über das Gehirn ausbreiten, mit dunklem Schweif, und danach wieder abklingen.',
    bonus: `<b>Experimente:</b> Was passiert mit <code>ERHOLUNG = 2</code> und vielen Reizen (<code>random.random() &lt; 0.2</code>)?
      Laufen Wellen im Kreis? Profi: Ein Neuron soll erst feuern, wenn mindestens <b>zwei</b> Nachbarn feuern,
      und ein Tasterdruck reizt dafür ein Neuron <b>mitsamt</b> seinen Nachbarn. Und wenn du magst: Zähl, wie viele Neuronen
      pro Runde feuern, und gib die größte Welle aus.`,
    selftest: { presses: true },
    starter: `${IMPORTS}import random
import math

REICHWEITE = 30              # so weit reicht ein Neuron
ERHOLUNG = 4                 # letzte Stufe der Erholung
HELL = [0, 255, 70, 25, 8]   # Helligkeit für Zustand 0, 1, 2, 3, 4

# Teil 1: Für jede LED die Liste ihrer Nachbarn bauen
nachbarn = []


# Wie viele Nachbarn hat eine LED im Schnitt?


zustand = [0] * LEDS

# Teil 2: Eine Runde nach den Regeln berechnen
def schritt():
    neu = []
    for nr in range(LEDS):
        z = zustand[nr]
        # z für die nächste Runde ausrechnen:

        neu.append(z)
    return neu

# Teil 3: Jede LED so hell wie ihr Zustand
def zeigen():
    pass

# Hauptschleife: Der Taster oder der Zufall reizt ein ruhiges Neuron
impulse = 0
while True:
    if button() or random.random() < 0.02:
        nr = random.randint(0, LEDS - 1)
        if zustand[nr] == 0:
            zustand[nr] = 1
            impulse = impulse + 1
            print("Impuls", impulse, "bei Neuron", nr)
    zustand = schritt()
    zeigen()
    sleep(0.08)
`,
    hints: [
      `<b>Teil 1:</b> Zwei Schleifen ineinander. Außen <code>for nr in range(LEDS):</code> mit <code>x1, y1 = pos(nr)</code> und
        <code>liste = []</code>. Innen <code>for andere in range(LEDS):</code> mit <code>x2, y2 = pos(andere)</code> und dem Abstand
        wie im Level Pythagoras. Ist <code>andere != nr and abstand &lt; REICHWEITE</code>, kommt <code>andere</code> in die
        <code>liste</code>. Nach der inneren Schleife: <code>nachbarn.append(liste)</code>.`,
      `<b>Durchschnitt:</b> Zähl mit <code>for liste in nachbarn:</code> alle <code>len(liste)</code> zusammen und teile durch <code>LEDS</code>.`,
      `<b>Teil 2, feuernd oder erholend:</b><br><code>if z &gt; 0:</code><br><code>&nbsp;&nbsp;&nbsp;&nbsp;z = z + 1</code><br>
        <code>&nbsp;&nbsp;&nbsp;&nbsp;if z &gt; ERHOLUNG:</code><br><code>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;z = 0</code>`,
      `<b>Teil 2, ruhig:</b> <code>else:</code>, darin <code>for andere in nachbarn[nr]:</code> und
        <code>if zustand[andere] == 1:</code> dann <code>z = 1</code>. Achtung: Hier liest du <code>zustand</code> und schreibst nur <code>z</code>!
        <b>Teil 3:</b> <code>for nr in range(LEDS):</code> und <code>led(nr, HELL[zustand[nr]])</code>.`,
    ],
    solution: `${IMPORTS}import random
import math

REICHWEITE = 30              # so weit reicht ein Neuron
ERHOLUNG = 4                 # letzte Stufe der Erholung
HELL = [0, 255, 70, 25, 8]   # Helligkeit für Zustand 0, 1, 2, 3, 4

# Teil 1: Für jede LED die Liste ihrer Nachbarn bauen
nachbarn = []
for nr in range(LEDS):
    x1, y1 = pos(nr)
    liste = []
    for andere in range(LEDS):
        x2, y2 = pos(andere)
        abstand = math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2)
        if andere != nr and abstand < REICHWEITE:
            liste.append(andere)
    nachbarn.append(liste)

# Wie viele Nachbarn hat eine LED im Schnitt?
summe = 0
for liste in nachbarn:
    summe = summe + len(liste)
print("Nachbarn im Schnitt:", summe / LEDS)

zustand = [0] * LEDS

# Teil 2: Eine Runde nach den Regeln berechnen
def schritt():
    neu = []
    for nr in range(LEDS):
        z = zustand[nr]
        if z > 0:
            z = z + 1
            if z > ERHOLUNG:
                z = 0
        else:
            for andere in nachbarn[nr]:
                if zustand[andere] == 1:
                    z = 1
        neu.append(z)
    return neu

# Teil 3: Jede LED so hell wie ihr Zustand
def zeigen():
    for nr in range(LEDS):
        led(nr, HELL[zustand[nr]])

# Hauptschleife: Der Taster oder der Zufall reizt ein ruhiges Neuron
impulse = 0
while True:
    if button() or random.random() < 0.02:
        nr = random.randint(0, LEDS - 1)
        if zustand[nr] == 0:
            zustand[nr] = 1
            impulse = impulse + 1
            print("Impuls", impulse, "bei Neuron", nr)
    zustand = schritt()
    zeigen()
    sleep(0.08)`,
    check: (run) =>
      uses(run, /\bdef\b/) &&
      hasSpreadingWave(run.history) &&
      hasDimLeds(run.history) &&
      countBlinkingLeds(run.history, 2) >= 20 &&
      run.history.every((snapshot) => countBright(snapshot) < 100),
  },
  {
    id: 'labor',
    chapter: 6,
    icon: 'i-mingcute-flask-line',
    title: 'Freies Labor',
    free: true,
    info: `<p>Hier gibt es keine Aufgabe. Bau, was du willst! Alles, was du gelernt hast, steht im
      <b>Spickzettel</b> unten. Dein Code wird automatisch gespeichert.</p>
      <p>Ideen: ein Würfel auf dem Gehirn, ein Lauflicht, das per Taster die Richtung wechselt,
      ein Feuerwerk, ein Spiel für zwei, ein Regen aus Neuronen …</p>`,
    example: `${IMPORTS}import random

while True:
    start = random.choice(PATH)
    x0, y0 = pos(start)
    for r in range(0, 200, 8):
        for nr in range(LEDS):
            x, y = pos(nr)
            d = ((x - x0) ** 2 + (y - y0) ** 2) ** 0.5
            if abs(d - r) < 15:
                led(nr, 255 - r)
            else:
                led(nr, get(nr) * 0.7)
        sleep(0.03)`,
    starter: `${IMPORTS}import random

# Dein eigenes Programm:
`,
  },
];
