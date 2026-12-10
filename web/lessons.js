// Lernpfad für code.html. Jedes Level: neues Konzept (info + example), Aufgabe (challenge),
// Hinweise (hints, nacheinander aufklappbar), Lösung (solution, erst nach SOLUTION_DELAY_S Sekunden).
//
// Grundsatz: Challenges sind klein und machbar. Der Startcode bringt das Gerüst mit, die Aufgabe
// sagt Schritt für Schritt, was zu tun ist, meist nur 1 bis 3 Zeilen. Was schwerer ist, steht in
// der Profi-Aufgabe (bonus, freiwillig, wird selbst abgehakt).
//
// goal: ein Satz, was am Ende passieren soll (erscheint, wenn ein Lauf es noch nicht geschafft hat).
// check(ctx) erkennt automatisch, ob die Aufgabe gelöst ist, und soll großzügig sein. ctx:
//   frame    aktuelles Bild, 110 Werte 0..255
//   history  Bilder bei jedem sleep() und am Ende (Uint8Array je Eintrag)
//   prints   alles, was print() ausgegeben hat
//   code     der Code im Editor
//   presses  wie oft der Taster während des Laufs gedrückt wurde
// warmup: { task, goal, check } ist eine Vorübung vor der Challenge (Level 1: Beispiel abtippen).
// extra: HTML unter der Challenge, Buttons mit data-action werden in code.js behandelt.
// {{NAME}} in starter, example und solution wird durch den Namen aus dem Profil ersetzt.
// selftest: { presses: true } drückt im Selbsttest (code.html#selftest) regelmäßig den Taster.
const SOLUTION_DELAY_S = 120;

const IMPORTS = 'from schwamm import *\nfrom time import sleep\n';

// --- Hilfen für die Prüfungen ---------------------------------------------------
const litCount = f => { let n = 0; for (const v of f) if (v > 0) n++; return n; };
const litList = f => { const l = []; f.forEach((v, i) => { if (v > 0) l.push(i); }); return l; };
const codeOnly = code => code.split('\n').map(l => l.replace(/#.*$/, '')).join('\n'); // Kommentare ignorieren
const uses = (ctx, re) => re.test(codeOnly(ctx.code));
const numbersIn = text => (text.match(/-?\d+/g) || []).map(Number);
// wie oft LED nr von aus auf an gewechselt ist
function rises(history, nr) {
  let n = 0, prev = 0;
  for (const f of history) { if (f[nr] > 0 && prev === 0) n++; prev = f[nr]; }
  return n;
}
function everLit(history) {
  const s = new Set();
  for (const f of history) f.forEach((v, i) => { if (v > 0) s.add(i); });
  return s.size;
}
// LEDs, die mindestens n-mal angegangen sind
const blinkers = (history, n) => LED_XY.filter((_, i) => rises(history, i) >= n).length;
// Areale, die irgendwann allein (und fast ganz) geleuchtet haben
function areasShown(history) {
  const size = {};
  LED_AREA.forEach(a => size[a] = (size[a] || 0) + 1);
  const shown = new Set();
  for (const f of history) {
    const l = litList(f);
    if (!l.length) continue;
    const a = LED_AREA[l[0]];
    if (l.every(i => LED_AREA[i] === a) && l.length >= 0.6 * size[a]) shown.add(a);
  }
  return shown.size;
}
const avg = f => f.reduce((a, b) => a + b, 0) / f.length;

const CHAPTERS = ['Licht an', 'Schleifen', 'Listen', 'Zufall & Entscheidungen', 'Profi-Werkzeuge', 'Labor']; // Welten

const LESSONS = [
  // ------------------------------------------------------------------ Welt 1
  {
    id: 'licht', chapter: 0, icon: 'bulb', title: 'Licht an!',
    info: `<p>Das Schwammhirn hat <b>110 LEDs</b>. Jede hat eine Nummer von <b>0 bis 109</b>.
      Computer fangen beim Zählen nämlich bei 0 an!</p>
      <p>Mit <code>led(nummer)</code> schaltest du eine LED an. Die erste Zeile
      <code>from schwamm import *</code> holt alle Schwammhirn-Befehle in dein Programm.</p>
      <p>${icon('hand_finger')} Fahr mit der Maus über die Platine rechts: Unten steht, welche Nummer eine LED hat.
      Ein Klick schreibt die Nummer in deinen Code.</p>`,
    example: `from schwamm import *

led(0)`,
    warmup: {
      task: `Die erste Zeile <code>from schwamm import *</code> steht schon im Editor.
        Tippe darunter <code>led(0)</code> <b>selbst</b> ab (nicht kopieren!) und drück <b>${icon('play')} Start</b>.
        Leuchtet eine LED auf der Platine?`,
      goal: 'Tippe unter die erste Zeile led(0) und drück auf Start.',
      check: ctx => litCount(ctx.frame) > 0 && uses(ctx, /from\s+schwamm\s+import/),
    },
    challenge: `Schalte <b>drei verschiedene LEDs</b> an. Welche, darfst du dir aussuchen!
      <ol><li>Schreib unter <code>led(0)</code> eine zweite Zeile mit <code>led(…)</code> und einer anderen Nummer.</li>
      <li>Dann noch eine dritte.</li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Drei verschiedene LEDs sollen leuchten.',
    bonus: `Schalte die LED ganz links und die ganz rechts auf der Platine an. Finde ihre Nummern mit der Maus.`,
    starter: `from schwamm import *

# Tippe hier led(0) ab:
`,
    hints: [
      `Jede LED braucht eine eigene Zeile: <code>led(0)</code>, darunter <code>led(5)</code>, darunter <code>led(50)</code>.`,
      `Achte auf die runden Klammern und darauf, dass jede Zeile ganz links anfängt.`,
    ],
    solution: `from schwamm import *

led(0)
led(42)
led(99)`,
    check: ctx => litCount(ctx.frame) >= 3,
  },
  {
    id: 'variablen', chapter: 0, icon: 'settings_6', title: 'Helligkeit & Variablen',
    info: `<p>LEDs können auch gedimmt leuchten: <code>led(nummer, helligkeit)</code>.
      Die Helligkeit geht von <b>0</b> (aus) bis <b>255</b> (ganz hell).</p>
      <p>Eine <b>Variable</b> ist wie eine Kiste mit Namensschild, in die du einen Wert legst:
      <code>hell = 200</code>. Danach kannst du überall <code>hell</code> schreiben statt 200.
      Und du kannst damit rechnen: <code>hell - 150</code> ist 50.</p>`,
    math: `Rechenzeichen in Python: <code>+</code> plus, <code>-</code> minus,
      <code>*</code> mal, <code>/</code> geteilt. Also ist <code>255 / 2</code> = 127,5.
      Kommazahlen rundet das Schwammhirn selbst.`,
    example: `from schwamm import *

hell = 200
led(10, hell)
print(hell - 150)
print(hell * 2)`,
    challenge: `Eine LED leuchtet schon ganz hell. Lass eine <b>zweite LED halb so hell</b> leuchten.
      <ol><li>Schreib unter die letzte Zeile <code>led(21, hell / 2)</code>.</li>
      <li>Drück <b>${icon('play')} Start</b> und vergleich die beiden LEDs.</li></ol>`,
    goal: 'Zwei LEDs sollen unterschiedlich hell leuchten.',
    bonus: `Baue eine Treppe aus 5 LEDs: Jede ist halb so hell wie die davor.`,
    starter: IMPORTS + `
hell = 255
led(20, hell)
# Jetzt eine zweite LED, halb so hell:
`,
    hints: [
      `Halb so hell heißt: durch 2 teilen. Das geht mit <code>/</code>.`,
      `Die Zeile heißt <code>led(21, hell / 2)</code>.`,
    ],
    solution: IMPORTS + `
hell = 255
led(20, hell)
led(21, hell / 2)`,
    check: ctx => new Set(ctx.frame.filter(v => v > 0)).size >= 2,
  },
  {
    id: 'zeit', chapter: 0, icon: 'stopwatch', title: 'Zeit & Blinken',
    info: `<p>Computer sind superschnell. Damit du etwas siehst, muss dein Programm manchmal
      <b>warten</b>: <code>sleep(1)</code> wartet eine Sekunde, <code>sleep(0.5)</code> eine halbe.</p>
      <p>Den Befehl holst du mit <code>from time import sleep</code>.
      Und <code>led(nummer, 0)</code> schaltet eine LED wieder aus.</p>
      <p>Blinken heißt also: <b>an, warten, aus, warten</b>.</p>`,
    example: IMPORTS + `
led(55)
sleep(1)
led(55, 0)
sleep(1)
led(55)`,
    challenge: `Im Editor blinkt LED 7 schon <b>einmal</b>. Lass sie <b>dreimal</b> blinken.
      <ol><li>Markiere die vier Zeilen des Blinkens und kopiere sie (Strg+C).</li>
      <li>Füge sie zweimal darunter ein (Strg+V).</li>
      <li>Drück <b>${icon('play')} Start</b> und zähl mit!</li></ol>`,
    goal: 'Eine LED soll dreimal blinken.',
    bonus: `Morse <b>SOS</b>: dreimal kurz, dreimal lang, dreimal kurz.`,
    starter: IMPORTS + `
# Einmal blinken:
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)
`,
    hints: [
      `Ein Blinken sind diese vier Zeilen: <code>led(7)</code>, <code>sleep(0.3)</code>, <code>led(7, 0)</code>, <code>sleep(0.3)</code>.`,
      `Kopieren und Einfügen ist hier ausdrücklich erlaubt! In der nächsten Welt lernst du, wie es kürzer geht.`,
    ],
    solution: IMPORTS + `
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)
led(7)
sleep(0.3)
led(7, 0)
sleep(0.3)`,
    check: ctx => blinkers(ctx.history, 3) >= 1,
  },
  // ------------------------------------------------------------------ Welt 2
  {
    id: 'for', chapter: 1, icon: 'repeat', title: 'for-Schleife: Lauflicht',
    info: `<p>Statt Code zu kopieren, kann der Computer ihn <b>wiederholen</b>:</p>
      <pre class="py">for nr in range(5):
    print(nr)</pre>
      <p><code>range(5)</code> zählt <b>0, 1, 2, 3, 4</b>. Bei jeder Runde steht die aktuelle Zahl in <code>nr</code>.</p>
      <p>Wichtig: Der <b>Doppelpunkt</b> am Ende und die <b>Einrückung</b> (Tab-Taste) darunter.
      Alles, was eingerückt ist, wird wiederholt.</p>`,
    example: IMPORTS + `
for nr in range(110):
    led(nr)
    sleep(0.05)`,
    challenge: `Im Editor gehen alle LEDs nacheinander an und bleiben an. Mach daraus ein <b>Lauflicht</b>,
      bei dem immer nur eine LED leuchtet.
      <ol><li>Schreib in die leere Zeile unter dem Kommentar <code>led(nr, 0)</code>.
        Lass die Einrückung davor stehen!</li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Ein Lichtpunkt soll wandern, es leuchtet immer nur eine LED.',
    bonus: `Lass das Lauflicht rückwärts laufen. Tipp: <code>range(109, -1, -1)</code> zählt von 109 runter bis 0.
      Oder benutze <code>PATH</code>, eine Liste aller LEDs, bei der Nachbarn nebeneinander liegen: <code>for nr in PATH:</code>`,
    starter: IMPORTS + `
for nr in range(110):
    led(nr)
    sleep(0.05)
    # LED nr wieder ausschalten:

`,
    hints: [
      `Die neue Zeile muss genauso weit eingerückt sein wie <code>sleep(0.05)</code>, sonst gehört sie nicht zur Schleife.`,
      `Die Zeile heißt <code>    led(nr, 0)</code>.`,
    ],
    solution: IMPORTS + `
for nr in range(110):
    led(nr)
    sleep(0.05)
    led(nr, 0)`,
    check: ctx => ctx.history.filter(f => litCount(f) > 3).length <= 2 && everLit(ctx.history) >= 15,
  },
  {
    id: 'mathe', chapter: 1, icon: 'percentage', title: 'Rechnen mit Schleifen',
    info: `<p><code>range</code> kann auch in Schritten zählen: <code>range(0, 110, 10)</code>
      ergibt 0, 10, 20, … 100. Die erste Zahl ist der Start, die zweite das Ende (kommt selbst nicht mehr dran),
      die dritte die <b>Schrittweite</b>.</p>`,
    math: `<code>%</code> ist der <b>Rest beim Teilen</b>: <code>17 % 5</code> ist 2, denn 17 = 3 · 5 + <b>2</b>.
      Wenn der Rest 0 ist, ist die Zahl <b>teilbar</b>. <code>if nr % 2 == 0:</code> heißt
      „wenn nr gerade ist“. Mit <code>==</code> vergleichst du, <code>=</code> legt etwas in eine Variable.`,
    example: IMPORTS + `
for nr in range(0, 110, 10):
    led(nr)

print(17 % 5)
for zahl in range(10):
    if zahl % 2 == 0:
        print(zahl, "ist gerade")`,
    challenge: `Im Editor leuchtet jede zehnte LED. Ändere das Programm so, dass <b>jede dritte</b> LED leuchtet.
      <ol><li>Such die Schrittweite (die letzte Zahl in <code>range</code>).</li>
      <li>Mach aus der 10 eine 3 und drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Jede dritte LED soll leuchten (0, 3, 6, 9, …).',
    bonus: `Zähle mit einer Variable mit, wie viele LEDs leuchten, und gib die Zahl mit <code>print</code> aus.
      Rechne vorher im Kopf: Wie viele müssten es sein?`,
    starter: IMPORTS + `
for nr in range(0, 110, 10):
    led(nr)
`,
    hints: [
      `<code>range(0, 110, 10)</code>: Start 0, Ende 110, Schrittweite 10.`,
      `Die Zeile heißt dann <code>for nr in range(0, 110, 3):</code>`,
    ],
    solution: IMPORTS + `
for nr in range(0, 110, 3):
    led(nr)`,
    check: ctx => litList(ctx.frame).join() === LED_XY.map((_, i) => i).filter(i => i % 3 === 0).join(),
  },
  {
    id: 'while', chapter: 1, icon: 'heartbeat', title: 'Für immer: while True',
    info: `<p><code>while True:</code> wiederholt den eingerückten Code <b>für immer</b>, bis du auf ${icon('stop')} Stop drückst.</p>
      <p>Neu: <code>fill(255)</code> schaltet alle 110 LEDs auf einmal an, <code>clear()</code> macht alle aus.</p>`,
    math: `Wie schnell schlägt dein Herz? Wenn eine Runde 0,8 Sekunden dauert, sind das
      60 / 0,8 = <b>75 Schläge pro Minute</b>. Das ist ungefähr ein echter Ruhepuls.`,
    example: IMPORTS + `
while True:
    led(60)
    sleep(0.5)
    led(60, 0)
    sleep(0.5)`,
    challenge: `Lass das <b>ganze Gehirn blinken</b>, für immer. Das Anschalten steht schon da.
      <ol><li>Schreib unter den Kommentar <code>clear()</code>.</li>
      <li>Darunter noch einmal <code>sleep(0.4)</code>.</li>
      <li>Beide Zeilen eingerückt lassen und <b>${icon('play')} Start</b> drücken.</li></ol>`,
    goal: 'Das ganze Gehirn soll immer wieder an- und ausgehen.',
    bonus: `Herzschlag: Lass das Gehirn <b>sanft</b> heller und dunkler werden.
      Tipp: <code>for hell in range(0, 256, 5):</code> mit <code>fill(hell)</code> und <code>sleep(0.02)</code>, dann dasselbe rückwärts.`,
    starter: IMPORTS + `
while True:
    fill(255)
    sleep(0.4)
    # alles aus und warten:

`,
    hints: [
      `<code>clear()</code> macht alle LEDs aus. Danach muss das Programm kurz warten, sonst siehst du das Dunkle nicht.`,
      `Die beiden Zeilen heißen <code>    clear()</code> und <code>    sleep(0.4)</code>, mit Einrückung.`,
    ],
    solution: IMPORTS + `
while True:
    fill(255)
    sleep(0.4)
    clear()
    sleep(0.4)`,
    check: ctx => {
      if (!uses(ctx, /\bwhile\b/)) return false;
      const a = ctx.history.map(avg);
      let cross = 0;
      for (let i = 1; i < a.length; i++) if ((a[i - 1] < 128) !== (a[i] < 128)) cross++;
      return cross >= 3;
    },
  },
  // ------------------------------------------------------------------ Welt 3
  {
    id: 'listen', chapter: 2, icon: 'list_ordered', title: 'Listen: Formen malen',
    info: `<p>Eine <b>Liste</b> speichert viele Werte in einer Variable:
      <code>augen = [93, 11]</code>. Mit <code>for nr in augen:</code> gehst du sie der Reihe nach durch.</p>
      <p><code>augen[0]</code> ist der erste Eintrag (wieder ab 0 gezählt!), <code>len(augen)</code> sagt, wie viele es sind.</p>
      <p>${icon('hand_finger')} Klick auf eine LED in der Platine: Ihre Nummer landet im Editor, dort wo der Cursor steht.</p>`,
    example: IMPORTS + `
augen = [93, 11]
for nr in augen:
    led(nr)
print("Erstes Auge:", augen[0])
print("Anzahl Augen:", len(augen))`,
    challenge: `Male eine eigene Form aus <b>mindestens 5 LEDs</b>, zum Beispiel einen Smiley oder einen Buchstaben.
      <ol><li>Klick in die eckigen Klammern <code>[]</code> hinter <code>form =</code>.</li>
      <li>Klick nacheinander auf 5 LEDs in der Platine. Die Nummern landen mit Komma in der Liste.</li>
      <li>Drück <b>${icon('play')} Start</b>. Die Schleife darunter ist schon fertig.</li></ol>`,
    goal: 'Mindestens 5 LEDs aus deiner Liste sollen leuchten.',
    bonus: `Mach eine Animation: zwei Formen (zwei Listen), die sich immer wieder abwechseln.`,
    starter: IMPORTS + `
form = []
for nr in form:
    led(nr)
`,
    hints: [
      `Die Liste sieht danach etwa so aus: <code>form = [93, 11, 20, 70, 101]</code>. Komma zwischen den Zahlen!`,
      `Du kannst die Zahlen auch selbst tippen, jede von 0 bis 109.`,
    ],
    solution: IMPORTS + `
form = [93, 11, 0, 20, 70, 101, 91, 51]
for nr in form:
    led(nr)`,
    check: ctx => uses(ctx, /\[\s*\d/) && litCount(ctx.frame) >= 5,
  },
  {
    id: 'schlange', chapter: 2, icon: 'route', title: 'Listen verändern: Die Schlange',
    info: `<p>Listen können wachsen und schrumpfen:</p>
      <ul><li><code>liste.append(x)</code> hängt <code>x</code> hinten an,</li>
      <li><code>liste.pop(0)</code> nimmt den ersten Eintrag heraus und gibt ihn dir,</li>
      <li><code>len(liste)</code> sagt, wie lang sie ist.</li></ul>
      <p><code>PATH</code> ist eine fertige Liste aller 110 LEDs, sortiert als Weg: Nachbarn in der Liste liegen auch auf der Platine nebeneinander.</p>`,
    example: `zahlen = [1, 2, 3]
zahlen.append(4)
erstes = zahlen.pop(0)
print(zahlen)
print(erstes)
print(len(zahlen))`,
    challenge: `Im Editor wächst eine Schlange über das Gehirn und wird immer länger. Sie soll aber
      <b>nur 5 LEDs lang</b> bleiben: Wird sie zu lang, muss das Schwanzende weg.
      <ol><li>Ersetze <code>pass</code> durch <code>ende = schlange.pop(0)</code>.</li>
      <li>Darunter, gleich weit eingerückt: <code>led(ende, 0)</code>.</li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Die Schlange soll höchstens 5 LEDs lang sein und über das Gehirn kriechen.',
    bonus: `Gib der Schlange einen hellen Kopf und einen dunkleren Körper. Und lass sie für immer kriechen.`,
    starter: IMPORTS + `
schlange = []
for nr in PATH:
    led(nr)
    schlange.append(nr)
    if len(schlange) > 5:
        # Schwanzende aus der Liste nehmen und ausschalten:
        pass
    sleep(0.1)
`,
    hints: [
      `<code>schlange.pop(0)</code> nimmt die älteste LED aus der Liste. In <code>ende</code> merkst du dir, welche es war.`,
      `Die beiden Zeilen stehen unter dem <code>if</code>, also 8 Leerzeichen eingerückt: <code>ende = schlange.pop(0)</code> und <code>led(ende, 0)</code>.`,
    ],
    solution: IMPORTS + `
schlange = []
for nr in PATH:
    led(nr)
    schlange.append(nr)
    if len(schlange) > 5:
        ende = schlange.pop(0)
        led(ende, 0)
    sleep(0.1)`,
    check: ctx => ctx.history.filter(f => litCount(f) > 7).length <= 2 && ctx.history.some(f => litCount(f) >= 4) && everLit(ctx.history) >= 12,
  },
  // ------------------------------------------------------------------ Welt 4
  {
    id: 'zufall', chapter: 3, icon: 'firework', title: 'Zufall: Neuronenfeuer',
    info: `<p>Mit <code>import random</code> würfelt dein Programm:
      <code>random.randint(1, 6)</code> gibt eine Zufallszahl von 1 bis 6 (beide mit dabei).
      <code>random.choice(liste)</code> zieht einen zufälligen Eintrag.</p>`,
    example: IMPORTS + `import random

while True:
    nr = random.randint(0, 109)
    led(nr)
    sleep(0.1)`,
    challenge: `<b>Neuronenfeuer:</b> Zufällige LEDs sollen kurz aufblitzen und wieder ausgehen.
      Die Zufallszahl wird schon gewürfelt.
      <ol><li>Schreib unter den Kommentar <code>led(nr)</code>, dann <code>sleep(0.1)</code>, dann <code>led(nr, 0)</code>.</li>
      <li>Alle drei Zeilen eingerückt, dann <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Zufällige LEDs sollen nacheinander kurz aufblitzen und wieder ausgehen.',
    bonus: `Wie im echten Gehirn: Die LEDs sollen <b>langsam</b> ausgehen. Mach in jeder Runde alle LEDs etwas dunkler:
      <code>for i in range(LEDS): led(i, get(i) * 0.8)</code>. <code>get(nr)</code> sagt, wie hell eine LED gerade ist.`,
    starter: IMPORTS + `import random

while True:
    nr = random.randint(0, 109)
    # LED nr kurz anschalten und wieder aus:

`,
    hints: [
      `An, warten, aus, wie beim Blinken in Welt 1.`,
      `Die drei Zeilen: <code>    led(nr)</code>, <code>    sleep(0.1)</code>, <code>    led(nr, 0)</code>.`,
    ],
    solution: IMPORTS + `import random

while True:
    nr = random.randint(0, 109)
    led(nr)
    sleep(0.1)
    led(nr, 0)`,
    check: ctx => uses(ctx, /random/) && everLit(ctx.history) >= 10 && ctx.history.filter(f => litCount(f) > 5).length <= 2,
  },
  {
    id: 'wuerfel', chapter: 3, icon: 'shuffle', title: 'Würfeln & Wahrscheinlichkeit',
    info: `<p><code>if</code> entscheidet: Nur wenn die Bedingung stimmt, läuft der eingerückte Code.
      <code>elif</code> heißt „sonst, wenn …“, <code>else</code> heißt „sonst“.</p>
      <p>Zum Vergleichen gibt es <code>==</code> (gleich), <code>!=</code> (ungleich), <code>&lt;</code> und <code>&gt;</code>.</p>`,
    math: `<b>Wahrscheinlichkeit:</b> Eine Sechs kommt mit der Chance 1/6. Bei 60 Würfen erwartest du also
      ungefähr 60 / 6 = <b>10</b> Sechsen. Genau 10 kommt aber selten heraus. Probier es mehrmals aus!`,
    example: `import random

wurf = random.randint(1, 6)
if wurf == 6:
    print("Sechs! Nochmal würfeln!")
elif wurf == 1:
    print("Pech, eine Eins.")
else:
    print("Du hast eine", wurf)`,
    challenge: `Das Programm würfelt 60-mal. <b>Zähle, wie oft eine Sechs kommt.</b>
      <ol><li>Ersetze <code>pass</code> durch <code>if wurf == 6:</code></li>
      <li>Darunter, noch weiter eingerückt: <code>sechsen = sechsen + 1</code></li>
      <li>Drück <b>${icon('play')} Start</b>. Wie nah bist du an 10?</li></ol>`,
    goal: 'Am Ende soll ausgegeben werden, wie viele Sechsen gewürfelt wurden (mehr als 0).',
    bonus: `Zähle alle Zahlen von 1 bis 6 mit einer Liste: <code>zaehler = [0, 0, 0, 0, 0, 0, 0]</code> und
      <code>zaehler[wurf] = zaehler[wurf] + 1</code>. Welche Zahl kam am häufigsten?`,
    starter: `from schwamm import *
import random

sechsen = 0
for i in range(60):
    wurf = random.randint(1, 6)
    # wenn wurf eine 6 ist, sechsen um 1 erhöhen:
    pass

print("Sechsen:", sechsen)
`,
    hints: [
      `Vergleichen geht mit zwei Gleichheitszeichen: <code>wurf == 6</code>. Hinter das <code>if</code> gehört ein Doppelpunkt.`,
      `So sieht es aus:<br><code>    if wurf == 6:</code><br><code>        sechsen = sechsen + 1</code>`,
    ],
    solution: `from schwamm import *
import random

sechsen = 0
for i in range(60):
    wurf = random.randint(1, 6)
    if wurf == 6:
        sechsen = sechsen + 1

print("Sechsen:", sechsen)`,
    check: ctx => uses(ctx, /\bfor\b/) && uses(ctx, /\bif\b/) && numbersIn(ctx.prints).some(n => n > 0),
  },
  {
    id: 'taster', chapter: 3, icon: 'finger_press', title: 'Taster',
    info: `<p><code>button()</code> ist <code>True</code> (wahr), wenn der Taster seit der letzten Frage gedrückt wurde,
      sonst <code>False</code>. Auf dem Badge ist das einer der drei Taster (kurz drücken),
      hier im Simulator der Knopf <b>Taster</b> unter der Platine oder die <b>Leertaste</b>.</p>`,
    example: IMPORTS + `
gedrueckt = 0
while True:
    if button():
        gedrueckt = gedrueckt + 1
        print("Gedrückt!", gedrueckt)
        led(gedrueckt)
    sleep(0.05)`,
    challenge: `Immer wenn du den Taster drückst, soll das <b>ganze Gehirn kurz aufleuchten</b>.
      <ol><li>Ersetze <code>pass</code> durch <code>fill(255)</code>, darunter <code>sleep(0.3)</code>, darunter <code>clear()</code>.</li>
      <li>Drück <b>${icon('play')} Start</b> und dann ein paarmal den Taster (Knopf unter der Platine oder Leertaste).</li></ol>`,
    goal: 'Wenn du den Taster drückst, soll das ganze Gehirn aufleuchten. Start drücken, dann Taster!',
    bonus: `<b>Reaktionsspiel:</b> Warte eine zufällige Zeit, dann geht das Gehirn an. Miss mit
      <code>ticks_ms()</code> (aus <code>time</code>), wie schnell der Taster gedrückt wird, und gib die Millisekunden aus.`,
    starter: IMPORTS + `
while True:
    if button():
        # alles an, kurz warten, alles aus:
        pass
    sleep(0.05)
`,
    hints: [
      `Die drei Zeilen stehen unter dem <code>if</code>, also 8 Leerzeichen eingerückt.`,
      `<code>        fill(255)</code><br><code>        sleep(0.3)</code><br><code>        clear()</code>`,
    ],
    solution: IMPORTS + `
while True:
    if button():
        fill(255)
        sleep(0.3)
        clear()
    sleep(0.05)`,
    selftest: { presses: true },
    check: ctx => uses(ctx, /button\(/) && ctx.presses > 0 && ctx.history.some(f => litCount(f) >= 100),
  },
  // ------------------------------------------------------------------ Welt 5
  {
    id: 'funktionen', chapter: 4, icon: 'plugin_2', title: 'Eigene Befehle: Funktionen',
    info: `<p>Mit <code>def</code> baust du dir <b>eigene Befehle</b>. In den Klammern stehen die
      <b>Parameter</b>, das sind Variablen, die beim Aufruf mitgegeben werden.</p>
      <p>Der eingerückte Teil läuft erst, wenn du die Funktion aufrufst, zum Beispiel <code>blitz(5)</code>.</p>`,
    example: IMPORTS + `
def blitz(nr):
    led(nr)
    sleep(0.2)
    led(nr, 0)

blitz(5)
blitz(50)`,
    challenge: `Im Editor steht schon eine fertige Funktion <code>blink(nr)</code>. Benutze sie!
      <ol><li>Schreib unten (ganz links, ohne Einrückung) <code>blink(10)</code>.</li>
      <li>Dann noch zweimal mit anderen LED-Nummern.</li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Drei verschiedene LEDs sollen nacheinander mit deiner Funktion blinken.',
    bonus: `Erweitere die Funktion zu <code>blink(nr, mal)</code>, die eine LED <code>mal</code>-mal blinken lässt.
      Tipp: <code>for i in range(mal):</code> in der Funktion.`,
    starter: IMPORTS + `
def blink(nr):
    led(nr)
    sleep(0.3)
    led(nr, 0)
    sleep(0.3)

# Ruf blink für drei verschiedene LEDs auf:
`,
    hints: [
      `Eine Funktion ruft man mit ihrem Namen und Klammern auf: <code>blink(10)</code>.`,
      `Drei Zeilen ganz links: <code>blink(10)</code>, <code>blink(50)</code>, <code>blink(90)</code>.`,
    ],
    solution: IMPORTS + `
def blink(nr):
    led(nr)
    sleep(0.3)
    led(nr, 0)
    sleep(0.3)

blink(10)
blink(50)
blink(90)`,
    check: ctx => uses(ctx, /\bdef\b/) && (codeOnly(ctx.code).match(/blink\s*\(/g) || []).length >= 4 && blinkers(ctx.history, 1) >= 3,
  },
  {
    id: 'pythagoras', chapter: 4, icon: 'triangle', title: 'Koordinaten & Pythagoras',
    info: `<p>Jede LED hat einen Platz auf der Platine: <code>x, y = pos(nr)</code>.
      <code>x</code> geht von 0 (links) bis 255 (rechts), <code>y</code> von 0 (oben) bis 255 (unten).
      Die Mitte ist ungefähr bei (128, 128).</p>
      <p><code>nearest(x, y)</code> findet die LED, die am nächsten an einem Punkt liegt.</p>`,
    math: `<b>Satz des Pythagoras:</b> Gehst du <code>dx</code> nach rechts und <code>dy</code> nach unten,
      dann ist der direkte Weg <code>c</code> so lang: c² = dx² + dy², also
      <code>c = math.sqrt(dx * dx + dy * dy)</code>. <code>sqrt</code> ist die Wurzel.
      Beispiel: 3 nach rechts, 4 nach unten, Abstand √(9 + 16) = √25 = <b>5</b>.`,
    example: `from schwamm import *
import math

x, y = pos(42)
print("LED 42 liegt bei", x, y)
dx = x - 128
dy = y - 128
print("Abstand zur Mitte:", math.sqrt(dx * dx + dy * dy))
led(nearest(128, 128))`,
    challenge: `Ein <b>Kreis soll aus der Mitte wachsen</b>. Das Programm rechnet für jede LED schon den Abstand zur Mitte aus.
      Es fehlt nur die Entscheidung:
      <ol><li>Ersetze <code>pass</code> durch <code>if abstand &lt; r:</code></li>
      <li>Darunter, weiter eingerückt: <code>led(nr)</code></li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Ein Kreis soll aus der Mitte immer größer werden.',
    bonus: `Mach eine <b>Welle</b> daraus: Nur die LEDs mit Abstand zwischen <code>r - 20</code> und <code>r</code> leuchten,
      alle anderen gehen aus. Und alles in <code>while True:</code>, damit es nie aufhört.`,
    starter: IMPORTS + `import math

for r in range(0, 180, 5):
    for nr in range(LEDS):
        x, y = pos(nr)
        dx = x - 128
        dy = y - 128
        abstand = math.sqrt(dx * dx + dy * dy)
        # wenn abstand kleiner als r ist, LED an:
        pass
    sleep(0.05)
`,
    hints: [
      `„Kleiner als“ schreibt man <code>&lt;</code>. Hinter das <code>if</code> gehört ein Doppelpunkt.`,
      `<code>        if abstand &lt; r:</code><br><code>            led(nr)</code>`,
    ],
    solution: IMPORTS + `import math

for r in range(0, 180, 5):
    for nr in range(LEDS):
        x, y = pos(nr)
        dx = x - 128
        dy = y - 128
        abstand = math.sqrt(dx * dx + dy * dy)
        if abstand < r:
            led(nr)
    sleep(0.05)`,
    check: ctx => {
      const counts = ctx.history.map(litCount);
      const first = ctx.history.find(f => litCount(f) > 0 && litCount(f) <= 15);
      if (!first || new Set(counts).size < 5) return false;
      const l = litList(first);
      return l.reduce((s, i) => s + Math.hypot(LED_XY[i][0] - 128, LED_XY[i][1] - 128), 0) / l.length < 60;
    },
  },
  {
    id: 'areale', chapter: 4, icon: 'brain', title: 'Hirnareale',
    info: `<p>Ein echtes Gehirn hat Bereiche für verschiedene Aufgaben. Auf der Platine sind sie eingezeichnet:</p>
      <ul><li><b>Frontallappen</b>: denken und planen</li>
      <li><b>Temporallappen</b>: hören und erinnern</li>
      <li><b>Stammhirn</b>: atmen und Herzschlag</li>
      <li><b>Parietallappen</b>: fühlen und tasten</li>
      <li><b>Kleinhirn</b>: Gleichgewicht und Bewegung</li>
      <li><b>Okzipitallappen</b>: sehen</li></ul>
      <p><code>area(name)</code> gibt dir die Liste der LEDs in einem Areal, <code>AREAS</code> ist die Liste aller Namen.</p>`,
    example: `from schwamm import *

print(AREAS)
for nr in area("Okzipitallappen"):
    led(nr)`,
    challenge: `Erst leuchtet der Frontallappen, dann soll das <b>Kleinhirn</b> leuchten.
      <ol><li>Schreib unter den Kommentar <code>for nr in area("Kleinhirn"):</code></li>
      <li>Darunter, eingerückt: <code>led(nr)</code></li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Erst der Frontallappen, dann das Kleinhirn sollen leuchten.',
    bonus: `<b>Cortex-Show:</b> Lass mit <code>for name in AREAS:</code> alle Areale nacheinander leuchten und schreib mit
      <code>print</code>, was das Gehirn gerade tut.`,
    starter: IMPORTS + `
for nr in area("Frontallappen"):
    led(nr)
sleep(1)
clear()
# Jetzt das Kleinhirn:
`,
    hints: [
      `Mach es genau wie oben beim Frontallappen, nur mit einem anderen Namen.`,
      `<code>for nr in area("Kleinhirn"):</code><br><code>    led(nr)</code>`,
    ],
    solution: IMPORTS + `
for nr in area("Frontallappen"):
    led(nr)
sleep(1)
clear()
for nr in area("Kleinhirn"):
    led(nr)`,
    check: ctx => uses(ctx, /area\s*\(/) && areasShown(ctx.history) >= 2,
  },
  {
    id: 'laufschrift', chapter: 4, icon: 'IDcard', title: 'Laufschrift: Dein Name',
    info: `<p>Das Schwammhirn kann auch schreiben!</p>
      <ul><li><code>scroll("HALLO")</code> lässt einen Text einmal durchlaufen, <code>scroll("HALLO", 2)</code> doppelt so schnell.</li>
      <li><code>text("HI", x)</code> zeigt einen Text ab Pixel <code>x</code> (0 ist der linke Rand, die Platine ist 48 Pixel breit).</li>
      <li><code>textwidth("HI")</code> sagt, wie viele Pixel breit ein Text ist.</li></ul>
      <p>Es gibt nur Großbuchstaben, Zahlen und Satzzeichen. Kleinbuchstaben werden groß, Umlaute ohne Punkte.</p>`,
    math: `Jeder Buchstabe ist 15 Pixel breit, dazu 3 Pixel Abstand: <b>18 Pixel pro Buchstabe</b>.
      Ein Name mit 4 Buchstaben ist 4 · 18 − 3 = <b>69</b> Pixel breit (hinter dem letzten Buchstaben braucht es keinen Abstand).`,
    example: IMPORTS + `
text("HI", 8)
sleep(1)
scroll("HALLO")`,
    challenge: `Lass <b>deinen Namen</b> über das Gehirn laufen. Er steht schon in der Variable <code>name</code>.
      <ol><li>Schreib unter den Kommentar <code>scroll(name)</code>.</li>
      <li>Drück <b>${icon('play')} Start</b>.</li></ol>`,
    goal: 'Dein Name soll über das Gehirn laufen.',
    bonus: `Baue die Laufschrift selbst, ohne <code>scroll</code>: <code>for x in range(48, -textwidth(name), -1):</code>,
      darin <code>text(name, x)</code> und <code>sleep(0.03)</code>.`,
    extra: `<button data-action="badge-name">${icon('IDcard')} Meinen Namen dauerhaft aufs Badge</button>
      <p class="hint" style="margin:6px 0 0">Mit verbundenem Badge: Es zeigt deinen Namen dann als Laufschrift, auch ohne Computer.</p>`,
    starter: IMPORTS + `
name = "{{NAME}}"
print(name, "ist", textwidth(name), "Pixel breit")
# Lass den Namen durchlaufen:
`,
    hints: [
      `In den Klammern steht die Variable <code>name</code>, ohne Anführungszeichen.`,
      `Die Zeile heißt <code>scroll(name)</code>.`,
    ],
    solution: IMPORTS + `
name = "{{NAME}}"
print(name, "ist", textwidth(name), "Pixel breit")
scroll(name)`,
    check: ctx => uses(ctx, /\b(scroll|text)\s*\(\s*name\b/) && new Set(ctx.history.map(f => f.join())).size >= 15,
  },
  // ------------------------------------------------------------------ Labor
  {
    id: 'labor', chapter: 5, icon: 'flask', title: 'Freies Labor', free: true,
    info: `<p>Hier gibt es keine Aufgabe. Bau, was du willst! Alles, was du gelernt hast, steht im
      <b>Spickzettel</b> unten. Dein Code wird automatisch gespeichert.</p>
      <p>Ideen: ein Würfel auf dem Gehirn, ein Lauflicht, das per Taster die Richtung wechselt,
      ein Feuerwerk, ein Spiel für zwei, ein Regen aus Neuronen …</p>`,
    example: IMPORTS + `import random

while True:
    start = random.choice(PATH)
    x0, y0 = pos(start)
    for r in range(0, 200, 8):
        for nr in range(LEDS):
            x, y = pos(nr)
            d = ((x - x0) ** 2 + (y - y0) ** 2) ** 0.5
            if abs(d - r) < 15:
                led(nr, 255 - r)
            else:
                led(nr, get(nr) * 0.7)
        sleep(0.03)`,
    starter: IMPORTS + `import random

# Dein eigenes Programm:
`,
  },
];
