/** Type guard used to validate values read back from storage. */
export type Guard<T> = (value: unknown) => value is T;

const PREFIX = 'schwamm.code.';

/**
 * Reads a JSON value from localStorage. Missing, unreadable or malformed values return `fallback`
 * without throwing, since storage is optional.
 * @param key Key without the shared prefix.
 * @param guard Checks the shape of the parsed value.
 */
export function loadValue<T>(key: string, fallback: T, guard: Guard<T>): T {
  let raw: string | null;
  try {
    raw = localStorage.getItem(PREFIX + key);
  } catch (error) {
    console.warn('localStorage is not readable', { key, error });
    return fallback;
  }
  if (raw === null) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn('Stored value is not valid JSON', { key, error });
    return fallback;
  }
  if (!guard(parsed)) {
    console.warn('Stored value has an unexpected shape', { key });
    return fallback;
  }
  return parsed;
}

/**
 * Writes a JSON value to localStorage. Failures are logged and not thrown, since progress is best
 * effort.
 * @param key Key without the shared prefix.
 */
export function saveValue(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (error) {
    console.warn('localStorage is not writable', { key, error });
  }
}

/**
 * Deletes every value under the shared prefix: profile, progress and saved code.
 * @throws {DOMException} If localStorage is not accessible.
 */
export function clearAllValues(): void {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PREFIX)) {
      localStorage.removeItem(key);
    }
  }
}

/** Checks for a non-null object that is not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isString(value: unknown): value is string {
  return typeof value === 'string';
}

/** Checks for an object whose values are all numbers. */
export function isNumberRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'number');
}
