import './styles/bon.scss';

/** Width of the thermal paper roll, keep in sync with `$paper-width` in `styles/bon.scss`. */
const PAPER_WIDTH_MM = 102;
const CSS_PIXELS_PER_MM = 96 / 25.4;
/** Extra length so the cutter does not clip the last line. */
const CUT_MARGIN_MM = 1;

/**
 * Sets the page length to the content height, so the printer cuts the receipt right after the
 * content. The title shows the length to check it against the 135 mm limit of the bag.
 */
function fitPageToContent(): void {
  const contentMm = document.body.getBoundingClientRect().height / CSS_PIXELS_PER_MM;
  const lengthMm = Math.ceil(contentMm) + CUT_MARGIN_MM;
  const pageStyle = document.createElement('style');
  pageStyle.textContent = `@page { size: ${PAPER_WIDTH_MM}mm ${lengthMm}mm; margin: 0; }`;
  document.head.append(pageStyle);
  document.title = `Schwammhirn – Bon (${lengthMm} mm)`;
}

fitPageToContent();
