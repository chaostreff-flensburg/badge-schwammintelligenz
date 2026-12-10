// Python-Laufzeit für code.html: Skulpt (Python im Browser) mit dem Modul "schwamm" und einem
// "time" im MicroPython-Stil (sleep, sleep_ms, ticks_ms, ticks_diff). Kein DOM, damit es sich
// auch ohne Seite testen lässt. Braucht led_map.js, skulpt.min.js und skulpt-stdlib.js davor.
//
// Das Bild ist ein Uint8Array mit 110 Helligkeiten, das der Aufrufer übergibt und selbst anzeigt.
// Jeder Lauf bekommt ein eigenes host-Objekt. Nach Stop ist es "dead": Ein alter Lauf, der noch
// aus einem sleep() aufwacht, darf das Bild nicht mehr anfassen und bricht ab.
const PyRun = (() => {
  const STOP = 'schwamm-stop';
  const N = LED_XY.length;

  // Weg durch alle LEDs, Nachbarn in der Liste liegen nebeneinander (gierig, ab der LED ganz links)
  const PATH = (() => {
    const left = new Set(LED_XY.map((_, i) => i));
    let cur = LED_XY.reduce((b, p, i) => (p[0] < LED_XY[b][0] ? i : b), 0);
    const path = [cur];
    left.delete(cur);
    while (left.size) {
      let best = -1, bd = Infinity;
      for (const i of left) {
        const d = (LED_XY[i][0] - LED_XY[cur][0]) ** 2 + (LED_XY[i][1] - LED_XY[cur][1]) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      path.push(best);
      left.delete(best);
      cur = best;
    }
    return path;
  })();

  // --- Modul "schwamm". Wird als Quelltext an Skulpt gegeben, darf also keine Closures nutzen. --
  function schwammModule(name) {
    var host = Sk.schwammHost, B = Sk.builtin, mod = {}, N = host.xy.length;
    function alive() { if (host.dead) throw 'schwamm-stop'; }
    function num(v, what) {
      if (v instanceof B.list || v instanceof B.tuple)
        throw new B.TypeError(what + ' muss eine einzelne Zahl sein, keine Liste. Tipp: for nr in liste: led(nr)');
      if (!B.checkNumber(v)) {
        var t = Sk.abstr.typeName(v), de = { str: 'einen Text', NoneType: 'nichts (None)', bool: 'True/False', dict: 'ein Wörterbuch' }[t] || t;
        throw new B.TypeError(what + ' muss eine Zahl sein, du hast ' + de + ' angegeben');
      }
      return Number(B.asnum$(v));
    }
    function ledNr(v) {
      var n = num(v, 'Die LED-Nummer');
      if (n !== Math.floor(n)) throw new B.ValueError('Die LED-Nummer muss eine ganze Zahl sein, du hast ' + n + ' angegeben');
      if (n < 0 || n >= N) throw new B.ValueError('Die LED-Nummer muss zwischen 0 und ' + (N - 1) + ' liegen, du hast ' + n + ' angegeben');
      return n;
    }
    function bright(v) {
      if (v === undefined) return 255;
      return Math.max(0, Math.min(255, Math.round(num(v, 'Die Helligkeit'))));
    }
    function fn(name, min, max, f) {
      return new B.func(function () {
        B.pyCheckArgsLen(name, arguments.length, min, max);
        alive();
        var r = f.apply(null, arguments);
        return r === undefined ? B.none.none$ : r;
      });
    }
    var ints = function (a) { return new B.list(a.map(function (i) { return new B.int_(i); })); };

    mod.LEDS = new B.int_(N);
    mod.AREAS = new B.list(host.areas.map(function (a) { return new B.str(a.name); }));
    mod.PATH = ints(host.path);
    mod.led = fn('led', 1, 2, function (nr, hell) { host.frame[ledNr(nr)] = bright(hell); });
    mod.get = fn('get', 1, 1, function (nr) { return new B.int_(host.frame[ledNr(nr)]); });
    mod.fill = fn('fill', 0, 1, function (hell) { host.frame.fill(bright(hell)); });
    mod.clear = fn('clear', 0, 0, function () { host.frame.fill(0); });
    mod.pos = fn('pos', 1, 1, function (nr) {
      var p = host.xy[ledNr(nr)];
      return new B.tuple([new B.int_(p[0]), new B.int_(p[1])]);
    });
    mod.nearest = fn('nearest', 2, 2, function (x, y) {
      var px = num(x, 'x'), py = num(y, 'y'), best = 0, bd = Infinity;
      for (var i = 0; i < N; i++) {
        var d = Math.pow(host.xy[i][0] - px, 2) + Math.pow(host.xy[i][1] - py, 2);
        if (d < bd) { bd = d; best = i; }
      }
      return new B.int_(best);
    });
    mod.area = fn('area', 1, 1, function (which) {
      var idx = -1, names = host.areas.map(function (a) { return a.name; });
      if (B.checkNumber(which)) idx = Number(B.asnum$(which));
      else if (B.checkString(which)) {
        var s = Sk.ffi.remapToJs(which).toLowerCase();
        idx = names.findIndex(function (n) { return n.toLowerCase() === s; });
      }
      if (!(idx >= 0 && idx < names.length))
        throw new B.ValueError('Das Areal ' + Sk.misceval.objectRepr(which) + ' gibt es nicht. Es gibt: ' + names.join(', '));
      var leds = [];
      host.ledArea.forEach(function (a, i) { if (a === idx) leds.push(i); });
      return ints(leds);
    });
    mod.button = fn('button', 0, 0, function () {
      var was = host.pending > 0;
      host.pending = 0;
      return was ? B.bool.true$ : B.bool.false$;
    });

    // --- Text: gleiche Schrift und Leinwand (48 x 40 Pixel) wie die Laufschrift der Firmware ---
    var CW = 48, CH = 40;
    function textOf(v) {
      var s = new B.str(v).v.toUpperCase().replace(/Ä/g, 'A').replace(/Ö/g, 'O').replace(/Ü/g, 'U');
      return s.replace(/[^\x20-\x5A]/g, '?');
    }
    function size(v) { return v === undefined ? 3 : Math.max(1, Math.min(5, Math.round(num(v, 'Die Schriftgröße')))); }
    function coord(v, dflt, what) { return v === undefined ? dflt : Math.round(num(v, what)); }
    function width(s, sz) { return s.length ? s.length * 6 * sz - sz : 0; }
    // Bild löschen, Text ab Leinwand-Pixel (x0, y0) schreiben, jede LED tastet ihre Stelle ab
    function drawText(s, x0, y0, sz, v) {
      var canvas = new Uint8Array(CW * CH), adv = 6 * sz;
      for (var ci = 0; ci < s.length; ci++) {
        var gx0 = x0 + ci * adv;
        if (gx0 + 5 * sz < 0 || gx0 >= CW) continue;
        var glyph = host.font[s.charCodeAt(ci) - 32];
        for (var gx = 0; gx < 5; gx++) for (var gy = 0; gy < 7; gy++) {
          if (!(glyph[gx] & (1 << gy))) continue;
          for (var dx = 0; dx < sz; dx++) for (var dy = 0; dy < sz; dy++) {
            var x = gx0 + gx * sz + dx, y = y0 + gy * sz + dy;
            if (x >= 0 && y >= 0 && x < CW && y < CH) canvas[y * CW + x] = v;
          }
        }
      }
      var r = sz >= 3 ? 0 : 1; // dünne Schrift: Nachbarschaft mitnehmen, sonst fallen Striche durch
      for (var i = 0; i < N; i++) {
        var cx = (host.xy[i][0] * CW) >> 8, cy = (host.xy[i][1] * CH) >> 8, m = 0;
        for (var ky = -r; ky <= r; ky++) for (var kx = -r; kx <= r; kx++) {
          var px = cx + kx, py = cy + ky;
          if (px >= 0 && py >= 0 && px < CW && py < CH && canvas[py * CW + px] > m) m = canvas[py * CW + px];
        }
        host.frame[i] = m;
      }
    }
    mod.text = fn('text', 1, 5, function (s, x, y, sz, hell) {
      var z = size(sz);
      drawText(textOf(s), coord(x, 0, 'x'), coord(y, 6, 'y'), z, bright(hell));
    });
    mod.textwidth = fn('textwidth', 1, 2, function (s, sz) { return new B.int_(width(textOf(s), size(sz))); });
    mod.scroll = new B.func(function (s, speed, y, sz) {
      B.pyCheckArgsLen('scroll', arguments.length, 1, 4);
      alive();
      var str = textOf(s), sp = speed === undefined ? 1 : num(speed, 'Das Tempo'), yy = coord(y, 6, 'y'), z = size(sz);
      if (sp <= 0) throw new B.ValueError('Das Tempo muss größer als 0 sein, zum Beispiel scroll("HALLO", 2)');
      var x = CW, w = width(str, z);
      return new Sk.misceval.promiseToSuspension(new Promise(function (resolve, reject) {
        var t = { reject: reject };
        host.timers.add(t);
        (function step() {
          if (host.dead) return; // stop() hat schon abgebrochen
          drawText(str, x, yy, z, 255);
          if (host.snapshot) host.snapshot();
          if (--x < -w) { host.timers.delete(t); resolve(B.none.none$); return; }
          t.id = setTimeout(step, 30 / sp);
        })();
      }));
    });
    return mod;
  }

  // Ergänzt Skulpts "time": sleep lässt sich bei Stop sofort abbrechen, dazu ticks_ms wie in MicroPython.
  function timeExtras(mod) {
    var host = Sk.schwammHost, B = Sk.builtin;
    function wait(ms) {
      if (host.dead) throw 'schwamm-stop';
      return new Sk.misceval.promiseToSuspension(new Promise(function (resolve, reject) {
        var t = { reject: reject };
        t.id = setTimeout(function () { host.timers.delete(t); resolve(B.none.none$); }, Math.max(0, ms));
        host.timers.add(t);
      }));
    }
    function secs(v, name) {
      if (!B.checkNumber(v)) throw new B.TypeError(name + '() braucht eine Zahl, zum Beispiel ' + name + '(0.5)');
      var s = Number(B.asnum$(v));
      if (s < 0) throw new B.ValueError(name + '() kann nicht rückwärts warten, die Zahl muss 0 oder größer sein');
      return s;
    }
    mod.sleep = new B.func(function (s) { B.pyCheckArgsLen('sleep', arguments.length, 1, 1); return wait(secs(s, 'sleep') * 1000); });
    mod.sleep_ms = new B.func(function (ms) { B.pyCheckArgsLen('sleep_ms', arguments.length, 1, 1); return wait(secs(ms, 'sleep_ms')); });
    mod.ticks_ms = new B.func(function () { return new B.int_(Math.floor(performance.now() - host.runStart)); });
    mod.ticks_diff = new B.func(function (a, b) { return new B.int_(Number(B.asnum$(a)) - Number(B.asnum$(b))); });
    return mod;
  }

  let installed = false;
  function install() {
    if (installed) return;
    installed = true;
    const files = Sk.builtinFiles.files;
    files['src/lib/schwamm.js'] = 'var $builtinmodule = ' + schwammModule.toString();
    files['src/lib/time.js'] = 'var $builtinmodule = function (name) { var mod = (function () {\n' + files['src/lib/time.js'] +
      '\n; return $builtinmodule; })()(name); return (' + timeExtras.toString() + ')(mod); };';
  }

  let current = null;

  // Startet code. onOut(text) für print, onSnapshot() bei jedem sleep() und jeder Pause.
  // Ergebnis: { ok: true } | { stopped: true } | { error: { line, text, raw } }
  async function run(code, { frame, onOut = () => {}, onSnapshot = () => {} }) {
    await stop();
    install();
    frame.fill(0);
    const host = {
      xy: LED_XY, areas: AREAS, ledArea: LED_AREA, path: PATH, font: FONT5X7, frame,
      pending: 0, presses: 0, runStart: performance.now(), dead: false, timers: new Set(),
      snapshot: onSnapshot,
    };
    const me = { host, stopReq: false };
    current = me;
    Sk.schwammHost = host;
    Sk.configure({
      output: s => { if (!host.dead) onOut(s); },
      read: f => {
        if (Sk.builtinFiles?.files[f] === undefined) throw new Sk.builtin.ImportError("Das Modul '" + f.replace(/^src\/lib\/|\.js$|\.py$/g, '') + "' gibt es hier nicht");
        return Sk.builtinFiles.files[f];
      },
      __future__: Sk.python3,
      yieldLimit: 100,     // spätestens alle 100 ms Luft holen: Seite bleibt bedienbar, Stop greift
      killableWhile: true,
      killableFor: true,
    });
    me.promise = Sk.misceval.asyncToPromise(
      () => Sk.importMainWithBody('<stdin>', false, code, true),
      { '*': () => { if (me.stopReq || host.dead) throw STOP; onSnapshot(); } },
    ).then(() => ({ ok: true }), e => (me.stopReq || e === STOP ? { stopped: true } : { error: friendly(e, code) }));
    const result = await me.promise;
    if (!result.stopped) onSnapshot();
    host.dead = true;
    if (current === me) current = null;
    return result;
  }

  async function stop() {
    const me = current;
    if (!me) return;
    me.stopReq = true;
    me.host.dead = true;
    for (const t of me.host.timers) { clearTimeout(t.id); t.reject(STOP); }
    me.host.timers.clear();
    await me.promise;
  }

  // Tastendruck (Badge oder Bildschirm) an das laufende Programm
  function press() {
    if (!current) return;
    current.host.pending++;
    current.host.presses++;
  }

  // --- Fehlermeldungen für Kinder -----------------------------------------------------
  const IMPORT_HINT = {
    led: 'from schwamm import *', get: 'from schwamm import *', fill: 'from schwamm import *', clear: 'from schwamm import *',
    pos: 'from schwamm import *', nearest: 'from schwamm import *', area: 'from schwamm import *', button: 'from schwamm import *',
    LEDS: 'from schwamm import *', AREAS: 'from schwamm import *', PATH: 'from schwamm import *',
    text: 'from schwamm import *', scroll: 'from schwamm import *', textwidth: 'from schwamm import *',
    sleep: 'from time import sleep', ticks_ms: 'from time import ticks_ms', random: 'import random', math: 'import math',
  };

  function friendly(e, code) {
    if (typeof e === 'string' || !e || !e.tp$name) return { line: 0, text: String(e), raw: String(e) };
    const raw = e.toString();
    const type = e.tp$name;
    const msg = raw.replace(/^\w+: /, '').replace(/ on line \d+$/, '');
    const line = e.traceback?.[0]?.lineno || +(raw.match(/on line (\d+)/)?.[1] || 0);
    const lines = code.split('\n');
    const src = (lines[line - 1] || '').replace(/#.*$/, '');
    let text = msg;

    if (type === 'NameError') {
      const name = msg.match(/name '(\w+)'/)?.[1] || '?';
      text = IMPORT_HINT[name]
        ? `„${name}“ kennt Python noch nicht. Fehlt oben die Zeile „${IMPORT_HINT[name]}“?`
        : `Den Namen „${name}“ kenne ich nicht. Tippfehler? Oder hast du die Variable noch nicht mit „${name} = …“ angelegt?`;
    } else if (type === 'SyntaxError' || type === 'IndentationError' || type === 'TokenError') {
      const trimmed = src.trim();
      let prev = line - 2;
      while (prev >= 0 && !lines[prev].replace(/#.*$/, '').trim()) prev--;
      const prevSrc = prev >= 0 ? lines[prev].replace(/#.*$/, '') : '';
      const indent = s => s.match(/^\s*/)[0].length;
      const opened = s => (s.match(/[([{]/g) || []).length - (s.match(/[)\]}]/g) || []).length;
      if (/EOF in multi-line/.test(msg)) {
        text = 'Hier fehlt irgendwo eine schließende Klammer ) ] oder }. Zähl mal nach: Jede Klammer, die aufgeht, muss auch zugehen.';
      } else if (/^(if|elif|else|for|while|def)\b/.test(trimmed) && !trimmed.endsWith(':')) {
        text = `Am Ende der Zeile fehlt der Doppelpunkt „:“. Nach „${trimmed.split(/\W/)[0]}“ kommt immer ein Doppelpunkt.`;
      } else if (prevSrc.trim().endsWith(':') && indent(src) <= indent(prevSrc)) {
        text = 'Nach einer Zeile mit Doppelpunkt muss die nächste Zeile eingerückt sein (Tab-Taste).';
      } else if (prev >= 0 && !prevSrc.trim().endsWith(':') && indent(src) > indent(prevSrc)) {
        text = 'Diese Zeile ist zu weit eingerückt. Zeilen, die zusammengehören, müssen genau gleich weit eingerückt sein.';
      } else if (((src.match(/"/g) || []).length % 2) || ((src.match(/'/g) || []).length % 2)) {
        text = 'Hier fehlt ein Anführungszeichen. Text steht immer zwischen zwei Anführungszeichen: "so".';
      } else if (opened(src) !== 0 || (prev >= 0 && opened(prevSrc) > 0)) {
        text = 'Die Klammern passen nicht zusammen. Jede Klammer, die aufgeht, muss auch wieder zugehen.';
      } else if (/(^|[^=!<>])=([^=]|$)/.test(trimmed) && /^(if|elif|while)\b/.test(trimmed)) {
        text = 'Zum Vergleichen brauchst du zwei Gleichheitszeichen: „==“. Ein „=“ legt etwas in eine Variable.';
      } else {
        text = 'Diese Zeile versteht Python nicht. Schau genau nach Tippfehlern, Klammern, Doppelpunkten und Einrückung.';
      }
    } else if (type === 'TypeError') {
      if (/concatenate|unsupported operand.*str|must be str/.test(msg))
        text = 'Text und Zahlen kann man nicht mit + zusammenkleben. Tipp: print("Punkte:", punkte) mit Komma, oder str(punkte).';
      else if (/takes|argument/.test(msg)) text = 'Da stimmt die Anzahl der Werte in den Klammern nicht. ' + msg;
      else if (/not callable/.test(msg)) text = 'Das ist kein Befehl, den man mit () aufrufen kann. ' + msg;
      else if (/not iterable/.test(msg)) text = 'Mit for kann man nur durch Listen oder range(...) gehen, nicht durch eine einzelne Zahl. Tipp: for i in range(zahl):';
    } else if (type === 'IndexError') {
      text = 'Die Liste ist nicht so lang. Denk dran: Der erste Eintrag ist [0], der letzte ist [len(liste) - 1].';
    } else if (type === 'ZeroDivisionError') {
      text = 'Durch 0 teilen geht nicht, auch nicht für Computer!';
    } else if (type === 'ImportError') {
      text = `Das Modul „${msg.match(/named (\S+)/)?.[1] || '?'}“ gibt es hier nicht. Es gibt schwamm, time, random und math.`;
    }
    return { line, text, raw };
  }

  return { run, stop, press, PATH, get running() { return current !== null; } };
})();
