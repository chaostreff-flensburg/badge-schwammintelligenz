import { randomIndex } from '../shared/dom';
import type { Glyph } from '../shared/ledMap';
import { AREAS, FONT5X7, LED_AREA, LED_RC, LED_XY } from '../shared/ledMap';

/** Animation modes of the firmware. */
export type BadgeMode =
  | 'neurons'
  | 'pulse'
  | 'cortex'
  | 'radar'
  | 'text'
  | 'remote'
  | 'test'
  | 'code';

/** All modes in the order of the mode buttons. */
export const BADGE_MODES: readonly BadgeMode[] = [
  'neurons',
  'pulse',
  'cortex',
  'radar',
  'text',
  'remote',
  'test',
  'code',
];

/** Checks whether a string names a firmware mode. */
export function isBadgeMode(value: string): value is BadgeMode {
  return (BADGE_MODES as readonly string[]).includes(value);
}

/** Settings shared by badges, mirrors `struct State` of the firmware. */
export interface BadgeSettings {
  mode: BadgeMode;
  speed: number;
  brightness: number;
  text: string;
  textSize: number;
  textTop: number;
}

/** Simulated radar input, set with the sliders on the page. */
export interface RadarInput {
  readonly nodes: number;
  /** Nearness of the closest badge from 0 to 1. */
  readonly nearness: number;
}

/** Inputs and outputs of a {@link BadgeSimulation}. */
export interface SimulationOptions {
  /** Frame the simulation writes into, one brightness per LED. */
  readonly frame: Uint8Array;
  /** Current settings, read on every step. */
  readonly settings: Readonly<BadgeSettings>;
  /** Image of the paint mode. */
  readonly painted: Uint8Array;
  /** Reads the simulated radar input. */
  readonly readRadar: () => RadarInput;
  /** Shows a status text below the board. */
  readonly onHint: (hint: string) => void;
}

interface Wave {
  readonly start: number;
  readonly origin: number;
}

const LED_COUNT = LED_XY.length;
const CANVAS_WIDTH = 48;
const CANVAS_HEIGHT = 40;
const WAVE_DURATION_MS = 1800;
const MAX_WAVES = 4;
const PIN_COUNT = 11;
const TEST_STEPS: number = PIN_COUNT;
const TEST_GROUPS = 2 * PIN_COUNT;
const RADAR_CENTER: { readonly x: number; readonly y: number } = { x: 132, y: 118 };
const LED_ANGLES: readonly number[] = LED_XY.map(([x, y]) =>
  Math.atan2(y - RADAR_CENTER.y, x - RADAR_CENTER.x),
);
const LED_DISTANCES: readonly number[] = LED_XY.map(([x, y]) =>
  Math.hypot(x - RADAR_CENTER.x, y - RADAR_CENTER.y),
);
const FIRST_CHARACTER = 32;
const LAST_CHARACTER = 90;
const QUESTION_MARK = 63;

/**
 * Applies the same text cleanup as `setText()` in the firmware.
 * @returns Uppercase ASCII text the badge font can show, at most 63 characters.
 */
export function normalizeBadgeText(text: string): string {
  return text
    .toUpperCase()
    .replaceAll('Ä', 'A')
    .replaceAll('Ö', 'O')
    .replaceAll('Ü', 'U')
    .replaceAll(/ß/gi, 'SS')
    .replaceAll(/[^\x20-\x5A]/g, '?')
    .slice(0, 63);
}

/** Port of the firmware animations, used while no badge is connected. */
export class BadgeSimulation {
  private readonly options: SimulationOptions;
  private readonly canvas: Uint8Array = new Uint8Array(CANVAS_WIDTH * CANVAS_HEIGHT);
  private readonly epoch: number = performance.now();
  private readonly waves: Wave[] = [];
  private lastStepAt: number = performance.now();
  private nextPulseAt = 0;
  private lastTestStep = -1;
  private testStartedAt = 0;
  private cortexNextAt = 0;
  private cortexArea = -1;
  private cortexFlashAt = 0;

  /** Creates a simulation that writes into `options.frame`. */
  constructor(options: SimulationOptions) {
    this.options = options;
  }

  /** Advances all animations to the current time. */
  step(): void {
    const now = performance.now();
    const elapsed = now - this.lastStepAt;
    const time = now - this.epoch;
    this.lastStepAt = now;
    switch (this.options.settings.mode) {
      case 'neurons':
        this.renderNeurons(elapsed);
        break;
      case 'pulse':
        this.renderPulseMode(time);
        break;
      case 'cortex':
        this.renderCortex(elapsed);
        break;
      case 'radar':
        this.renderRadar(time, elapsed);
        break;
      case 'text':
        this.renderText(time);
        break;
      case 'remote':
        this.options.frame.set(this.options.painted);
        break;
      case 'test':
        this.renderTest();
        return;
      case 'code':
        // The program stored on the badge is unknown here; the live image shows the real frame.
        this.options.frame.fill(0);
        break;
    }
    this.lastTestStep = -1;
    this.renderWaves();
  }

  /** Starts a wave that spreads from the LED `origin`, like a pulse from the button. */
  triggerWave(origin: number): void {
    if (this.waves.length >= MAX_WAVES) {
      this.waves.shift();
    }
    this.waves.push({ start: performance.now(), origin });
  }

  /** Restarts the solder test from its first step. */
  restartTest(): void {
    this.lastTestStep = -1;
  }

  private fadeAll(decay: number): void {
    const { frame } = this.options;
    for (let index = 0; index < LED_COUNT; index += 1) {
      const value = frame[index] ?? 0;
      frame[index] = value > decay ? value - decay : 0;
    }
  }

  private brighten(index: number, value: number): void {
    const { frame } = this.options;
    frame[index] = Math.max(frame[index] ?? 0, value);
  }

  private setCanvasPixel(x: number, y: number, value: number): void {
    if (x < 0 || y < 0 || x >= CANVAS_WIDTH || y >= CANVAS_HEIGHT) return;
    const index = y * CANVAS_WIDTH + x;
    if (value > (this.canvas[index] ?? 0)) {
      this.canvas[index] = value;
    }
  }

  private sampleCanvas(radius: number): void {
    LED_XY.forEach(([ledX, ledY], ledIndex) => {
      const centerX = (ledX * CANVAS_WIDTH) >> 8;
      const centerY = (ledY * CANVAS_HEIGHT) >> 8;
      let maximum = 0;
      for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          const x = centerX + offsetX;
          const y = centerY + offsetY;
          if (x >= 0 && y >= 0 && x < CANVAS_WIDTH && y < CANVAS_HEIGHT) {
            maximum = Math.max(maximum, this.canvas[y * CANVAS_WIDTH + x] ?? 0);
          }
        }
      }
      this.options.frame[ledIndex] = maximum;
    });
  }

  private renderWaves(): void {
    const now = performance.now();
    for (let waveIndex = this.waves.length - 1; waveIndex >= 0; waveIndex -= 1) {
      const wave = this.waves[waveIndex];
      if (wave === undefined) continue;
      const age = now - wave.start;
      if (age > WAVE_DURATION_MS) {
        this.waves.splice(waveIndex, 1);
        continue;
      }
      const radius = age * 0.25;
      const fade = 1 - age / WAVE_DURATION_MS;
      const [originX, originY] = LED_XY[wave.origin] ?? [0, 0];
      LED_XY.forEach(([x, y], ledIndex) => {
        const distance = Math.hypot(x - originX, y - originY);
        const strength = 1 - Math.abs(distance - radius) / 30;
        if (strength > 0) {
          this.brighten(ledIndex, 255 * strength * fade);
        }
      });
    }
  }

  private renderNeurons(elapsed: number): void {
    const { frame, settings } = this.options;
    this.fadeAll(2 + (elapsed >> 2));
    const flashes = 1 + Math.floor(settings.speed / 25);
    for (let flash = 0; flash < flashes; flash += 1) {
      if (Math.random() * 100 < 20 + settings.speed / 2) {
        frame[randomIndex(LED_COUNT)] = 255;
      }
    }
  }

  private renderPulseMode(time: number): void {
    this.options.frame.fill(0);
    if (performance.now() >= this.nextPulseAt) {
      this.triggerWave(Math.floor(time / 100) % LED_COUNT);
      this.nextPulseAt = performance.now() + 2500 - this.options.settings.speed * 20;
    }
  }

  private renderText(time: number): void {
    const { settings } = this.options;
    this.canvas.fill(0);
    const scale = settings.textSize;
    const advance = 5 * scale + scale;
    const text = settings.text;
    if (text.length === 0) {
      this.sampleCanvas(0);
      return;
    }
    const total = text.length * advance + CANVAS_WIDTH;
    const offset = Math.floor((time * (10 + settings.speed)) / 400) % total;
    for (let characterIndex = 0; characterIndex < text.length; characterIndex += 1) {
      const glyphX = CANVAS_WIDTH + characterIndex * advance - offset;
      if (glyphX + 5 * scale < 0 || glyphX >= CANVAS_WIDTH) continue;
      let code = text.codePointAt(characterIndex) ?? QUESTION_MARK;
      if (code < FIRST_CHARACTER || code > LAST_CHARACTER) {
        code = QUESTION_MARK;
      }
      const glyph = FONT5X7[code - FIRST_CHARACTER];
      if (glyph !== undefined) {
        this.drawGlyph(glyph, glyphX, settings.textTop, scale);
      }
    }
    this.sampleCanvas(scale >= 3 ? 0 : 1);
  }

  private drawGlyph(glyph: Glyph, left: number, top: number, scale: number): void {
    glyph.forEach((column, columnIndex) => {
      for (let row = 0; row < 7; row += 1) {
        if ((column & (1 << row)) === 0) continue;
        for (let offsetX = 0; offsetX < scale; offsetX += 1) {
          for (let offsetY = 0; offsetY < scale; offsetY += 1) {
            this.setCanvasPixel(
              left + columnIndex * scale + offsetX,
              top + row * scale + offsetY,
              255,
            );
          }
        }
      }
    });
  }

  private renderTest(): void {
    const { frame, settings } = this.options;
    if (this.lastTestStep < 0) {
      this.testStartedAt = performance.now();
    }
    const stepMs = 150 - settings.speed;
    const step =
      Math.floor((performance.now() - this.testStartedAt) / stepMs) % (TEST_GROUPS * TEST_STEPS);
    const group = Math.floor(step / TEST_STEPS);
    const stepInGroup = step % TEST_STEPS;
    const byRow = group < PIN_COUNT;
    const pin = byRow ? group : group - PIN_COUNT;
    frame.fill(0);
    if (stepInGroup < TEST_STEPS - 1) {
      const members: number[] = [];
      LED_RC.forEach(([row, column]: readonly [number, number], ledIndex) => {
        if ((byRow ? row : column) === pin) {
          members.push(ledIndex);
        }
      });
      const sortKey = (ledIndex: number): number => {
        const [row, column]: readonly [number, number] = LED_RC[ledIndex] ?? [0, 0];
        return byRow ? column : row;
      };
      members.sort((first, second) => sortKey(first) - sortKey(second));
      members.slice(0, stepInGroup + 1).forEach((ledIndex) => {
        frame[ledIndex] = 255;
      });
    }
    if (step !== this.lastTestStep) {
      this.lastTestStep = step;
      const line: string = byRow ? 'Zeile' : 'Spalte';
      const progress = stepInGroup < TEST_STEPS - 1 ? `, ${stepInGroup + 1} von 10` : ' fertig';
      this.options.onHint(`Löt-Test: ${line} ${pin}${progress}`);
    }
  }

  private renderCortex(elapsed: number): void {
    const { settings } = this.options;
    this.fadeAll(1 + (elapsed >> 3));
    const now = performance.now();
    if (now >= this.cortexNextAt) {
      let next = randomIndex(AREAS.length);
      while (next === this.cortexArea && AREAS.length > 1) {
        next = randomIndex(AREAS.length);
      }
      this.cortexArea = next;
      this.cortexFlashAt = now;
      this.cortexNextAt = now + 2600 - settings.speed * 20;
      this.options.onHint(`Cortex: ${AREAS[this.cortexArea]?.name ?? ''}`);
    }
    const area = AREAS[this.cortexArea];
    if (area === undefined) return;
    const age = now - this.cortexFlashAt;
    if (age < 450) {
      LED_AREA.forEach((ledArea, ledIndex) => {
        if (ledArea === this.cortexArea && Math.random() < 0.5) {
          this.options.frame[ledIndex] = 255;
        }
      });
    }
    const radius = (age - 200) * 0.2;
    if (radius <= 0 || age >= 2000) return;
    const fade = 0.4 * (1 - age / 2000);
    LED_XY.forEach(([x, y], ledIndex) => {
      if (LED_AREA[ledIndex] === this.cortexArea) return;
      const distance = Math.hypot(x - area.x, y - area.y);
      const strength = 1 - Math.abs(distance - radius) / 25;
      if (strength > 0) {
        this.brighten(ledIndex, 255 * strength * fade);
      }
    });
  }

  private renderRadar(time: number, elapsed: number): void {
    const { nodes, nearness } = this.options.readRadar();
    this.fadeAll(3 + (elapsed >> 2));
    const sweep = ((time * (0.0012 + nearness * 0.0025)) % (2 * Math.PI)) - Math.PI;
    LED_ANGLES.forEach((angle, ledIndex) => {
      let difference = Math.abs(angle - sweep);
      if (difference > Math.PI) {
        difference = 2 * Math.PI - difference;
      }
      const strength = 1 - difference / 0.35;
      if (strength > 0) {
        this.brighten(ledIndex, 90 * strength);
      }
    });
    const period = 2200 - nearness * 1700;
    const amplitude = 0.35 + 0.65 * nearness;
    for (let node = 0; node < nodes; node += 1) {
      const age = (time + (node * period) / nodes) % period;
      const radius = age * 0.28;
      if (age > period * 0.8) continue;
      LED_DISTANCES.forEach((distance, ledIndex) => {
        const strength = 1 - Math.abs(distance - radius) / 22;
        if (strength > 0) {
          this.brighten(ledIndex, 255 * strength * amplitude * (1 - age / period));
        }
      });
    }
    this.options.onHint(
      nodes > 0
        ? `Suche: ${nodes} Badge(s), Nähe ${Math.round(nearness * 100)} %`
        : 'Suche: kein Badge in Reichweite',
    );
  }
}
