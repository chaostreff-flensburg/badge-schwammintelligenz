import { compareVersions } from './firmwareVersion';

/** Group of a changelog entry, see firmware/CHANGELOG.yml. */
export type ChangeGroup = 'neu' | 'verbessert' | 'geaendert' | 'behoben';

/** Groups in display order with their headings. */
export const CHANGE_GROUPS: readonly { readonly group: ChangeGroup; readonly title: string }[] = [
  { group: 'neu', title: 'Neu' },
  { group: 'verbessert', title: 'Verbessert' },
  { group: 'geaendert', title: 'Geändert' },
  { group: 'behoben', title: 'Behoben' },
];

/** One bullet point. The text uses inline Markdown, see {@link renderInlineMarkdown}. */
export interface ChangelogItem {
  readonly text: string;
  /** Big change, shown under "Highlights" above the groups. */
  readonly highlight: boolean;
}

/** Bullet points of one group. */
export interface ChangelogGroup {
  readonly group: ChangeGroup;
  readonly items: readonly ChangelogItem[];
}

/** Changes of one firmware release. */
export interface ChangelogEntry {
  /** Version like `1.1.0`. */
  readonly version: string;
  /** Release date as `YYYY-MM-DD`. */
  readonly date: string;
  /** Visible changes, empty for releases without visible changes. */
  readonly changes: readonly ChangelogGroup[];
}

/**
 * Picks the releases worth showing: newer than `installed` (all if null), with visible changes.
 * @param changelog Entries, newest first.
 * @param installed Version on the badge, or null for the whole changelog.
 */
export function visibleEntries(
  changelog: readonly ChangelogEntry[],
  installed: string | null,
): ChangelogEntry[] {
  return changelog.filter(
    (entry) =>
      entry.changes.length > 0 &&
      (installed === null || compareVersions(entry.version, installed) > 0),
  );
}

/** Formats `YYYY-MM-DD` as German date without time zone surprises. */
export function formatChangelogDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const SAFE_HREF = /^(?:https?:\/\/|\/)/;

function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

function renderEmphasis(text: string): string {
  return escapeHtml(text)
    .replaceAll(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/(^|[^\w*])\*(?=\S)(.+?)\*(?![\w*])/g, '$1<em>$2</em>')
    .replaceAll(/(^|[^\w])_(?=\S)(.+?)_(?!\w)/g, '$1<em>$2</em>');
}

/**
 * Renders the Markdown subset of the changelog to HTML: `**bold**`, `*italic*` or `_italic_` and
 * `[links](https://…)`. Everything else is escaped, links only allow http(s) and site paths.
 * @param source One line of Markdown.
 * @returns Safe HTML for `innerHTML`.
 */
export function renderInlineMarkdown(source: string): string {
  let html = '';
  let last = 0;
  for (const match of source.matchAll(LINK)) {
    const [whole, label = '', href = ''] = match;
    html += renderEmphasis(source.slice(last, match.index));
    html += SAFE_HREF.test(href)
      ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${renderEmphasis(label)}</a>`
      : renderEmphasis(whole);
    last = match.index + whole.length;
  }
  return html + renderEmphasis(source.slice(last));
}
