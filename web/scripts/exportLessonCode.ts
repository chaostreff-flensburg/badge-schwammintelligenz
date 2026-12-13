/**
 * Writes the code of every lesson (example, solution, starter) as `.py` files for the host test
 * harness of the badge interpreter (`tools/mpy_host/run_lessons.sh`).
 * Usage: `npm run export-lessons -- <output dir>`; also prints the browser's `PATH` to compare.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// lessons.ts and its imports only touch browser globals inside functions; stubs keep it that way.
const globals = globalThis as Record<string, unknown>;
globals.window ??= globalThis;
globals.localStorage ??= {
  getItem: (): null => null,
  setItem: (): undefined => undefined,
  removeItem: (): undefined => undefined,
};

const { LESSONS } = await import('../src/code/lessons');
const { PATH } = await import('../src/code/python');

const outDir = process.argv[2] ?? 'lesson-code';
mkdirSync(outDir, { recursive: true });
let count = 0;
for (const lesson of LESSONS) {
  const parts = { example: lesson.example, solution: lesson.solution, starter: lesson.starter };
  for (const [kind, code] of Object.entries(parts)) {
    if (code === undefined) continue;
    const presses = kind === 'solution' && lesson.selftest?.presses === true;
    const name = `${lesson.id}.${kind}${presses ? '.presses' : ''}.py`;
    writeFileSync(join(outDir, name), code.replaceAll('{{NAME}}', 'TEST'));
    count += 1;
  }
}
writeFileSync(join(outDir, 'PATH.json'), `${JSON.stringify(PATH)}\n`);
process.stdout.write(`${count} files written to ${outDir}\n`);
