/**
 * UnoCSS class of a MingCute icon, for example `i-mingcute-play-line`.
 * Always write the full class name as a literal so the UnoCSS scanner bundles the icon.
 */
export type IconClass = `i-mingcute-${string}`;

/** Builds the markup of a decorative icon for `innerHTML` and template strings. */
export function icon(iconClass: IconClass): string {
  return `<i class="ic ${iconClass}" aria-hidden="true"></i>`;
}

/** Creates a decorative icon element. */
export function iconElement(iconClass: IconClass): HTMLElement {
  const element = document.createElement('i');
  element.className = `ic ${iconClass}`;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

/** Extracts a human readable message from any thrown value. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Checks whether a thrown value is a `DOMException` with the given name, e.g. `NotFoundError`. */
export function isDomException(error: unknown, name: string): boolean {
  return error instanceof DOMException && error.name === name;
}

/** Constructor of a DOM element class, used for runtime type checks. */
export type ElementType<T extends Element> = abstract new () => T;

/**
 * Returns the element with the given id, checked against the expected class.
 * @throws {TypeError} If no element has this id or it has a different type.
 */
export function requireElement<T extends HTMLElement>(id: string, type: ElementType<T>): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new TypeError(`Element #${id} is missing or not a ${type.name}`);
  }
  return element;
}

/**
 * Returns the first descendant matching a selector, checked against the expected class.
 * @throws {TypeError} If nothing matches or the match has a different type.
 */
export function requireChild<T extends Element>(
  parent: ParentNode,
  selector: string,
  type: ElementType<T>,
): T {
  const element = parent.querySelector(selector);
  if (!(element instanceof type)) {
    throw new TypeError(`Element ${selector} is missing or not a ${type.name}`);
  }
  return element;
}

/** Returns all descendants matching a selector that are instances of the given class. */
export function queryAll<T extends Element>(
  parent: ParentNode,
  selector: string,
  type: ElementType<T>,
): T[] {
  return Array.from(parent.querySelectorAll(selector)).filter(
    (element): element is T => element instanceof type,
  );
}

/** Formats bytes as lowercase two-digit hex, as the badge protocol expects. */
export function toHex(bytes: Iterable<number>): string {
  let hex = '';
  for (const value of bytes) {
    hex += value.toString(16).padStart(2, '0');
  }
  return hex;
}

/** Picks a random integer in the range [0, count). */
export function randomIndex(count: number): number {
  return Math.floor(Math.random() * count);
}
