import { iconElement } from '../shared/dom';
import type { IconClass } from '../shared/dom';

const MAX_NODES = 1500;

/** Style of a line in the output panel. */
export type OutputStyle = 'err' | 'raw' | 'sys' | 'win';

/** Output panel below the board that shows `print()` output and run messages. */
export class OutputPanel {
  private readonly element: HTMLElement;

  /** Wraps the `<pre>` element that receives the output. */
  constructor(element: HTMLElement) {
    this.element = element;
  }

  /** Removes all output. */
  clear(): void {
    this.element.textContent = '';
  }

  /**
   * Appends text and keeps the panel scrolled to the bottom.
   * @param text Text to append; leading line breaks stay in front of the icon.
   */
  append(text: string, style?: OutputStyle, iconClass?: IconClass): void {
    const span = document.createElement('span');
    if (style !== undefined) {
      span.className = style;
    }
    if (iconClass === undefined) {
      span.textContent = text;
    } else {
      const leadingBreaks = /^\n*/.exec(text)?.[0] ?? '';
      span.append(leadingBreaks, iconElement(iconClass), ` ${text.slice(leadingBreaks.length)}`);
    }
    this.element.append(span);
    while (this.element.childNodes.length > MAX_NODES && this.element.firstChild !== null) {
      this.element.firstChild.remove();
    }
    this.element.scrollTop = this.element.scrollHeight;
  }
}
