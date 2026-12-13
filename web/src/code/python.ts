import { AREAS, FONT5X7, LED_AREA, LED_XY } from '../shared/ledMap';
import type { BoardPoint, BrainArea, Glyph } from '../shared/ledMap';
import { extendTimeModule, schwammModule } from './schwammModule';

/** Pending `sleep()` or `scroll()` of a run that `stop()` must cancel. */
export interface PendingTimer {
  timeoutId?: number;
  readonly reject: (reason: unknown) => void;
}

/**
 * State shared between the page and the Python module of one run. A run gets its own host;
 * after stop it is `dead`, so a run that wakes up from `sleep()` can no longer touch the frame.
 */
export interface SchwammHost {
  readonly ledPositions: readonly BoardPoint[];
  readonly areas: readonly BrainArea[];
  readonly ledAreas: readonly number[];
  readonly path: readonly number[];
  readonly font: readonly Glyph[];
  readonly frame: Uint8Array;
  /** Button presses not yet consumed by `button()`. */
  pending: number;
  /** All button presses of the run. */
  presses: number;
  readonly runStart: number;
  dead: boolean;
  readonly timers: Set<PendingTimer>;
  /** Called whenever the frame should be captured, at every pause of the program. */
  readonly snapshot: () => void;
}

/** Error of a Python program, explained for kids. */
export interface PythonError {
  /** 1-based line number, 0 if unknown. */
  readonly line: number;
  /** Friendly German explanation. */
  readonly text: string;
  /** Original message of the Python runtime. */
  readonly raw: string;
}

/** Outcome of a program run. */
export type RunResult =
  | { readonly status: 'ok' }
  | { readonly status: 'stopped' }
  | { readonly status: 'error'; readonly error: PythonError };

/** Frame and callbacks of a program run. */
export interface RunOptions {
  /** Frame the program draws into; cleared at the start. */
  readonly frame: Uint8Array;
  /** Receives everything the program prints. */
  readonly onOutput?: (text: string) => void;
  /** Called at every `sleep()` and every pause of the program. */
  readonly onSnapshot?: () => void;
}

interface ActiveRun {
  readonly host: SchwammHost;
  stopRequested: boolean;
  promise: Promise<RunResult>;
}

/** Thrown into a run to end it after `stop()`. */
class StopSignal extends Error {
  constructor() {
    super('schwamm-stop');
    this.name = 'StopSignal';
  }
}

const YIELD_LIMIT_MS = 100;
const IMPORT_SCHWAMM = 'from schwamm import *';
const IMPORT_HINTS: Readonly<Record<string, string>> = {
  led: IMPORT_SCHWAMM,
  get: IMPORT_SCHWAMM,
  fill: IMPORT_SCHWAMM,
  clear: IMPORT_SCHWAMM,
  pos: IMPORT_SCHWAMM,
  nearest: IMPORT_SCHWAMM,
  area: IMPORT_SCHWAMM,
  button: IMPORT_SCHWAMM,
  LEDS: IMPORT_SCHWAMM,
  AREAS: IMPORT_SCHWAMM,
  PATH: IMPORT_SCHWAMM,
  text: IMPORT_SCHWAMM,
  scroll: IMPORT_SCHWAMM,
  textwidth: IMPORT_SCHWAMM,
  sleep: 'from time import sleep',
  ticks_ms: 'from time import ticks_ms',
  random: 'import random',
  math: 'import math',
};

function squaredDistance(first: BoardPoint, second: BoardPoint): number {
  return (first[0] - second[0]) ** 2 + (first[1] - second[1]) ** 2;
}

function buildPath(): readonly number[] {
  const remaining = new Set<number>(LED_XY.map((_point, index) => index));
  let current = LED_XY.reduce(
    (leftmost, point, index) => (point[0] < (LED_XY[leftmost]?.[0] ?? Infinity) ? index : leftmost),
    0,
  );
  const path: number[] = [current];
  remaining.delete(current);
  while (remaining.size > 0) {
    const currentPoint = LED_XY[current] ?? [0, 0];
    let closest = -1;
    let closestDistance = Infinity;
    for (const candidate of remaining) {
      const distance = squaredDistance(LED_XY[candidate] ?? [0, 0], currentPoint);
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = candidate;
      }
    }
    path.push(closest);
    remaining.delete(closest);
    current = closest;
  }
  return path;
}

/** Path through all LEDs where neighbors in the list are neighbors on the board. */
export const PATH: readonly number[] = buildPath();

let runtimeLoading: Promise<unknown> | null = null;
let modulesInstalled = false;
let activeRun: ActiveRun | null = null;

async function loadRuntime(): Promise<void> {
  runtimeLoading ??= import('./skulptRuntime');
  await runtimeLoading;
}

function builtinFiles(): Record<string, string> {
  const files = Sk.builtinFiles?.files;
  if (files === undefined) throw new Error('Skulpt standard library is not loaded');
  return files;
}

function installModules(): void {
  if (modulesInstalled) return;
  modulesInstalled = true;
  const files = builtinFiles();
  files['src/lib/schwamm.js'] = `var $builtinmodule = ${schwammModule.toString()}`;
  files['src/lib/time.js'] =
    `var $builtinmodule = function (name) { var mod = (function () {\n${files['src/lib/time.js'] ?? ''}` +
    `\n; return $builtinmodule; })()(name); return (${extendTimeModule.toString()})(mod); };`;
}

function readModule(fileName: string): string {
  const source = Sk.builtinFiles?.files[fileName];
  if (source === undefined) {
    const moduleName = fileName.replaceAll(/^src\/lib\/|\.js$|\.py$/g, '');
    throw new Sk.builtin.ImportError(`Das Modul '${moduleName}' gibt es hier nicht`);
  }
  return source;
}

function isPyException(value: unknown): value is PyException {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<PyException>).tp$name === 'string'
  );
}

function indentOf(line: string): number {
  return /^\s*/.exec(line)?.[0].length ?? 0;
}

function bracketBalance(line: string): number {
  return (line.match(/[([{]/g) ?? []).length - (line.match(/[)\]}]/g) ?? []).length;
}

function withoutComment(line: string): string {
  return line.replace(/#.*$/, '');
}

function explainSyntaxError(message: string, lines: readonly string[], line: number): string {
  const source = withoutComment(lines[line - 1] ?? '');
  const trimmed = source.trim();
  let previous = line - 2;
  while (previous >= 0 && withoutComment(lines[previous] ?? '').trim() === '') {
    previous -= 1;
  }
  const previousSource = previous >= 0 ? withoutComment(lines[previous] ?? '') : '';
  const previousEndsBlock = previousSource.trim().endsWith(':');
  if (message.includes('EOF in multi-line')) {
    return 'Hier fehlt irgendwo eine schließende Klammer ) ] oder }. Zähl mal nach: Jede Klammer, die aufgeht, muss auch zugehen.';
  }
  if (/^(if|elif|else|for|while|def)\b/.test(trimmed) && !trimmed.endsWith(':')) {
    return `Am Ende der Zeile fehlt der Doppelpunkt „:“. Nach „${trimmed.split(/\W/)[0] ?? ''}“ kommt immer ein Doppelpunkt.`;
  }
  if (previousEndsBlock && indentOf(source) <= indentOf(previousSource)) {
    return 'Nach einer Zeile mit Doppelpunkt muss die nächste Zeile eingerückt sein (Tab-Taste).';
  }
  if (previous >= 0 && !previousEndsBlock && indentOf(source) > indentOf(previousSource)) {
    return 'Diese Zeile ist zu weit eingerückt. Zeilen, die zusammengehören, müssen genau gleich weit eingerückt sein.';
  }
  const doubleQuotes = (source.match(/"/g) ?? []).length;
  const singleQuotes = (source.match(/'/g) ?? []).length;
  if (doubleQuotes % 2 !== 0 || singleQuotes % 2 !== 0) {
    return 'Hier fehlt ein Anführungszeichen. Text steht immer zwischen zwei Anführungszeichen: "so".';
  }
  if (bracketBalance(source) !== 0 || (previous >= 0 && bracketBalance(previousSource) > 0)) {
    return 'Die Klammern passen nicht zusammen. Jede Klammer, die aufgeht, muss auch wieder zugehen.';
  }
  if (/(^|[^=!<>])=([^=]|$)/.test(trimmed) && /^(if|elif|while)\b/.test(trimmed)) {
    return 'Zum Vergleichen brauchst du zwei Gleichheitszeichen: „==“. Ein „=“ legt etwas in eine Variable.';
  }
  return 'Diese Zeile versteht Python nicht. Schau genau nach Tippfehlern, Klammern, Doppelpunkten und Einrückung.';
}

function explainTypeError(message: string): string {
  // Skulpt and MicroPython word these differently, both are handled.
  if (
    /concatenate|unsupported operand.*str|must be str|unsupported types for .*'str'|can't convert .* to str implicitly/.test(
      message,
    )
  ) {
    return 'Text und Zahlen kann man nicht mit + zusammenkleben. Tipp: print("Punkte:", punkte) mit Komma, oder str(punkte).';
  }
  if (/takes|argument/.test(message)) {
    return `Da stimmt die Anzahl der Werte in den Klammern nicht. ${message}`;
  }
  if (message.includes('not callable') || message.includes("isn't callable")) {
    return `Das ist kein Befehl, den man mit () aufrufen kann. ${message}`;
  }
  if (message.includes('not iterable') || message.includes("isn't iterable")) {
    return 'Mit for kann man nur durch Listen oder range(...) gehen, nicht durch eine einzelne Zahl. Tipp: for i in range(zahl):';
  }
  return message;
}

function explainError(
  type: string,
  message: string,
  lines: readonly string[],
  line: number,
): string {
  switch (type) {
    case 'NameError': {
      const name = /name '(\w+)'/.exec(message)?.[1] ?? '?';
      const hint = IMPORT_HINTS[name];
      return hint === undefined
        ? `Den Namen „${name}“ kenne ich nicht. Tippfehler? Oder hast du die Variable noch nicht mit „${name} = …“ angelegt?`
        : `„${name}“ kennt Python noch nicht. Fehlt oben die Zeile „${hint}“?`;
    }
    case 'SyntaxError':
    case 'IndentationError':
    case 'TokenError':
      return explainSyntaxError(message, lines, line);
    case 'TypeError':
      return explainTypeError(message);
    case 'IndexError':
      return 'Die Liste ist nicht so lang. Denk dran: Der erste Eintrag ist [0], der letzte ist [len(liste) - 1].';
    case 'ZeroDivisionError':
      return 'Durch 0 teilen geht nicht, auch nicht für Computer!';
    case 'ImportError':
      return `Das Modul „${(/named (\S+)/.exec(message)?.[1] ?? '?').replaceAll(/['"]/g, '')}“ gibt es hier nicht. Es gibt schwamm, time, random und math.`;
    default:
      return message;
  }
}

function describeError(error: unknown, code: string): PythonError {
  if (!isPyException(error)) {
    const raw = String(error);
    return { line: 0, text: raw, raw };
  }
  const raw = error.toString();
  const message = raw.replace(/^\w+: /, '').replace(/ on line \d+$/, '');
  const line = error.traceback?.[0]?.lineno ?? Number(/on line (\d+)/.exec(raw)?.[1] ?? 0);
  const text = explainError(error.tp$name, message, code.split('\n'), line);
  return { line, text, raw };
}

/**
 * Explains an error that a program reported while running on the badge (MicroPython).
 * @param type Python exception type, for example `NameError`.
 * @param message Message of the exception.
 * @param code The program that ran on the badge.
 * @param line 1-based line number, 0 if unknown.
 */
export function explainBadgeError(
  type: string,
  message: string,
  code: string,
  line: number,
): PythonError {
  const raw = message === '' ? type : `${type}: ${message}`;
  return { line, text: explainError(type, message, code.split('\n'), line), raw };
}

/** Starts loading the Python runtime in the background, so the first run starts quickly. */
export function preloadRuntime(): Promise<void> {
  return loadRuntime();
}

/** Stops the running program, if any, and resolves once it has ended. */
export async function stop(): Promise<void> {
  const current = activeRun;
  if (current === null) return;
  current.stopRequested = true;
  current.host.dead = true;
  current.host.timers.forEach((timer) => {
    window.clearTimeout(timer.timeoutId);
    timer.reject(new StopSignal());
  });
  current.host.timers.clear();
  await current.promise;
}

/**
 * Runs a Python program. Any previous run is stopped first.
 * @returns How the run ended. Python errors are part of the result and do not reject.
 * @throws {Error} If the Python runtime cannot be loaded.
 */
export async function run(code: string, options: RunOptions): Promise<RunResult> {
  await stop();
  await loadRuntime();
  installModules();
  const { frame } = options;
  const onOutput = options.onOutput ?? ((): void => undefined);
  const onSnapshot = options.onSnapshot ?? ((): void => undefined);
  frame.fill(0);
  const host: SchwammHost = {
    ledPositions: LED_XY,
    areas: AREAS,
    ledAreas: LED_AREA,
    path: PATH,
    font: FONT5X7,
    frame,
    pending: 0,
    presses: 0,
    runStart: performance.now(),
    dead: false,
    timers: new Set<PendingTimer>(),
    snapshot: onSnapshot,
  };
  const current: ActiveRun = {
    host,
    stopRequested: false,
    promise: Promise.resolve({ status: 'ok' }),
  };
  activeRun = current;
  Sk.schwammHost = host;
  Sk.configure({
    output: (text) => {
      if (!host.dead) {
        onOutput(text);
      }
    },
    read: readModule,
    __future__: Sk.python3,
    yieldLimit: YIELD_LIMIT_MS,
    killableWhile: true,
    killableFor: true,
  });
  current.promise = Sk.misceval
    .asyncToPromise(() => Sk.importMainWithBody('<stdin>', false, code, true), {
      '*': () => {
        if (current.stopRequested || host.dead) throw new StopSignal();
        onSnapshot();
      },
    })
    .then(
      () => ({ status: 'ok' }),
      (error: unknown) =>
        current.stopRequested || error instanceof StopSignal
          ? { status: 'stopped' }
          : { status: 'error', error: describeError(error, code) },
    );
  const result = await current.promise;
  if (result.status !== 'stopped') {
    onSnapshot();
  }
  host.dead = true;
  if (activeRun === current) {
    activeRun = null;
  }
  return result;
}

/** Forwards a button press (badge or screen) to the running program. */
export function press(): void {
  if (activeRun === null) return;
  activeRun.host.pending += 1;
  activeRun.host.presses += 1;
}

export function isRunning(): boolean {
  return activeRun !== null;
}
