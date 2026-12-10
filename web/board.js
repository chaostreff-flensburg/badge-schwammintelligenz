// Platine 1:1 aus led_map.js zeichnen. Geteilt von index.html (Steuerung) und code.html (Programmieren).
// Braucht led_map.js davor.
function createBoard(cv) {
  const ctx = cv.getContext('2d');
  cv.height = Math.round(cv.width / BOARD_ASPECT);
  const PAD = 10;
  const sx = v => PAD + v / 255 * (cv.width - 2 * PAD);
  const sy = v => PAD + v / 255 * (cv.height - 2 * PAD);
  const mm = cv.width / 100; // Pixel pro Millimeter (Platine ist ~100 mm breit)

  const boardPath = new Path2D();
  for (const poly of BOARD_OUTLINE) {
    boardPath.moveTo(sx(poly[0]), sy(poly[1]));
    for (let i = 2; i < poly.length; i += 2) boardPath.lineTo(sx(poly[i]), sy(poly[i + 1]));
    boardPath.closePath();
  }

  // frame: 0..255 je LED, brightScale: 0..1
  function draw(frame, brightScale = 1) {
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#f0c010';
    ctx.fill(boardPath);
    ctx.strokeStyle = '#8a6d00';
    ctx.lineWidth = 1.5;
    ctx.stroke(boardPath);
    ctx.fillStyle = '#1a1a14';
    for (const [x, y, r] of BOARD_HOLES) { ctx.beginPath(); ctx.arc(sx(x), sy(y), r / 255 * (cv.width - 2 * PAD), 0, 7); ctx.fill(); }
    for (let i = 0; i < LED_XY.length; i++) {
      const v = frame[i] / 255 * brightScale, x = sx(LED_XY[i][0]), y = sy(LED_XY[i][1]);
      if (v > 0.02) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, 3.5 * mm);
        g.addColorStop(0, `rgba(255,255,240,${v})`);
        g.addColorStop(0.3, `rgba(255,250,200,${v * 0.6})`);
        g.addColorStop(1, 'rgba(255,240,180,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, 3.5 * mm, 0, 7); ctx.fill();
      }
      ctx.fillStyle = v > 0.02 ? '#fffdf0' : '#c9a200';
      ctx.fillRect(x - 0.35 * mm, y - 0.2 * mm, 0.7 * mm, 0.4 * mm); // XL-0201: 0,7 x 0,4 mm
    }
  }

  // LED unter dem Zeiger, -1 wenn keine in der Nähe
  function ledAt(e) {
    const r = cv.getBoundingClientRect();
    const x = (e.clientX - r.left) * cv.width / r.width, y = (e.clientY - r.top) * cv.height / r.height;
    let best = -1, bd = (4 * mm) ** 2;
    for (let i = 0; i < LED_XY.length; i++) {
      const d = (sx(LED_XY[i][0]) - x) ** 2 + (sy(LED_XY[i][1]) - y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  return { ctx, draw, ledAt, sx, sy, mm };
}
