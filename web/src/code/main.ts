import 'virtual:uno.css';
import '../shared/fonts';
import '../styles/code.scss';
import type CodeMirror from 'codemirror';

import { createBoard } from '../shared/board';
import {
  describeError,
  icon,
  iconElement,
  queryAll,
  randomIndex,
  requireChild,
  requireElement,
} from '../shared/dom';
import type { IconClass } from '../shared/dom';
import { BADGE_PROGRAM_PROTOCOL } from '../shared/firmwareVersion';
import { AREAS, LED_AREA, LED_XY } from '../shared/ledMap';
import { listPrograms, suggestProgramName, uploadProgram } from './badgeProgram';
import type { ProgramEvent, StoredProgram } from './badgeProgram';
import { CHEAT_SHEET } from './cheatSheet';
import { setupConnection } from './connection';
import { createEditor, highlight } from './editor';
import { confetti, toast } from './effects';
import {
  AVATAR_ICONS,
  award,
  currentIndex,
  fillPlayerName,
  getProfile,
  isUnlocked,
  levelProgress,
  LEVELS,
  mark,
  rankOf,
  setProfi,
  solve,
  solvedCount,
  stars,
  subscribe,
  totalStars,
  totalXp,
} from './game';
import type { LevelProgress, RankStatus } from './game';
import { CHAPTERS, LESSONS, SOLUTION_DELAY_S } from './lessons';
import type { CheckContext, Lesson, LessonCheck } from './lessons';
import { OutputPanel } from './outputPanel';
import { setupProfileDialogs, showWelcome } from './profileDialogs';
import { setupProgramDialogs } from './programDialogs';
import * as python from './python';
import type { PythonError, RunResult } from './python';
import { runBadgeSelftest, runSelftest } from './selftest';
import { isNumberRecord, isString, loadValue, saveValue } from './store';

type Step = 'learn' | 'warm' | 'task';
type RunMode = 'lesson' | 'example';

interface ActiveRun {
  readonly mode: RunMode;
  readonly code: string;
  readonly history: Uint8Array[];
  prints: string;
  presses: number;
  done: boolean;
}

interface StepTab {
  readonly id: Step;
  readonly iconClass: IconClass;
  readonly label: string;
  readonly done: boolean;
  readonly locked: boolean;
}

const params = new URLSearchParams(window.location.search);
/** `?lehrer` opens all levels and shows solutions at once. */
const TEACHER = params.has('lehrer');
const SELFTEST = window.location.hash === '#selftest';
/** `#selftest-badge` runs the self test on the connected badge instead of the browser. */
const SELFTEST_BADGE = window.location.hash === '#selftest-badge';
/** Prefix of the saved code per level; change it when starter code changes fundamentally. */
const CODE_KEY = 'code3.';
/** Prefix of the name a level's program was last stored under on the badge. */
const BADGE_NAME_KEY = 'badgeName.';
const MAX_HISTORY = 600;
const CHECK_INTERVAL_MS = 250;
const SAVE_DELAY_MS = 300;
const LONG_PROGRAM_LINES = 20;
const CHEERS: readonly string[] = [
  'Dein Schwammhirn funkelt vor Stolz!',
  'Neuronen-Level aufgestiegen!',
  'Synapsen verbunden, weiter so!',
  'Das war echtes Programmieren.',
  'Dein Gehirn und das Schwammhirn sind jetzt beide schlauer.',
];

const frame: Uint8Array = new Uint8Array(LED_XY.length);
/** Time each lesson was first opened, for the solution lock. */
const openedAt = loadValue('opened', {}, isNumberRecord);
const output = new OutputPanel(requireElement('console', HTMLElement));
const canvas = requireElement('brain', HTMLCanvasElement);
const board = createBoard(canvas);
let lessonIndex = 0;
let step: Step = 'learn';
let activeRun: ActiveRun | null = null;
let lastRunFailed = false;
let hoveredLed = -1;
let saveTimer: number | undefined;
let errorLine: CodeMirror.LineHandle | null = null;
/** Program last stored with „Aufs Badge“, while it runs there; null otherwise. */
let badgeCode: string | null = null;
let badgeOutputStarted = false;
let uploading = false;

const editor = createEditor(requireElement('editor', HTMLElement), () => {
  startEditorCode();
});
const connection = setupConnection({
  onBadgeButton: () => {
    pressButton();
  },
  onProgramLine: handleProgramEvent,
  onConnectionChange: (connected) => {
    if (!connected && badgeCode !== null) {
      endBadgeRun();
    }
  },
});
const programDialogs = setupProgramDialogs({
  connection,
  onRun: (name, code) => {
    void python.stop();
    // Frames from the browser would switch the badge to remote mode and end the program.
    connection.link.paused = true;
    showBadgeRun(code, `„${name}“ läuft jetzt auf dem Badge\n`);
  },
  onLoad: (_name, code) => {
    editor.setValue(code);
    editor.focus();
  },
});

function currentLesson(): Lesson {
  const lesson = LESSONS[lessonIndex];
  if (lesson === undefined) throw new Error(`No lesson at index ${lessonIndex}`);
  return lesson;
}

function unlocked(index: number): boolean {
  return isUnlocked(index, TEACHER);
}

function indexOfLesson(id: string): number {
  return LESSONS.findIndex((lesson) => lesson.id === id);
}

function clearErrorLine(): void {
  if (errorLine === null) return;
  editor.removeLineClass(errorLine, 'background', 'cm-errline');
  errorLine = null;
}

function renderPlayer(): void {
  const profile = getProfile();
  const xp = totalXp();
  const rank = rankOf(xp);
  requireElement('avatar', HTMLElement).innerHTML = icon(AVATAR_ICONS[profile?.avatar ?? 'brain']);
  requireElement('playerName', HTMLElement).textContent = profile?.name ?? 'Gast';
  requireElement('rankName', HTMLElement).innerHTML = `${icon(rank.icon)} ${rank.name} · ${xp} XP`;
  const progressPercent =
    rank.next === null ? 100 : (100 * (xp - rank.xp)) / (rank.next.xp - rank.xp);
  requireElement('xpFill', HTMLElement).style.width = `${progressPercent}%`;
  requireElement('profileBtn', HTMLButtonElement).title =
    rank.next === null ? 'Höchster Rang!' : `Noch ${rank.next.xp - xp} XP bis ${rank.next.name}`;
  requireElement('levelNow', HTMLElement).innerHTML =
    solvedCount() === LEVELS.length ? icon('i-mingcute-check-line') : String(currentIndex() + 1);
  requireElement('levelMax', HTMLElement).textContent = `/${LEVELS.length}`;
  requireElement('starCount', HTMLElement).textContent = String(totalStars());
}

function nodeState(lesson: Lesson, index: number, current: number): string {
  if (levelProgress(lesson.id).solved !== undefined) return 'done';
  if (!unlocked(index)) return 'locked';
  return index === current ? 'current' : 'open';
}

function renderMap(): void {
  const container = requireElement('levels', HTMLElement);
  container.innerHTML = '<span class="lbl">Level</span>';
  const current = currentIndex();
  LESSONS.forEach((lesson, index) => {
    if (index > 0 && LESSONS[index - 1]?.chapter !== lesson.chapter) {
      container.insertAdjacentHTML('beforeend', '<span class="gap"></span>');
    }
    const open = unlocked(index);
    const node = document.createElement('button');
    node.className = `node ${nodeState(lesson, index, current)}${index === lessonIndex ? ' viewing' : ''}`;
    if (lesson.free === true) {
      node.innerHTML = icon('i-mingcute-flask-line');
      node.title = 'Labor: frei programmieren';
    } else if (open) {
      node.textContent = String(index + 1);
      node.title = `Level ${index + 1}: ${lesson.title}`;
    } else {
      node.innerHTML = icon('i-mingcute-lock-line');
      node.title = `Level ${index + 1} ist noch gesperrt`;
    }
    node.addEventListener('click', () => {
      goTo(index, node);
    });
    container.append(node);
  });
}

function escapeHtml(text: string): string {
  return text.replaceAll('<', '&lt;');
}

function renderCheatSheet(): void {
  let reach = 0;
  LESSONS.forEach((lesson, index) => {
    if (lesson.free !== true && unlocked(index)) {
      reach = index;
    }
  });
  requireElement('cheatTable', HTMLTableElement).innerHTML = CHEAT_SHEET.filter(
    (entry) => indexOfLesson(entry.lessonId) <= reach,
  )
    .map(
      (entry) =>
        `<tr><td><code>${escapeHtml(entry.code)}</code></td><td>${entry.description}</td></tr>`,
    )
    .join('');
}

function goTo(index: number, node?: HTMLElement): void {
  const lesson = LESSONS[index];
  if (lesson === undefined) return;
  if (!unlocked(index)) {
    if (node !== undefined) {
      node.classList.remove('shake');
      node.getBoundingClientRect();
      node.classList.add('shake');
    }
    toast(
      `<span class="big">${icon('i-mingcute-lock-line')}</span><div><b>Level ${index + 1} ist noch gesperrt.</b><br>Schaffe erst Level ${currentIndex() + 1}!</div>`,
    );
    return;
  }
  window.location.hash = lesson.id;
}

function renderHints(lesson: Lesson): void {
  const container = requireElement('lessonHints', HTMLElement);
  container.textContent = '';
  (lesson.hints ?? []).forEach((hint, hintIndex) => {
    const details = document.createElement('details');
    details.hidden = hintIndex > 0;
    details.innerHTML = `<summary>Hinweis ${hintIndex + 1}</summary><div>${hint}</div>`;
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      if (details.nextElementSibling instanceof HTMLElement) {
        details.nextElementSibling.hidden = false;
      }
      if (levelProgress(lesson.id).solved === undefined) {
        mark(lesson.id, 'usedHint');
      }
    });
    container.append(details);
  });
}

function renderLessonContent(lesson: Lesson, index: number): void {
  const free = lesson.free === true;
  const levelBadge = requireElement('lvlBadge', HTMLElement);
  requireElement('lvlNum', HTMLElement).innerHTML = free
    ? icon('i-mingcute-flask-line')
    : String(index + 1);
  levelBadge.classList.toggle('lab', free);
  requireChild(levelBadge, 'small', HTMLElement).textContent = free ? 'LABOR' : 'LEVEL';
  requireElement('lvlWorld', HTMLElement).textContent = free
    ? 'Hier gibt es keine Aufgabe'
    : `Welt ${lesson.chapter + 1} · ${CHAPTERS[lesson.chapter] ?? ''}`;
  requireElement('lessonTitle', HTMLElement).replaceChildren(
    iconElement(lesson.icon),
    ` ${lesson.title}`,
  );
  const info = requireElement('lessonInfo', HTMLElement);
  info.innerHTML = lesson.info;
  for (const pre of queryAll(info, 'pre.py', HTMLElement)) {
    highlight(pre, pre.textContent);
  }
  highlight(requireElement('lessonExample', HTMLElement), fillPlayerName(lesson.example));
  const mathBox = requireElement('mathBox', HTMLDetailsElement);
  mathBox.hidden = lesson.math === undefined;
  mathBox.open = false;
  requireElement('lessonMath', HTMLElement).innerHTML = lesson.math ?? '';
  requireElement('lessonWarmup', HTMLElement).innerHTML = lesson.warmup?.task ?? '';
  requireElement('lessonChallenge', HTMLElement).innerHTML = lesson.challenge ?? '';
  requireElement('bonusBox', HTMLDetailsElement).open = false;
  requireElement('lessonBonus', HTMLElement).innerHTML = lesson.bonus ?? '';
  requireElement('lessonExtra', HTMLElement).innerHTML = lesson.extra ?? '';
  renderHints(lesson);
  requireElement('solutionBox', HTMLDetailsElement).open = false;
  requireElement('solutionWrap', HTMLElement).hidden = true;
  if (lesson.solution !== undefined) {
    highlight(requireElement('lessonSolution', HTMLElement), fillPlayerName(lesson.solution));
  }
}

function showLesson(requestedIndex: number): void {
  lessonIndex = unlocked(requestedIndex) ? requestedIndex : currentIndex();
  const lesson = currentLesson();
  saveValue('last', lesson.id);
  if (lesson.solution !== undefined && openedAt[lesson.id] === undefined) {
    openedAt[lesson.id] = Date.now();
    saveValue('opened', openedAt);
  }
  renderLessonContent(lesson, lessonIndex);
  requireElement('btnTaster', HTMLButtonElement).hidden = !(
    lesson.free === true || lessonIndex >= indexOfLesson('taster')
  );
  setHover(-1);
  editor.setValue(loadValue(CODE_KEY + lesson.id, fillPlayerName(lesson.starter), isString));
  editor.clearHistory();
  step = defaultStep(lesson);
  renderLessonState();
  renderMap();
  renderCheatSheet();
  window.scrollTo({ top: 0 });
}

function defaultStep(lesson: Lesson): Step {
  const progress = levelProgress(lesson.id);
  if (lesson.free === true) return 'learn';
  if (progress.solved !== undefined || progress.warm === true) return 'task';
  if (progress.learned === true) return lesson.warmup === undefined ? 'task' : 'warm';
  return 'learn';
}

function setStep(next: Step): void {
  step = next;
  renderLessonState();
  requireElement('lesson', HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function stepTabs(lesson: Lesson, progress: Readonly<LevelProgress>): StepTab[] {
  const learned = progress.learned === true;
  const warm = progress.warm === true;
  const solved = progress.solved !== undefined;
  const tabs: StepTab[] = [
    {
      id: 'learn',
      iconClass: 'i-mingcute-book-6-line',
      label: 'Lernen',
      done: learned || warm || solved,
      locked: false,
    },
  ];
  if (lesson.warmup !== undefined) {
    tabs.push({
      id: 'warm',
      iconClass: 'i-mingcute-fire-line',
      label: 'Aufwärmen',
      done: warm,
      locked: !learned && !warm,
    });
  }
  if (lesson.challenge !== undefined) {
    tabs.push({
      id: 'task',
      iconClass: 'i-mingcute-target-line',
      label: 'Challenge',
      done: solved,
      locked: lesson.warmup === undefined ? !learned && !solved : !warm,
    });
  }
  return tabs;
}

function renderStepTabs(lesson: Lesson, progress: Readonly<LevelProgress>): void {
  const list = requireElement('steps', HTMLOListElement);
  list.textContent = '';
  list.hidden = lesson.free === true;
  stepTabs(lesson, progress).forEach((tab, tabIndex) => {
    const item = document.createElement('li');
    item.append(`${tabIndex + 1}. `, iconElement(tab.iconClass), ` ${tab.label}`);
    if (tab.done) {
      const check = iconElement('i-mingcute-check-line');
      check.classList.add('step-check');
      item.append(check);
    }
    item.classList.toggle('active', tab.id === step);
    item.classList.toggle('done', tab.done);
    item.classList.toggle('locked', tab.locked);
    item.addEventListener('click', () => {
      if (!tab.locked) {
        setStep(tab.id);
      }
    });
    list.append(item);
  });
}

function renderLessonState(): void {
  const lesson = currentLesson();
  const progress = levelProgress(lesson.id);
  const solved = progress.solved !== undefined;
  renderStepTabs(lesson, progress);
  requireElement('stepLearn', HTMLElement).hidden = step !== 'learn';
  requireElement('stepWarm', HTMLElement).hidden = step !== 'warm';
  requireElement('stepTask', HTMLElement).hidden = step !== 'task';
  const toTask = requireElement('toTask', HTMLButtonElement);
  toTask.hidden = lesson.free === true;
  toTask.innerHTML = `${
    lesson.warmup !== undefined && progress.warm !== true
      ? 'Weiter zum Aufwärmen '
      : 'Weiter zur Challenge '
  }${icon('i-mingcute-arrow-right-line')}`;
  const reward = requireElement('lvlReward', HTMLElement);
  if (lesson.free === true) {
    reward.textContent = 'Programmier, was du willst. Dein Code wird gespeichert.';
  } else {
    const earned = stars(lesson.id);
    reward.innerHTML = `<span class="stars">${icon('i-mingcute-star-fill').repeat(earned)}${icon('i-mingcute-star-line').repeat(3 - earned)}</span>`;
    reward.title = 'Sterne: Challenge lösen, ohne die Lösung anzusehen, Profi-Aufgabe';
  }
  requireElement('solvedBar', HTMLElement).hidden = !solved;
  requireElement('nextFromSolved', HTMLButtonElement).hidden = lessonIndex === LESSONS.length - 1;
  requireElement('bonusBox', HTMLDetailsElement).hidden = lesson.bonus === undefined || !solved;
  requireElement('bonusDone', HTMLInputElement).checked = progress.profi === true;
  requireElement('lessonExtra', HTMLElement).hidden = !solved;
  updateSolutionButton();
}

function solutionSecondsLeft(lesson: Lesson): number {
  if (TEACHER || levelProgress(lesson.id).solved !== undefined) return 0;
  const opened = openedAt[lesson.id] ?? Date.now();
  return Math.ceil(SOLUTION_DELAY_S - (Date.now() - opened) / 1000);
}

function updateSolutionButton(): void {
  const lesson = currentLesson();
  if (lesson.solution === undefined) return;
  const secondsLeft = solutionSecondsLeft(lesson);
  const locked = secondsLeft > 0;
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = String(secondsLeft % 60).padStart(2, '0');
  requireElement('solutionSummary', HTMLElement).innerHTML = locked
    ? `${icon('i-mingcute-lock-line')} Lösung (in ${minutes}:${seconds})`
    : `${icon('i-mingcute-key-2-line')} Lösung`;
  const solved = levelProgress(lesson.id).solved !== undefined;
  let lockText = 'Wer die Lösung vor dem Lösen ansieht, bekommt einen Stern weniger.';
  if (locked) {
    lockText = 'Probier es erst selbst! Die Lösung kommt in ein paar Minuten.';
  } else if (solved) {
    lockText = '';
  }
  requireElement('solutionLock', HTMLElement).textContent = lockText;
  const wrap = requireElement('solutionWrap', HTMLElement);
  if (locked) {
    wrap.hidden = true;
  }
  wrap.dataset.ready = locked ? '' : '1';
}

function countCodeLines(code: string): number {
  return code.split('\n').filter((line) => {
    const trimmed = line.trim();
    return trimmed !== '' && !trimmed.startsWith('#');
  }).length;
}

function captureSnapshot(run: ActiveRun): void {
  const last = run.history.at(-1);
  const changed = last === undefined || last.some((value, index) => value !== frame[index]);
  if (changed) {
    run.history.push(Uint8Array.from(frame));
  }
  if (run.history.length > MAX_HISTORY) {
    run.history.shift();
  }
}

async function start(code: string, mode: RunMode): Promise<void> {
  // Frames from the browser switch the badge to remote mode, which stops its own program.
  badgeCode = null;
  clearErrorLine();
  output.clear();
  const run: ActiveRun = { mode, code, history: [], prints: '', presses: 0, done: false };
  activeRun = run;
  connection.link.paused = false;
  setRunUi(true, mode);
  const lesson = currentLesson();
  if (mode === 'example') {
    output.append('Beispiel läuft\n', 'sys', 'i-mingcute-play-line');
  } else {
    award('hallo');
    if (countCodeLines(code) >= LONG_PROGRAM_LINES) {
      award('lang');
    }
    if (lesson.free === true) {
      award('forscher');
    }
  }
  const watchesProgress =
    mode === 'lesson' && (lesson.check !== undefined || lesson.warmup !== undefined);
  const timer = watchesProgress
    ? window.setInterval((): void => {
        checkRun(run);
      }, CHECK_INTERVAL_MS)
    : undefined;
  const result = await python.run(code, {
    frame,
    onOutput: (text) => {
      if (activeRun === run) {
        run.prints += text;
        output.append(text);
      }
    },
    onSnapshot: () => {
      captureSnapshot(run);
    },
  });
  window.clearInterval(timer);
  if (activeRun !== run) return;
  if (mode === 'lesson' && result.status !== 'error') {
    checkRun(run);
  }
  activeRun = null;
  setRunUi(false, mode);
  finishRun(result, run, lesson);
}

function finishRun(result: RunResult, run: ActiveRun, lesson: Lesson): void {
  const failed = result.status === 'error';
  if (run.mode === 'lesson') {
    if (!failed && lastRunFailed) {
      award('fehler');
    }
    lastRunFailed = failed;
  }
  if (result.status === 'error') {
    showError(result.error, run.mode === 'lesson');
    return;
  }
  if (result.status === 'stopped') {
    output.append('\ngestoppt\n', 'sys', 'i-mingcute-stop-line');
  } else {
    output.append('\nProgramm fertig\n', 'sys', 'i-mingcute-check-line');
  }
  if (run.mode === 'lesson' && !run.done) {
    explainGoal(lesson);
  }
}

function startEditorCode(): void {
  void start(editor.getValue(), 'lesson');
}

function explainGoal(lesson: Lesson): void {
  const progress = levelProgress(lesson.id);
  if (
    progress.solved !== undefined ||
    (lesson.check === undefined && lesson.warmup === undefined)
  ) {
    return;
  }
  const goal =
    lesson.warmup !== undefined && progress.warm !== true
      ? lesson.warmup.goal
      : (lesson.goal ?? '');
  output.append(
    `\nNoch nicht geschafft. Ziel: ${goal} Kommst du nicht weiter? Schau in die Hilfe.\n`,
    'sys',
    'i-mingcute-puzzled-line',
  );
}

function setRunUi(running: boolean, mode: RunMode): void {
  requireElement('stop', HTMLButtonElement).disabled = !running;
  requireElement('run', HTMLButtonElement).innerHTML =
    running && mode === 'lesson'
      ? `${icon('i-mingcute-refresh-1-line')} Neu starten`
      : `${icon('i-mingcute-play-line')} Start`;
  const runState = requireElement('runState', HTMLElement);
  let stateText = 'Strg+Enter startet';
  if (running) {
    stateText = mode === 'example' ? '● Beispiel läuft' : '● läuft';
  }
  runState.textContent = stateText;
  runState.className = running ? 'running' : 'hint';
}

function setBadgeRunUi(): void {
  requireElement('stop', HTMLButtonElement).disabled = false;
  const runState = requireElement('runState', HTMLElement);
  runState.textContent = '● läuft auf dem Badge';
  runState.className = 'running';
}

function endBadgeRun(): void {
  badgeCode = null;
  if (activeRun === null && !uploading) {
    setRunUi(false, 'lesson');
  }
}

function handleProgramEvent(event: ProgramEvent): void {
  const code = badgeCode;
  if (code === null) return;
  switch (event.kind) {
    case 'out': {
      if (!badgeOutputStarted) {
        badgeOutputStarted = true;
        output.append('Ausgabe vom Badge:\n', 'sys', 'i-mingcute-upload-2-line');
      }
      output.append(`${event.text}\n`);
      break;
    }
    case 'err': {
      endBadgeRun();
      output.append('\nFehler auf dem Badge\n', 'sys', 'i-mingcute-alert-line');
      showError(
        python.explainBadgeError(event.type, event.message, code, event.line),
        editor.getValue() === code,
      );
      break;
    }
    case 'done': {
      endBadgeRun();
      output.append('\nProgramm auf dem Badge fertig\n', 'sys', 'i-mingcute-check-line');
      break;
    }
    case 'stopped': {
      endBadgeRun();
      output.append('\ngestoppt\n', 'sys', 'i-mingcute-stop-line');
      break;
    }
  }
}

/**
 * Checks that a badge with program support is connected, otherwise opens the connect dialog or
 * tells the user to update the firmware.
 */
async function badgeCanStorePrograms(): Promise<boolean> {
  if (!connection.link.connected) {
    connection.openDialog();
    return false;
  }
  if ((await connection.queryProtocol()) < BADGE_PROGRAM_PROTOCOL) {
    toast(
      `<span class="big">${icon('i-mingcute-upload-2-line')}</span><div><b>Dein Badge kann das noch nicht.</b><br>Spiel auf der <a href="/">Steuerungsseite</a> neue Firmware auf (Firmware flashen), dann klappt’s.</div>`,
    );
    return false;
  }
  return true;
}

/** Shows in the output and toolbar that `code` now runs on the badge. */
function showBadgeRun(code: string, message: string): void {
  clearErrorLine();
  output.clear();
  output.append(message, 'sys', 'i-mingcute-upload-2-line');
  badgeCode = code;
  badgeOutputStarted = false;
  setBadgeRunUi();
}

/** Asks for the name to store the editor's program under; null if cancelled. */
async function askProgramName(): Promise<string | null> {
  const lesson = currentLesson();
  let existing: readonly StoredProgram[];
  try {
    ({ programs: existing } = await listPrograms(connection.link));
  } catch (error) {
    toast(
      `<span class="big">${icon('i-mingcute-alert-line')}</span><div><b>Das Badge antwortet nicht</b><br>${describeError(error)}</div>`,
    );
    return null;
  }
  const suggestion = loadValue(
    BADGE_NAME_KEY + lesson.id,
    suggestProgramName(lesson.title),
    isString,
  );
  const name = await programDialogs.askName(suggestion, existing);
  if (name !== null) saveValue(BADGE_NAME_KEY + lesson.id, name);
  return name;
}

async function saveToBadge(): Promise<void> {
  const { link } = connection;
  if (!(await badgeCanStorePrograms())) return;
  const name = await askProgramName();
  if (name === null || !link.connected) return;
  const code = editor.getValue();
  const button = requireElement('toBadge', HTMLButtonElement);
  const runState = requireElement('runState', HTMLElement);
  await python.stop();
  badgeCode = null;
  uploading = true;
  link.paused = true;
  button.disabled = true;
  runState.className = 'running';
  try {
    await uploadProgram(link, code, name, (fraction) => {
      runState.textContent = `Speichere aufs Badge… ${Math.round(fraction * 100)} %`;
    });
  } catch (error) {
    link.paused = false;
    toast(
      `<span class="big">${icon('i-mingcute-alert-line')}</span><div><b>Speichern hat nicht geklappt</b><br>${describeError(error)}</div>`,
    );
    setRunUi(false, 'lesson');
    return;
  } finally {
    uploading = false;
    button.disabled = false;
  }
  showBadgeRun(code, `Als „${name}“ gespeichert, läuft jetzt auf dem Badge\n`);
  award('badge');
  toast(
    `<span class="big">${icon('i-mingcute-upload-2-line')}</span><div><b>Gespeichert!</b><br>Dein Programm läuft jetzt auf dem Badge, auch ohne Computer. Lange drücken wechselt zu den anderen Modi.</div>`,
  );
}

async function showBadgePrograms(): Promise<void> {
  if (!(await badgeCanStorePrograms())) return;
  requireElement('connDlg', HTMLDialogElement).close();
  programDialogs.showPrograms();
}

function showError(error: PythonError, inEditor: boolean): void {
  const location = error.line > 0 ? `Zeile ${error.line}: ` : '';
  output.append(`\n${location}${error.text}\n`, 'err', 'i-mingcute-bug-line');
  if (error.raw !== '' && error.raw !== error.text) {
    output.append(`(Python sagt: ${error.raw})\n`, 'raw');
  }
  if (inEditor && error.line > 0 && error.line <= editor.lineCount()) {
    errorLine = editor.addLineClass(error.line - 1, 'background', 'cm-errline');
    editor.scrollIntoView({ line: error.line - 1, ch: 0 }, 60);
  }
}

function passes(check: LessonCheck, context: CheckContext): boolean {
  try {
    return check(context);
  } catch (error) {
    console.warn('Lesson check threw', { error });
    return false;
  }
}

function checkRun(run: ActiveRun): void {
  const lesson = currentLesson();
  if (run.done) return;
  const context: CheckContext = {
    frame,
    history: run.history,
    prints: run.prints,
    code: run.code,
    presses: run.presses,
  };
  if (
    lesson.warmup !== undefined &&
    levelProgress(lesson.id).warm !== true &&
    passes(lesson.warmup.check, context)
  ) {
    mark(lesson.id, 'learned');
    mark(lesson.id, 'warm');
    output.append('\nAufgewärmt! Jetzt die Challenge.\n', 'win', 'i-mingcute-fire-line');
    toast(
      `<span class="big">${icon('i-mingcute-fire-line')}</span><div><b>Aufgewärmt!</b><br>Jetzt kommt die Challenge.</div>`,
    );
    step = 'task';
    renderLessonState();
  }
  if (lesson.warmup !== undefined && levelProgress(lesson.id).warm !== true) return;
  if (lesson.check === undefined || !passes(lesson.check, context)) return;
  run.done = true;
  mark(lesson.id, 'learned');
  output.append('\nChallenge geschafft!\n', 'win', 'i-mingcute-celebrate-line');
  connection.celebrate();
  const result = solve(lesson.id);
  step = 'task';
  renderLessonState();
  if (result.first) {
    showLevelDone(result.stars, result.xpGained, result.rankUp ? result.rank : null);
  } else {
    toast(
      `<span class="big">${icon('i-mingcute-celebrate-line')}</span><div><b>Nochmal geschafft!</b></div>`,
    );
  }
}

function showLevelDone(earnedStars: number, xpGained: number, newRank: RankStatus | null): void {
  const next = LESSONS[lessonIndex + 1];
  requireElement('ldTitle', HTMLElement).textContent = `LEVEL ${lessonIndex + 1} GESCHAFFT!`;
  const starElements = queryAll(requireElement('ldStars', HTMLElement), 'span', HTMLElement);
  starElements.forEach((star, starIndex) => {
    star.classList.remove('on');
    if (starIndex < earnedStars) {
      window.setTimeout(
        (): void => {
          star.classList.add('on');
        },
        350 + starIndex * 350,
      );
    }
  });
  requireElement('ldXp', HTMLElement).textContent = `+${xpGained} XP`;
  requireElement('ldText', HTMLElement).textContent = CHEERS[randomIndex(CHEERS.length)] ?? '';
  requireElement('ldRank', HTMLElement).replaceChildren(
    ...(newRank === null ? [] : ['Neuer Rang: ', iconElement(newRank.icon), ` ${newRank.name}!`]),
  );
  const nextButton = requireElement('ldNext', HTMLButtonElement);
  nextButton.hidden = next === undefined;
  if (next === undefined) {
    nextButton.innerHTML = '';
  } else {
    const label = next.free === true ? 'Ab ins Labor ' : `Weiter zu Level ${lessonIndex + 2} `;
    nextButton.innerHTML = `${label}${icon('i-mingcute-arrow-right-line')}`;
  }
  requireElement('levelDlg', HTMLDialogElement).showModal();
  confetti();
}

function pressButton(): void {
  if (activeRun !== null) {
    activeRun.presses += 1;
  }
  python.press();
  const button = requireElement('btnTaster', HTMLButtonElement);
  button.classList.add('pressed');
  window.setTimeout((): void => {
    button.classList.remove('pressed');
  }, 150);
}

/** Button press from the page (on-screen button or space key). */
function pressScreenButton(): void {
  if (badgeCode === null) {
    pressButton();
    return;
  }
  void connection.link.send('prog press');
  const button = requireElement('btnTaster', HTMLButtonElement);
  button.classList.add('pressed');
  window.setTimeout((): void => {
    button.classList.remove('pressed');
  }, 150);
}

function setHover(ledIndex: number): void {
  hoveredLed = ledIndex;
  const areaName = AREAS[LED_AREA[ledIndex] ?? -1]?.name ?? '';
  requireElement('ledInfo', HTMLElement).textContent =
    ledIndex < 0
      ? 'Tipp: Fahr über eine LED, dann siehst du ihre Nummer.'
      : `LED ${ledIndex} · ${areaName}`;
}

function drawHover(): void {
  const point = LED_XY[hoveredLed];
  if (point === undefined) return;
  const { context, pixelsPerMillimeter } = board;
  const x = board.toCanvasX(point[0]);
  const y = board.toCanvasY(point[1]);
  const label = String(hoveredLed);
  context.strokeStyle = '#1a1a14';
  context.lineWidth = 3;
  context.beginPath();
  context.arc(x, y, 2.2 * pixelsPerMillimeter, 0, 2 * Math.PI);
  context.stroke();
  context.font = `bold ${3.2 * pixelsPerMillimeter}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.lineWidth = 4;
  context.strokeText(label, x, y - 3 * pixelsPerMillimeter);
  context.fillStyle = '#fffdf0';
  context.fillText(label, x, y - 3 * pixelsPerMillimeter);
}

function tick(): void {
  board.draw(frame);
  drawHover();
  connection.link.pushFrame(frame);
  requestAnimationFrame(tick);
}

function lessonFromHash(): number {
  return LESSONS.findIndex((lesson) => `#${lesson.id}` === window.location.hash);
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('.CodeMirror, input, textarea, button, select, summary, dialog') !== null
  );
}

function wireEvents(): void {
  editor.on('change', () => {
    clearErrorLine();
    window.clearTimeout(saveTimer);
    const { id } = currentLesson();
    saveTimer = window.setTimeout((): void => {
      saveValue(CODE_KEY + id, editor.getValue());
    }, SAVE_DELAY_MS);
  });
  requireElement('solutionBox', HTMLDetailsElement).addEventListener('toggle', () => {
    const lesson = currentLesson();
    const wrap = requireElement('solutionWrap', HTMLElement);
    if (!requireElement('solutionBox', HTMLDetailsElement).open || wrap.dataset.ready !== '1') {
      return;
    }
    wrap.hidden = false;
    if (levelProgress(lesson.id).solved === undefined) {
      mark(lesson.id, 'sawSolution');
      renderLessonState();
    }
  });
  requireElement('ldNext', HTMLButtonElement).addEventListener('click', () => {
    requireElement('levelDlg', HTMLDialogElement).close();
    window.location.hash = LESSONS[lessonIndex + 1]?.id ?? '';
  });
  requireElement('ldStay', HTMLButtonElement).addEventListener('click', () => {
    requireElement('levelDlg', HTMLDialogElement).close();
  });
  requireElement('btnTaster', HTMLButtonElement).addEventListener('pointerdown', (event) => {
    event.preventDefault();
    pressScreenButton();
  });
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat || isTypingTarget(event.target)) return;
    event.preventDefault();
    pressScreenButton();
  });
  canvas.addEventListener('pointermove', (event) => {
    setHover(board.ledAt(event));
  });
  canvas.addEventListener('pointerleave', () => {
    setHover(-1);
  });
  canvas.addEventListener('click', (event: MouseEvent) => {
    const ledIndex = board.ledAt(event);
    if (ledIndex < 0) return;
    setHover(ledIndex);
    const cursor = editor.getCursor();
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    editor.replaceSelection(`${/\d\s*$/.test(before) ? ', ' : ''}${ledIndex}`);
    editor.focus();
  });
  requireElement('run', HTMLButtonElement).addEventListener('click', startEditorCode);
  requireElement('stop', HTMLButtonElement).addEventListener('click', () => {
    if (badgeCode !== null && activeRun === null) {
      void connection.link.send('prog stop');
      return;
    }
    void python.stop();
  });
  requireElement('toBadge', HTMLButtonElement).addEventListener('click', () => {
    saveToBadge().catch((error: unknown) => {
      console.error('Saving to the badge failed', error);
    });
  });
  for (const id of ['badgePrograms', 'showBadgePrograms']) {
    requireElement(id, HTMLButtonElement).addEventListener('click', () => {
      showBadgePrograms().catch((error: unknown) => {
        console.error('Listing the badge programs failed', error);
      });
    });
  }
  requireElement('reset', HTMLButtonElement).addEventListener('click', () => {
    const starter = fillPlayerName(currentLesson().starter);
    const current = editor.getValue().trim();
    const replacesWork = current !== '' && current !== starter.trim();
    if (replacesWork && !window.confirm('Dein Code wird durch den Startcode ersetzt. Okay?')) {
      return;
    }
    editor.setValue(starter);
    editor.focus();
  });
  requireElement('runExample', HTMLButtonElement).addEventListener('click', () => {
    void start(fillPlayerName(currentLesson().example), 'example');
  });
  requireElement('toTask', HTMLButtonElement).addEventListener('click', () => {
    const lesson = currentLesson();
    mark(lesson.id, 'learned');
    setStep(
      lesson.warmup !== undefined && levelProgress(lesson.id).warm !== true ? 'warm' : 'task',
    );
  });
  requireElement('nextFromSolved', HTMLButtonElement).addEventListener('click', () => {
    goTo(lessonIndex + 1, queryAll(document, '.node', HTMLElement)[lessonIndex + 1]);
  });
  requireElement('bonusDone', HTMLInputElement).addEventListener('change', () => {
    setProfi(currentLesson().id, requireElement('bonusDone', HTMLInputElement).checked);
    renderLessonState();
  });
  requireElement('toLesson', HTMLButtonElement).addEventListener('click', () => {
    requireElement('lesson', HTMLElement).scrollIntoView({ behavior: 'smooth' });
  });
  requireElement('toBench', HTMLButtonElement).addEventListener('click', () => {
    requireElement('bench', HTMLElement).scrollIntoView({ behavior: 'smooth' });
  });
  window.addEventListener('hashchange', () => {
    const index = lessonFromHash();
    if (index < 0 || index === lessonIndex) return;
    void python.stop();
    showLesson(index);
    if (lessonIndex !== index) {
      window.history.replaceState(null, '', `#${currentLesson().id}`);
    }
  });
  subscribe(() => {
    renderPlayer();
    renderMap();
    renderCheatSheet();
  });
}

function firstLessonIndex(): number {
  const fromHash = lessonFromHash();
  if (fromHash >= 0) return fromHash;
  const last = indexOfLesson(loadValue('last', '', isString));
  return last < 0 || !unlocked(last) ? currentIndex() : last;
}

wireEvents();
setupProfileDialogs();
window.setInterval(updateSolutionButton, 1000);
renderPlayer();
showLesson(firstLessonIndex());
if (!SELFTEST && !SELFTEST_BADGE) {
  window.history.replaceState(null, '', `#${currentLesson().id}`);
}
tick();
python.preloadRuntime().catch((error: unknown) => {
  console.error('Loading the Python runtime failed', error);
});
if (SELFTEST) {
  runSelftest(frame).catch((error: unknown) => {
    console.error('Self test failed', error);
  });
} else if (SELFTEST_BADGE) {
  runBadgeSelftest(connection, frame).catch((error: unknown) => {
    console.error('Badge self test failed', error);
  });
} else if (getProfile() === null) {
  showWelcome(() => {
    showLesson(lessonIndex);
  });
}
