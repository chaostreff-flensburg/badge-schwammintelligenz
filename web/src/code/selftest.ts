import { describeError, requireElement } from '../shared/dom';
import { BADGE_PROGRAM_PROTOCOL } from '../shared/firmwareVersion';
import { deleteProgram, parseProgramLine, uploadProgram } from './badgeProgram';
import type { BadgeConnection } from './connection';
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
/** Name of the program the badge self test stores, deleted again at the end. */
const SELFTEST_PROGRAM = 'Selbsttest';
/** Time for the last mirrored frames to arrive after a badge program ended. */
const BADGE_SETTLE_MS = 400;
const MIRROR_LINE = /^F([\da-f]{220})$/i;

/** Outcome of a probe on the badge: passed, or the reason why not. */
interface BadgeProbeResult {
  readonly passed: boolean;
  readonly detail: string;
}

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

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
}

async function runBadgeProbe(
  connection: BadgeConnection,
  frame: Uint8Array,
  probe: Probe,
): Promise<BadgeProbeResult> {
  const { link } = connection;
  const code = fillPlayerName(probe.code);
  const history: Uint8Array[] = [];
  let prints = '';
  let presses = 0;
  let passed = false;
  // Changed by the line listener, an object so the wait loop below sees the updates.
  const status = { error: '', ended: false };
  frame.fill(0);
  const context = (): CheckContext => ({ frame, history, prints, code, presses });
  const { check } = probe;
  const runCheck = (): void => {
    if (check !== undefined && status.error === '' && check(context())) {
      passed = true;
    }
  };
  const unlisten = link.listen((line) => {
    const mirror = MIRROR_LINE.exec(line)?.[1];
    if (mirror !== undefined) {
      for (let index = 0; index < frame.length; index += 1) {
        frame[index] = Number.parseInt(mirror.slice(2 * index, 2 * index + 2), 16);
      }
      const last = history.at(-1);
      if (last === undefined || last.some((value, index) => value !== frame[index])) {
        history.push(Uint8Array.from(frame));
      }
      return;
    }
    const event = parseProgramLine(line);
    if (event?.kind === 'out') {
      prints += `${event.text}\n`;
    } else if (event?.kind === 'err') {
      status.error = `${event.type}: ${event.message} (Zeile ${event.line})`;
      status.ended = true;
    } else if (event !== null) {
      status.ended = true;
    }
  });
  try {
    await uploadProgram(link, code, SELFTEST_PROGRAM, () => {
      // The self test shows no upload progress.
    });
  } catch (uploadError) {
    unlisten();
    return { passed: false, detail: `Upload: ${describeError(uploadError)}` };
  }
  const checker = window.setInterval(runCheck, CHECK_INTERVAL_MS);
  const presser =
    probe.presses === true
      ? window.setInterval((): void => {
          presses += 1;
          void link.send('prog press');
        }, PRESS_INTERVAL_MS)
      : undefined;
  const deadline = performance.now() + probe.durationMs;
  while (!status.ended && performance.now() < deadline) {
    await sleep(50);
  }
  window.clearInterval(checker);
  window.clearInterval(presser);
  if (!status.ended) {
    await link.send('prog stop');
  }
  await sleep(BADGE_SETTLE_MS);
  runCheck();
  unlisten();
  if (status.error !== '') return { passed: false, detail: status.error };
  if (check === undefined) return { passed: true, detail: '' };
  return { passed, detail: passed ? '' : 'Check nicht bestanden' };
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

/**
 * Like {@link runSelftest}, but every probe runs on the connected badge (`code.html#selftest-badge`):
 * the program is uploaded, the badge mirrors its frames back and the lesson checks look at them.
 * @param connection Badge connection of the page; asks to connect first if needed.
 * @param frame Frame shared with the board display, it shows the mirrored badge frames.
 */
export async function runBadgeSelftest(
  connection: BadgeConnection,
  frame: Uint8Array,
): Promise<void> {
  requireElement('selftestCard', HTMLElement).hidden = false;
  const output = requireElement('selftest', HTMLElement);
  const connectButton = requireElement('selftestConnect', HTMLButtonElement);
  const { link } = connection;
  connectButton.addEventListener('click', () => {
    connection.openDialog();
  });
  if (!link.connected) {
    connectButton.hidden = false;
    output.textContent = 'Verbinde zuerst ein Badge mit neuer Firmware.\n';
    while (!link.connected) {
      await sleep(250);
    }
    connectButton.hidden = true;
  }
  if ((await connection.queryProtocol()) < BADGE_PROGRAM_PROTOCOL) {
    output.textContent = 'Das Badge braucht neue Firmware (Protokoll 3), der Test geht so nicht.\n';
    return;
  }
  output.textContent = '';
  // Frames from the browser would switch the badge to remote mode and end its program.
  link.paused = true;
  await link.send('mirror on');
  let passedCount = 0;
  let total = 0;
  for (const lesson of LESSONS) {
    const rows: string[] = [];
    let lessonPassed = true;
    for (const probe of probesFor(lesson)) {
      total += 1;
      const outcome = await runBadgeProbe(connection, frame, probe);
      if (outcome.passed) {
        passedCount += 1;
        rows.push(`${probe.label} ok`);
      } else {
        lessonPassed = false;
        rows.push(`${probe.label} FEHLER ${outcome.detail}`);
      }
    }
    output.textContent += `${lessonPassed ? '✓' : '✗'} ${lesson.id.padEnd(12)} ${rows.join(' · ')}\n`;
  }
  await link.send('mirror off');
  await deleteProgram(link, SELFTEST_PROGRAM).catch((error: unknown) => {
    console.warn('Could not delete the self test program from the badge', { error });
  });
  output.textContent += `\n${passedCount}/${total} bestanden (auf dem Badge)\n`;
  document.title = `SELFTEST BADGE ${passedCount}/${total}`;
}
