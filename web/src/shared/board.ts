import { BOARD_ASPECT, BOARD_HOLES, BOARD_OUTLINE, LED_XY } from './ledMap';

/** Canvas renderer of the board at true proportions, shared by both pages. */
export interface Board {
  /** 2D context of the board canvas, for drawing overlays after {@link Board.draw}. */
  readonly context: CanvasRenderingContext2D;
  /** Canvas pixels per millimeter of the real board. */
  readonly pixelsPerMillimeter: number;
  /**
   * Draws the board and all LEDs.
   * @param frame Brightness per LED, 0 to 255.
   * @param brightnessScale Global dimming factor from 0 to 1.
   */
  draw(frame: ArrayLike<number>, brightnessScale?: number): void;
  /** Returns the index of the LED under the pointer, or -1 if no LED is close enough. */
  ledAt(event: MouseEvent): number;
  /** Converts a normalized x coordinate (0 to 255) into canvas pixels. */
  toCanvasX(normalizedX: number): number;
  /** Converts a normalized y coordinate (0 to 255) into canvas pixels. */
  toCanvasY(normalizedY: number): number;
}

const PADDING = 10;
const BOARD_WIDTH_MM = 100;
const LIT_THRESHOLD = 0.02;
const FULL_CIRCLE = 2 * Math.PI;

/**
 * Prepares a canvas for drawing the board and sets its height from its width.
 * @param canvas The target canvas with its width already set.
 * @throws {Error} If the canvas has no 2D context.
 */
export function createBoard(canvas: HTMLCanvasElement): Board {
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('Canvas 2D context is not available');
  canvas.height = Math.round(canvas.width / BOARD_ASPECT);
  const toCanvasX = (normalizedX: number): number =>
    PADDING + (normalizedX / 255) * (canvas.width - 2 * PADDING);
  const toCanvasY = (normalizedY: number): number =>
    PADDING + (normalizedY / 255) * (canvas.height - 2 * PADDING);
  const pixelsPerMillimeter = canvas.width / BOARD_WIDTH_MM;

  const boardPath = new Path2D();
  for (const polyline of BOARD_OUTLINE) {
    boardPath.moveTo(toCanvasX(polyline[0] ?? 0), toCanvasY(polyline[1] ?? 0));
    for (let index = 2; index < polyline.length; index += 2) {
      boardPath.lineTo(toCanvasX(polyline[index] ?? 0), toCanvasY(polyline[index + 1] ?? 0));
    }
    boardPath.closePath();
  }

  const drawLed = (x: number, y: number, brightness: number): void => {
    const glowRadius = 3.5 * pixelsPerMillimeter;
    if (brightness > LIT_THRESHOLD) {
      const glow = context.createRadialGradient(x, y, 0, x, y, glowRadius);
      glow.addColorStop(0, `rgba(255,255,240,${brightness})`);
      glow.addColorStop(0.3, `rgba(255,250,200,${brightness * 0.6})`);
      glow.addColorStop(1, 'rgba(255,240,180,0)');
      context.fillStyle = glow;
      context.beginPath();
      context.arc(x, y, glowRadius, 0, FULL_CIRCLE);
      context.fill();
    }
    context.fillStyle = brightness > LIT_THRESHOLD ? '#fffdf0' : '#c9a200';
    context.fillRect(
      x - 0.35 * pixelsPerMillimeter,
      y - 0.2 * pixelsPerMillimeter,
      0.7 * pixelsPerMillimeter,
      0.4 * pixelsPerMillimeter,
    );
  };

  const draw = (frame: ArrayLike<number>, brightnessScale = 1): void => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#f0c010';
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- canvas fill, not Array#fill
    context.fill(boardPath);
    context.strokeStyle = '#8a6d00';
    context.lineWidth = 1.5;
    context.stroke(boardPath);
    context.fillStyle = '#1a1a14';
    for (const [x, y, radius] of BOARD_HOLES) {
      context.beginPath();
      context.arc(
        toCanvasX(x),
        toCanvasY(y),
        (radius / 255) * (canvas.width - 2 * PADDING),
        0,
        FULL_CIRCLE,
      );
      context.fill();
    }
    LED_XY.forEach(([x, y], index) => {
      const brightness = ((frame[index] ?? 0) / 255) * brightnessScale;
      drawLed(toCanvasX(x), toCanvasY(y), brightness);
    });
  };

  const ledAt = (event: MouseEvent): number => {
    const bounds = canvas.getBoundingClientRect();
    const pointerX = ((event.clientX - bounds.left) * canvas.width) / bounds.width;
    const pointerY = ((event.clientY - bounds.top) * canvas.height) / bounds.height;
    let closestLed = -1;
    let closestDistance = (4 * pixelsPerMillimeter) ** 2;
    LED_XY.forEach(([x, y], index) => {
      const distance = (toCanvasX(x) - pointerX) ** 2 + (toCanvasY(y) - pointerY) ** 2;
      if (distance < closestDistance) {
        closestDistance = distance;
        closestLed = index;
      }
    });
    return closestLed;
  };

  return { context, pixelsPerMillimeter, draw, ledAt, toCanvasX, toCanvasY };
}
