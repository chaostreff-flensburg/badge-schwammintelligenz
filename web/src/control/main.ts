import 'virtual:uno.css';
import '../shared/fonts';
import 'esp-web-tools/dist/install-button.js';
import '../styles/control.scss';
import { BadgeLink } from '../shared/badgeLink';
import type { ConnectionKind } from '../shared/badgeLink';
import { createBoard } from '../shared/board';
import {
  describeError,
  icon,
  isDomException,
  queryAll,
  randomIndex,
  requireElement,
  toHex,
} from '../shared/dom';
import {
  BADGE_PROGRAM_PROTOCOL,
  compareVersions,
  LEGACY_PROTOCOL,
  parseVersionReply,
  USB_MIRROR_PROTOCOL,
} from '../shared/firmwareVersion';
import type { BadgeVersion } from '../shared/firmwareVersion';
import { LED_XY } from '../shared/ledMap';
import { toast } from '../shared/toast';
import { setupChangelogDialog } from './changelogDialog';
import { BadgeSimulation, isBadgeMode, normalizeBadgeText } from './simulation';
import type { BadgeMode, BadgeSettings, RadarInput } from './simulation';

type SliderKey = keyof Pick<BadgeSettings, 'speed' | 'brightness' | 'textSize' | 'textTop'>;

interface SliderSetting {
  /** Protocol command, also the id of the range input. */
  readonly command: string;
  readonly key: SliderKey;
}

interface FirmwareManifest {
  readonly version: string;
}

const LED_COUNT = LED_XY.length;
const SLIDERS: readonly SliderSetting[] = [
  { command: 'speed', key: 'speed' },
  { command: 'bright', key: 'brightness' },
  { command: 'tsize', key: 'textSize' },
  { command: 'ty', key: 'textTop' },
];
const SLIDER_SEND_DELAY_MS = 150;
/** How long to wait for the answer to `version` before asking again. */
const VERSION_RETRY_MS = 1200;
/** Covers a badge that restarts when the USB port opens and needs about a second to boot. */
const VERSION_ATTEMPTS = 6;
const PAINT_SEND_DELAY_MS = 80;
const STATUS_PATTERN =
  /mode=(\w+) speed=(\d+) bright=(\d+) tsize=(\d+) ty=(\d+) text=(.*) sync=(\w+) gen=\d+ id=\w+ peers=(\d+) name=(.*?)(?: prog=\w+)?$/;

interface ControlElements {
  readonly state: HTMLElement;
  readonly connect: HTMLButtonElement;
  readonly connectUsb: HTMLButtonElement;
  readonly pulse: HTMLButtonElement;
  readonly status: HTMLButtonElement;
  readonly peers: HTMLElement;
  readonly modes: HTMLElement;
  readonly text: HTMLInputElement;
  readonly sendText: HTMLButtonElement;
  readonly simNodes: HTMLInputElement;
  readonly simNodesValue: HTMLElement;
  readonly simNear: HTMLInputElement;
  readonly simNearValue: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly canvasHint: HTMLElement;
  readonly clear: HTMLButtonElement;
  readonly invert: HTMLButtonElement;
  readonly sync: HTMLInputElement;
  readonly name: HTMLInputElement;
  readonly sendName: HTMLButtonElement;
  readonly logCard: HTMLElement;
  readonly log: HTMLElement;
  readonly firmwareVersion: HTMLElement;
  readonly flashButton: HTMLButtonElement;
  readonly showChangelog: HTMLButtonElement;
  readonly commands: HTMLTextAreaElement;
  readonly copyCommands: HTMLButtonElement;
}

const elements: ControlElements = {
  state: requireElement('state', HTMLElement),
  connect: requireElement('connect', HTMLButtonElement),
  connectUsb: requireElement('connectUsb', HTMLButtonElement),
  pulse: requireElement('pulse', HTMLButtonElement),
  status: requireElement('status', HTMLButtonElement),
  peers: requireElement('peers', HTMLElement),
  modes: requireElement('modes', HTMLElement),
  text: requireElement('text', HTMLInputElement),
  sendText: requireElement('sendText', HTMLButtonElement),
  simNodes: requireElement('simNodes', HTMLInputElement),
  simNodesValue: requireElement('simNodesVal', HTMLElement),
  simNear: requireElement('simNear', HTMLInputElement),
  simNearValue: requireElement('simNearVal', HTMLElement),
  canvas: requireElement('brain', HTMLCanvasElement),
  canvasHint: requireElement('canvasHint', HTMLElement),
  clear: requireElement('clear', HTMLButtonElement),
  invert: requireElement('invert', HTMLButtonElement),
  sync: requireElement('sync', HTMLInputElement),
  name: requireElement('name', HTMLInputElement),
  sendName: requireElement('sendName', HTMLButtonElement),
  logCard: requireElement('logCard', HTMLElement),
  log: requireElement('log', HTMLElement),
  firmwareVersion: requireElement('fwVersion', HTMLElement),
  flashButton: requireElement('flashButton', HTMLButtonElement),
  showChangelog: requireElement('showChangelog', HTMLButtonElement),
  commands: requireElement('cmds', HTMLTextAreaElement),
  copyCommands: requireElement('copyCmds', HTMLButtonElement),
};

const settings: BadgeSettings = {
  mode: 'neurons',
  speed: 4,
  brightness: 15,
  text: 'SCHWAMMHIRN',
  textSize: 3,
  textTop: 6,
};
const frame: Uint8Array = new Uint8Array(LED_COUNT);
const painted: Uint8Array = new Uint8Array(LED_COUNT);
let paintAction: 'paint' | 'erase' | null = null;
let lastCommands = '';
let paintTimer: number | null = null;
/** Version of the connected badge; null until it answered, `legacy` for firmware before 1.1.0. */
let badgeVersion: BadgeVersion | 'legacy' | null = null;
/** Firmware version offered by the flash button, from the manifest. */
let offeredFirmware: string | null = null;
/** The update popup shows once per page load, the inline hints stay. */
let updateNoticeShown = false;
const sliderTimers = new Map<string, number>();

const board = createBoard(elements.canvas);
const changelogDialog = setupChangelogDialog({ onFlash: startFlashing });

function setHint(hint: string): void {
  if (elements.canvasHint.textContent !== hint) {
    elements.canvasHint.textContent = hint;
  }
}

function readRadar(): RadarInput {
  return {
    nodes: Number(elements.simNodes.value),
    nearness: Number(elements.simNear.value) / 100,
  };
}

const simulation = new BadgeSimulation({
  frame,
  settings,
  painted,
  readRadar,
  onHint: setHint,
});

function appendLog(line: string): void {
  elements.log.textContent += `${line}\n`;
  elements.log.scrollTop = elements.log.scrollHeight;
  elements.logCard.hidden = false;
}

const link = new BadgeLink({
  onLine: handleBadgeLine,
  onChange: handleConnectionChange,
  onSendError: (error) => {
    console.error('Sending a command to the badge failed', error);
    appendLog(`Senden fehlgeschlagen: ${describeError(error)}`);
  },
});

function sliderInput(command: string): HTMLInputElement {
  return requireElement(command, HTMLInputElement);
}

function sliderValueLabel(command: string): HTMLElement {
  return requireElement(`${command}Val`, HTMLElement);
}

function send(command: string): void {
  void link.send(command);
}

function updateCommandBox(): void {
  const lines: string[] = [`bright ${settings.brightness}`];
  if (settings.mode !== 'remote') {
    lines.push(`speed ${settings.speed}`);
  }
  if (settings.mode === 'text') {
    lines.push(
      `tsize ${settings.textSize}`,
      `ty ${settings.textTop}`,
      `text ${normalizeBadgeText(elements.text.value)}`,
    );
  }
  if (settings.mode === 'remote') {
    lines.push(`frame ${toHex(painted)}`);
  }
  const name = elements.name.value.trim();
  if (name !== '') {
    lines.push(`name ${name}`);
  }
  lines.push(`sync ${elements.sync.checked ? 'on' : 'off'}`, `mode ${settings.mode}`);
  const text = `${lines.join('\n')}\n`;
  if (text !== lastCommands) {
    lastCommands = text;
    elements.commands.value = text;
  }
}

/** Whether the badge streams its framebuffer. The firmware mirrors only over Bluetooth. */
function badgeProtocol(): number | null {
  if (badgeVersion === null) return null;
  return badgeVersion === 'legacy' ? LEGACY_PROTOCOL : badgeVersion.protocol;
}

function hasLiveImage(): boolean {
  if (link.kind === 'ble') return true;
  return link.kind === 'usb' && (badgeProtocol() ?? 0) >= USB_MIRROR_PROTOCOL;
}

function tick(): void {
  if (!hasLiveImage()) {
    simulation.step();
  }
  board.draw(frame, hasLiveImage() ? 1 : settings.brightness / 15);
  updateCommandBox();
  requestAnimationFrame(tick);
}

function canvasHintFor(mode: BadgeMode): string {
  if (mode === 'remote') return 'LEDs antippen oder ziehen zum Malen.';
  if (mode === 'test') return 'Löt-Test läuft, Meldungen im Log.';
  if (mode === 'code') return 'Dein Programm von der Programmieren-Seite läuft auf dem Badge.';
  if (hasLiveImage()) return 'Live-Bild des Badges.';
  if (link.connected && badgeVersion !== null) {
    return 'Simulation. Diese Firmware sendet über USB kein Live-Bild, unten neu flashen.';
  }
  if (link.connected) return 'Simulation, bis das Badge antwortet.';
  return 'Simulation. So sieht es auf dem Badge aus.';
}

function applyMode(mode: BadgeMode): void {
  settings.mode = mode;
  for (const button of queryAll(elements.modes, 'button[data-mode]', HTMLButtonElement)) {
    button.classList.toggle('active', button.dataset.mode === mode);
  }
  const paintMode = mode === 'remote';
  elements.clear.hidden = !paintMode;
  elements.invert.hidden = !paintMode;
  for (const element of queryAll(document, '[data-modes]', HTMLElement)) {
    element.hidden = !(element.dataset.modes ?? '').split(' ').includes(mode);
  }
  elements.pulse.innerHTML =
    mode === 'test'
      ? `${icon('i-mingcute-refresh-anticlockwise-1-line')} Test neu starten`
      : `${icon('i-mingcute-flash-line')} Puls`;
  elements.canvasHint.textContent = canvasHintFor(mode);
  if (paintMode) {
    frame.set(painted);
  }
}

function setSlider(setting: SliderSetting, value: string): void {
  settings[setting.key] = Number(value);
  sliderInput(setting.command).value = value;
  sliderValueLabel(setting.command).textContent = value;
}

function handleStatus(match: RegExpMatchArray): void {
  const [, mode, speed, bright, textSize, textTop, text, sync, peers, name]: readonly (
    | string
    | undefined
  )[] = match;
  if (mode !== undefined && isBadgeMode(mode)) {
    applyMode(mode);
  }
  [speed, bright, textSize, textTop].forEach((value, index) => {
    const setting = SLIDERS[index];
    if (setting !== undefined && value !== undefined) {
      setSlider(setting, value);
    }
  });
  settings.text = text ?? '';
  elements.text.value = settings.text;
  elements.sync.checked = sync === 'on';
  elements.peers.textContent = `${peers ?? '0'} Badge(s) in Reichweite`;
  elements.name.value = name ?? '';
}

function handleMirrorFrame(line: string): boolean {
  if (!line.startsWith('F') || line.length !== 1 + LED_COUNT * 2) return false;
  if (settings.mode !== 'remote') {
    for (let index = 0; index < LED_COUNT; index += 1) {
      frame[index] = parseInt(line.slice(1 + 2 * index, 3 + 2 * index), 16);
    }
  }
  return true;
}

/** Shows the mode button „Eigenes Programm“ only for badges that can store programs. */
function updateCodeModeButton(): void {
  const button = elements.modes.querySelector<HTMLButtonElement>('button[data-mode="code"]');
  if (button !== null) {
    button.hidden = (badgeProtocol() ?? 0) < BADGE_PROGRAM_PROTOCOL;
  }
}

function handleVersionReply(line: string): boolean {
  const version = parseVersionReply(line);
  if (version === null) return false;
  badgeVersion = version;
  updateCodeModeButton();
  if (version === 'legacy') {
    appendLog(
      link.kind === 'usb'
        ? 'Badge-Firmware ist älter als 1.1.0. Für das Live-Bild über USB unten neu flashen.'
        : 'Badge-Firmware ist älter als 1.1.0. Ein Update gibt es unten unter „Firmware flashen“.',
    );
  } else {
    appendLog(`Badge-Firmware ${version.firmware} (Protokoll ${version.protocol})`);
  }
  setHint(canvasHintFor(settings.mode));
  showFirmwareInfo();
  maybeShowUpdateNotice();
  return true;
}

function handleBadgeLine(line: string): void {
  if (handleMirrorFrame(line)) return;
  if (handleVersionReply(line)) return;
  appendLog(`< ${line}`);
  const status: RegExpMatchArray | null = STATUS_PATTERN.exec(line);
  if (status !== null) {
    handleStatus(status);
  }
  const renamed: RegExpMatchArray | null = /^ok name (.*)$/.exec(line);
  if (renamed?.[1] !== undefined) {
    elements.name.value = renamed[1];
    elements.state.textContent = `verbunden mit ${renamed[1]}`;
  }
  const modeChange = /^(?:ok|button:) mode (\w+)/.exec(line)?.[1];
  if (modeChange !== undefined && isBadgeMode(modeChange)) {
    applyMode(modeChange);
  }
  if (line.startsWith('ok text')) {
    applyMode('text');
  }
  if (line === 'err mode no program') {
    toast(
      `<span class="big">${icon('i-mingcute-code-line')}</span><div>Auf dem Badge ist noch kein Programm. Speichere eins auf der <a href="/code">Programmieren-Seite</a>.</div>`,
    );
    send('status');
  }
}

function handleConnectionChange(): void {
  const connected = link.connected;
  badgeVersion = null;
  updateCodeModeButton();
  showFirmwareInfo();
  if (link.kind === 'usb') {
    elements.state.textContent = 'verbunden per USB';
  } else {
    elements.state.textContent = connected ? `verbunden mit ${link.name}` : 'Simulation';
  }
  elements.connect.innerHTML = connected
    ? `${icon('i-mingcute-close-circle-line')} Trennen`
    : `${icon('i-mingcute-bluetooth-line')} Per Bluetooth verbinden`;
  elements.connectUsb.hidden = connected;
  elements.canvasHint.textContent = canvasHintFor(settings.mode);
  elements.status.disabled = !connected;
  elements.sendName.disabled = !connected;
  if (!connected) {
    elements.peers.textContent = '';
    appendLog('getrennt');
  }
}

/**
 * Asks the badge for its firmware version until it answers. The reply drives the firmware info,
 * the live image over USB and the update popup. Opening the USB port can restart the badge, and
 * commands sent while it boots are lost, so one `version` is not enough.
 * Firmware before 1.1.0 answers "err unknown: version", which counts as an answer.
 */
async function queryVersion(): Promise<void> {
  for (let attempt = 0; attempt < VERSION_ATTEMPTS; attempt += 1) {
    if (!link.connected || badgeVersion !== null) return;
    const reply = link.waitForLine((line) => parseVersionReply(line) !== null, VERSION_RETRY_MS);
    await link.send('version');
    try {
      await reply;
      return;
    } catch {
      // Lost or the badge is still booting, ask again.
    }
  }
  if (link.connected && badgeVersion === null) {
    appendLog('Das Badge meldet keine Firmware-Version.');
  }
}

async function connect(kind: ConnectionKind): Promise<void> {
  if (kind === 'usb') {
    await link.connectUsb();
    appendLog('verbunden per USB');
  } else {
    await link.connectBle();
    appendLog(`verbunden mit ${link.name}`);
  }
  await queryVersion();
  // After the version, so a badge that restarted on connect has booted and keeps the stream on.
  await link.send('mirror on');
  await link.send('status');
}

function startConnecting(kind: ConnectionKind): void {
  connect(kind).catch((error: unknown) => {
    if (isDomException(error, 'NotFoundError')) return;
    console.warn('Connecting to the badge failed', { kind, error });
    appendLog(`Fehler: ${describeError(error)}`);
  });
}

function sendPaintedFrame(): void {
  frame.set(painted);
  if (!link.connected || paintTimer !== null) return;
  paintTimer = window.setTimeout((): void => {
    paintTimer = null;
    send(`frame ${toHex(painted)}`);
  }, PAINT_SEND_DELAY_MS);
}

function paintAt(ledIndex: number): void {
  if (ledIndex < 0) return;
  painted[ledIndex] = paintAction === 'erase' ? 0 : 255;
  sendPaintedFrame();
}

async function copyCommands(): Promise<void> {
  try {
    await navigator.clipboard.writeText(elements.commands.value);
  } catch (error) {
    console.warn('Clipboard API failed, falling back to execCommand', { error });
    elements.commands.select();
    // oxlint-disable-next-line typescript/no-deprecated -- only fallback on insecure origins
    document.execCommand('copy');
  }
  elements.copyCommands.innerHTML = `Kopiert ${icon('i-mingcute-check-line')}`;
  window.setTimeout((): void => {
    elements.copyCommands.textContent = 'Kopieren';
  }, 1500);
}

function isFirmwareManifest(value: unknown): value is FirmwareManifest {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<Record<keyof FirmwareManifest, unknown>>).version === 'string'
  );
}

function showFirmwareInfo(): void {
  const parts: string[] = [];
  if (offeredFirmware !== null) {
    parts.push(`Version ${offeredFirmware}`);
  }
  if (badgeVersion === 'legacy') {
    // Over USB the old firmware costs the live image, over Bluetooth nothing is missing.
    parts.push(`Badge: ältere Firmware, Update ${link.kind === 'usb' ? 'empfohlen' : 'verfügbar'}`);
  } else if (badgeVersion !== null) {
    const outdated =
      offeredFirmware !== null && compareVersions(badgeVersion.firmware, offeredFirmware) < 0;
    parts.push(`Badge: ${badgeVersion.firmware}${outdated ? ', Update verfügbar' : ''}`);
  }
  elements.firmwareVersion.textContent = parts.join(' · ');
}

/** Firmware version of the connected badge, null if unknown or too old to report one. */
function installedFirmware(): string | null {
  return badgeVersion === null || badgeVersion === 'legacy' ? null : badgeVersion.firmware;
}

function maybeShowUpdateNotice(): void {
  if (updateNoticeShown || !link.connected || badgeVersion === null || offeredFirmware === null) {
    return;
  }
  const installed = installedFirmware();
  if (installed !== null && compareVersions(installed, offeredFirmware) >= 0) return;
  updateNoticeShown = true;
  changelogDialog.showUpdate(installed, offeredFirmware);
}

function startFlashing(): void {
  elements.flashButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (link.kind !== 'usb') {
    elements.flashButton.click();
    return;
  }
  // The flasher needs the serial port this page holds while connected over USB.
  disconnect()
    .then(() => {
      elements.flashButton.click();
    })
    .catch((error: unknown) => {
      console.error('Disconnecting before flashing failed', error);
      appendLog(`Fehler: ${describeError(error)}`);
    });
}

async function loadOfferedFirmware(): Promise<void> {
  const response = await fetch(`${import.meta.env.BASE_URL}flash/manifest.json`);
  const manifest: unknown = await response.json();
  if (isFirmwareManifest(manifest)) {
    offeredFirmware = manifest.version;
    showFirmwareInfo();
    maybeShowUpdateNotice();
  }
}

elements.canvas.addEventListener('pointerdown', (event) => {
  const ledIndex = board.ledAt(event);
  if (settings.mode !== 'remote') {
    if (ledIndex >= 0) {
      simulation.triggerWave(ledIndex);
      send(`pulse ${ledIndex}`);
    }
    return;
  }
  paintAction = ledIndex >= 0 && (painted[ledIndex] ?? 0) > 0 ? 'erase' : 'paint';
  paintAt(ledIndex);
});
elements.canvas.addEventListener('pointermove', (event) => {
  if (paintAction === null || settings.mode !== 'remote') return;
  paintAt(board.ledAt(event));
});
window.addEventListener('pointerup', () => {
  paintAction = null;
});
elements.clear.addEventListener('click', () => {
  painted.fill(0);
  sendPaintedFrame();
});
elements.invert.addEventListener('click', () => {
  painted.forEach((value, index) => {
    painted[index] = 255 - value;
  });
  sendPaintedFrame();
});

async function disconnect(): Promise<void> {
  if (link.kind === 'usb') {
    // Over USB the badge cannot tell that the page went away, so stop the stream explicitly.
    await link.send('mirror off');
  }
  await link.disconnect();
}

elements.showChangelog.addEventListener('click', () => {
  changelogDialog.showAll(link.connected ? installedFirmware() : null);
});
elements.connect.addEventListener('click', () => {
  if (link.connected) {
    disconnect().catch((error: unknown) => {
      console.error('Disconnecting failed', error);
    });
    return;
  }
  startConnecting('ble');
});
elements.connectUsb.addEventListener('click', () => {
  startConnecting('usb');
});
elements.pulse.addEventListener('click', () => {
  if (settings.mode === 'test') {
    simulation.restartTest();
    send('pulse');
    return;
  }
  const origin = randomIndex(LED_COUNT);
  simulation.triggerWave(origin);
  send(`pulse ${origin}`);
});
elements.status.addEventListener('click', () => {
  send('status');
});
elements.sendText.addEventListener('click', () => {
  settings.text = normalizeBadgeText(elements.text.value);
  elements.text.value = settings.text;
  applyMode('text');
  send(`text ${settings.text}`);
});
elements.text.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    elements.sendText.click();
  }
});
elements.text.addEventListener('input', () => {
  if (link.connected) return;
  settings.text = normalizeBadgeText(elements.text.value);
  if (settings.mode !== 'text') {
    applyMode('text');
  }
});
for (const button of queryAll(elements.modes, 'button[data-mode]', HTMLButtonElement)) {
  button.addEventListener('click', () => {
    const mode = button.dataset.mode ?? '';
    if (!isBadgeMode(mode)) return;
    applyMode(mode);
    send(`mode ${mode}`);
    if (mode === 'remote') {
      sendPaintedFrame();
    }
  });
}
elements.simNodes.addEventListener('input', () => {
  elements.simNodesValue.textContent = elements.simNodes.value;
});
elements.simNear.addEventListener('input', () => {
  elements.simNearValue.textContent = elements.simNear.value;
});
for (const setting of SLIDERS) {
  const input = sliderInput(setting.command);
  input.addEventListener('input', () => {
    setSlider(setting, input.value);
    if ((setting.key === 'textSize' || setting.key === 'textTop') && settings.mode !== 'text') {
      applyMode('text');
    }
    window.clearTimeout(sliderTimers.get(setting.command));
    sliderTimers.set(
      setting.command,
      window.setTimeout((): void => {
        send(`${setting.command} ${input.value}`);
      }, SLIDER_SEND_DELAY_MS),
    );
  });
}
elements.sendName.addEventListener('click', () => {
  send(`name ${elements.name.value.trim()}`);
});
elements.name.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    elements.sendName.click();
  }
});
elements.sync.addEventListener('change', () => {
  send(`sync ${elements.sync.checked ? 'on' : 'off'}`);
});
elements.copyCommands.addEventListener('click', () => {
  void copyCommands();
});

if (!('bluetooth' in navigator)) {
  elements.connect.disabled = true;
  elements.connect.title = 'Dieser Browser kann kein Web Bluetooth.';
  appendLog(
    'Dieser Browser kann kein Web Bluetooth. Die Simulation läuft trotzdem. Zum Verbinden Chrome/Edge auf Android oder Desktop nutzen, auf iPhone „Bluefy“.',
  );
}
if (!('serial' in navigator)) {
  elements.connectUsb.disabled = true;
  elements.connectUsb.title = 'USB geht nur in Chrome oder Edge am Computer.';
}
loadOfferedFirmware().catch((error: unknown) => {
  console.warn('Could not read the firmware manifest', { error });
});
applyMode('neurons');
tick();
