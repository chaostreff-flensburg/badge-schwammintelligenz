const TOAST_VISIBLE_MS = 3800;
const TOAST_FADE_MS = 500;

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
