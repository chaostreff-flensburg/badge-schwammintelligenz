import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Plugin } from 'vite';
import { parse } from 'yaml';

import { CHANGE_GROUPS } from '../src/shared/changelog';
import type {
  ChangeGroup,
  ChangelogEntry,
  ChangelogGroup,
  ChangelogItem,
} from '../src/shared/changelog';
import { compareVersions } from '../src/shared/firmwareVersion';

const VIRTUAL_ID = 'virtual:firmware-changelog';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GROUP_NAMES: readonly string[] = CHANGE_GROUPS.map(({ group }) => group);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expectKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new Error(
      `${where}: unknown key(s) ${unknown.join(', ')}, allowed: ${allowed.join(', ')}`,
    );
  }
}

function isChangeGroup(name: unknown): name is ChangeGroup {
  return typeof name === 'string' && GROUP_NAMES.includes(name);
}

function parseItem(raw: unknown, where: string): ChangelogItem {
  if (typeof raw === 'string' && raw.trim() !== '') return { text: raw.trim(), highlight: false };
  if (isRecord(raw)) {
    expectKeys(raw, ['highlight'], where);
    if (typeof raw.highlight === 'string' && raw.highlight.trim() !== '') {
      return { text: raw.highlight.trim(), highlight: true };
    }
  }
  throw new Error(
    `${where}: expected a text or "highlight: text" (quote texts with ": " or a leading *)`,
  );
}

function parseGroup(raw: unknown, where: string): ChangelogGroup {
  if (!isRecord(raw)) throw new Error(`${where}: expected "group" and "items"`);
  expectKeys(raw, ['group', 'items'], where);
  if (!isChangeGroup(raw.group)) {
    throw new Error(`${where}: group must be one of ${GROUP_NAMES.join(', ')}`);
  }
  const group = raw.group;
  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    throw new Error(`${where} (${group}): items must be a non-empty list`);
  }
  return {
    group,
    items: raw.items.map((item: unknown, index) =>
      parseItem(item, `${where} (${group}) item ${index + 1}`),
    ),
  };
}

function parseEntry(raw: unknown, index: number): ChangelogEntry {
  const where = `entry ${index + 1}`;
  if (!isRecord(raw)) throw new Error(`${where}: expected version, date and changes`);
  expectKeys(raw, ['version', 'date', 'changes'], where);
  const { version, date, changes } = raw;
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new Error(`${where}: version must be a quoted 'X.Y.Z' string`);
  }
  if (typeof date !== 'string' || !DATE_PATTERN.test(date)) {
    throw new Error(`${where} (${version}): date must be YYYY-MM-DD`);
  }
  if (!Array.isArray(changes)) {
    throw new TypeError(`${where} (${version}): changes must be a list, [] if empty`);
  }
  const groups = changes.map((group: unknown, groupIndex) =>
    parseGroup(group, `${where} (${version}) group ${groupIndex + 1}`),
  );
  const names = groups.map(({ group }) => group);
  if (new Set(names).size !== names.length) {
    throw new Error(`${where} (${version}): each group may appear only once`);
  }
  // Keep the fixed display order, whatever order the file uses.
  groups.sort((left, right) => GROUP_NAMES.indexOf(left.group) - GROUP_NAMES.indexOf(right.group));
  return { version, date, changes: groups };
}

/**
 * Parses and validates the firmware changelog.
 * @param source Contents of CHANGELOG.yml.
 * @param firmwareVersion FIRMWARE_VERSION from version.h, the newest entry must match it.
 * @throws {Error} With the position of the first problem.
 */
export function parseChangelog(source: string, firmwareVersion: string): ChangelogEntry[] {
  const raw: unknown = parse(source);
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('expected a non-empty list of releases');
  }
  const entries = raw.map((entry: unknown, index) => parseEntry(entry, index));
  entries.forEach((entry, index) => {
    const older = entries[index + 1];
    if (older !== undefined && compareVersions(entry.version, older.version) <= 0) {
      throw new Error(
        `${entry.version} must be newer than the entry below it (${older.version}), newest first`,
      );
    }
  });
  if (entries[0]?.version !== firmwareVersion) {
    throw new Error(
      `newest entry is ${entries[0]?.version ?? 'missing'}, but firmware/version.h says ${firmwareVersion}`,
    );
  }
  return entries;
}

/** Reads FIRMWARE_VERSION from firmware/version.h. */
export function readFirmwareVersion(versionHeader: string): string {
  const version = /^#define FIRMWARE_VERSION "([^"]+)"$/m.exec(versionHeader)?.[1];
  if (version === undefined) throw new Error('FIRMWARE_VERSION not found in firmware/version.h');
  return version;
}

/**
 * Provides firmware/CHANGELOG.yml as the module `virtual:firmware-changelog`, validated at build
 * time so a broken changelog fails the build instead of the page.
 * @param firmwareDir Path of the firmware directory.
 */
export function firmwareChangelog(firmwareDir: string): Plugin {
  const changelogPath = resolve(firmwareDir, 'CHANGELOG.yml');
  const versionPath = resolve(firmwareDir, 'version.h');
  return {
    name: 'firmware-changelog',
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      this.addWatchFile(changelogPath);
      this.addWatchFile(versionPath);
      try {
        const version = readFirmwareVersion(readFileSync(versionPath, 'utf8'));
        const entries = parseChangelog(readFileSync(changelogPath, 'utf8'), version);
        return `export default ${JSON.stringify(entries)};`;
      } catch (error) {
        throw new Error(
          `firmware/CHANGELOG.yml: ${error instanceof Error ? error.message : String(error)}`,
          {
            cause: error,
          },
        );
      }
    },
  };
}
