import { icon } from '../shared/dom';
import type { IconClass } from '../shared/dom';
import { toast } from './effects';
import { LESSONS } from './lessons';
import type { Lesson } from './lessons';
import { clearAllValues, isRecord, isString, loadValue, saveValue } from './store';

/** Player profile, stored only in this browser. */
export interface Profile {
  readonly name: string;
  readonly avatar: AvatarId;
}

/** Progress of one level. `solved` holds the time it was first solved. */
export interface LevelProgress {
  solved?: number;
  learned?: boolean;
  warm?: boolean;
  sawSolution?: boolean;
  usedHint?: boolean;
  profi?: boolean;
}

/** Boolean milestones of a level that can be marked once. */
export type LevelFlag = keyof Pick<LevelProgress, 'learned' | 'warm' | 'sawSolution' | 'usedHint'>;

/** Stored progress of all levels and the time each badge was earned. */
export interface Progress {
  readonly levels: Record<string, LevelProgress>;
  readonly badges: Partial<Record<BadgeId, number>>;
}

/** Rank reached at a certain amount of XP. */
export interface Rank {
  readonly xp: number;
  readonly icon: IconClass;
  readonly name: string;
}

/** Rank of a player together with its position and the next rank. */
export interface RankStatus extends Rank {
  readonly index: number;
  readonly next: Rank | null;
}

/** Display data of a badge. */
export interface BadgeInfo {
  readonly icon: IconClass;
  readonly title: string;
  readonly description: string;
}

/** Outcome of solving a challenge, used by the level complete dialog. */
export type SolveResult =
  | { readonly first: false }
  | {
      readonly first: true;
      readonly stars: number;
      readonly xpGained: number;
      readonly rankUp: boolean;
      readonly rank: RankStatus;
    };

/** Listener for changes of profile or progress. */
export type ChangeListener = () => void;

/** Icon of every avatar, in the order of the picker. */
export const AVATAR_ICONS = {
  cat: 'i-mingcute-cat-line',
  dog: 'i-mingcute-dog-line',
  bear: 'i-mingcute-bear-line',
  rabbit: 'i-mingcute-rabbit-line',
  pig: 'i-mingcute-pig-line',
  deer: 'i-mingcute-deer-line',
  butterfly: 'i-mingcute-butterfly-line',
  bird: 'i-mingcute-bird-line',
  fish: 'i-mingcute-fish-line',
  robot: 'i-mingcute-robot-line',
  ghost: 'i-mingcute-ghost-line',
  brain: 'i-mingcute-brain-line',
} as const satisfies Record<string, IconClass>;

/** Avatar choices of the player profile. */
export type AvatarId = keyof typeof AVATAR_ICONS;

/** Older profiles stored an emoji as avatar. */
const LEGACY_AVATARS: Readonly<Record<string, AvatarId>> = {
  '🦊': 'dog',
  '🐙': 'fish',
  '🦄': 'deer',
  '🐸': 'rabbit',
  '🐼': 'bear',
  '🦖': 'ghost',
  '🐝': 'butterfly',
  '🤖': 'robot',
  '👾': 'ghost',
  '🦉': 'bird',
  '🐬': 'fish',
  '🧽': 'brain',
};

/** XP for solving a level. Each extra star (solution not seen, bonus) adds {@link XP_STAR}. */
export const XP_SOLVE = 100;
export const XP_STAR = 50;

/** Ranks in ascending order of XP. */
export const RANKS: readonly Rank[] = [
  { xp: 0, icon: 'i-mingcute-drop-line', name: 'Schwamm-Neuling' },
  { xp: 150, icon: 'i-mingcute-sparkles-line', name: 'Funken-Finder' },
  { xp: 400, icon: 'i-mingcute-flash-line', name: 'Neuronen-Zünder' },
  { xp: 800, icon: 'i-mingcute-link-line', name: 'Synapsen-Schmied' },
  { xp: 1300, icon: 'i-mingcute-brain-line', name: 'Cortex-Coder' },
  { xp: 1900, icon: 'i-mingcute-terminal-line', name: 'Gehirn-Hacker' },
  { xp: 2600, icon: 'i-mingcute-vip-2-line', name: 'Schwamm-Meister' },
];

/** All badges with their display data. */
export const BADGES = {
  hallo: {
    icon: 'i-mingcute-wave-hand-line',
    title: 'Hallo Schwammhirn',
    description: 'Dein erstes Programm gestartet',
  },
  erstes: { icon: 'i-mingcute-bulb-line', title: 'Erstes Licht', description: 'Level 1 geschafft' },
  fehler: {
    icon: 'i-mingcute-bug-line',
    title: 'Fehlerjäger',
    description: 'Einen Fehler im Code gefunden und repariert',
  },
  allein: {
    icon: 'i-mingcute-user-star-line',
    title: 'Ganz allein',
    description: 'Ein Level ohne Hinweise und ohne Lösung geschafft',
  },
  dreisterne: {
    icon: 'i-mingcute-star-line',
    title: 'Drei Sterne',
    description: 'Ein Level mit allen drei Sternen',
  },
  hardware: {
    icon: 'i-mingcute-plugin-line',
    title: 'Echte Hardware',
    description: 'Dein Schwammhirn-Badge verbunden',
  },
  taster: {
    icon: 'i-mingcute-finger-press-line',
    title: 'Drück mich!',
    description: 'Den Taster am echten Badge gedrückt',
  },
  welt: {
    icon: 'i-mingcute-earth-line',
    title: 'Welt erobert',
    description: 'Alle Level einer Welt geschafft',
  },
  profi: {
    icon: 'i-mingcute-certificate-line',
    title: 'Profi',
    description: 'Fünf Profi-Aufgaben geschafft',
  },
  lang: {
    icon: 'i-mingcute-paper-line',
    title: 'Vielschreiber',
    description: 'Ein Programm mit mindestens 20 Zeilen gestartet',
  },
  forscher: {
    icon: 'i-mingcute-flask-line',
    title: 'Forscher',
    description: 'Im Labor ein eigenes Programm gestartet',
  },
  badge: {
    icon: 'i-mingcute-upload-2-line',
    title: 'Für immer',
    description: 'Ein Programm aufs Badge gespeichert',
  },
  meister: {
    icon: 'i-mingcute-vip-2-line',
    title: 'Schwamm-Meister',
    description: 'Alle Level geschafft',
  },
} as const satisfies Record<string, BadgeInfo>;

/** Ids of the badges a player can earn. */
export type BadgeId = keyof typeof BADGES;

/** Real levels; the free lab does not count. */
export const LEVELS: readonly Lesson[] = LESSONS.filter((lesson) => lesson.free !== true);

const NO_PROGRESS: Readonly<LevelProgress> = {};

function isAvatarId(value: string): value is AvatarId {
  return Object.hasOwn(AVATAR_ICONS, value);
}

/** Avatars in the order of the picker. */
export const AVATARS: readonly AvatarId[] = Object.keys(AVATAR_ICONS).filter((key) =>
  isAvatarId(key),
);

function isStoredProfile(value: unknown): value is { name: string; avatar: string } {
  return isRecord(value) && isString(value.name) && isString(value.avatar);
}

function isProgress(value: unknown): value is Progress {
  return isRecord(value) && isRecord(value.levels) && isRecord(value.badges);
}

function loadProfile(): Profile | null {
  const stored = loadValue(
    'profile',
    null,
    (value): value is { name: string; avatar: string } | null =>
      value === null || isStoredProfile(value),
  );
  if (stored === null) return null;
  const avatar = isAvatarId(stored.avatar)
    ? stored.avatar
    : (LEGACY_AVATARS[stored.avatar] ?? 'brain');
  return { name: stored.name, avatar };
}

let profile = loadProfile();
const progress = loadValue('progress', { levels: {}, badges: {} }, isProgress);
const listeners = new Set<ChangeListener>();

function saveProgress(): void {
  saveValue('progress', progress);
}

function notifyChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function editableLevel(id: string): LevelProgress {
  const existing = progress.levels[id];
  if (existing !== undefined) return existing;
  const created: LevelProgress = {};
  progress.levels[id] = created;
  return created;
}

function isSolved(id: string): boolean {
  return progress.levels[id]?.solved !== undefined;
}

/** Returns the player profile, or null for a guest. */
export function getProfile(): Profile | null {
  return profile;
}

/** Returns the progress of a level without creating an entry. */
export function levelProgress(id: string): Readonly<LevelProgress> {
  return progress.levels[id] ?? NO_PROGRESS;
}

/** Returns the time each badge was earned, keyed by badge id. Unearned badges are missing. */
export function earnedBadges(): Readonly<Partial<Record<string, number>>> {
  return progress.badges;
}

/** Registers a listener that is called after every profile or progress change. */
export function subscribe(listener: ChangeListener): void {
  listeners.add(listener);
}

/** Counts the stars of a level (0 to 3): solved, solution not seen, bonus done. */
export function stars(id: string): number {
  const level = progress.levels[id];
  if (level?.solved === undefined) return 0;
  return 1 + (level.sawSolution === true ? 0 : 1) + (level.profi === true ? 1 : 0);
}

/** Returns the XP a level is worth right now, 0 if unsolved. */
export function xpOf(id: string): number {
  return isSolved(id) ? XP_SOLVE + (stars(id) - 1) * XP_STAR : 0;
}

export function totalXp(): number {
  return LEVELS.reduce((sum, lesson) => sum + xpOf(lesson.id), 0);
}

export function totalStars(): number {
  return LEVELS.reduce((sum, lesson) => sum + stars(lesson.id), 0);
}

export function solvedCount(): number {
  return LEVELS.filter((lesson) => isSolved(lesson.id)).length;
}

/** Finds the rank for an amount of XP, together with its index and the next rank. */
export function rankOf(xp: number): RankStatus {
  let index = 0;
  while (index + 1 < RANKS.length && xp >= (RANKS[index + 1]?.xp ?? Infinity)) {
    index += 1;
  }
  const rank = RANKS[index] ?? RANKS[0] ?? { xp: 0, icon: 'i-mingcute-drop-line', name: '' };
  return { ...rank, index, next: RANKS[index + 1] ?? null };
}

/**
 * Checks whether a level can be played: its predecessor is solved, it is the lab, or teacher mode
 * is on.
 */
export function isUnlocked(index: number, teacher: boolean): boolean {
  const lesson = LESSONS[index];
  if (teacher || lesson?.free === true || index === 0) return true;
  const previous = LESSONS[index - 1];
  return previous !== undefined && isSolved(previous.id);
}

/** Returns the index of the first unsolved level. */
export function currentIndex(): number {
  const index = LESSONS.findIndex((lesson) => lesson.free !== true && !isSolved(lesson.id));
  return index < 0 ? LESSONS.length - 1 : index;
}

/** Awards a badge once and announces it. Returns false if it was already earned. */
export function award(id: BadgeId): boolean {
  if (progress.badges[id] !== undefined) return false;
  progress.badges[id] = Date.now();
  saveProgress();
  const badge = BADGES[id];
  toast(
    `<span class="big">${icon(badge.icon)}</span><div><b>Abzeichen: ${badge.title}</b><br>${badge.description}</div>`,
    'badge',
  );
  notifyChange();
  return true;
}

/**
 * Records a solved challenge and awards the related badges.
 * @returns Details for the level complete dialog; `first` is false if it was solved before.
 */
export function solve(id: string): SolveResult {
  const level = editableLevel(id);
  if (level.solved !== undefined) return { first: false };
  const xpBefore = totalXp();
  const rankBefore = rankOf(xpBefore);
  level.solved = Date.now();
  saveProgress();
  const xpAfter = totalXp();
  const rankAfter = rankOf(xpAfter);
  if (id === LESSONS[0]?.id) {
    award('erstes');
  }
  if (level.usedHint !== true && level.sawSolution !== true) {
    award('allein');
  }
  const lesson = LESSONS.find((candidate) => candidate.id === id);
  const worldDone = LEVELS.filter((candidate) => candidate.chapter === lesson?.chapter).every(
    (candidate) => isSolved(candidate.id),
  );
  if (worldDone) {
    award('welt');
  }
  if (solvedCount() === LEVELS.length) {
    award('meister');
  }
  notifyChange();
  return {
    first: true,
    stars: stars(id),
    xpGained: xpAfter - xpBefore,
    rankUp: rankAfter.index > rankBefore.index,
    rank: rankAfter,
  };
}

/** Ticks the bonus task of a level on or off. */
export function setProfi(id: string, done: boolean): void {
  const before = totalXp();
  editableLevel(id).profi = done;
  saveProgress();
  const gained = totalXp() - before;
  if (done && gained > 0) {
    toast(
      `<span class="big">${icon('i-mingcute-star-fill')}</span><div><b>Profi-Aufgabe!</b><br>+${gained} XP</div>`,
    );
  }
  if (done && stars(id) === 3) {
    award('dreisterne');
  }
  const profiCount = LEVELS.filter((lesson) => progress.levels[lesson.id]?.profi === true).length;
  if (profiCount >= 5) {
    award('profi');
  }
  notifyChange();
}

/** Marks a milestone of a level once. */
export function mark(id: string, flag: LevelFlag): void {
  const level = editableLevel(id);
  if (level[flag] === true) return;
  level[flag] = true;
  saveProgress();
}

/** Creates or updates the player profile. The name is trimmed to 20 characters. */
export function setProfile(name: string, avatar: AvatarId): void {
  profile = { name: name.trim().slice(0, 20), avatar };
  saveValue('profile', profile);
  notifyChange();
}

/** Returns the player name the way the badge font can show it: uppercase, no umlauts, no quotes. */
export function badgeName(): string {
  const name = (profile?.name ?? 'Schwammhirn')
    .toUpperCase()
    .replaceAll('Ä', 'A')
    .replaceAll('Ö', 'O')
    .replaceAll('Ü', 'U')
    .replaceAll('ß', 'SS');
  const cleaned = name.replaceAll(/["\\]/g, '').replaceAll(/[^\x20-\x5A]/g, '?');
  return cleaned === '' ? 'SCHWAMMHIRN' : cleaned;
}

/** Replaces the `{{NAME}}` placeholder of lesson code with the badge safe player name. */
export function fillPlayerName(code: string | undefined): string {
  return (code ?? '').replaceAll('{{NAME}}', badgeName());
}

/**
 * Logs out: deletes profile, progress and saved code.
 * @throws {DOMException} If localStorage is not accessible.
 */
export function resetAll(): void {
  clearAllValues();
}
