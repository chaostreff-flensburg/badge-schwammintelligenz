/*
 * Both functions are handed to Skulpt as source text via Function.prototype.toString, so they
 * must be self-contained: no imports, no module level constants, only the global `Sk`.
 */
import type { PendingTimer } from './python';

/**
 * Builds the members of the Python module `schwamm` for the current run in `Sk.schwammHost`.
 * @throws {Error} If no run host is set.
 */
export function schwammModule(): Record<string, PyObject> {
  const host = Sk.schwammHost;
  if (host === undefined) throw new Error('schwamm module loaded without a run host');
  const builtins = Sk.builtin;
  const ledCount = host.ledPositions.length;
  const canvasWidth = 48;
  const canvasHeight = 40;
  const pythonModule: Record<string, PyObject> = {};
  const typeNames: Readonly<Record<string, string>> = {
    str: 'einen Text',
    NoneType: 'nichts (None)',
    bool: 'True/False',
    dict: 'ein Wörterbuch',
  };

  // Must stay inside: this function is stringified for Skulpt, outer helpers would be missing.
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  const textWidth = (text: string, size: number): number =>
    text.length > 0 ? text.length * 6 * size - size : 0;

  const assertAlive = (): void => {
    if (host.dead) throw new Error('schwamm-stop');
  };

  const toNumber = (value: unknown, what: string): number => {
    if (value instanceof builtins.list || value instanceof builtins.tuple) {
      throw new builtins.TypeError(
        `${what} muss eine einzelne Zahl sein, keine Liste. Tipp: for nr in liste: led(nr)`,
      );
    }
    if (!builtins.checkNumber(value)) {
      const typeName = Sk.abstr.typeName(value);
      throw new builtins.TypeError(
        `${what} muss eine Zahl sein, du hast ${typeNames[typeName] ?? typeName} angegeben`,
      );
    }
    return Number(builtins.asnum$(value));
  };

  const toLedNumber = (value: unknown): number => {
    const number = toNumber(value, 'Die LED-Nummer');
    if (number !== Math.floor(number)) {
      throw new builtins.ValueError(
        `Die LED-Nummer muss eine ganze Zahl sein, du hast ${number} angegeben`,
      );
    }
    if (number < 0 || number >= ledCount) {
      throw new builtins.ValueError(
        `Die LED-Nummer muss zwischen 0 und ${ledCount - 1} liegen, du hast ${number} angegeben`,
      );
    }
    return number;
  };

  const toBrightness = (value: unknown): number => {
    if (value === undefined) return 255;
    return Math.max(0, Math.min(255, Math.round(toNumber(value, 'Die Helligkeit'))));
  };

  const toIntList = (values: readonly number[]): PyObject =>
    new builtins.list(values.map((value) => new builtins.int_(value)));

  const define = (
    name: string,
    minimum: number,
    maximum: number,
    implementation: (...args: unknown[]) => PyObject | undefined,
  ): PyObject =>
    new builtins.func((...args: unknown[]) => {
      builtins.pyCheckArgsLen(name, args.length, minimum, maximum);
      assertAlive();
      return implementation(...args) ?? builtins.none.none$;
    });

  const toBadgeText = (value: unknown): string =>
    new builtins.str(value).v
      .toUpperCase()
      .replaceAll('Ä', 'A')
      .replaceAll('Ö', 'O')
      .replaceAll('Ü', 'U')
      .replaceAll(/[^\x20-\x5A]/g, '?');

  const toTextSize = (value: unknown): number =>
    value === undefined
      ? 3
      : Math.max(1, Math.min(5, Math.round(toNumber(value, 'Die Schriftgröße'))));

  const toCoordinate = (value: unknown, fallback: number, what: string): number =>
    value === undefined ? fallback : Math.round(toNumber(value, what));

  const sampleCanvas = (canvas: Uint8Array, radius: number): void => {
    host.ledPositions.forEach(([ledX, ledY]: readonly [number, number], ledIndex) => {
      const centerX = (ledX * canvasWidth) >> 8;
      const centerY = (ledY * canvasHeight) >> 8;
      let maximum = 0;
      for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          const x = centerX + offsetX;
          const y = centerY + offsetY;
          if (x >= 0 && y >= 0 && x < canvasWidth && y < canvasHeight) {
            maximum = Math.max(maximum, canvas[y * canvasWidth + x] ?? 0);
          }
        }
      }
      host.frame[ledIndex] = maximum;
    });
  };

  const drawText = (
    text: string,
    left: number,
    top: number,
    size: number,
    brightness: number,
  ): void => {
    const canvas: Uint8Array = new Uint8Array(canvasWidth * canvasHeight);
    const advance = 6 * size;
    for (let characterIndex = 0; characterIndex < text.length; characterIndex += 1) {
      const glyphLeft = left + characterIndex * advance;
      const glyph: readonly number[] | undefined =
        host.font[(text.codePointAt(characterIndex) ?? 32) - 32];
      if (glyph === undefined || glyphLeft + 5 * size < 0 || glyphLeft >= canvasWidth) continue;
      glyph.forEach((column, columnIndex) => {
        for (let row = 0; row < 7; row += 1) {
          if ((column & (1 << row)) === 0) continue;
          for (let offsetX = 0; offsetX < size; offsetX += 1) {
            for (let offsetY = 0; offsetY < size; offsetY += 1) {
              const x = glyphLeft + columnIndex * size + offsetX;
              const y = top + row * size + offsetY;
              if (x >= 0 && y >= 0 && x < canvasWidth && y < canvasHeight) {
                canvas[y * canvasWidth + x] = brightness;
              }
            }
          }
        }
      });
    }
    sampleCanvas(canvas, size >= 3 ? 0 : 1);
  };

  pythonModule.LEDS = new builtins.int_(ledCount);
  pythonModule.AREAS = new builtins.list(
    host.areas.map((area: { readonly name: string }) => new builtins.str(area.name)),
  );
  pythonModule.PATH = toIntList(host.path);
  pythonModule.led = define('led', 1, 2, (number: unknown, brightness: unknown) => {
    host.frame[toLedNumber(number)] = toBrightness(brightness);
  });
  pythonModule.get = define(
    'get',
    1,
    1,
    (number: unknown) => new builtins.int_(host.frame[toLedNumber(number)] ?? 0),
  );
  pythonModule.fill = define('fill', 0, 1, (brightness: unknown) => {
    host.frame.fill(toBrightness(brightness));
  });
  pythonModule.clear = define('clear', 0, 0, () => {
    host.frame.fill(0);
  });
  pythonModule.pos = define('pos', 1, 1, (number: unknown) => {
    const [x, y]: readonly [number, number] = host.ledPositions[toLedNumber(number)] ?? [0, 0];
    return new builtins.tuple([new builtins.int_(x), new builtins.int_(y)]);
  });
  pythonModule.nearest = define('nearest', 2, 2, (xValue: unknown, yValue: unknown) => {
    const targetX = toNumber(xValue, 'x');
    const targetY = toNumber(yValue, 'y');
    let closest = 0;
    let closestDistance = Infinity;
    host.ledPositions.forEach(([x, y]: readonly [number, number], ledIndex) => {
      const distance = (x - targetX) ** 2 + (y - targetY) ** 2;
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = ledIndex;
      }
    });
    return new builtins.int_(closest);
  });
  pythonModule.area = define('area', 1, 1, (which: unknown) => {
    const names = host.areas.map((area: { readonly name: string }) => area.name);
    let areaIndex = -1;
    if (builtins.checkNumber(which)) {
      areaIndex = Number(builtins.asnum$(which));
    } else if (builtins.checkString(which)) {
      const wanted = String(Sk.ffi.remapToJs(which)).toLowerCase();
      areaIndex = names.findIndex((name) => name.toLowerCase() === wanted);
    }
    if (!(areaIndex >= 0 && areaIndex < names.length)) {
      throw new builtins.ValueError(
        `Das Areal ${Sk.misceval.objectRepr(which)} gibt es nicht. Es gibt: ${names.join(', ')}`,
      );
    }
    const leds: number[] = [];
    host.ledAreas.forEach((area, ledIndex) => {
      if (area === areaIndex) {
        leds.push(ledIndex);
      }
    });
    return toIntList(leds);
  });
  pythonModule.button = define('button', 0, 0, () => {
    const wasPressed = host.pending > 0;
    host.pending = 0;
    return wasPressed ? builtins.bool.true$ : builtins.bool.false$;
  });
  pythonModule.text = define(
    'text',
    1,
    5,
    (text: unknown, left: unknown, top: unknown, size: unknown, brightness: unknown) => {
      drawText(
        toBadgeText(text),
        toCoordinate(left, 0, 'x'),
        toCoordinate(top, 6, 'y'),
        toTextSize(size),
        toBrightness(brightness),
      );
    },
  );
  pythonModule.textwidth = define(
    'textwidth',
    1,
    2,
    (text: unknown, size: unknown) =>
      new builtins.int_(textWidth(toBadgeText(text), toTextSize(size))),
  );
  pythonModule.scroll = new builtins.func((...args: unknown[]) => {
    builtins.pyCheckArgsLen('scroll', args.length, 1, 4);
    assertAlive();
    const [text, speed, top, size]: readonly unknown[] = args;
    const badgeText = toBadgeText(text);
    const stepsPerFrame = speed === undefined ? 1 : toNumber(speed, 'Das Tempo');
    const textTop = toCoordinate(top, 6, 'y');
    const textSize = toTextSize(size);
    if (stepsPerFrame <= 0) {
      throw new builtins.ValueError(
        'Das Tempo muss größer als 0 sein, zum Beispiel scroll("HALLO", 2)',
      );
    }
    const width = textWidth(badgeText, textSize);
    let left = canvasWidth;
    return Sk.misceval.promiseToSuspension(
      new Promise<PyObject>(
        (resolve: (value: PyObject) => void, reject: (reason: unknown) => void) => {
          const timer: PendingTimer = { reject };
          host.timers.add(timer);
          const step = (): void => {
            if (host.dead) return;
            drawText(badgeText, left, textTop, textSize, 255);
            host.snapshot();
            left -= 1;
            if (left < -width) {
              host.timers.delete(timer);
              resolve(builtins.none.none$);
              return;
            }
            timer.timeoutId = window.setTimeout(step, 30 / stepsPerFrame);
          };
          step();
        },
      ),
    );
  });
  return pythonModule;
}

/**
 * Extends Skulpt's `time` module: `sleep` can be cancelled at once on stop, plus MicroPython's
 * `sleep_ms`, `ticks_ms` and `ticks_diff`.
 * @throws {Error} If no run host is set.
 */
export function extendTimeModule(timeModule: Record<string, PyObject>): Record<string, PyObject> {
  const host = Sk.schwammHost;
  if (host === undefined) throw new Error('time module loaded without a run host');
  const builtins = Sk.builtin;

  const wait = (milliseconds: number): PySuspension => {
    if (host.dead) throw new Error('schwamm-stop');
    return Sk.misceval.promiseToSuspension(
      new Promise<PyObject>(
        (resolve: (value: PyObject) => void, reject: (reason: unknown) => void) => {
          const timer: PendingTimer = { reject };
          timer.timeoutId = window.setTimeout(
            (): void => {
              host.timers.delete(timer);
              resolve(builtins.none.none$);
            },
            Math.max(0, milliseconds),
          );
          host.timers.add(timer);
        },
      ),
    );
  };

  const toDuration = (value: unknown, name: string): number => {
    if (!builtins.checkNumber(value)) {
      throw new builtins.TypeError(`${name}() braucht eine Zahl, zum Beispiel ${name}(0.5)`);
    }
    const duration = Number(builtins.asnum$(value));
    if (duration < 0) {
      throw new builtins.ValueError(
        `${name}() kann nicht rückwärts warten, die Zahl muss 0 oder größer sein`,
      );
    }
    return duration;
  };

  timeModule.sleep = new builtins.func((...args: unknown[]) => {
    builtins.pyCheckArgsLen('sleep', args.length, 1, 1);
    return wait(toDuration(args[0], 'sleep') * 1000);
  });
  timeModule.sleep_ms = new builtins.func((...args: unknown[]) => {
    builtins.pyCheckArgsLen('sleep_ms', args.length, 1, 1);
    return wait(toDuration(args[0], 'sleep_ms'));
  });
  timeModule.ticks_ms = new builtins.func(
    () => new builtins.int_(Math.floor(performance.now() - host.runStart)),
  );
  timeModule.ticks_diff = new builtins.func(
    (later: unknown, earlier: unknown) =>
      new builtins.int_(Number(builtins.asnum$(later)) - Number(builtins.asnum$(earlier))),
  );
  return timeModule;
}
