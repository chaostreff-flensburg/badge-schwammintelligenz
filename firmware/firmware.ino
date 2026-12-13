// Firmware für das Schwammhirn-Badge: ESP32-C3-Zero auf der Platine aus diesem Repo.
//
// Aufbau:
//   * Ein Timer-Interrupt scannt die 110 Charlieplex-LEDs mit 4 Bit Helligkeit.
//   * loop() rendert Animationen in einen 110-Byte-Framebuffer (0..255 pro LED).
//     Flächige Animationen zeichnen auf eine kleine virtuelle Leinwand, aus der
//     jede LED an ihrer Position auf der Platine abtastet (siehe led_map.h).
//   * Kommandos kommen per Serial oder BLE (Nordic-UART-Service), gleiche Syntax.
//   * Badges in Reichweite synchronisieren Modus, Tempo, Helligkeit und Phase
//     über BLE-Advertising. Ein Tastendruck löst eine Welle auf allen aus.
//   * Modus code: ein Python-Programm von der Programmieren-Seite läuft auf dem Badge
//     (MicroPython in einem eigenen Task, siehe badge_python.c). Programme liegen mit Namen als
//     /p/<Name>.py im Flash-Dateisystem (LittleFS). Das aktive startet nach dem Einschalten
//     wieder, wenn es zuletzt lief.
//
// Kommandos (Serial 115200 oder BLE RX, eine Zeile pro Kommando):
//   mode <0-7|neurons|pulse|cortex|radar|text|test|remote|code>   Modus wählen
//                      cortex: ein Hirnareal blitzt auf, schwächere Wellen laufen in den Rest
//                      radar: Suchmodus, Radarstrahl kreist, je Badge in Reichweite ein Herzschlag-Ring,
//                             schneller und heller je näher (Signalstärke der Werbepakete)
//                      test: Löt-Test, füllt jede Zeile LED für LED, dann aus, nächste Zeile;
//                      danach dasselbe mit den Spalten. So läuft jeder GPIO als Kathode und Anode.
//                      code: aktives Python-Programm, "err mode no program" wenn keins da ist
//   text <Text>        Laufschrift setzen (ASCII, Umlaute werden ersetzt)
//   name <Name>        BLE-Anzeigename (max. 20 Zeichen), Standard Schwammhirn-<ID>
//   tsize <1-5>        Schriftgröße der Laufschrift (Leinwand-Pixel pro Font-Pixel)
//   ty <0-30>          Abstand der Laufschrift vom oberen Rand in Leinwand-Pixeln
//   speed <0-100>      Tempo
//   bright <1-15>      Helligkeit
//   pulse              Welle auslösen (auch auf Badges in Reichweite); im Löt-Test: Test neu starten
//   frame <220 Hex>    Rohbild, ein Byte pro LED, schaltet auf Modus remote
//   sync <on|off>      Sync mit anderen Badges
//   mirror <on|off>    Framebuffer als "F<hex>" streamen (~10 Hz), über den Weg, auf dem das
//                      Kommando kam (BLE-Notify oder Serial)
//   status             Zustand ausgeben
//   version            Firmware- und Protokollversion ausgeben: "version fw=<x.y.z> proto=<n>"
//   peers              Badges in Reichweite mit Signalstärke auflisten
//   Programme haben einen Namen (1..24 Bytes UTF-8, ohne Schrägstriche und Steuerzeichen, höchstens
//   32 Programme). [name] steht immer am Ende und darf Leerzeichen enthalten; fehlt er, ist das
//   aktive Programm gemeint (das zuletzt gespeicherte oder gestartete, läuft im Modus code).
//   prog begin <bytes> [name]  Upload beginnen (1..16384 Bytes), ein Programm gleichen Namens wird ersetzt
//   prog data <offset> <hex>   Stück des Programms, höchstens 128 Bytes, Offset muss passen
//   prog end <crc32>           Upload abschließen (CRC-32 als 8 Hex-Zeichen), speichern, aktiv machen
//                              und starten: "ok prog saved <bytes> <crc> <name>"
//   prog run [name]            Programm aktiv machen und starten (Modus code): "ok prog run <name>"
//   prog stop                  Programm anhalten
//   prog press                 Tastendruck für button() (ohne Antwort)
//   prog get [name]            Programm auslesen: "prog src <offset> <hex>", dann "prog src end <bytes> <crc>"
//   prog list                  Je Programm "prog item <bytes> <*|-> <name>" (* = aktiv),
//                              dann "prog list end <anzahl> <freie Bytes>"
//   prog del [name]            Programm löschen: "ok prog del <name>"
//   prog clear                 Alle Programme löschen: "ok prog clear <anzahl>"
//   prog info                  Aktives Programm: Größe, CRC, Zustand, freier Speicher, Anzahl, Name
//   Das laufende Programm meldet "prog out <text>", "prog err <zeile> <Typ>: <meldung>",
//   "prog done" und "prog stopped".

#include <Arduino.h>
#include <LittleFS.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <esp_system.h>
#include <soc/gpio_reg.h>
#include <driver/gpio.h>
#include <esp_mac.h>
#include <esp_random.h>
#include <math.h>
#include <functional>

#include "led_map.h"
#include "font5x7.h"
#include "version.h"
#include "badge_python.h"

constexpr int MATRIX_PINS[PIN_COUNT] = {5, 6, 4, 7, 3, 8, 2, 9, 1, 0, 20}; // Col0..Col10
constexpr int BUTTON_PIN = 21; // alle drei Taster parallel, aktiv HIGH

// WS2812-Status-LED des C3-Zero an GPIO10. Bewusst nicht RGB_BUILTIN: die generische
// C3-Variante legt das auf GPIO8, und das ist Zeile 5 der LED-Matrix. rgbLedWrite() nimmt die
// GPIO-Nummer direkt (die Variante SOC_GPIO_PIN_COUNT + Pin gilt nur für RGB_BUILTIN).
constexpr int STATUS_LED = 10;

// Typen stehen vor der ersten Funktion, weil der Arduino-Präprozessor dort seine Prototypen einfügt.
enum CommandSource : uint8_t { FROM_BADGE, FROM_SERIAL, FROM_BLE }; // woher ein Kommando kam

// Taster rotiert bis TEST und weiter zu CODE; ab TEST kein Sync, gespeichert wird von dort nur CODE
enum Mode : uint8_t { NEURONS, PULSE, CORTEX, RADAR, TEXT, TEST, REMOTE, CODE, MODE_COUNT };

struct __attribute__((packed)) SyncPacket
{
  uint8_t company[2]; // 0xFFFF = Testkennung
  uint8_t magic[2];   // 'S','H'
  uint8_t version;
  uint16_t id;
  uint16_t generation;
  uint8_t mode, speed, brightness;
  uint16_t phase;     // animTime() & 0xFFFF
  uint8_t pulseSeq, pulseOrigin;
  uint8_t textScale, textY;
};

// Badges in Reichweite, gesehen über ihre Sync-Pakete
struct Peer { uint16_t id; uint8_t pulseSeq; uint32_t lastSeen; int8_t rssi; };
Peer peers[16];
constexpr uint32_t PEER_TIMEOUT_MS = 10000;
inline bool peerActive(const Peer& p) { return p.id && millis() - p.lastSeen < PEER_TIMEOUT_MS; }
// Nähe 0..1 aus der Signalstärke. Gemessen: nebeneinander auf dem Tisch -75 dBm, anderer Raum -97 dBm.
float peerNearness(const Peer& p) { return constrain((p.rssi + 95) / 30.0f, 0.0f, 1.0f); }

constexpr bool pinInMatrix(int gpio)
{
  for (int p : MATRIX_PINS)
    if (p == gpio) return true;
  return false;
}
static_assert(!pinInMatrix(STATUS_LED), "Status-LED liegt auf einem Matrix-Pin");
static_assert(!pinInMatrix(BUTTON_PIN), "Taster liegt auf einem Matrix-Pin");

// ---------------------------------------------------------------------------
// Charlieplex-Scan (Timer-ISR). 4 Bitebenen pro Spalte, Bitebene b dauert 2^b Ticks.
// ---------------------------------------------------------------------------
constexpr int PLANES = 4;
constexpr uint32_t TICK_US = 30; // 11 Spalten * 15 Ticks * 30 us = 5 ms => ~200 Hz Bildwiederholung

uint32_t pinMask[PIN_COUNT];
uint32_t allPinsMask = 0;
volatile uint32_t rowMask[2][PIN_COUNT][PLANES]; // [Puffer][Spalte][Bitebene] -> Kathoden-Pins
volatile uint8_t activeBuf = 0;
hw_timer_t* scanTimer = nullptr;

void ARDUINO_ISR_ATTR onScanTick()
{
  static uint8_t col = 0, plane = 0, remaining = 1;
  if (--remaining) return;

  REG_WRITE(GPIO_ENABLE_W1TC_REG, allPinsMask); // alles hochohmig
  uint32_t rows = rowMask[activeBuf][col][plane];
  if (rows)
  {
    REG_WRITE(GPIO_OUT_W1TS_REG, pinMask[col]);
    REG_WRITE(GPIO_OUT_W1TC_REG, rows);
    REG_WRITE(GPIO_ENABLE_W1TS_REG, pinMask[col] | rows);
  }

  remaining = 1 << plane;
  if (++plane == PLANES)
  {
    plane = 0;
    if (++col == PIN_COUNT) col = 0;
  }
}

// ---------------------------------------------------------------------------
// Zustand
// ---------------------------------------------------------------------------
const char* const MODE_NAMES[MODE_COUNT] = {"neurons", "pulse", "cortex", "radar", "text", "test", "remote", "code"};

struct State
{
  Mode mode = NEURONS;
  uint8_t speed = 4;      // 0..100
  uint8_t brightness = 15; // 1..15
  char text[64] = "SCHWAMMHIRN";
  char name[21] = "";     // BLE-Anzeigename, leer = Standard aus myId
  uint8_t textScale = 3;  // 1..5
  uint8_t textY = 6;      // 0..30
  bool syncEnabled = true;
  bool mirrorBle = false;    // Framebuffer per BLE-Notify streamen
  bool mirrorSerial = false; // Framebuffer per Serial streamen
} st;

uint8_t fb[LED_COUNT];      // Framebuffer 0..255
uint8_t progFb[LED_COUNT];  // Bild des Python-Programms (Modus code), schreibt der Python-Task
uint32_t epoch = 0;         // Animationszeit t = millis() - epoch, per Sync verschiebbar
uint16_t generation = 0;    // Lamport-Zähler für den Sync: höchste Generation gewinnt
uint16_t myId;
uint8_t pulseSeq = 0;       // zählt eigene Pulse, damit Nachbarn neue erkennen
uint8_t pulseOrigin = 0;
uint32_t dirtySince = 0;    // Zeitpunkt der letzten Änderung, für verzögertes Speichern
bool advertDirty = true;

Preferences prefs;

inline uint32_t animTime() { return millis() - epoch; }

// ---------------------------------------------------------------------------
// Framebuffer -> Scan-Puffer
// ---------------------------------------------------------------------------
void show()
{
  uint8_t next = activeBuf ^ 1;
  for (int c = 0; c < PIN_COUNT; ++c)
    for (int p = 0; p < PLANES; ++p) rowMask[next][c][p] = 0;

  for (int i = 0; i < LED_COUNT; ++i)
  {
    uint8_t v = (fb[i] * (st.brightness + 1)) >> 8; // 0..brightness
    for (int p = 0; p < PLANES; ++p)
      if (v & (1 << p)) rowMask[next][LEDS[i].col][p] |= pinMask[LEDS[i].row];
  }
  activeBuf = next;
}

// ---------------------------------------------------------------------------
// Virtuelle Leinwand, ca. 2 mm pro Pixel
// ---------------------------------------------------------------------------
constexpr int CW = 48;
constexpr int CH = 40;
uint8_t canvas[CW * CH];

void canvasClear() { memset(canvas, 0, sizeof(canvas)); }

inline void canvasSet(int x, int y, uint8_t v)
{
  if (x < 0 || y < 0 || x >= CW || y >= CH) return;
  uint8_t& px = canvas[y * CW + x];
  if (v > px) px = v;
}


// Jede LED nimmt das Maximum ihrer Nachbarschaft (radius 1 = 3x3), damit dünne Linien nicht durchfallen.
void sampleCanvas(int radius)
{
  for (int i = 0; i < LED_COUNT; ++i)
  {
    int cx = LEDS[i].x * CW / 256, cy = LEDS[i].y * CH / 256;
    uint8_t m = 0;
    for (int dy = -radius; dy <= radius; ++dy)
      for (int dx = -radius; dx <= radius; ++dx)
      {
        int x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < CW && y < CH) m = max(m, canvas[y * CW + x]);
      }
    fb[i] = m;
  }
}

// ---------------------------------------------------------------------------
// Wellen (Overlay in jedem Modus)
// ---------------------------------------------------------------------------
struct Wave { uint32_t start; uint8_t origin; bool active; };
Wave waves[4];

void triggerWave(uint8_t origin)
{
  for (Wave& w : waves)
    if (!w.active)
    {
      w = {millis(), origin, true};
      return;
    }
  waves[0] = {millis(), origin, true};
}

void renderWaves()
{
  for (Wave& w : waves)
  {
    if (!w.active) continue;
    uint32_t age = millis() - w.start;
    if (age > 1800) { w.active = false; continue; }
    float r = age * 0.25f;                     // Radius in LED-Koordinaten (0..255), ~1 Sekunde bis zum Rand
    float fade = 1.0f - age / 1800.0f;
    int ox = LEDS[w.origin].x, oy = LEDS[w.origin].y;
    for (int i = 0; i < LED_COUNT; ++i)
    {
      float d = hypotf(LEDS[i].x - ox, LEDS[i].y - oy);
      float k = 1.0f - fabsf(d - r) / 30.0f;   // Ringbreite 30
      if (k <= 0) continue;
      uint8_t v = (uint8_t)(255 * k * fade);
      if (v > fb[i]) fb[i] = v;
    }
  }
}

// ---------------------------------------------------------------------------
// Animationen
// ---------------------------------------------------------------------------
void renderNeurons(uint32_t dt)
{
  uint8_t decay = 2 + dt / 4;
  for (int i = 0; i < LED_COUNT; ++i) fb[i] = fb[i] > decay ? fb[i] - decay : 0;
  int flashes = 1 + st.speed / 25;
  for (int n = 0; n < flashes; ++n)
    if (random(100) < 20 + st.speed / 2) fb[random(LED_COUNT)] = 255;
}

// Cortex: ein Hirnareal (siehe AREAS in led_map.h) blitzt flackernd auf, vom Mittelpunkt läuft
// eine schwächere Welle durch die übrigen Areale.
void renderCortex(uint32_t dt)
{
  static uint32_t nextAt = 0, flashAt = 0;
  static int area = -1;
  uint8_t decay = 1 + dt / 8;
  for (int i = 0; i < LED_COUNT; ++i) fb[i] = fb[i] > decay ? fb[i] - decay : 0;
  uint32_t now = millis();
  if (now >= nextAt)
  {
    int next;
    do next = random(AREA_COUNT); while (next == area && AREA_COUNT > 1);
    area = next;
    flashAt = now;
    nextAt = now + 2600 - st.speed * 20;
  }
  uint32_t age = now - flashAt;
  if (age < 450)
    for (int i = 0; i < LED_COUNT; ++i)
      if (LEDS[i].area == area && random(2) == 0) fb[i] = 255;
  float r = ((int32_t)age - 200) * 0.2f;
  if (r > 0 && age < 2000)
  {
    float fade = 0.4f * (1.0f - age / 2000.0f);
    int ax = AREAS[area].x, ay = AREAS[area].y;
    for (int i = 0; i < LED_COUNT; ++i)
    {
      if (LEDS[i].area == area) continue;
      float k = 1.0f - fabsf(hypotf(LEDS[i].x - ax, LEDS[i].y - ay) - r) / 25.0f;
      if (k <= 0) continue;
      uint8_t v = (uint8_t)(255 * k * fade);
      if (v > fb[i]) fb[i] = v;
    }
  }
}

// Suche: Radarstrahl kreist um die Mitte, je Badge in Reichweite ein Herzschlag-Ring von innen
// nach außen, schneller und heller je näher. Gleiche Parameter wie die Web-Simulation.
void renderRadar(uint32_t t, uint32_t dt)
{
  constexpr int CX = 132, CY = 118;
  static float angle[LED_COUNT], dist[LED_COUNT];
  static bool prepared = false;
  if (!prepared)
  {
    for (int i = 0; i < LED_COUNT; ++i)
    {
      angle[i] = atan2f(LEDS[i].y - CY, LEDS[i].x - CX);
      dist[i] = hypotf(LEDS[i].x - CX, LEDS[i].y - CY);
    }
    prepared = true;
  }
  uint8_t decay = 3 + dt / 4;
  for (int i = 0; i < LED_COUNT; ++i) fb[i] = fb[i] > decay ? fb[i] - decay : 0;

  int nodes = 0;
  float maxNear = 0;
  for (Peer& p : peers)
    if (peerActive(p))
    {
      ++nodes;
      maxNear = max(maxNear, peerNearness(p));
    }

  float sweep = fmodf(t * (0.0012f + maxNear * 0.0025f), 2 * PI) - PI;
  for (int i = 0; i < LED_COUNT; ++i)
  {
    float d = fabsf(angle[i] - sweep);
    if (d > PI) d = 2 * PI - d;
    float k = 1.0f - d / 0.35f;
    if (k > 0) fb[i] = max(fb[i], (uint8_t)(90 * k));
  }

  int n = 0;
  for (Peer& p : peers)
  {
    if (!peerActive(p)) continue;
    float near = peerNearness(p);
    uint32_t period = 2200 - near * 1700;
    float amp = 0.35f + 0.65f * near;
    uint32_t age = (t + n++ * period / nodes) % period;
    if (age > period * 0.8f) continue;
    float r = age * 0.28f;
    for (int i = 0; i < LED_COUNT; ++i)
    {
      float k = 1.0f - fabsf(dist[i] - r) / 22.0f;
      if (k <= 0) continue;
      uint8_t v = (uint8_t)(255 * k * amp * (1.0f - (float)age / period));
      if (v > fb[i]) fb[i] = v;
    }
  }
}

void renderPulseMode(uint32_t t)
{
  static uint32_t nextAt = 0;
  memset(fb, 0, sizeof(fb));
  if (millis() >= nextAt)
  {
    // ponytail: Ursprung aus t abgeleitet, damit synchronisierte Badges denselben wählen
    triggerWave((t / 100) % LED_COUNT);
    nextAt = millis() + 2500 - st.speed * 20;
  }
}


void renderText(uint32_t t)
{
  canvasClear();
  const int SCALE = st.textScale, GAP = SCALE, ADV = FONT_W * SCALE + GAP;
  int n = strlen(st.text);
  if (n == 0) { sampleCanvas(0); return; }
  int total = n * ADV + CW;
  int offset = (int)((t * (10 + st.speed) / 400) % total);
  int y0 = st.textY;
  for (int ci = 0; ci < n; ++ci)
  {
    int x0 = CW + ci * ADV - offset;
    if (x0 + FONT_W * SCALE < 0 || x0 >= CW) continue;
    uint8_t ch = st.text[ci];
    if (ch < FONT_FIRST || ch > FONT_LAST) ch = '?';
    const uint8_t* glyph = FONT5X7[ch - FONT_FIRST];
    for (int gx = 0; gx < FONT_W; ++gx)
      for (int gy = 0; gy < FONT_H; ++gy)
        if (glyph[gx] & (1 << gy))
          for (int dx = 0; dx < SCALE; ++dx)
            for (int dy = 0; dy < SCALE; ++dy) canvasSet(x0 + gx * SCALE + dx, y0 + gy * SCALE + dy, 255);
  }
  sampleCanvas(SCALE >= 3 ? 0 : 1); // breite Striche ohne Nachbarschaft, sonst bleiben Buchstaben Blobs
}

// Löt-Test: Gruppe 0..10 = Zeilen, 11..21 = Spalten. Je Gruppe 10 Schritte zum Auffüllen,
// dann ein Schritt dunkel. Meldet jede neu hinzukommende LED.
int testLast = -1; // -1 = Test nicht aktiv, sonst zuletzt gemeldeter Schritt
constexpr int TEST_GROUPS = 2 * PIN_COUNT, TEST_STEPS = PIN_COUNT; // 10 LEDs + 1 Pause
void renderTest()
{
  static uint32_t startedAt = 0;
  if (testLast < 0) startedAt = millis();
  uint32_t stepMs = 150 - st.speed; // 146 ms bei Tempo 4, 50 ms bei Tempo 100
  int step = ((millis() - startedAt) / stepMs) % (TEST_GROUPS * TEST_STEPS);
  int group = step / TEST_STEPS, k = step % TEST_STEPS;
  bool byRow = group < PIN_COUNT;
  int pin = byRow ? group : group - PIN_COUNT;
  memset(fb, 0, sizeof(fb));
  int added = -1;
  if (k < TEST_STEPS - 1)
  {
    int n = 0;
    for (int other = 0; other < PIN_COUNT && n <= k; ++other) // Partner-Pins aufsteigend
      for (int i = 0; i < LED_COUNT; ++i)
        if ((byRow ? LEDS[i].row == pin && LEDS[i].col == other : LEDS[i].col == pin && LEDS[i].row == other))
        {
          fb[i] = 255;
          if (n == k) added = i;
          ++n;
        }
  }
  if (step != testLast)
  {
    testLast = step;
    String where = String(byRow ? "row" : "col") + pin + " (GPIO" + MATRIX_PINS[pin] + (byRow ? " low)" : " high)");
    if (added < 0) reply("test " + where + " fertig");
    else reply("test " + where + " +D" + (added + 1) + " " + (byRow ? "col" : "row") + (byRow ? LEDS[added].col : LEDS[added].row));
  }
}

void renderFrame()
{
  static uint32_t last = 0;
  uint32_t now = millis(), dt = now - last;
  last = now;
  uint32_t t = animTime();
  switch (st.mode)
  {
    case NEURONS: renderNeurons(dt); break;
    case PULSE: renderPulseMode(t); break;
    case CORTEX: renderCortex(dt); break;
    case RADAR: renderRadar(t, dt); break;
    case TEXT: renderText(t); break;
    case REMOTE: break; // fb kommt per "frame"-Kommando
    case TEST: renderTest(); break;
    case CODE: memcpy(fb, progFb, LED_COUNT); break;
    default: break;
  }
  if (st.mode != TEST) testLast = -1;
  if (st.mode != TEST) renderWaves();
  show();
}

// ---------------------------------------------------------------------------
// Sync über BLE-Advertising (Manufacturer Data)
// ---------------------------------------------------------------------------


NimBLECharacteristic* txChar = nullptr;
NimBLEAdvertising* adv = nullptr;

void bumpGeneration() { ++generation; advertDirty = true; }

void markDirty()
{
  dirtySince = millis();
  bumpGeneration();
}

void updateAdvert()
{
  SyncPacket p = {{0xFF, 0xFF}, {'S', 'H'}, 1, myId, generation, st.mode, st.speed, st.brightness,
                  (uint16_t)animTime(), pulseSeq, pulseOrigin, st.textScale, st.textY};
  adv->setManufacturerData((const uint8_t*)&p, sizeof(p));
  if (adv->isAdvertising()) adv->refreshAdvertisingData();
  advertDirty = false;
}


int peerCount()
{
  int n = 0;
  for (Peer& p : peers) if (peerActive(p)) ++n;
  return n;
}



void onSyncPacket(const SyncPacket& p, int rssi)
{
  Peer* peer = nullptr;
  Peer* slot = nullptr;
  for (Peer& q : peers)
  {
    if (q.id == p.id) peer = &q;
    if (!slot && (q.id == 0 || millis() - q.lastSeen > 10000)) slot = &q;
  }
  bool known = peer != nullptr;
  if (!peer) peer = slot ? slot : &peers[0];
  if (known && peer->pulseSeq != p.pulseSeq) triggerWave(p.pulseOrigin < LED_COUNT ? p.pulseOrigin : 0);
  int8_t smoothed = known && peerActive(*peer) ? (peer->rssi * 3 + rssi) / 4 : rssi; // RSSI schwankt stark
  *peer = {p.id, p.pulseSeq, millis(), smoothed};

  if (!st.syncEnabled || p.mode >= TEST || st.mode >= TEST) return;
  bool newer = p.generation > generation || (p.generation == generation && p.id < myId);
  if (!newer) return;
  int16_t drift = (int16_t)(p.phase - (uint16_t)animTime());
  if (abs(drift) > 40) epoch -= drift;
  if (p.generation != generation || p.mode != st.mode || p.speed != st.speed || p.brightness != st.brightness ||
      p.textScale != st.textScale || p.textY != st.textY)
  {
    generation = p.generation;
    st.mode = (Mode)min<uint8_t>(p.mode, TEXT);
    st.speed = min<uint8_t>(p.speed, 100);
    st.brightness = constrain(p.brightness, 1, 15);
    st.textScale = constrain(p.textScale, 1, 5);
    st.textY = min<uint8_t>(p.textY, 30);
    dirtySince = millis();
    advertDirty = true;
  }
}

class ScanCallbacks : public NimBLEScanCallbacks
{
  void onResult(const NimBLEAdvertisedDevice* dev) override
  {
    if (!dev->haveManufacturerData()) return;
    std::string d = dev->getManufacturerData();
    if (d.size() != sizeof(SyncPacket)) return;
    SyncPacket p;
    memcpy(&p, d.data(), sizeof(p));
    if (p.company[0] != 0xFF || p.company[1] != 0xFF || p.magic[0] != 'S' || p.magic[1] != 'H' || p.id == myId) return;
    onSyncPacket(p, dev->getRSSI());
  }
} scanCallbacks;

// ---------------------------------------------------------------------------
// Kommandos
// ---------------------------------------------------------------------------
void reply(const String& s)
{
  Serial.println(s);
  if (txChar && NimBLEDevice::getServer()->getConnectedCount()) txChar->notify((const uint8_t*)s.c_str(), s.length());
}

// ---------------------------------------------------------------------------
// Python-Programm (Modus code): Speicher in LittleFS, Start/Stopp, Upload
// ---------------------------------------------------------------------------
const char* const PROG_DIR = "/p";
const char* const PROG_TMP = "/prog.tmp";
const char* const PROG_LEGACY = "/prog.py"; // einzelnes Programm der ersten 1.2.0-Testversionen
const int PROG_NAME_MAX = 24;               // Bytes; Pfad /littlefs/p/<Name>.py bleibt unter 64
const int PROG_MAX_COUNT = 32;
bool fsOk = false;
bool progCrashed = false; // Programm lief beim letzten Absturz, Autostart wurde ausgelassen
char activeProg[PROG_NAME_MAX + 1] = ""; // Name des aktiven Programms, in den Preferences unter "prog"

struct Upload
{
  bool active = false;
  File file;
  String name;
  uint32_t expected = 0, offset = 0, crc = 0xFFFFFFFF, lastAt = 0;
} upload;

struct ProgDump // "prog get" streamt aus loop(), damit BLE-Notifies nicht im BLE-Task hängen
{
  bool active = false;
  File file;
  uint32_t offset = 0, crc = 0xFFFFFFFF;
} progDump;
bool progListPending = false; // "prog list" antwortet aus loop(), aus demselben Grund

// CRC-32 (IEEE, wie zlib), fortlaufend: Start mit 0xFFFFFFFF, am Ende ~crc
uint32_t crc32Update(uint32_t crc, const uint8_t* data, size_t len)
{
  for (size_t i = 0; i < len; ++i)
  {
    crc ^= data[i];
    for (int b = 0; b < 8; ++b) crc = (crc >> 1) ^ (0xEDB88320u & -(crc & 1));
  }
  return crc;
}

String crcHex(uint32_t crc)
{
  char buf[9];
  snprintf(buf, sizeof(buf), "%08x", (unsigned)crc);
  return buf;
}

String programPath(const String& name) { return String(PROG_DIR) + "/" + name + ".py"; }

// Erlaubt: 1..24 Bytes, keine Pfadzeichen, keine Steuerzeichen, kein Leerraum am Rand
bool validProgramName(const String& name)
{
  if (name.isEmpty() || name.length() > PROG_NAME_MAX || name == "." || name == "..") return false;
  if (name[0] == ' ' || name[name.length() - 1] == ' ') return false;
  for (size_t i = 0; i < name.length(); ++i)
  {
    uint8_t c = name[i];
    if (c < 0x20 || c == 0x7f || c == '/' || c == '\\') return false;
  }
  return true;
}

bool programExists(const String& name) { return fsOk && validProgramName(name) && LittleFS.exists(programPath(name)); }
bool programExists() { return programExists(String(activeProg)); }

void setActiveProgram(const String& name)
{
  if (name == activeProg) return;
  strlcpy(activeProg, name.c_str(), sizeof(activeProg));
  prefs.putString("prog", activeProg);
}

// Ruft fn(Name ohne .py, Größe) für jedes gespeicherte Programm auf, gibt die Anzahl zurück
int forEachProgram(const std::function<void(const String&, uint32_t)>& fn)
{
  if (!fsOk) return 0;
  File dir = LittleFS.open(PROG_DIR);
  if (!dir || !dir.isDirectory()) return 0;
  int count = 0;
  for (File f = dir.openNextFile(); f; f = dir.openNextFile())
  {
    String name = f.name();
    int slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    if (f.isDirectory() || !name.endsWith(".py")) continue;
    name.remove(name.length() - 3);
    ++count;
    fn(name, (uint32_t)f.size());
  }
  return count;
}

int programCount() { return forEachProgram([](const String&, uint32_t) {}); }

// Ordner anlegen, /prog.py älterer Testversionen als "Programm" übernehmen (nach prefs.begin())
void setupProgramStore()
{
  if (!fsOk) return;
  if (!LittleFS.exists(PROG_DIR)) LittleFS.mkdir(PROG_DIR);
  LittleFS.remove(PROG_TMP);
  if (LittleFS.exists(PROG_LEGACY))
  {
    String name = "Programm";
    if (LittleFS.exists(programPath(name))) LittleFS.remove(programPath(name));
    if (LittleFS.rename(PROG_LEGACY, programPath(name)) && !activeProg[0]) setActiveProgram(name);
  }
}

// Liest das aktive Programm, gibt Größe und CRC zurück; false, wenn es keins gibt
bool programInfo(uint32_t& size, uint32_t& crc)
{
  if (!programExists()) return false;
  File f = LittleFS.open(programPath(activeProg), "r");
  if (!f) return false;
  size = f.size();
  crc = 0xFFFFFFFF;
  uint8_t buf[128];
  int n;
  while ((n = f.read(buf, sizeof(buf))) > 0) crc = crc32Update(crc, buf, n);
  crc = ~crc;
  return true;
}

const char* programState()
{
  if (!programExists()) return "none";
  if (progCrashed) return "crashed";
  switch (bp_state())
  {
    case BP_RUNNING: return "running";
    case BP_DONE: return "done";
    case BP_ERROR: return "error";
    case BP_STOPPED: return "stopped";
    default: return "idle";
  }
}

// Startet das aktive Programm von vorn und schaltet auf Modus code
bool startProgram()
{
  if (!programExists()) return false;
  File f = LittleFS.open(programPath(activeProg), "r");
  if (!f) return false;
  size_t len = f.size();
  char* src = (char*)malloc(len + 1);
  if (!src) return false;
  len = f.read((uint8_t*)src, len);
  f.close();
  memset(progFb, 0, sizeof(progFb));
  bool ok = bp_start(src, len);
  free(src);
  if (!ok) return false;
  progCrashed = false;
  st.mode = CODE;
  return true;
}

// Vor jedem Wechsel weg von CODE: Programm anhalten
void leaveCodeIfNeeded(Mode next)
{
  if (st.mode == CODE && next != CODE) bp_stop();
}

void abortUpload()
{
  if (!upload.active) return;
  upload.file.close();
  LittleFS.remove(PROG_TMP);
  upload.active = false;
}

void stopDump()
{
  if (progDump.active) progDump.file.close();
  progDump.active = false;
}

void handleProg(String arg)
{
  arg.trim();
  int sp = arg.indexOf(' ');
  String sub = sp < 0 ? arg : arg.substring(0, sp);
  String rest = sp < 0 ? "" : arg.substring(sp + 1);
  sub.toLowerCase();
  rest.trim();

  if (sub == "press") { bp_press(); return; } // keine Antwort, sonst Flut
  if (!fsOk) { reply("err prog fs"); return; }

  // [name] am Ende, sonst das aktive Programm
  auto nameArg = [](const String& text) { return text.isEmpty() ? String(activeProg) : text; };

  if (sub == "begin")
  {
    int sp2 = rest.indexOf(' ');
    long bytes = rest.substring(0, sp2 < 0 ? rest.length() : sp2).toInt();
    String name = sp2 < 0 ? String(activeProg) : rest.substring(sp2 + 1);
    name.trim();
    if (name.isEmpty()) name = "Programm";
    if (!validProgramName(name)) { reply("err prog name"); return; }
    if (bytes < 1 || bytes > BP_MAX_SOURCE) { reply("err prog size"); return; }
    bool replaces = LittleFS.exists(programPath(name));
    if (!replaces && programCount() >= PROG_MAX_COUNT) { reply("err prog full"); return; }
    if (LittleFS.totalBytes() - LittleFS.usedBytes() < (size_t)bytes + 8192 && !replaces) { reply("err prog full"); return; }
    abortUpload();
    if (st.mode == CODE) bp_stop();
    upload.file = LittleFS.open(PROG_TMP, "w");
    if (!upload.file) { reply("err prog fs"); return; }
    upload.active = true;
    upload.name = name;
    upload.expected = bytes;
    upload.offset = 0;
    upload.crc = 0xFFFFFFFF;
    upload.lastAt = millis();
    reply(String("ok prog begin ") + bytes);
  }
  else if (sub == "data")
  {
    if (!upload.active) { reply("err prog begin"); return; }
    int sp2 = rest.indexOf(' ');
    uint32_t offset = rest.substring(0, sp2 < 0 ? rest.length() : sp2).toInt();
    String hex = sp2 < 0 ? "" : rest.substring(sp2 + 1);
    hex.trim();
    upload.lastAt = millis();
    if (offset != upload.offset) { reply(String("err prog offset ") + upload.offset); return; }
    uint8_t buf[128];
    int n = hex.length() / 2;
    if (hex.length() == 0 || hex.length() % 2 || hex.length() > 256) { reply("err prog hex"); return; }
    for (int i = 0; i < n; ++i)
    {
      int hi = hexVal(hex[2 * i]), lo = hexVal(hex[2 * i + 1]);
      if (hi < 0 || lo < 0) { reply("err prog hex"); return; }
      buf[i] = hi * 16 + lo;
    }
    if (upload.offset + n > upload.expected) { reply("err prog size"); return; }
    if (upload.file.write(buf, n) != (size_t)n) { abortUpload(); reply("err prog fs"); return; }
    upload.crc = crc32Update(upload.crc, buf, n);
    upload.offset += n;
    reply(String("ok prog data ") + upload.offset);
  }
  else if (sub == "end")
  {
    if (!upload.active) { reply("err prog begin"); return; }
    upload.file.close();
    upload.active = false;
    uint32_t crc = ~upload.crc;
    if (upload.offset != upload.expected) { LittleFS.remove(PROG_TMP); reply("err prog size"); return; }
    if (!rest.equalsIgnoreCase(crcHex(crc))) { LittleFS.remove(PROG_TMP); reply("err prog crc"); return; }
    String path = programPath(upload.name);
    if (st.mode == CODE) bp_stop();
    LittleFS.remove(path);
    if (!LittleFS.rename(PROG_TMP, path)) { reply("err prog fs"); return; }
    setActiveProgram(upload.name);
    progCrashed = false;
    startProgram();
    markDirty(); // Modus code merken
    reply(String("ok prog saved ") + upload.offset + " " + crcHex(crc) + " " + upload.name);
  }
  else if (sub == "run")
  {
    String name = nameArg(rest);
    if (!programExists(name)) { reply("err prog none"); return; }
    if (st.mode == CODE) bp_stop();
    setActiveProgram(name);
    if (!startProgram()) { reply("err prog none"); return; }
    markDirty();
    reply("ok prog run " + name);
  }
  else if (sub == "stop")
  {
    bp_stop();
    reply("ok prog stop");
  }
  else if (sub == "get")
  {
    stopDump();
    String name = nameArg(rest);
    if (!programExists(name)) { reply("err prog none"); return; }
    progDump.file = LittleFS.open(programPath(name), "r");
    if (!progDump.file) { reply("err prog fs"); return; }
    progDump.offset = 0;
    progDump.crc = 0xFFFFFFFF;
    progDump.active = true;
  }
  else if (sub == "list")
  {
    progListPending = true;
  }
  else if (sub == "del")
  {
    String name = nameArg(rest);
    if (!programExists(name)) { reply("err prog none"); return; }
    bool active = name == activeProg;
    if (active) bp_stop();
    stopDump();
    LittleFS.remove(programPath(name));
    if (active)
    {
      setActiveProgram("");
      progCrashed = false;
      if (st.mode == CODE) setMode(NEURONS);
    }
    reply("ok prog del " + name);
  }
  else if (sub == "clear")
  {
    bp_stop();
    abortUpload();
    stopDump();
    String names[PROG_MAX_COUNT + 8];
    int count = 0;
    forEachProgram([&](const String& name, uint32_t) { if (count < PROG_MAX_COUNT + 8) names[count++] = name; });
    for (int i = 0; i < count; ++i) LittleFS.remove(programPath(names[i]));
    setActiveProgram("");
    progCrashed = false;
    if (st.mode == CODE) setMode(NEURONS);
    reply(String("ok prog clear ") + count);
  }
  else if (sub == "info")
  {
    uint32_t size = 0, crc = 0;
    bool has = programInfo(size, crc);
    reply(String("prog info size=") + size + " crc=" + (has ? crcHex(crc) : String("-")) + " state=" + programState() +
          " heap=" + bp_heap_free() + " sys=" + ESP.getFreeHeap() + " count=" + programCount() + " name=" + activeProg);
  }
  else reply("err prog unknown: " + sub);
}

// Aus loop(): ein paar Zeilen von "prog get" pro Durchlauf, Upload-Zeitlimit, Meldungen des Programms
void serviceProgram()
{
  if (upload.active && millis() - upload.lastAt > 5000) abortUpload();

  if (progListPending)
  {
    progListPending = false;
    int count = forEachProgram([](const String& name, uint32_t size)
                               { reply(String("prog item ") + size + (name == activeProg ? " * " : " - ") + name); });
    reply(String("prog list end ") + count + " " + (LittleFS.totalBytes() - LittleFS.usedBytes()));
  }

  for (int lines = 0; progDump.active && lines < 4; ++lines)
  {
    uint8_t buf[100];
    int n = progDump.file.read(buf, sizeof(buf));
    if (n <= 0)
    {
      reply(String("prog src end ") + progDump.offset + " " + crcHex(~progDump.crc));
      progDump.file.close();
      progDump.active = false;
      break;
    }
    String line = String("prog src ") + progDump.offset + " ";
    for (int i = 0; i < n; ++i)
    {
      line += "0123456789abcdef"[buf[i] >> 4];
      line += "0123456789abcdef"[buf[i] & 15];
    }
    progDump.crc = crc32Update(progDump.crc, buf, n);
    progDump.offset += n;
    reply(line);
  }

  static uint32_t blinkUntil = 0;
  char msg[240];
  for (int i = 0; i < 8 && bp_next_message(msg, sizeof(msg)); ++i)
  {
    reply(msg);
    if (!strncmp(msg, "prog err", 8))
    {
      rgbLedWrite(STATUS_LED, 16, 0, 0); // einmal rot blinken
      blinkUntil = millis() + 150;
    }
  }
  if (blinkUntil && (int32_t)(millis() - blinkUntil) >= 0)
  {
    blinkUntil = 0;
    bool connected = NimBLEDevice::getServer() && NimBLEDevice::getServer()->getConnectedCount();
    rgbLedWrite(STATUS_LED, 0, 0, connected ? 16 : 0);
  }
}

void setMode(Mode m)
{
  leaveCodeIfNeeded(m);
  if (m == CODE && st.mode != CODE) startProgram(); // setzt st.mode
  st.mode = m;
  markDirty();
}

void applyName() // nach setupBle() aufrufen
{
  if (!st.name[0]) snprintf(st.name, sizeof(st.name), "Schwammhirn-%04X", myId);
  NimBLEDevice::setDeviceName(st.name);
  adv->setName(st.name);
  if (adv->isAdvertising()) adv->refreshAdvertisingData();
}

void setText(const char* src)
{
  // UTF-8-Umlaute auf ASCII abbilden, Kleinbuchstaben hochsetzen
  int o = 0;
  for (const uint8_t* s = (const uint8_t*)src; *s && o < (int)sizeof(st.text) - 1; ++s)
  {
    uint8_t c = *s;
    if (c == 0xC3 && s[1])
    {
      uint8_t u = *++s;
      c = (u == 0x84 || u == 0xA4) ? 'A' : (u == 0x96 || u == 0xB6) ? 'O' : (u == 0x9C || u == 0xBC) ? 'U' : (u == 0x9F) ? 'S' : '?';
      if (u == 0x9F && o < (int)sizeof(st.text) - 2) st.text[o++] = 'S';
    }
    else if (c >= 0x80) c = '?';
    st.text[o++] = toupper(c);
  }
  st.text[o] = 0;
}

int hexVal(char c)
{
  if (c >= '0' && c <= '9') return c - '0';
  c = tolower(c);
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

void handleCommand(String line, CommandSource source)
{
  line.trim();
  if (line.isEmpty()) return;
  int sp = line.indexOf(' ');
  String cmd = sp < 0 ? line : line.substring(0, sp);
  String arg = sp < 0 ? "" : line.substring(sp + 1);
  cmd.toLowerCase();

  if (cmd == "mode")
  {
    int m = -1;
    for (int i = 0; i < MODE_COUNT; ++i) if (arg.equalsIgnoreCase(MODE_NAMES[i])) m = i;
    if (m < 0 && arg.length() && isDigit(arg[0])) m = arg.toInt();
    if (m < 0 || m >= MODE_COUNT) { reply("err mode"); return; }
    if (m == CODE && !programExists()) { reply("err mode no program"); return; }
    setMode((Mode)m);
    reply(String("ok mode ") + MODE_NAMES[m]);
  }
  else if (cmd == "text")
  {
    setText(arg.c_str());
    leaveCodeIfNeeded(TEXT);
    st.mode = TEXT;
    markDirty();
    reply(String("ok text ") + st.text);
  }
  else if (cmd == "name")
  {
    arg.trim();
    int o = 0;
    for (unsigned i = 0; i < arg.length() && o < (int)sizeof(st.name) - 1; ++i)
      if (arg[i] >= 0x20 && arg[i] < 0x7F) st.name[o++] = arg[i];
    st.name[o] = 0;
    applyName();
    dirtySince = millis();
    reply(String("ok name ") + st.name);
  }
  else if (cmd == "speed")
  {
    st.speed = constrain(arg.toInt(), 0, 100);
    markDirty();
    reply(String("ok speed ") + st.speed);
  }
  else if (cmd == "bright")
  {
    st.brightness = constrain(arg.toInt(), 1, 15);
    markDirty();
    reply(String("ok bright ") + st.brightness);
  }
  else if (cmd == "tsize")
  {
    st.textScale = constrain(arg.toInt(), 1, 5);
    leaveCodeIfNeeded(TEXT);
    st.mode = TEXT;
    markDirty();
    reply(String("ok tsize ") + st.textScale);
  }
  else if (cmd == "ty")
  {
    st.textY = constrain(arg.toInt(), 0, 30);
    leaveCodeIfNeeded(TEXT);
    st.mode = TEXT;
    markDirty();
    reply(String("ok ty ") + st.textY);
  }
  else if (cmd == "pulse")
  {
    if (st.mode == TEST) // im Löt-Test startet ein Puls (Taster kurz, Web-Button) den Durchlauf neu
    {
      testLast = -1;
      reply("ok test restart");
      return;
    }
    pulseOrigin = arg.length() ? constrain(arg.toInt(), 0, LED_COUNT - 1) : random(LED_COUNT);
    ++pulseSeq;
    advertDirty = true;
    triggerWave(pulseOrigin);
    reply("ok pulse");
  }
  else if (cmd == "frame")
  {
    if ((int)arg.length() != LED_COUNT * 2) { reply("err frame needs 220 hex chars"); return; }
    for (int i = 0; i < LED_COUNT; ++i)
    {
      int hi = hexVal(arg[2 * i]), lo = hexVal(arg[2 * i + 1]);
      if (hi < 0 || lo < 0) { reply("err frame hex"); return; }
      fb[i] = hi * 16 + lo;
    }
    leaveCodeIfNeeded(REMOTE);
    st.mode = REMOTE;
    // kein markDirty: Rohbilder werden weder gespeichert noch an Nachbarn gesendet
  }
  else if (cmd == "sync")
  {
    st.syncEnabled = arg != "off" && arg != "0";
    reply(String("ok sync ") + (st.syncEnabled ? "on" : "off"));
  }
  else if (cmd == "mirror")
  {
    bool on = arg != "off" && arg != "0";
    if (source == FROM_BLE) st.mirrorBle = on;
    else if (source == FROM_SERIAL) st.mirrorSerial = on;
    reply(String("ok mirror ") + (on ? "on" : "off"));
  }
  else if (cmd == "peers")
  {
    for (Peer& p : peers)
      if (peerActive(p))
        reply(String("peer id=") + String(p.id, HEX) + " rssi=" + p.rssi + " near=" + (int)(peerNearness(p) * 100) + "% age=" + (millis() - p.lastSeen) + "ms");
    reply(String("peers=") + peerCount());
  }
  else if (cmd == "status")
  {
    reply(String("mode=") + MODE_NAMES[st.mode] + " speed=" + st.speed + " bright=" + st.brightness + " tsize=" + st.textScale +
          " ty=" + st.textY + " text=" + st.text + " sync=" + (st.syncEnabled ? "on" : "off") + " gen=" + generation + " id=" + String(myId, HEX) + " peers=" + peerCount() + " name=" + st.name + " prog=" + programState());
  }
  else if (cmd == "version")
  {
    reply(String("version fw=") + FIRMWARE_VERSION + " proto=" + PROTOCOL_VERSION);
  }
  else if (cmd == "prog") handleProg(arg);
  else reply("err unknown: " + cmd);
}

class RxCallbacks : public NimBLECharacteristicCallbacks
{
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override
  {
    std::string v = c->getValue();
    handleCommand(String(v.c_str()), FROM_BLE);
  }
} rxCallbacks;

class ServerCallbacks : public NimBLEServerCallbacks
{
  void onConnect(NimBLEServer*, NimBLEConnInfo&) override { rgbLedWrite(STATUS_LED, 0, 0, 16); }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override
  {
    st.mirrorBle = false;
    rgbLedWrite(STATUS_LED, 0, 0, 0);
  }
} serverCallbacks;

void sendMirror()
{
  static uint32_t last = 0;
  bool toBle = st.mirrorBle && NimBLEDevice::getServer()->getConnectedCount();
  if ((!toBle && !st.mirrorSerial) || millis() - last < 100) return;
  last = millis();
  static char buf[1 + LED_COUNT * 2];
  buf[0] = 'F';
  for (int i = 0; i < LED_COUNT; ++i)
  {
    buf[1 + 2 * i] = "0123456789abcdef"[fb[i] >> 4];
    buf[2 + 2 * i] = "0123456789abcdef"[fb[i] & 15];
  }
  if (toBle) txChar->notify((const uint8_t*)buf, sizeof(buf));
  // Nur senden, wenn die Zeile ganz in den Puffer passt. Liest am Rechner niemand mit, läuft der
  // Puffer voll, dann fällt das Bild aus, statt loop() bei jedem Schreiben zu bremsen.
  if (st.mirrorSerial && Serial.availableForWrite() >= (int)sizeof(buf) + 2)
  {
    Serial.write((const uint8_t*)buf, sizeof(buf));
    Serial.write("\r\n");
  }
}

// ---------------------------------------------------------------------------
// Taster: kurz = Welle (lokal und an Nachbarn), lang = nächster Modus
// ---------------------------------------------------------------------------
void handleButton()
{
  static bool last = false, longFired = false;
  static uint32_t pressedAt = 0, releasedAt = 0;
  bool now = digitalRead(BUTTON_PIN);
  if (now && !last && millis() - releasedAt > 30)
  {
    pressedAt = millis();
    longFired = false;
  }
  if (now && !longFired && millis() - pressedAt > 700)
  {
    longFired = true;
    // remote nur per Kommando; nach test kommt das eigene Programm, wenn eins gespeichert ist
    Mode next = st.mode == TEST ? (programExists() ? CODE : NEURONS) : st.mode == CODE ? NEURONS : (Mode)((st.mode + 1) % REMOTE);
    setMode(next);
    reply(String("button: mode ") + MODE_NAMES[st.mode]);
  }
  if (!now && last)
  {
    releasedAt = millis();
    if (!longFired)
    {
      if (st.mode == CODE) bp_press();
      handleCommand("pulse", FROM_BADGE);
    }
  }
  last = now;
}

// ---------------------------------------------------------------------------
// Persistenz
// ---------------------------------------------------------------------------
void loadSettings()
{
  prefs.begin("hirn");
  st.mode = (Mode)prefs.getUChar("mode", NEURONS);
  prefs.getString("prog", activeProg, sizeof(activeProg));
  setupProgramStore();
  if (st.mode == CODE ? !programExists() : st.mode >= TEST) st.mode = NEURONS;
  st.speed = prefs.getUChar("speed", 4);
  st.brightness = constrain(prefs.getUChar("bright", 15), 1, 15);
  prefs.getString("text", st.text, sizeof(st.text));
  st.textScale = constrain(prefs.getUChar("tsize", 3), 1, 5);
  st.textY = min<uint8_t>(prefs.getUChar("ty", 6), 30);
  prefs.getString("name", st.name, sizeof(st.name));
}

void saveSettingsIfDue()
{
  if (!dirtySince || millis() - dirtySince < 2000) return;
  dirtySince = 0;
  prefs.putUChar("mode", st.mode == CODE ? CODE : st.mode >= TEST ? NEURONS : st.mode);
  prefs.putUChar("speed", st.speed);
  prefs.putUChar("bright", st.brightness);
  prefs.putString("text", st.text);
  prefs.putUChar("tsize", st.textScale);
  prefs.putUChar("ty", st.textY);
  prefs.putString("name", st.name);
}

// ---------------------------------------------------------------------------
void setupBle()
{
  if (!st.name[0]) snprintf(st.name, sizeof(st.name), "Schwammhirn-%04X", myId);
  NimBLEDevice::init(st.name);
  NimBLEDevice::setPower(9); // dBm
  NimBLEServer* server = NimBLEDevice::createServer();
  server->setCallbacks(&serverCallbacks);
  server->advertiseOnDisconnect(true);

  NimBLEService* svc = server->createService("6E400001-B5A3-F393-E0A9-E50E24DCCA9E"); // Nordic UART Service
  NimBLECharacteristic* rx = svc->createCharacteristic("6E400002-B5A3-F393-E0A9-E50E24DCCA9E",
                                                       NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  rx->setCallbacks(&rxCallbacks);
  txChar = svc->createCharacteristic("6E400003-B5A3-F393-E0A9-E50E24DCCA9E", NIMBLE_PROPERTY::NOTIFY);
  svc->start(); // ponytail: in NimBLE 2.x wirkungslos, bleibt für ältere Versionen (Arduino IDE) stehen

  adv = NimBLEDevice::getAdvertising();
  adv->enableScanResponse(true);
  adv->setName(st.name);
  adv->setMinInterval(320); // 200 ms
  adv->setMaxInterval(480); // 300 ms
  updateAdvert();
  adv->start();

  NimBLEScan* scan = NimBLEDevice::getScan();
  scan->setScanCallbacks(&scanCallbacks);
  scan->setActiveScan(false);
  scan->setDuplicateFilter(0);
  scan->setMaxResults(0);
  scan->setInterval(100);
  scan->setWindow(90); // fast dauernd lauschen, sonst gehen viele Werbepakete der Nachbarn verloren
  scan->start(0);
}

void setup()
{
  Serial.setRxBufferSize(1024); // "prog data"-Zeilen sind länger als die 256 Bytes Standardpuffer
  Serial.begin(115200);
  for (int i = 0; i < PIN_COUNT; ++i)
  {
    pinMode(MATRIX_PINS[i], INPUT);
    gpio_set_drive_capability((gpio_num_t)MATRIX_PINS[i], GPIO_DRIVE_CAP_3);
    pinMask[i] = 1u << MATRIX_PINS[i];
    allPinsMask |= pinMask[i];
  }
  pinMode(BUTTON_PIN, INPUT_PULLDOWN); // auf dem nackten Dev-Board fehlt R12, sonst floatet der Eingang

  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_BT);
  myId = (mac[4] << 8) | mac[5];
  if (myId == 0) myId = 1;
  randomSeed(esp_random());

  fsOk = LittleFS.begin(true /* bei Fehler formatieren */, "/littlefs", 4, "spiffs");
  loadSettings();
  memset(fb, 0, sizeof(fb));
  show();

  scanTimer = timerBegin(1000000);
  timerAttachInterrupt(scanTimer, &onScanTick);
  timerAlarm(scanTimer, TICK_US, true, 0);

  setupBle();

  static uint8_t ledX[LED_COUNT], ledY[LED_COUNT], ledArea[LED_COUNT];
  static const char* areaNames[AREA_COUNT];
  for (int i = 0; i < LED_COUNT; ++i)
  {
    ledX[i] = LEDS[i].x;
    ledY[i] = LEDS[i].y;
    ledArea[i] = LEDS[i].area;
  }
  for (int a = 0; a < AREA_COUNT; ++a) areaNames[a] = AREAS[a].name;
  static const bp_board_t board = {ledX, ledY, ledArea, areaNames, AREA_COUNT, FONT5X7, FONT_FIRST, FONT_LAST};
  bp_init(&board, progFb);

  rgbLedWrite(STATUS_LED, 0, 16, 0);
  delay(200);
  rgbLedWrite(STATUS_LED, 0, 0, 0);
  if (!fsOk) reply("err fs");

  if (st.mode == CODE)
  {
    esp_reset_reason_t why = esp_reset_reason();
    if (why == ESP_RST_PANIC || why == ESP_RST_INT_WDT || why == ESP_RST_TASK_WDT || why == ESP_RST_WDT)
    {
      // Das Programm hat das Badge vermutlich abstürzen lassen: nicht gleich wieder starten
      st.mode = NEURONS;
      progCrashed = true;
      dirtySince = millis();
      for (int i = 0; i < 3; ++i)
      {
        rgbLedWrite(STATUS_LED, 16, 0, 0);
        delay(150);
        rgbLedWrite(STATUS_LED, 0, 0, 0);
        delay(150);
      }
    }
    else if (!startProgram()) st.mode = NEURONS;
  }
  handleCommand("status", FROM_BADGE);
}

void loop()
{
  static String serialLine;
  while (Serial.available())
  {
    char c = Serial.read();
    if (c == '\n' || c == '\r')
    {
      handleCommand(serialLine, FROM_SERIAL);
      serialLine = "";
    }
    else if (serialLine.length() < 320) serialLine += c; // "prog data" ist bis 280 Zeichen lang
  }

  serviceProgram();
  handleButton();
  renderFrame();
  sendMirror();
  saveSettingsIfDue();

  static uint32_t lastAdvert = 0;
  if (advertDirty || millis() - lastAdvert > 500)
  {
    lastAdvert = millis();
    updateAdvert();
  }
  delay(16);
}
