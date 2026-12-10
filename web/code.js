// Lernseite code.html: Level (lessons.js), Spielstand (game.js), Editor (CodeMirror 5),
// Python (py.js), Simulation (board.js) und Live-Bild auf dem Badge (link.js).
// Ein Level zeigt immer nur einen Schritt: Lernen, (Aufwärmen), Challenge.
const $ = id => document.getElementById(id);
const TEACHER = new URLSearchParams(location.search).has('lehrer'); // ?lehrer: alles offen, Lösungen sofort
const SELFTEST = location.hash === '#selftest';
const API_NAMES = ['led', 'get', 'fill', 'clear', 'pos', 'nearest', 'area', 'button', 'text', 'scroll', 'textwidth',
  'sleep', 'sleep_ms', 'ticks_ms', 'ticks_diff', 'LEDS', 'AREAS', 'PATH'];
const PY_MODE = { name: 'python', version: 3, extra_builtins: API_NAMES };
const CHEERS = [
  'Dein Schwammhirn funkelt vor Stolz!',
  'Neuronen-Level aufgestiegen!',
  'Synapsen verbunden, weiter so!',
  'Das war echtes Programmieren.',
  'Dein Gehirn und das Schwammhirn sind jetzt beide schlauer.',
];
// Spickzettel: jede Zeile erscheint ab dem Level, in dem sie vorkommt
const CHEAT = [
  ['licht', 'from schwamm import *', 'holt alle Schwammhirn-Befehle'],
  ['licht', 'led(nr)', 'LED nr (0 bis 109) an'],
  ['licht', '# Kommentar', 'Notiz für Menschen, Python ignoriert alles hinter #'],
  ['variablen', 'led(nr, hell)', 'Helligkeit 0 (aus) bis 255 (ganz hell)'],
  ['variablen', 'hell = 200', 'Variable: ein Wert in einer Kiste mit Namen'],
  ['variablen', '+  -  *  /', 'rechnen'],
  ['variablen', 'print(a, b)', 'schreibt in die Ausgabe unter der Platine'],
  ['zeit', 'from time import sleep', 'holt den Warte-Befehl'],
  ['zeit', 'sleep(0.5)', 'eine halbe Sekunde warten'],
  ['for', 'for nr in range(5):', 'wiederholt den eingerückten Code, nr ist 0, 1, 2, 3, 4'],
  ['mathe', 'range(0, 110, 3)', 'zählen mit Start, Ende und Schrittweite'],
  ['mathe', '17 % 5', 'Rest beim Teilen (hier 2)'],
  ['while', 'while True:', `wiederholt für immer, bis ${icon('stop')} Stop`],
  ['while', 'fill(255), clear()', 'alle LEDs an, alle aus'],
  ['listen', 'form = [3, 17]', 'Liste, form[0] ist der erste Eintrag, len(form) die Länge'],
  ['schlange', 'form.append(x), form.pop(0)', 'hinten anhängen, vorne herausnehmen'],
  ['schlange', 'PATH', 'alle LEDs als Weg, Nachbarn liegen nebeneinander'],
  ['zufall', 'import random', 'holt den Würfel'],
  ['zufall', 'random.randint(1, 6)', 'Zufallszahl von 1 bis 6'],
  ['zufall', 'get(nr)', 'wie hell LED nr gerade ist'],
  ['wuerfel', 'if a == b:  else:', 'wenn … sonst …'],
  ['wuerfel', '==  !=  <  >', 'gleich, ungleich, kleiner, größer'],
  ['taster', 'button()', 'True, wenn der Taster seit dem letzten Mal gedrückt wurde'],
  ['funktionen', 'def blink(nr):', 'eigenen Befehl bauen'],
  ['pythagoras', 'x, y = pos(nr)', 'Platz der LED, x und y von 0 bis 255'],
  ['pythagoras', 'import math', 'math.sqrt(x) ist die Wurzel'],
  ['pythagoras', 'LEDS', 'Anzahl der LEDs: 110'],
  ['areale', 'area("Kleinhirn")', 'LEDs eines Hirnareals, AREAS sind alle Namen'],
  ['laufschrift', 'scroll("HALLO")', 'Text durchlaufen lassen'],
  ['laufschrift', 'text("HI", x)', 'Text ab Pixel x zeigen'],
];
const CODE_KEY = 'code3.'; // gespeicherter Code je Level; neuer Schlüssel, wenn sich die Startcodes grundlegend ändern
const opened = store.get('opened', {}); // id -> Zeitpunkt der ersten Öffnung (für die Lösungssperre)

// --- Zustand ---------------------------------------------------------------------------
const frame = new Uint8Array(LED_XY.length); // das Bild: Simulation und Badge zeigen genau das
let lessonIdx = 0;
let step = 'learn';        // 'learn' | 'warm' | 'task'
let run = null;            // { mode: 'lesson'|'example', code, history, prints, presses, done }
let lastRunError = false;  // für das Abzeichen "Fehlerjäger"
let hoverLed = -1;
let ignorePulse = 0;       // eigene "pulse"-Kommandos, deren "ok pulse" kein Tastendruck ist
const lesson = () => LESSONS[lessonIdx];
const levelState = l => Game.progress.levels[l.id] || {};
const fillName = code => (code || '').replaceAll('{{NAME}}', Game.badgeName());
const isUnlocked = i => Game.unlocked(i, TEACHER);
const indexOf = id => LESSONS.findIndex(l => l.id === id);

// --- Editor ----------------------------------------------------------------------------
const cm = CodeMirror($('editor'), {
  mode: PY_MODE, theme: 'schwamm', lineNumbers: true, indentUnit: 4, tabSize: 4, indentWithTabs: false,
  matchBrackets: true, autoCloseBrackets: true, viewportMargin: Infinity,
  extraKeys: {
    Tab: cm => {
      if (cm.somethingSelected()) { cm.indentSelection('add'); return; }
      cm.replaceSelection(' '.repeat(4 - (cm.getCursor().ch % 4)));
    },
    'Shift-Tab': 'indentLess',
    // Rücktaste in der Einrückung löscht bis zur vorigen Stufe
    Backspace: cm => {
      if (cm.somethingSelected()) return CodeMirror.Pass;
      const c = cm.getCursor(), before = cm.getLine(c.line).slice(0, c.ch);
      if (c.ch === 0 || !/^ +$/.test(before)) return CodeMirror.Pass;
      cm.replaceRange('', { line: c.line, ch: c.ch - ((c.ch % 4) || 4) }, c);
    },
    'Ctrl-Enter': () => startEditor(),
    'Cmd-Enter': () => startEditor(),
  },
});
let saveTimer = null, errLine = null;
cm.on('change', () => {
  clearErrLine();
  clearTimeout(saveTimer);
  const id = lesson().id;
  saveTimer = setTimeout(() => store.set(CODE_KEY + id, cm.getValue()), 300);
});
function clearErrLine() {
  if (errLine !== null) { cm.removeLineClass(errLine, 'background', 'cm-errline'); errLine = null; }
}
function highlight(pre, code) {
  pre.classList.add('cm-s-schwamm');
  CodeMirror.runMode(code, PY_MODE, pre);
}

// --- Ausgabe ---------------------------------------------------------------------------
const con = $('console');
function conClear() { con.textContent = ''; }
// ic: Icon vor dem Text (hinter führenden Zeilenumbrüchen)
function conAppend(text, cls, ic) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  if (ic) {
    const nl = text.match(/^\n*/)[0];
    span.append(nl, iconEl(ic), ' ' + text.slice(nl.length));
  } else span.textContent = text;
  con.appendChild(span);
  while (con.childNodes.length > 1500) con.removeChild(con.firstChild);
  con.scrollTop = con.scrollHeight;
}

// --- Spieler, Level-Leiste, Spickzettel ---------------------------------------------------------
function renderPlayer() {
  const p = Game.profile, xp = Game.totalXp(), r = Game.rankOf(xp);
  $('avatar').innerHTML = icon(p?.avatar || 'brain');
  $('playerName').textContent = p?.name || 'Gast';
  $('rankName').innerHTML = `${icon(r.icon)} ${r.name} · ${xp} XP`;
  $('xpFill').style.width = (r.next ? 100 * (xp - r.xp) / (r.next.xp - r.xp) : 100) + '%';
  $('profileBtn').title = r.next ? `Noch ${r.next.xp - xp} XP bis ${r.next.name}` : 'Höchster Rang!';
  $('levelNow').innerHTML = Game.solvedCount() === Game.LEVELS.length ? icon('check') : Game.currentIndex() + 1;
  $('levelMax').textContent = '/' + Game.LEVELS.length;
  $('starCount').textContent = Game.totalStars();
}

function renderMap() {
  const box = $('levels');
  box.innerHTML = '<span class="lbl">Level</span>';
  const cur = Game.currentIndex();
  LESSONS.forEach((l, i) => {
    if (i > 0 && LESSONS[i - 1].chapter !== l.chapter) box.insertAdjacentHTML('beforeend', '<span class="gap"></span>');
    const b = document.createElement('button');
    const solved = levelState(l).solved, open = isUnlocked(i);
    b.className = 'node ' + (solved ? 'done' : !open ? 'locked' : i === cur ? 'current' : 'open') + (i === lessonIdx ? ' viewing' : '');
    b.innerHTML = l.free ? icon('flask') : open ? i + 1 : icon('lock');
    b.title = l.free ? 'Labor: frei programmieren' : open ? `Level ${i + 1}: ${l.title}` : `Level ${i + 1} ist noch gesperrt`;
    b.onclick = () => goTo(i, b);
    box.appendChild(b);
  });
}

function renderCheat() {
  // alles bis zum weitesten offenen Level
  let reach = 0;
  LESSONS.forEach((l, i) => { if (!l.free && isUnlocked(i)) reach = i; });
  $('cheatTable').innerHTML = CHEAT.filter(([id]) => indexOf(id) <= reach)
    .map(([, c, t]) => `<tr><td><code>${c.replace(/</g, '&lt;')}</code></td><td>${t}</td></tr>`).join('');
}

Game.onChange.add(() => { renderPlayer(); renderMap(); renderCheat(); });

function goTo(i, node) {
  if (i < 0 || i >= LESSONS.length) return;
  if (!isUnlocked(i)) {
    if (node) { node.classList.remove('shake'); void node.offsetWidth; node.classList.add('shake'); }
    Game.toast(`<span class="big">${icon('lock')}</span><div><b>Level ${i + 1} ist noch gesperrt.</b><br>Schaffe erst Level ${Game.currentIndex() + 1}!</div>`);
    return;
  }
  location.hash = LESSONS[i].id;
}

// --- Ein Level anzeigen ------------------------------------------------------------------------
function showLesson(i) {
  if (!isUnlocked(i)) i = Game.currentIndex();
  lessonIdx = i;
  const l = lesson();
  store.set('last', l.id);
  if (l.solution && !opened[l.id]) { opened[l.id] = Date.now(); store.set('opened', opened); }

  $('lvlNum').innerHTML = l.free ? icon('flask') : i + 1;
  $('lvlBadge').classList.toggle('lab', !!l.free);
  $('lvlBadge').querySelector('small').textContent = l.free ? 'LABOR' : 'LEVEL';
  $('lvlWorld').textContent = l.free ? 'Hier gibt es keine Aufgabe' : `Welt ${l.chapter + 1} · ${CHAPTERS[l.chapter]}`;
  $('lessonTitle').replaceChildren(iconEl(l.icon), ' ' + l.title);

  $('lessonInfo').innerHTML = l.info;
  for (const pre of $('lessonInfo').querySelectorAll('pre.py')) highlight(pre, pre.textContent);
  highlight($('lessonExample'), fillName(l.example));
  $('mathBox').hidden = !l.math;
  $('mathBox').open = false;
  $('lessonMath').innerHTML = l.math || '';
  $('lessonWarmup').innerHTML = l.warmup?.task || '';
  $('lessonChallenge').innerHTML = l.challenge || '';
  $('bonusBox').open = false;
  $('lessonBonus').innerHTML = l.bonus || '';
  $('lessonExtra').innerHTML = l.extra || '';

  const hints = $('lessonHints');
  hints.textContent = '';
  (l.hints || []).forEach((h, k) => {
    const d = document.createElement('details');
    d.hidden = k > 0; // der nächste Hinweis erscheint erst, wenn dieser aufgeklappt wurde
    d.innerHTML = `<summary>Hinweis ${k + 1}</summary><div>${h}</div>`;
    d.addEventListener('toggle', () => {
      if (!d.open) return;
      if (d.nextElementSibling) d.nextElementSibling.hidden = false;
      if (!levelState(l).solved) Game.mark(l.id, 'usedHint');
    });
    hints.appendChild(d);
  });
  $('solutionBox').open = false;
  $('solutionWrap').hidden = true;
  if (l.solution) highlight($('lessonSolution'), fillName(l.solution));

  // Taster nur ab dem Taster-Level
  $('btnTaster').hidden = !(l.free || i >= indexOf('taster'));
  setHover(-1);

  cm.setValue(store.get(CODE_KEY + l.id, fillName(l.starter)));
  cm.clearHistory();
  step = defaultStep(l);
  renderLessonState();
  renderMap();
  renderCheat();
  window.scrollTo({ top: 0 });
}

function defaultStep(l) {
  const st = levelState(l);
  if (l.free) return 'learn';
  if (st.solved || st.warm) return 'task';
  if (st.learned) return l.warmup ? 'warm' : 'task';
  return 'learn';
}
function setStep(s) {
  step = s;
  renderLessonState();
  $('lesson').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Teile, die sich beim Spielen ändern: Schritte, Sterne, Geschafft-Leiste
function renderLessonState() {
  const l = lesson(), st = levelState(l);
  const steps = [['learn', 'book_6', 'Lernen', st.learned || st.warm || st.solved, false]];
  if (l.warmup) steps.push(['warm', 'fire', 'Aufwärmen', st.warm, !st.learned && !st.warm]);
  if (l.challenge) steps.push(['task', 'target', 'Challenge', st.solved, l.warmup ? !st.warm : !st.learned && !st.solved]);
  const ol = $('steps');
  ol.textContent = '';
  ol.hidden = !!l.free;
  steps.forEach(([id, ic, label, done, locked], k) => {
    const li = document.createElement('li');
    li.append(`${k + 1}. `, iconEl(ic), ' ' + label);
    li.className = (id === step ? 'active ' : '') + (done ? 'done ' : '') + (locked ? 'locked' : '');
    li.onclick = () => { if (!locked) setStep(id); };
    ol.appendChild(li);
  });
  $('stepLearn').hidden = step !== 'learn';
  $('stepWarm').hidden = step !== 'warm';
  $('stepTask').hidden = step !== 'task';
  $('toTask').hidden = !!l.free;
  $('toTask').innerHTML = (l.warmup && !st.warm ? 'Weiter zum Aufwärmen ' : 'Weiter zur Challenge ') + icon('arrow_right');

  if (l.free) {
    $('lvlReward').textContent = 'Programmier, was du willst. Dein Code wird gespeichert.';
  } else {
    const s = Game.stars(l.id);
    $('lvlReward').innerHTML = `<span class="stars">${icon('star', 'fill').repeat(s)}${icon('star').repeat(3 - s)}</span>`;
    $('lvlReward').title = 'Sterne: Challenge lösen, ohne die Lösung anzusehen, Profi-Aufgabe';
  }
  $('solvedBar').hidden = !st.solved;
  $('nextFromSolved').hidden = lessonIdx === LESSONS.length - 1;
  $('bonusBox').hidden = !l.bonus || !st.solved; // Profi-Aufgabe erst nach dem Lösen
  $('bonusDone').checked = !!st.profi;
  $('lessonExtra').hidden = !st.solved;
  updateSolutionButton();
}

function updateSolutionButton() {
  const l = lesson();
  if (!l.solution) return;
  const left = TEACHER || levelState(l).solved ? 0 : Math.ceil(SOLUTION_DELAY_S - (Date.now() - (opened[l.id] || Date.now())) / 1000);
  $('solutionSummary').innerHTML = left > 0 ? `${icon('lock')} Lösung (in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')})` : `${icon('key_2')} Lösung`;
  $('solutionLock').textContent = left > 0
    ? 'Probier es erst selbst! Die Lösung kommt in ein paar Minuten.'
    : levelState(l).solved ? '' : 'Wer die Lösung vor dem Lösen ansieht, bekommt einen Stern weniger.';
  if (left > 0) $('solutionWrap').hidden = true;
  $('solutionWrap').dataset.ready = left > 0 ? '' : '1';
}
setInterval(updateSolutionButton, 1000);
$('solutionBox').addEventListener('toggle', () => {
  const l = lesson();
  if (!$('solutionBox').open || !$('solutionWrap').dataset.ready) return;
  $('solutionWrap').hidden = false;
  if (!levelState(l).solved) { Game.mark(l.id, 'sawSolution'); renderLessonState(); }
});

// --- Programm laufen lassen ------------------------------------------------------------------
async function start(code, mode) {
  clearErrLine();
  conClear();
  const me = { mode, code, history: [], prints: '', presses: 0, done: false };
  run = me;
  link.paused = false;
  setRunUi(true, mode);
  const l = lesson();
  if (mode === 'example') conAppend('Beispiel läuft\n', 'sys', 'play');
  else {
    Game.award('hallo');
    if (code.split('\n').filter(s => s.trim() && !s.trim().startsWith('#')).length >= 20) Game.award('lang');
    if (l.free) Game.award('forscher');
  }
  const timer = mode === 'lesson' && (l.check || l.warmup) ? setInterval(() => checkRun(me), 250) : null;
  const res = await PyRun.run(code, {
    frame,
    onOut: s => { if (run === me) { me.prints += s; conAppend(s); } },
    onSnapshot: () => {
      const last = me.history[me.history.length - 1];
      if (!last || last.some((v, i) => v !== frame[i])) me.history.push(Uint8Array.from(frame));
      if (me.history.length > 600) me.history.shift();
    },
  });
  clearInterval(timer);
  if (run !== me) return; // inzwischen wurde ein neuer Lauf gestartet
  if (mode === 'lesson' && !res.error) checkRun(me);
  run = null;
  setRunUi(false);
  if (mode === 'lesson') {
    if (!res.error && lastRunError) Game.award('fehler');
    lastRunError = !!res.error;
  }
  if (res.error) showError(res.error, mode === 'lesson');
  else conAppend(res.stopped ? '\ngestoppt\n' : '\nProgramm fertig\n', 'sys', res.stopped ? 'stop' : 'check');
  if (mode === 'lesson' && !res.error && !me.done) notYet(l);
}
const startEditor = () => start(cm.getValue(), 'lesson');

// Programm lief ohne Fehler, aber Aufwärmen oder Challenge sind noch nicht geschafft: Ziel nennen
function notYet(l) {
  const st = levelState(l);
  if (st.solved || (!l.check && !l.warmup)) return;
  const goal = l.warmup && !st.warm ? l.warmup.goal : l.goal;
  conAppend(`\nNoch nicht geschafft. Ziel: ${goal} Kommst du nicht weiter? Schau in die Hilfe.\n`, 'sys', 'puzzled');
}

function setRunUi(on, mode) {
  $('stop').disabled = !on;
  $('run').innerHTML = on && mode === 'lesson' ? `${icon('refresh_1')} Neu starten` : `${icon('play')} Start`;
  $('runState').textContent = on ? (mode === 'example' ? '● Beispiel läuft' : '● läuft') : 'Strg+Enter startet';
  $('runState').className = on ? 'running' : 'hint';
}

function showError(err, inEditor) {
  conAppend(`\n${err.line ? 'Zeile ' + err.line + ': ' : ''}${err.text}\n`, 'err', 'bug');
  if (err.raw && err.raw !== err.text) conAppend(`(Python sagt: ${err.raw})\n`, 'raw');
  if (inEditor && err.line > 0 && err.line <= cm.lineCount()) {
    errLine = cm.addLineClass(err.line - 1, 'background', 'cm-errline');
    cm.scrollIntoView({ line: err.line - 1, ch: 0 }, 60);
  }
}

function checkRun(me) {
  const l = lesson();
  if (me.done) return;
  const ctx = { frame, history: me.history, prints: me.prints, code: me.code, presses: me.presses };
  const test = f => { try { return !!f(ctx); } catch (e) { console.warn(e); return false; } };
  if (l.warmup && !levelState(l).warm) {
    if (!test(l.warmup.check)) return;
    Game.mark(l.id, 'learned');
    Game.mark(l.id, 'warm');
    conAppend('\nAufgewärmt! Jetzt die Challenge.\n', 'win', 'fire');
    Game.toast(`<span class="big">${icon('fire')}</span><div><b>Aufgewärmt!</b><br>Jetzt kommt die Challenge.</div>`);
    step = 'task';
    renderLessonState();
  }
  if (!l.check || !test(l.check)) return;
  me.done = true;
  Game.mark(l.id, 'learned');
  conAppend('\nChallenge geschafft!\n', 'win', 'celebrate');
  if (link.connected) { ignorePulse++; link.send('pulse'); link.burst(); } // Welle auf dem Badge (und den Badges in der Nähe)
  const res = Game.solve(l.id);
  step = 'task';
  renderLessonState();
  if (res.first) showLevelDone(res);
  else Game.toast(`<span class="big">${icon('celebrate')}</span><div><b>Nochmal geschafft!</b></div>`);
}

function showLevelDone(res) {
  const i = lessonIdx, next = LESSONS[i + 1];
  $('ldTitle').textContent = `LEVEL ${i + 1} GESCHAFFT!`;
  const spans = $('ldStars').querySelectorAll('span');
  spans.forEach(s => s.classList.remove('on'));
  spans.forEach((s, k) => { if (k < res.stars) setTimeout(() => s.classList.add('on'), 350 + k * 350); });
  $('ldXp').textContent = `+${res.xpGained} XP`;
  $('ldText').textContent = CHEERS[(Math.random() * CHEERS.length) | 0];
  $('ldRank').replaceChildren(...(res.rankUp ? ['Neuer Rang: ', iconEl(res.rank.icon), ` ${res.rank.name}!`] : []));
  $('ldNext').hidden = !next;
  $('ldNext').innerHTML = !next ? '' : (next.free ? 'Ab ins Labor ' : `Weiter zu Level ${i + 2} `) + icon('arrow_right');
  $('levelDlg').showModal();
  Game.confetti();
}
$('ldNext').onclick = () => { $('levelDlg').close(); location.hash = LESSONS[lessonIdx + 1].id; };
$('ldStay').onclick = () => $('levelDlg').close();

// --- Taster -------------------------------------------------------------------------------
function press() {
  if (run) run.presses++;
  PyRun.press();
  const b = $('btnTaster');
  b.classList.add('pressed');
  setTimeout(() => b.classList.remove('pressed'), 150);
}
$('btnTaster').addEventListener('pointerdown', e => { e.preventDefault(); press(); });
addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat) return;
  if (e.target.closest('.CodeMirror, input, textarea, button, select, summary, dialog')) return;
  e.preventDefault();
  press();
});

// --- Simulation -----------------------------------------------------------------------------
const cv = $('brain'), board = createBoard(cv);
cv.addEventListener('pointermove', e => setHover(board.ledAt(e)));
cv.addEventListener('pointerleave', () => setHover(-1));
cv.addEventListener('click', e => {
  const i = board.ledAt(e);
  if (i < 0) return;
  setHover(i);
  // Nummer an der Cursorposition einfügen, hinter einer Zahl mit Komma
  const c = cm.getCursor(), before = cm.getLine(c.line).slice(0, c.ch);
  cm.replaceSelection((/\d\s*$/.test(before) ? ', ' : '') + i);
  cm.focus();
});
function setHover(i) {
  hoverLed = i;
  $('ledInfo').textContent = i < 0 ? 'Tipp: Fahr über eine LED, dann siehst du ihre Nummer.' : `LED ${i} · ${AREAS[LED_AREA[i]].name}`;
}
function tick() {
  board.draw(frame);
  if (hoverLed >= 0) {
    const { ctx, sx, sy, mm } = board, x = sx(LED_XY[hoverLed][0]), y = sy(LED_XY[hoverLed][1]);
    ctx.strokeStyle = '#1a1a14';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 2.2 * mm, 0, 7); ctx.stroke();
    ctx.font = `bold ${3.2 * mm}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeText(hoverLed, x, y - 3 * mm);
    ctx.fillStyle = '#fffdf0';
    ctx.fillText(hoverLed, x, y - 3 * mm);
  }
  link.pushFrame(frame);
  requestAnimationFrame(tick);
}

// --- Badge-Verbindung ------------------------------------------------------------------------------
const link = new BadgeLink({
  onLine: line => {
    if (/^ok pulse/.test(line)) {
      link.burst(); // Welle des Badges sauber über das Bild laufen lassen
      if (ignorePulse > 0) ignorePulse--;
      else { press(); Game.award('taster'); }
    } else if (/^err/.test(line)) console.warn('Badge:', line);
  },
  onChange: () => {
    updateConnUi();
    if (!link.connected) return;
    Game.award('hardware');
    $('connDlg').close();
    Game.toast(`<span class="big">${icon('check_circle')}</span><div><b>Badge verbunden!</b><br>Dein Programm läuft jetzt auch auf dem Badge.</div>`);
  },
});
function updateConnUi(note) {
  const on = link.connected;
  $('connBtn').innerHTML = on ? `${icon('check_circle')} Badge verbunden` : `${icon('plugin')} Badge verbinden`;
  $('connBtn').classList.toggle('on', on);
  $('connOff').hidden = on;
  $('connOn').hidden = !on;
  $('connState').textContent = note || (on ? `Verbunden per ${link.kind === 'usb' ? 'USB' : 'Bluetooth (' + link.name + ')'}. Dein Programm läuft live auf dem Badge.` : '');
}
async function connect(how) {
  try {
    await (how === 'usb' ? link.connectUsb() : link.connectBle());
  } catch (e) {
    if (e.name !== 'NotFoundError') Game.toast(`<span class="big">${icon('alert')}</span><div><b>Verbinden hat nicht geklappt</b><br>${e.message}</div>`);
  }
}
$('connBtn').onclick = () => $('connDlg').showModal();
$('connUsb').onclick = () => connect('usb');
$('connBle').onclick = () => connect('ble');
$('disconnect').onclick = () => { link.disconnect(); $('connDlg').close(); };
$('release').onclick = () => {
  link.paused = true;
  link.send('mode neurons');
  updateConnUi('Das Badge zeigt wieder seine eigenen Animationen. „Start“ schickt dein Programm wieder hin.');
};
if (!navigator.serial) { $('connUsb').disabled = true; $('connUsb').querySelector('small').textContent = 'geht nur in Chrome oder Edge am Computer'; }
if (!navigator.bluetooth) { $('connBle').disabled = true; $('connBle').querySelector('small').textContent = 'geht in diesem Browser nicht (Chrome, Edge oder Bluefy nehmen)'; }

// Knöpfe mit data-action (auch in lessons.js: extra)
document.addEventListener('click', e => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action !== 'badge-name') return;
  if (!link.connected) { $('connDlg').showModal(); return; }
  PyRun.stop();
  link.paused = true;
  link.send('text ' + Game.badgeName());
  updateConnUi('Dein Name läuft jetzt dauerhaft auf dem Badge. „Start“ schickt dein Programm wieder hin.');
  Game.toast(`<span class="big">${icon('IDcard')}</span><div><b>${Game.badgeName()}</b><br>läuft jetzt auf deinem Badge, auch ohne Computer.</div>`);
});
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

// --- Profil, Willkommen, Abmelden ----------------------------------------------------------
function avatarPicker(box, selected, onPick) {
  box.textContent = '';
  for (const a of Game.AVATARS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = icon(a);
    b.className = a === selected ? 'sel' : '';
    b.onclick = () => { for (const x of box.children) x.classList.toggle('sel', x === b); onPick(a); };
    box.appendChild(b);
  }
}

function showWelcome() {
  const dlg = $('welcomeDlg');
  let avatar = Game.AVATARS[(Math.random() * Game.AVATARS.length) | 0];
  avatarPicker($('welcomeAvatars'), avatar, a => { avatar = a; });
  $('welcomeName').oninput = () => { $('welcomeGo').disabled = !$('welcomeName').value.trim(); };
  $('welcomeName').onkeydown = e => { if (e.key === 'Enter' && $('welcomeName').value.trim()) $('welcomeGo').click(); };
  dlg.addEventListener('cancel', e => e.preventDefault()); // ohne Namen geht es nicht weiter
  $('welcomeGo').onclick = () => {
    Game.setProfile($('welcomeName').value, avatar);
    dlg.close();
    Game.toast(`<span class="big">${icon(avatar)}</span><div><b>Hallo ${Game.profile.name}!</b><br>Level 1 wartet auf dich.</div>`);
    showLesson(lessonIdx); // Startcode mit Namen neu einsetzen
  };
  dlg.showModal();
  $('welcomeName').focus();
}

$('profileBtn').onclick = () => {
  const p = Game.profile || { name: 'Gast', avatar: 'brain' }, xp = Game.totalXp(), me = Game.rankOf(xp);
  $('pdAvatar').innerHTML = icon(p.avatar);
  $('pdName').textContent = p.name;
  $('pdStats').innerHTML = `${icon(me.icon)} ${me.name} · ${xp} XP · ${Game.totalStars()} Sterne · ${Game.solvedCount()}/${Game.LEVELS.length} Level`;
  $('badgeGrid').innerHTML = Object.entries(Game.BADGES).map(([id, b]) => {
    const at = Game.progress.badges[id];
    return `<div class="${at ? '' : 'off'}" title="${b.desc}"><span class="e">${icon(b.icon)}</span><b>${b.title}</b>${at ? '' : icon('lock')}</div>`;
  }).join('');
  $('pdRanks').innerHTML = Game.RANKS.map(r => {
    const cls = r.name === me.name ? 'me' : xp >= r.xp ? '' : 'hint';
    return `<span class="${cls}">${icon(r.icon)}</span><span class="${cls}">${r.name}${r.name === me.name ? ` ${icon('arrow_left')} du` : ''}</span><span class="${cls}">${r.xp} XP</span>`;
  }).join('');
  avatarPicker($('pdAvatars'), p.avatar, a => { if (Game.profile) Game.setProfile(Game.profile.name, a); $('pdAvatar').innerHTML = icon(a); });
  $('logoutBtn').hidden = !Game.profile;
  $('profileDlg').showModal();
};

$('logoutBtn').onclick = () => {
  $('profileDlg').close();
  $('logoutCheck').checked = false;
  $('logoutName').value = '';
  $('logoutNameHint').textContent = `„${Game.profile.name}“`;
  $('logoutGo').disabled = true;
  $('logoutDlg').showModal();
};
const logoutReady = () => $('logoutCheck').checked && $('logoutName').value.trim().toLowerCase() === Game.profile?.name.toLowerCase();
$('logoutCheck').onchange = $('logoutName').oninput = () => { $('logoutGo').disabled = !logoutReady(); };
$('logoutGo').onclick = () => {
  if (!logoutReady()) return;
  PyRun.stop();
  Game.reset();
  location.replace(location.pathname + location.search);
};

// --- Bedienung ------------------------------------------------------------------------------
$('run').onclick = startEditor;
$('stop').onclick = () => PyRun.stop();
$('reset').onclick = () => {
  const starter = fillName(lesson().starter), cur = cm.getValue().trim();
  if (cur && cur !== starter.trim() && !confirm('Dein Code wird durch den Startcode ersetzt. Okay?')) return;
  cm.setValue(starter);
  cm.focus();
};
$('runExample').onclick = () => start(fillName(lesson().example), 'example');
$('toTask').onclick = () => {
  const l = lesson();
  Game.mark(l.id, 'learned');
  setStep(l.warmup && !levelState(l).warm ? 'warm' : 'task');
};
$('nextFromSolved').onclick = () => goTo(lessonIdx + 1, document.querySelectorAll('.node')[lessonIdx + 1]);
$('bonusDone').onchange = () => {
  Game.setProfi(lesson().id, $('bonusDone').checked);
  renderLessonState();
};
const lessonFromHash = () => LESSONS.findIndex(l => '#' + l.id === location.hash);
addEventListener('hashchange', () => {
  const i = lessonFromHash();
  if (i < 0 || i === lessonIdx) return;
  PyRun.stop();
  showLesson(i);
  if (lessonIdx !== i) history.replaceState(null, '', '#' + lesson().id); // gesperrt: umgeleitet
});

// --- Selbsttest (code.html#selftest): jede Musterlösung muss ihre Prüfung bestehen ------------------
async function selftest() {
  $('selftestCard').hidden = false;
  const out = $('selftest');
  let pass = 0, total = 0;
  const runFor = async (code, ms, check, presses) => {
    const history = [];
    let prints = '', count = 0, ok = false;
    const ctx = () => ({ frame, history, prints, code, presses: count });
    const checker = check ? setInterval(() => { if (check(ctx())) ok = true; }, 250) : null;
    const presser = presses ? setInterval(() => { count++; PyRun.press(); }, 700) : null;
    const timeout = setTimeout(() => PyRun.stop(), ms);
    const res = await PyRun.run(code, { frame, onOut: s => prints += s, onSnapshot: () => history.push(Uint8Array.from(frame)) });
    clearInterval(checker); clearInterval(presser); clearTimeout(timeout);
    if (check && !res.error && check(ctx())) ok = true;
    return { ok: check ? ok : !res.error, res };
  };
  for (const l of LESSONS) {
    const rows = [];
    const item = async (what, code, ms, check, presses) => {
      total++;
      const r = await runFor(fillName(code), ms, check, presses);
      if (r.ok) pass++;
      rows.push(`${what} ${r.ok ? 'ok' : 'FEHLER' + (r.res.error ? ' ' + r.res.error.raw : '')}`);
    };
    await item('Beispiel', l.example, 1500);
    if (l.warmup) await item('Aufwärmen', l.example, 1500, l.warmup.check);
    if (l.solution) await item('Lösung', l.solution, 10000, l.check, l.selftest?.presses);
    out.textContent += `${rows.every(r => / ok$/.test(r)) ? '✓' : '✗'} ${l.id.padEnd(12)} ${rows.join(' · ')}\n`;
  }
  out.textContent += `\n${pass}/${total} bestanden\n`;
  document.title = `SELFTEST ${pass}/${total}`;
}

// --- Start ----------------------------------------------------------------------------------------
updateConnUi();
renderPlayer();
let first = lessonFromHash();
if (first < 0) {
  first = LESSONS.findIndex(l => l.id === store.get('last', ''));
  if (first < 0 || !isUnlocked(first)) first = Game.currentIndex();
}
showLesson(first);
if (!SELFTEST) history.replaceState(null, '', '#' + lesson().id);
tick();
if (SELFTEST) selftest();
else if (!Game.profile) showWelcome();
