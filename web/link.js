// Verbindung zum Badge für code.html: Bluetooth (Nordic-UART-Service) oder USB (Web Serial).
// Beide verstehen dieselben Textkommandos wie in der README, eine Zeile pro Kommando.
// Bilder gehen als "frame <220 Hex>", das schaltet das Badge in den Modus "Malen" (remote).
const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

class BadgeLink {
  // onLine(text): jede Antwortzeile des Badges. onChange(): Verbindung auf oder zu.
  constructor({ onLine = () => {}, onChange = () => {} } = {}) {
    this.onLine = onLine;
    this.onChange = onChange;
    this.kind = null;          // null | 'ble' | 'usb'
    this.name = '';
    this.busy = false;         // ein Schreibvorgang läuft
    this.queue = Promise.resolve();
    this.lastFrame = null;     // zuletzt gesendetes Bild
    this.lastFrameAt = -Infinity;
    this.paused = false;       // true: keine Bilder senden (Badge zeigt wieder eigene Modi)
    this.forceUntil = 0;       // bis dahin Bilder laufend senden, auch unverändert (siehe burst)
  }

  get connected() { return this.kind !== null; }

  async connectBle() {
    const device = await navigator.bluetooth.requestDevice({
      filters: [
        { manufacturerData: [{ companyIdentifier: 0xffff, dataPrefix: new Uint8Array([0x53, 0x48]) }] }, // "SH" im Sync-Paket
        { namePrefix: 'Schwammhirn' },
      ],
      optionalServices: [NUS_SERVICE],
    });
    device.addEventListener('gattserverdisconnected', () => { if (this.device === device) this._closed(); });
    const server = await device.gatt.connect();
    const svc = await server.getPrimaryService(NUS_SERVICE);
    const rx = await svc.getCharacteristic(NUS_RX);
    const tx = await svc.getCharacteristic(NUS_TX);
    tx.addEventListener('characteristicvaluechanged', e => this._lines(new TextDecoder().decode(e.target.value) + '\n'));
    await tx.startNotifications();
    this.device = device;
    this.write = data => rx.writeValueWithResponse(data);
    this._opened('ble', device.name || 'Badge');
  }

  async connectUsb() {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    this.port = port;
    const writer = port.writable.getWriter();
    this.writer = writer;
    this.write = data => writer.write(data);
    this._readLoop(port);
    navigator.serial.addEventListener('disconnect', this._onUsbGone = e => { if (e.target === port) this._closed(); });
    this._opened('usb', 'USB');
    this.send('status');
  }

  async _readLoop(port) {
    const decoder = new TextDecoder();
    try {
      while (port.readable && this.port === port) {
        this.reader = port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            this._lines(decoder.decode(value, { stream: true }));
          }
        } finally { this.reader.releaseLock(); this.reader = null; }
      }
    } catch { /* Port weg oder geschlossen */ }
  }

  _buf = '';
  _lines(chunk) {
    this._buf += chunk;
    let i;
    while ((i = this._buf.search(/[\r\n]/)) >= 0) {
      const line = this._buf.slice(0, i).trim();
      this._buf = this._buf.slice(i + 1);
      if (line) this.onLine(line);
    }
  }

  _opened(kind, name) {
    this.kind = kind;
    this.name = name;
    this.lastFrame = null;
    this.lastFrameAt = -Infinity;
    this.paused = false;
    this.onChange();
  }

  _closed() {
    if (!this.kind) return;
    this.kind = null;
    this.device = null;
    this.write = null;
    this.busy = false;
    this.queue = Promise.resolve();
    if (this._onUsbGone) navigator.serial.removeEventListener('disconnect', this._onUsbGone);
    this.onChange();
  }

  async disconnect() {
    if (this.kind === 'ble') { this.device?.gatt.disconnect(); this._closed(); return; }
    if (this.kind === 'usb') {
      const port = this.port;
      this.port = null;
      try { await this.reader?.cancel(); } catch {}
      try { this.writer?.releaseLock(); } catch {}
      try { await port.close(); } catch {}
      this._closed();
    }
  }

  // Kommando in die Warteschlange (USB mit Zeilenende, BLE ein Kommando pro Schreibvorgang)
  send(cmd) {
    if (!this.write) return Promise.resolve();
    const data = new TextEncoder().encode(this.kind === 'usb' ? cmd + '\n' : cmd);
    this.queue = this.queue.then(() => this.write?.(data)).catch(e => this.onLine('err senden: ' + e.message));
    return this.queue;
  }

  // Nach einem Puls (Taster oder Kommando) zeichnet die Firmware im Modus "Malen" eine Welle direkt
  // in ihr Bild, ohne sie wieder zu löschen. Laufend neu gesendete Bilder lassen die Welle sauber
  // über das Bild laufen statt Spuren zu hinterlassen. Die Welle dauert 1,8 s.
  burst(ms = 2200) { this.forceUntil = performance.now() + ms; }

  // Bei jedem Bildschirm-Frame aufrufen. Sendet nur das neueste Bild, gedrosselt, und
  // wiederholt es jede Sekunde (falls das Badge neu gestartet ist oder per Taster den Modus gewechselt hat).
  pushFrame(frame) {
    if (!this.write || this.paused || this.busy) return;
    const now = performance.now();
    const gap = this.kind === 'usb' ? 66 : 50; // USB: Eingangspuffer der Firmware nicht überfahren
    if (now - this.lastFrameAt < gap) return;
    const same = this.lastFrame && this.lastFrame.every((v, i) => v === frame[i]);
    if (same && now - this.lastFrameAt < 1000 && now > this.forceUntil) return;
    this.lastFrame = Uint8Array.from(frame);
    this.lastFrameAt = now;
    this.busy = true;
    let hex = '';
    for (const v of frame) hex += (v < 16 ? '0' : '') + v.toString(16);
    this.send('frame ' + hex).finally(() => { this.busy = false; });
  }
}
