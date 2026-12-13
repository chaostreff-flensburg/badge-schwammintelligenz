import changelog from 'virtual:firmware-changelog';

import {
  CHANGE_GROUPS,
  formatChangelogDate,
  renderInlineMarkdown,
  visibleEntries,
} from '../shared/changelog';
import type { ChangelogEntry, ChangelogItem } from '../shared/changelog';
import { requireElement } from '../shared/dom';
import { compareVersions } from '../shared/firmwareVersion';

/** Inputs of {@link setupChangelogDialog}. */
export interface ChangelogDialogOptions {
  /** Called when "Jetzt flashen" was pressed, after the dialog closed. */
  readonly onFlash: () => void;
}

/** The "Neue Firmware" / "Was ist neu" popup. */
export interface ChangelogDialog {
  /**
   * Offers an update: lists the releases newer than the badge's firmware.
   * @param installed Firmware on the badge, or null if it is too old to report one.
   * @param offered Firmware the flash button installs.
   */
  showUpdate(installed: string | null, offered: string): void;
  /**
   * Shows the whole changelog.
   * @param installed Firmware on the connected badge for the intro, null if unknown.
   */
  showAll(installed: string | null): void;
}

/** Firmware before 1.1.0 reports no version; it matches the first changelog entry. */
const LEGACY_FIRMWARE = '1.0.0';

function list(items: readonly ChangelogItem[], className?: string): HTMLUListElement {
  const element = document.createElement('ul');
  if (className !== undefined) {
    element.className = className;
  }
  for (const item of items) {
    const entry = document.createElement('li');
    entry.innerHTML = renderInlineMarkdown(item.text);
    element.append(entry);
  }
  return element;
}

function heading(tag: 'h3' | 'h4', text: string): HTMLHeadingElement {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function renderEntry(entry: ChangelogEntry): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const title = heading('h3', `Version ${entry.version}`);
  const date = document.createElement('small');
  date.textContent = formatChangelogDate(entry.date);
  title.append(date);
  fragment.append(title);
  const highlights = entry.changes.flatMap(({ items }) => items.filter((item) => item.highlight));
  if (highlights.length > 0) {
    fragment.append(heading('h4', 'Highlights'), list(highlights, 'highlights'));
  }
  for (const { group, title: groupTitle } of CHANGE_GROUPS) {
    const items = entry.changes
      .find((change) => change.group === group)
      ?.items.filter((item) => !item.highlight);
    if (items !== undefined && items.length > 0) {
      fragment.append(heading('h4', groupTitle), list(items));
    }
  }
  return fragment;
}

function canFlash(): boolean {
  return 'serial' in navigator && window.isSecureContext;
}

/** Wires the changelog popup of the control page. */
export function setupChangelogDialog(options: ChangelogDialogOptions): ChangelogDialog {
  const dialog = requireElement('changelogDlg', HTMLDialogElement);
  const title = requireElement('changelogTitle', HTMLElement);
  const intro = requireElement('changelogIntro', HTMLElement);
  const body = requireElement('changelogBody', HTMLElement);
  const flashHint = requireElement('changelogFlashHint', HTMLElement);
  const flashButton = requireElement('changelogFlash', HTMLButtonElement);
  const closeButton = requireElement('changelogClose', HTMLButtonElement);

  const open = (
    headingText: string,
    introText: string,
    entries: readonly ChangelogEntry[],
  ): void => {
    title.textContent = headingText;
    intro.textContent = introText;
    intro.hidden = introText === '';
    body.replaceChildren(...entries.map((entry) => renderEntry(entry)));
    body.scrollTop = 0;
    if (!dialog.open) {
      dialog.showModal();
    }
  };

  flashButton.addEventListener('click', () => {
    dialog.close();
    options.onFlash();
  });
  closeButton.addEventListener('click', () => {
    dialog.close();
  });

  return {
    showUpdate: (installed, offered) => {
      // The changelog can be ahead of the exported binaries, only list what the flash button installs.
      const entries = visibleEntries(changelog, installed ?? LEGACY_FIRMWARE).filter(
        (entry) => compareVersions(entry.version, offered) <= 0,
      );
      const current =
        installed === null ? 'eine ältere Firmware' : `die Firmware-Version ${installed}`;
      open(
        `Neue Firmware ${offered} für dein Badge`,
        `Auf deinem Badge läuft ${current}. Das ist neu:`,
        entries,
      );
      const flashable = canFlash();
      flashButton.hidden = !flashable;
      flashHint.hidden = flashable;
      flashHint.textContent = flashable
        ? ''
        : 'Zum Flashen das Badge per USB-Kabel an einen Computer mit Chrome oder Edge anschließen.';
    },
    showAll: (installed) => {
      open(
        'Was ist neu',
        installed === null ? '' : `Auf deinem Badge läuft die Firmware-Version ${installed}.`,
        visibleEntries(changelog, null),
      );
      flashButton.hidden = true;
      flashHint.hidden = true;
    },
  };
}
