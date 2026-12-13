const TOAST_VISIBLE_MS = 3800;
const TOAST_FADE_MS = 500;
const CONFETTI_LIFETIME_MS = 4000;
const CONFETTI_COLORS: readonly string[] = [
  '#f0c419',
  '#ff9e64',
  '#7fd67a',
  '#7fc8ff',
  '#c792ea',
  '#fffdf0',
];

function toastContainer(): HTMLElement {
  const existing = document.querySelector<HTMLElement>('#toasts');
  if (existing !== null) return existing;
  const container = document.createElement('div');
  container.id = 'toasts';
  document.body.append(container);
  return container;
}

/**
 * Shows a short notification in the bottom left corner.
 * @param html Trusted markup, inserted as HTML.
 * @param variant Extra class, for example `badge` for earned badges.
 */
export function toast(html: string, variant = ''): void {
  const element = document.createElement('div');
  element.className = `toast ${variant}`;
  element.innerHTML = html;
  toastContainer().append(element);
  window.setTimeout((): void => {
    element.classList.add('out');
  }, TOAST_VISIBLE_MS);
  window.setTimeout((): void => {
    element.remove();
  }, TOAST_VISIBLE_MS + TOAST_FADE_MS);
}

/** Lets `count` confetti pieces rain down over the page. */
export function confetti(count = 120): void {
  for (let index = 0; index < count; index += 1) {
    const piece = document.createElement('i');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.background = CONFETTI_COLORS[index % CONFETTI_COLORS.length] ?? '#fff';
    piece.style.animationDuration = `${1.8 + Math.random() * 1.6}s`;
    piece.style.animationDelay = `${Math.random() * 0.4}s`;
    piece.style.setProperty('--drift', `${(Math.random() * 2 - 1) * 30}vw`);
    piece.style.setProperty('--spin', `${(Math.random() * 4 - 2) * 360}deg`);
    document.body.append(piece);
    window.setTimeout((): void => {
      piece.remove();
    }, CONFETTI_LIFETIME_MS);
  }
}
