import { toHex } from './dom';

/** UUIDs of a GATT service and its receive and transmit characteristics. */
export interface UartUuids {
  readonly service: string;
  readonly receive: string;
  readonly transmit: string;
}

/** Nordic UART service and its characteristics, as advertised by the firmware. */
export const NORDIC_UART: UartUuids = {
  service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  receive: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  transmit: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
};

/** Transport of an open badge connection. */
export type ConnectionKind = 'ble' | 'usb';

/** Callbacks of a {@link BadgeLink}. */
export interface BadgeLinkCallbacks {
  /** Called with every reply line of the badge, trimmed and never empty. */
  readonly onLine?: (line: string) => void;
  /** Called when the connection opens or closes. */
  readonly onChange?: () => void;
  /** Called when a queued command could not be written. */
  readonly onSendError?: (error: unknown) => void;
}

type ByteWriter = (data: Uint8Array<ArrayBuffer>) => Promise<void>;

/** Pending {@link BadgeLink.waitForLine} call. */
interface LineWaiter {
  readonly test: (line: string) => boolean;
  readonly resolve: (line: string) => void;
  readonly reject: (reason: Error) => void;
  timeoutId?: number;
}

const SERIAL_BAUD_RATE = 115200;
const USB_FRAME_GAP_MS = 66;
const BLE_FRAME_GAP_MS = 50;
const FRAME_REPEAT_MS = 1000;
const DEFAULT_BURST_MS = 2200;
const SYNC_PACKET_PREFIX = new Uint8Array([0x53, 0x48]);

/**
 * Connection to a badge over Bluetooth (Nordic UART) or USB (Web Serial).
 * Both transports speak the line based text protocol described in the README.
 */
export class BadgeLink {
  /** True while frames are not sent, so the badge shows its own modes again. */
  paused = false;

  private connectionKind: ConnectionKind | null = null;
  private deviceName = '';
  private busy = false;
  private queue: Promise<void> = Promise.resolve();
  private lastFrame: Uint8Array | null = null;
  private lastFrameAt = -Infinity;
  private forceUntil = 0;
  private device: BluetoothDevice | null = null;
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private write: ByteWriter | null = null;
  private usbDisconnectListener: ((event: Event) => void) | null = null;
  private lineBuffer = '';
  private readonly waiters = new Set<LineWaiter>();
  private readonly listeners = new Set<(line: string) => void>();
  private readonly callbacks: BadgeLinkCallbacks;

  /**
   * Creates a disconnected link.
   * @param callbacks Listeners for reply lines, connection changes and send errors.
   */
  constructor(callbacks: BadgeLinkCallbacks = {}) {
    this.callbacks = callbacks;
  }

  /** Whether a connection is open. */
  get connected(): boolean {
    return this.connectionKind !== null;
  }

  /** Transport of the open connection, or null. */
  get kind(): ConnectionKind | null {
    return this.connectionKind;
  }

  /** Display name of the connected badge. */
  get name(): string {
    return this.deviceName;
  }

  /**
   * Asks the user to pick a badge over Bluetooth and connects to it.
   * @throws {DOMException} If the user cancels the picker (`NotFoundError`) or GATT fails.
   */
  async connectBle(): Promise<void> {
    const device = await navigator.bluetooth.requestDevice({
      filters: [
        { manufacturerData: [{ companyIdentifier: 0xffff, dataPrefix: SYNC_PACKET_PREFIX }] },
        { namePrefix: 'Schwammhirn' },
      ],
      optionalServices: [NORDIC_UART.service],
    });
    device.addEventListener('gattserverdisconnected', () => {
      if (this.device === device) {
        this.handleClosed();
      }
    });
    if (device.gatt === undefined) throw new Error('Bluetooth device has no GATT server');
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(NORDIC_UART.service);
    const receive = await service.getCharacteristic(NORDIC_UART.receive);
    const transmit = await service.getCharacteristic(NORDIC_UART.transmit);
    const decoder = new TextDecoder();
    transmit.addEventListener('characteristicvaluechanged', () => {
      if (transmit.value !== undefined) {
        this.appendText(`${decoder.decode(transmit.value)}\n`);
      }
    });
    await transmit.startNotifications();
    this.device = device;
    this.write = (data: Uint8Array<ArrayBuffer>): Promise<void> =>
      receive.writeValueWithResponse(data);
    this.handleOpened('ble', device.name ?? 'Badge');
  }

  /**
   * Asks the user to pick a serial port and connects to the badge on it.
   * @throws {DOMException} If the user cancels the picker (`NotFoundError`) or the port fails to open.
   */
  async connectUsb(): Promise<void> {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: SERIAL_BAUD_RATE });
    if (port.writable === null) throw new Error('Serial port is not writable');
    this.port = port;
    const writer = port.writable.getWriter();
    this.writer = writer;
    this.write = (data: Uint8Array<ArrayBuffer>): Promise<void> => writer.write(data);
    this.readLoop(port).catch((error: unknown) => {
      console.debug('USB read loop ended', { error });
    });
    this.usbDisconnectListener = (event: Event): void => {
      if (event.target === port) {
        this.handleClosed();
      }
    };
    navigator.serial.addEventListener('disconnect', this.usbDisconnectListener);
    this.handleOpened('usb', 'USB');
    // An empty line ends whatever a previous session left in the badge's input buffer, so the
    // first real command is not garbled.
    void this.send('');
    void this.send('status');
  }

  /**
   * Closes the connection.
   * @throws {DOMException} If the serial port cannot be released cleanly. The link is closed anyway.
   */
  async disconnect(): Promise<void> {
    if (this.connectionKind === 'ble') {
      this.device?.gatt?.disconnect();
      this.handleClosed();
      return;
    }
    if (this.connectionKind !== 'usb') return;
    const port = this.port;
    this.port = null;
    try {
      await this.reader?.cancel();
      this.writer?.releaseLock();
      await port?.close();
    } finally {
      this.handleClosed();
    }
  }

  /**
   * Queues a command. USB gets a line ending, Bluetooth one command per write.
   * Write failures are reported through `onSendError` and do not reject.
   * @param command The protocol command without line ending.
   * @returns A promise that settles once the command was written.
   */
  send(command: string): Promise<void> {
    if (this.write === null) return Promise.resolve();
    const data = new TextEncoder().encode(this.connectionKind === 'usb' ? `${command}\n` : command);
    this.queue = this.queue
      .then(async () => {
        await this.write?.(data);
      })
      .catch((error: unknown) => {
        this.callbacks.onSendError?.(error);
      });
    return this.queue;
  }

  /**
   * Resolves with the first reply line matching `test`, rejects after `timeoutMs`.
   * Register the wait before sending the command it answers. The line still goes to `onLine`.
   * @throws {Error} If no matching line arrives in time or the connection closes.
   */
  waitForLine(test: (line: string) => boolean, timeoutMs = 3000): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const waiter: LineWaiter = { test, resolve, reject };
      waiter.timeoutId = window.setTimeout((): void => {
        this.waiters.delete(waiter);
        reject(new Error('Das Badge antwortet nicht. Ist es noch verbunden?'));
      }, timeoutMs);
      this.waiters.add(waiter);
    });
  }

  /**
   * Calls `listener` with every reply line, in addition to `onLine`.
   * @returns A function that removes the listener again.
   */
  listen(listener: (line: string) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Keeps resending frames for a while, even unchanged ones. After a pulse the firmware draws a
   * wave straight into its frame in paint mode; fresh frames let it run across cleanly.
   * @param durationMs How long to keep resending, the wave itself lasts 1.8 s.
   */
  burst(durationMs: number = DEFAULT_BURST_MS): void {
    this.forceUntil = performance.now() + durationMs;
  }

  /**
   * Offers the current frame. Call on every animation frame; only the newest frame is sent,
   * throttled, and repeated every second in case the badge restarted or changed mode.
   * @param frame Brightness per LED, 0 to 255.
   */
  pushFrame(frame: Uint8Array): void {
    if (this.write === null || this.paused || this.busy) return;
    const now = performance.now();
    const gap: number = this.connectionKind === 'usb' ? USB_FRAME_GAP_MS : BLE_FRAME_GAP_MS;
    if (now - this.lastFrameAt < gap) return;
    const unchanged = this.lastFrame?.every((value, index) => value === frame[index]) === true;
    if (unchanged && now - this.lastFrameAt < FRAME_REPEAT_MS && now > this.forceUntil) return;
    this.lastFrame = Uint8Array.from(frame);
    this.lastFrameAt = now;
    this.busy = true;
    void this.send(`frame ${toHex(frame)}`).finally(() => {
      this.busy = false;
    });
  }

  private async readLoop(port: SerialPort): Promise<void> {
    const decoder = new TextDecoder();
    while (port.readable !== null && this.port === port) {
      const reader = port.readable.getReader();
      this.reader = reader;
      try {
        for (;;) {
          const result = await reader.read();
          if (result.done) break;
          this.appendText(decoder.decode(result.value, { stream: true }));
        }
      } finally {
        reader.releaseLock();
        this.reader = null;
      }
    }
  }

  private appendText(chunk: string): void {
    this.lineBuffer += chunk;
    let lineEnd = this.lineBuffer.search(/[\r\n]/);
    while (lineEnd >= 0) {
      const line = this.lineBuffer.slice(0, lineEnd).trim();
      this.lineBuffer = this.lineBuffer.slice(lineEnd + 1);
      if (line !== '') {
        this.resolveWaiters(line);
        this.listeners.forEach((listener) => {
          listener(line);
        });
        this.callbacks.onLine?.(line);
      }
      lineEnd = this.lineBuffer.search(/[\r\n]/);
    }
  }

  private resolveWaiters(line: string): void {
    for (const waiter of this.waiters) {
      if (waiter.test(line)) {
        this.waiters.delete(waiter);
        window.clearTimeout(waiter.timeoutId);
        waiter.resolve(line);
      }
    }
  }

  private handleOpened(kind: ConnectionKind, name: string): void {
    this.connectionKind = kind;
    this.deviceName = name;
    this.lastFrame = null;
    this.lastFrameAt = -Infinity;
    this.paused = false;
    this.callbacks.onChange?.();
  }

  private handleClosed(): void {
    if (this.connectionKind === null) return;
    this.connectionKind = null;
    this.device = null;
    this.write = null;
    this.busy = false;
    this.queue = Promise.resolve();
    for (const waiter of this.waiters) {
      window.clearTimeout(waiter.timeoutId);
      waiter.reject(new Error('Verbindung getrennt'));
    }
    this.waiters.clear();
    if (this.usbDisconnectListener !== null) {
      navigator.serial.removeEventListener('disconnect', this.usbDisconnectListener);
      this.usbDisconnectListener = null;
    }
    this.callbacks.onChange?.();
  }
}
