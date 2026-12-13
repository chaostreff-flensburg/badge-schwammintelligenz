import type { BadgeLink } from '../shared/badgeLink';
import { toHex } from '../shared/dom';

/** Largest program the badge stores, in UTF-8 bytes (`BP_MAX_SOURCE` in the firmware). */
export const MAX_PROGRAM_BYTES = 16384;

/** Message of a program running on the badge, see the `prog` commands in the README. */
export type ProgramEvent =
  | { readonly kind: 'out'; readonly text: string }
  | {
      readonly kind: 'err';
      /** 1-based line number, 0 if unknown. */
      readonly line: number;
      /** Python exception type, for example `NameError`. */
      readonly type: string;
      readonly message: string;
    }
  | { readonly kind: 'done' }
  | { readonly kind: 'stopped' };

const CHUNK_BYTES = 128;
const REPLY_TIMEOUT_MS = 3000;
const DOWNLOAD_TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const ERROR_LINE = /^prog err (\d+) ([\w.]+)(?::\s?(.*))?$/;
const OFFSET_ERROR = /^err prog offset (\d+)$/;
const SOURCE_LINE = /^prog src (\d+) ([\da-f]*)$/i;
const SOURCE_END = /^prog src end (\d+) ([\da-f]{8})$/i;

let crcTable: Uint32Array | null = null;

/**
 * CRC-32 as in zlib (IEEE polynomial 0xEDB88320), the checksum of `prog end` and `prog get`.
 * @returns The checksum as unsigned 32-bit number.
 */
export function crc32(bytes: Uint8Array): number {
  if (crcTable === null) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function crcHex(bytes: Uint8Array): string {
  return crc32(bytes).toString(16).padStart(8, '0');
}

/** Turns an `err prog …` reply into a German message for kids. */
function uploadError(line: string): Error {
  if (line.startsWith('err prog size')) {
    return new Error('Das Programm ist zu lang fürs Badge (höchstens 16 KB).');
  }
  if (line.startsWith('err prog fs')) {
    return new Error('Der Speicher auf dem Badge klappt gerade nicht. Starte das Badge neu.');
  }
  if (line.startsWith('err prog crc') || line.startsWith('err prog hex')) {
    return new Error('Beim Übertragen ist etwas schiefgegangen. Versuch es nochmal.');
  }
  return new Error(`Das Badge meldet: ${line}`);
}

/** Sends a command and resolves with the first reply that starts with `ok prog` or `err prog`. */
async function request(link: BadgeLink, command: string, okPrefix: string): Promise<string> {
  const reply = link.waitForLine(
    (line) => line.startsWith(okPrefix) || line.startsWith('err prog'),
    REPLY_TIMEOUT_MS,
  );
  await link.send(command);
  return reply;
}

/**
 * Stores a program on the badge as `/prog.py` and starts it there.
 * @param onProgress Called with the transferred fraction from 0 to 1.
 * @throws {Error} With a German message if the program is too long or the transfer fails.
 */
export async function uploadProgram(
  link: BadgeLink,
  code: string,
  onProgress: (fraction: number) => void,
): Promise<void> {
  const bytes = new TextEncoder().encode(code);
  if (bytes.length > MAX_PROGRAM_BYTES) {
    throw new Error('Das Programm ist zu lang fürs Badge (höchstens 16 KB).');
  }
  if (bytes.length === 0) throw new Error('Im Editor steht noch kein Programm.');
  onProgress(0);
  const begin = await request(link, `prog begin ${bytes.length}`, 'ok prog begin');
  if (!begin.startsWith('ok')) throw uploadError(begin);
  let offset = 0;
  let retries = 0;
  while (offset < bytes.length) {
    const chunk = bytes.subarray(offset, offset + CHUNK_BYTES);
    const next = offset + chunk.length;
    const reply = await request(link, `prog data ${offset} ${toHex(chunk)}`, 'ok prog data');
    const resendFrom = OFFSET_ERROR.exec(reply)?.[1];
    if (reply === `ok prog data ${next}`) {
      offset = next;
      retries = 0;
      onProgress(offset / bytes.length);
    } else if (resendFrom !== undefined && retries < MAX_RETRIES) {
      offset = Math.min(Number(resendFrom), bytes.length);
      retries += 1;
    } else {
      throw uploadError(reply);
    }
  }
  const end = await request(link, `prog end ${crcHex(bytes)}`, 'ok prog saved');
  if (!end.startsWith('ok')) throw uploadError(end);
}

/**
 * Reads the program stored on the badge.
 * @returns The program text, or null if the badge has no program.
 * @throws {Error} If the transfer fails or the checksum does not match.
 */
export async function downloadProgram(link: BadgeLink): Promise<string | null> {
  const parts: Uint8Array[] = [];
  let received = 0;
  const finished = link.waitForLine((line) => {
    const source = SOURCE_LINE.exec(line);
    if (source?.[1] !== undefined && source[2] !== undefined) {
      if (Number(source[1]) === received) {
        const hex = source[2];
        const chunk = new Uint8Array(hex.length / 2);
        for (let index = 0; index < chunk.length; index += 1) {
          chunk[index] = Number.parseInt(hex.slice(2 * index, 2 * index + 2), 16);
        }
        parts.push(chunk);
        received += chunk.length;
      }
      return false;
    }
    return SOURCE_END.test(line) || line.startsWith('err prog');
  }, DOWNLOAD_TIMEOUT_MS);
  await link.send('prog get');
  const last = await finished;
  if (last === 'err prog none') return null;
  const end = SOURCE_END.exec(last);
  if (end?.[1] === undefined || end[2] === undefined) throw uploadError(last);
  const bytes = new Uint8Array(received);
  let position = 0;
  for (const part of parts) {
    bytes.set(part, position);
    position += part.length;
  }
  if (Number(end[1]) !== bytes.length || crcHex(bytes) !== end[2].toLowerCase()) {
    throw new Error('Beim Übertragen ist etwas schiefgegangen. Versuch es nochmal.');
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Reads a message of the program running on the badge.
 * @returns The event, or null for unrelated lines.
 */
export function parseProgramLine(line: string): ProgramEvent | null {
  if (line === 'prog done') return { kind: 'done' };
  if (line === 'prog stopped') return { kind: 'stopped' };
  // Reply lines arrive trimmed, so an empty print() line comes as "prog out".
  if (line === 'prog out') return { kind: 'out', text: '' };
  if (line.startsWith('prog out ')) return { kind: 'out', text: line.slice('prog out '.length) };
  const error = ERROR_LINE.exec(line);
  if (error?.[1] === undefined || error[2] === undefined) return null;
  return { kind: 'err', line: Number(error[1]), type: error[2], message: error[3] ?? '' };
}
