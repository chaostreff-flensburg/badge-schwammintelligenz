import { requireElement } from '../shared/dom';
import { fillPlayerName } from './game';
import { LESSONS } from './lessons';
import type { CheckContext, Lesson, LessonCheck } from './lessons';
import { press, run, stop } from './python';
import type { RunResult } from './python';

interface ProbeResult {
  readonly passed: boolean;
  readonly result: RunResult;
}

interface Probe {
  readonly label: string;
  readonly code: string | undefined;
  readonly durationMs: number;
  readonly check?: LessonCheck | undefined;
  readonly presses?: boolean | undefined;
}

const CHECK_INTERVAL_MS = 250;
const PRESS_INTERVAL_MS = 700;

async function runProbe(frame: Uint8Array, probe: Probe): Promise<ProbeResult> {
  const code = fillPlayerName(probe.code);
  const history: Uint8Array[] = [];
  let prints = '';
  let presses = 0;
  let passed = false;
  const context = (): CheckContext => ({ frame, history, prints, code, presses });
  const { check } = probe;
  const checker =
    check === undefined
      ? undefined
      : window.setInterval((): void => {
          if (check(context())) {
            passed = true;
          }
        }, CHECK_INTERVAL_MS);
  const presser =
    probe.presses === true
      ? window.setInterval((): void => {
          presses += 1;
          press();
        }, PRESS_INTERVAL_MS)
      : undefined;
  const timeout = window.setTimeout((): void => {
    void stop();
  }, probe.durationMs);
  const result = await run(code, {
    frame,
    onOutput: (text) => {
      prints += text;
    },
    onSnapshot: () => {
      history.push(Uint8Array.from(frame));
    },
  });
  window.clearInterval(checker);
  window.clearInterval(presser);
  window.clearTimeout(timeout);
  if (check === undefined) return { passed: result.status !== 'error', result };
  if (result.status !== 'error' && check(context())) {
    passed = true;
  }
  return { passed, result };
}

function probesFor(lesson: Lesson): Probe[] {
  const probes: Probe[] = [{ label: 'Beispiel', code: lesson.example, durationMs: 1500 }];
  if (lesson.warmup !== undefined) {
    probes.push({
      label: 'Aufwärmen',
      code: lesson.example,
      durationMs: 1500,
      check: lesson.warmup.check,
    });
  }
  if (lesson.solution !== undefined) {
    probes.push({
      label: 'Lösung',
      code: lesson.solution,
      durationMs: 10000,
      check: lesson.check,
      presses: lesson.selftest?.presses,
    });
  }
  return probes;
}

/**
 * Runs every example and solution against its check (`code.html#selftest`) and prints a report.
 * The page title shows the summary, for example `SELFTEST 33/33`.
 * @param frame Frame shared with the board display.
 */
export async function runSelftest(frame: Uint8Array): Promise<void> {
  requireElement('selftestCard', HTMLElement).hidden = false;
  const output = requireElement('selftest', HTMLElement);
  let passedCount = 0;
  let total = 0;
  for (const lesson of LESSONS) {
    const rows: string[] = [];
    let lessonPassed = true;
    for (const probe of probesFor(lesson)) {
      total += 1;
      const outcome = await runProbe(frame, probe);
      if (outcome.passed) {
        passedCount += 1;
        rows.push(`${probe.label} ok`);
      } else {
        lessonPassed = false;
        const detail = outcome.result.status === 'error' ? ` ${outcome.result.error.raw}` : '';
        rows.push(`${probe.label} FEHLER${detail}`);
      }
    }
    output.textContent += `${lessonPassed ? '✓' : '✗'} ${lesson.id.padEnd(12)} ${rows.join(' · ')}\n`;
  }
  output.textContent += `\n${passedCount}/${total} bestanden\n`;
  document.title = `SELFTEST ${passedCount}/${total}`;
}
