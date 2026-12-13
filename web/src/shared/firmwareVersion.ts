/** Firmware and protocol version a badge reported on the `version` command. */
export interface BadgeVersion {
  /** Firmware version, for example `1.1.0`. */
  readonly firmware: string;
  /** Protocol level, raised with every new or changed command. See firmware/version.h. */
  readonly protocol: number;
}

/** Protocol level of firmware older than 1.1.0, which does not know the `version` command. */
export const LEGACY_PROTOCOL = 1;
/** First protocol level that streams `mirror on` frames over USB serial too. */
export const USB_MIRROR_PROTOCOL = 2;
/**
 * First protocol level with the `prog` commands: Python programs are stored on the badge and run
 * there without a computer, in the badge mode `code`.
 */
export const BADGE_PROGRAM_PROTOCOL = 3;

const VERSION_REPLY = /^version fw=(\S+) proto=(\d+)/;

/**
 * Reads the reply to the `version` command.
 * @param line A reply line of the badge.
 * @returns The reported version, `legacy` if the firmware does not know the command, or null if
 * the line is unrelated.
 */
export function parseVersionReply(line: string): BadgeVersion | 'legacy' | null {
  if (line === 'err unknown: version') return 'legacy';
  const match = VERSION_REPLY.exec(line);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { firmware: match[1], protocol: Number(match[2]) };
}

/**
 * Compares two dotted version numbers like `1.10.0` and `1.9.2` numerically.
 * @returns A negative number if `left` is older, 0 if equal, a positive number if it is newer.
 */
export function compareVersions(left: string, right: string): number {
  const partsA = left.split('.').map(Number);
  const partsB = right.split('.').map(Number);
  for (let index = 0; index < Math.max(partsA.length, partsB.length); index += 1) {
    const difference = (partsA[index] ?? 0) - (partsB[index] ?? 0);
    if (Number.isNaN(difference)) return left.localeCompare(right);
    if (difference !== 0) return difference;
  }
  return 0;
}
