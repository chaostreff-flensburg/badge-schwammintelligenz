// Gamification für code.html: Profil (Name, Avatar), Level freischalten, Sterne, XP, Ränge,
// Abzeichen, Toasts und Konfetti. Alles steht im localStorage unter "schwamm.code.*".
// Braucht icons.js und lessons.js davor.
const PREFIX = 'schwamm.code.';
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(PREFIX + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch {} },
};

const Game = (() => {
  // Avatare, Ränge und Abzeichen sind MingCute-Iconnamen (icons.js)
  const AVATARS = ['cat', 'dog', 'bear', 'rabbit', 'pig', 'deer', 'butterfly', 'bird', 'fish', 'robot', 'ghost', 'brain'];
  // ältere Profile haben noch ein Emoji als Avatar gespeichert
  const OLD_AVATARS = { '🦊': 'dog', '🐙': 'fish', '🦄': 'deer', '🐸': 'rabbit', '🐼': 'bear', '🦖': 'ghost', '🐝': 'butterfly', '🤖': 'robot', '👾': 'ghost', '🦉': 'bird', '🐬': 'fish', '🧽': 'brain' };
  // XP: 100 fürs Lösen, je 50 für den 2. Stern (ohne Lösung angesehen) und den 3. Stern (Profi-Aufgabe)
  const XP_SOLVE = 100, XP_STAR = 50;
  const RANKS = [
    { xp: 0, icon: 'drop', name: 'Schwamm-Neuling' },
    { xp: 150, icon: 'sparkles', name: 'Funken-Finder' },
    { xp: 400, icon: 'flash', name: 'Neuronen-Zünder' },
    { xp: 800, icon: 'link', name: 'Synapsen-Schmied' },
    { xp: 1300, icon: 'brain', name: 'Cortex-Coder' },
    { xp: 1900, icon: 'terminal', name: 'Gehirn-Hacker' },
    { xp: 2600, icon: 'VIP_2', name: 'Schwamm-Meister' },
  ];
  const BADGES = {
    hallo: { icon: 'wave_hand', title: 'Hallo Schwammhirn', desc: 'Dein erstes Programm gestartet' },
    erstes: { icon: 'bulb', title: 'Erstes Licht', desc: 'Level 1 geschafft' },
    fehler: { icon: 'bug', title: 'Fehlerjäger', desc: 'Einen Fehler im Code gefunden und repariert' },
    allein: { icon: 'user_star', title: 'Ganz allein', desc: 'Ein Level ohne Hinweise und ohne Lösung geschafft' },
    dreisterne: { icon: 'star', title: 'Drei Sterne', desc: 'Ein Level mit allen drei Sternen' },
    hardware: { icon: 'plugin', title: 'Echte Hardware', desc: 'Dein Schwammhirn-Badge verbunden' },
    taster: { icon: 'finger_press', title: 'Drück mich!', desc: 'Den Taster am echten Badge gedrückt' },
    welt: { icon: 'earth', title: 'Welt erobert', desc: 'Alle Level einer Welt geschafft' },
    profi: { icon: 'certificate', title: 'Profi', desc: 'Fünf Profi-Aufgaben geschafft' },
    lang: { icon: 'paper', title: 'Vielschreiber', desc: 'Ein Programm mit mindestens 20 Zeilen gestartet' },
    forscher: { icon: 'flask', title: 'Forscher', desc: 'Im Labor ein eigenes Programm gestartet' },
    meister: { icon: 'VIP_2', title: 'Schwamm-Meister', desc: 'Alle Level geschafft' },
  };
  const LEVELS = LESSONS.filter(l => !l.free); // echte Level, das Labor zählt nicht

  let profile = store.get('profile', null); // { name, avatar }
  if (profile && !AVATARS.includes(profile.avatar)) profile.avatar = OLD_AVATARS[profile.avatar] || 'brain';
  const progress = store.get('progress', { levels: {}, badges: {} });
  // levels[id]: { solved, warm, sawSolution, usedHint, profi }
  const save = () => store.set('progress', progress);
  const lv = id => progress.levels[id] || (progress.levels[id] = {});

  const stars = id => {
    const l = progress.levels[id];
    if (!l?.solved) return 0;
    return 1 + (l.sawSolution ? 0 : 1) + (l.profi ? 1 : 0);
  };
  const xpOf = id => (progress.levels[id]?.solved ? XP_SOLVE + (stars(id) - 1) * XP_STAR : 0);
  const totalXp = () => LEVELS.reduce((s, l) => s + xpOf(l.id), 0);
  const totalStars = () => LEVELS.reduce((s, l) => s + stars(l.id), 0);
  const solvedCount = () => LEVELS.filter(l => progress.levels[l.id]?.solved).length;
  function rankOf(xp) {
    let i = 0;
    while (i + 1 < RANKS.length && xp >= RANKS[i + 1].xp) i++;
    return { ...RANKS[i], index: i, next: RANKS[i + 1] || null };
  }
  // Level i ist offen, wenn das davor gelöst ist. Das Labor ist immer offen.
  function unlocked(i, teacher) {
    const l = LESSONS[i];
    if (teacher || l.free || i === 0) return true;
    return !!progress.levels[LESSONS[i - 1].id]?.solved;
  }
  // das Level, an dem man gerade dran ist: das erste ungelöste
  function currentIndex() {
    const i = LESSONS.findIndex(l => !l.free && !progress.levels[l.id]?.solved);
    return i < 0 ? LESSONS.length - 1 : i;
  }

  // --- Abzeichen, Toasts, Konfetti ------------------------------------------------------
  const onChange = new Set();
  const changed = () => onChange.forEach(f => f());
  function award(id) {
    if (progress.badges[id] || !BADGES[id]) return false;
    progress.badges[id] = Date.now();
    save();
    const b = BADGES[id];
    toast(`<span class="big">${icon(b.icon)}</span><div><b>Abzeichen: ${b.title}</b><br>${b.desc}</div>`, 'badge');
    changed();
    return true;
  }

  function toast(html, cls = '') {
    let box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'toast ' + cls;
    t.innerHTML = html;
    box.appendChild(t);
    setTimeout(() => t.classList.add('out'), 3800);
    setTimeout(() => t.remove(), 4300);
  }

  function confetti(n = 120) {
    const colors = ['#f0c419', '#ff9e64', '#7fd67a', '#7fc8ff', '#c792ea', '#fffdf0'];
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.className = 'confetti';
      c.style.left = Math.random() * 100 + 'vw';
      c.style.background = colors[i % colors.length];
      c.style.animationDuration = 1.8 + Math.random() * 1.6 + 's';
      c.style.animationDelay = Math.random() * 0.4 + 's';
      c.style.setProperty('--drift', (Math.random() * 2 - 1) * 30 + 'vw');
      c.style.setProperty('--spin', (Math.random() * 4 - 2) * 360 + 'deg');
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 4000);
    }
  }

  // --- Fortschritt melden ---------------------------------------------------------------------
  // Challenge gelöst. Ergebnis: { first, stars, xpGained, rankUp, newRank } für das Level-geschafft-Fenster.
  function solve(id) {
    const l = lv(id);
    if (l.solved) return { first: false };
    const xpBefore = totalXp(), rankBefore = rankOf(xpBefore);
    l.solved = Date.now();
    save();
    const xpAfter = totalXp(), rankAfter = rankOf(xpAfter);
    const s = stars(id);
    // Abzeichen
    if (id === LESSONS[0].id) award('erstes');
    if (!l.usedHint && !l.sawSolution) award('allein');
    const lesson = LESSONS.find(x => x.id === id);
    if (LEVELS.filter(x => x.chapter === lesson.chapter).every(x => progress.levels[x.id]?.solved)) award('welt');
    if (solvedCount() === LEVELS.length) award('meister');
    changed();
    return { first: true, stars: s, xpGained: xpAfter - xpBefore, rankUp: rankAfter.index > rankBefore.index, rank: rankAfter };
  }
  function setProfi(id, on) {
    const before = totalXp();
    lv(id).profi = on;
    save();
    const gained = totalXp() - before;
    if (on && gained > 0) toast(`<span class="big">${icon('star', 'fill')}</span><div><b>Profi-Aufgabe!</b><br>+${gained} XP</div>`);
    if (on && stars(id) === 3) award('dreisterne');
    if (LEVELS.filter(l => progress.levels[l.id]?.profi).length >= 5) award('profi');
    changed();
  }
  function mark(id, key) { if (!lv(id)[key]) { lv(id)[key] = true; save(); } }

  // --- Profil -------------------------------------------------------------------------------
  function setProfile(name, avatar) {
    profile = { name: name.trim().slice(0, 20), avatar };
    store.set('profile', profile);
    changed();
  }
  // Name, wie ihn die Badge-Schrift kann: groß, ohne Umlaute, ohne Anführungszeichen
  function badgeName() {
    const n = (profile?.name || 'Schwammhirn').toUpperCase().replace(/Ä/g, 'A').replace(/Ö/g, 'O').replace(/Ü/g, 'U').replace(/ß/g, 'SS');
    return n.replace(/["\\]/g, '').replace(/[^\x20-\x5A]/g, '?') || 'SCHWAMMHIRN';
  }
  // Abmelden: alles unter dem Präfix löschen (Profil, Fortschritt, gespeicherter Code)
  function reset() {
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
    } catch {}
  }

  return {
    AVATARS, BADGES, RANKS, LEVELS, XP_SOLVE, XP_STAR,
    get profile() { return profile; }, progress, lv, stars, xpOf, totalXp, totalStars, solvedCount, rankOf,
    unlocked, currentIndex, award, toast, confetti, solve, setProfi, mark, setProfile, badgeName, reset, onChange,
  };
})();
