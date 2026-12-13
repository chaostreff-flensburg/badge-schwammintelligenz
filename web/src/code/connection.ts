import { BadgeLink } from '../shared/badgeLink';
import type { ConnectionKind } from '../shared/badgeLink';
import {
  describeError,
  icon,
  isDomException,
  queryAll,
  requireChild,
  requireElement,
} from '../shared/dom';
import {
  BADGE_PROGRAM_PROTOCOL,
  LEGACY_PROTOCOL,
  parseVersionReply,
} from '../shared/firmwareVersion';
import { parseProgramLine } from './badgeProgram';
import type { ProgramEvent } from './badgeProgram';
import { toast } from './effects';
import { award, badgeName } from './game';
import { stop } from './python';

/** Badge connection of the coding page. */
export interface BadgeConnection {
  readonly link: BadgeLink;
  /** Protocol level of the connected badge, null until it answered `version` or when offline. */
  readonly protocol: number | null;
  /**
   * Asks the connected badge for its protocol level if it is not known yet.
   * @returns The protocol level, {@link LEGACY_PROTOCOL} if the badge does not answer in time.
   */
  queryProtocol(): Promise<number>;
  /** Opens the connect dialog. */
  openDialog(): void;
  /** Sends a wave to the badge (and badges nearby) without counting it as a button press. */
  celebrate(): void;
}

/** Inputs of {@link setupConnection}. */
export interface ConnectionOptions {
  /** Called when the button on the real badge was pressed. */
  readonly onBadgeButton: () => void;
  /** Called with every message of the program running on the badge (`prog out` and so on). */
  readonly onProgramLine?: (event: ProgramEvent) => void;
  /** Called when the connection opens or closes. */
  readonly onConnectionChange?: (connected: boolean) => void;
}

/** Wires the connect dialog, the badge link and the "name on badge" action. */
export function setupConnection(options: ConnectionOptions): BadgeConnection {
  const dialog = requireElement('connDlg', HTMLDialogElement);
  const connectButton = requireElement('connBtn', HTMLButtonElement);
  const usbButton = requireElement('connUsb', HTMLButtonElement);
  const bleButton = requireElement('connBle', HTMLButtonElement);
  const offPanel = requireElement('connOff', HTMLElement);
  const onPanel = requireElement('connOn', HTMLElement);
  const stateText = requireElement('connState', HTMLElement);
  const programsButton = requireElement('showBadgePrograms', HTMLButtonElement);
  let ignoredPulses = 0;
  let protocol: number | null = null;

  const updateUi = (note?: string): void => {
    const connected = link.connected;
    connectButton.innerHTML = connected
      ? `${icon('i-mingcute-check-circle-line')} Badge verbunden`
      : `${icon('i-mingcute-plugin-line')} Badge verbinden`;
    connectButton.classList.toggle('on', connected);
    programsButton.disabled = (protocol ?? 0) < BADGE_PROGRAM_PROTOCOL;
    offPanel.hidden = connected;
    onPanel.hidden = !connected;
    const transport = link.kind === 'usb' ? 'USB' : `Bluetooth (${link.name})`;
    stateText.textContent =
      note ??
      (connected ? `Verbunden per ${transport}. Dein Programm läuft live auf dem Badge.` : '');
  };

  const handleLine = (line: string): void => {
    const version = parseVersionReply(line);
    if (version !== null) {
      protocol = version === 'legacy' ? LEGACY_PROTOCOL : version.protocol;
      updateUi();
      return;
    }
    const programEvent = parseProgramLine(line);
    if (programEvent !== null) {
      options.onProgramLine?.(programEvent);
      return;
    }
    if (line.startsWith('ok pulse')) {
      link.burst();
      if (ignoredPulses > 0) {
        ignoredPulses -= 1;
      } else {
        options.onBadgeButton();
        award('taster');
      }
    } else if (line.startsWith('err')) {
      console.warn('Badge reported an error', { line });
    }
  };

  const link = new BadgeLink({
    onLine: handleLine,
    onChange: () => {
      protocol = null;
      updateUi();
      options.onConnectionChange?.(link.connected);
      if (!link.connected) return;
      void link.send('version');
      award('hardware');
      dialog.close();
      toast(
        `<span class="big">${icon('i-mingcute-check-circle-line')}</span><div><b>Badge verbunden!</b><br>Dein Programm läuft jetzt auch auf dem Badge.</div>`,
      );
    },
    onSendError: (error) => {
      console.warn('Sending a command to the badge failed', { error });
    },
  });

  const connect = (kind: ConnectionKind): void => {
    const connecting = kind === 'usb' ? link.connectUsb() : link.connectBle();
    connecting.catch((error: unknown) => {
      if (isDomException(error, 'NotFoundError')) return;
      console.warn('Connecting to the badge failed', { kind, error });
      toast(
        `<span class="big">${icon('i-mingcute-alert-line')}</span><div><b>Verbinden hat nicht geklappt</b><br>${describeError(error)}</div>`,
      );
    });
  };

  const sendNameToBadge = (): void => {
    if (!link.connected) {
      dialog.showModal();
      return;
    }
    void stop();
    link.paused = true;
    void link.send(`text ${badgeName()}`);
    updateUi(
      'Dein Name läuft jetzt dauerhaft auf dem Badge. „Start“ schickt dein Programm wieder hin.',
    );
    toast(
      `<span class="big">${icon('i-mingcute-idcard-line')}</span><div><b>${badgeName()}</b><br>läuft jetzt auf deinem Badge, auch ohne Computer.</div>`,
    );
  };

  connectButton.addEventListener('click', () => {
    dialog.showModal();
  });
  usbButton.addEventListener('click', () => {
    connect('usb');
  });
  bleButton.addEventListener('click', () => {
    connect('ble');
  });
  requireElement('disconnect', HTMLButtonElement).addEventListener('click', () => {
    link.disconnect().catch((error: unknown) => {
      console.error('Disconnecting failed', error);
    });
    dialog.close();
  });
  requireElement('release', HTMLButtonElement).addEventListener('click', () => {
    link.paused = true;
    void link.send('mode neurons');
    updateUi(
      'Das Badge zeigt wieder seine eigenen Animationen. „Start“ schickt dein Programm wieder hin.',
    );
  });
  document.addEventListener('click', (event: MouseEvent) => {
    const target = event.target;
    const action =
      target instanceof Element
        ? target.closest<HTMLElement>('[data-action]')?.dataset.action
        : undefined;
    if (action === 'badge-name') {
      sendNameToBadge();
    }
  });
  for (const closeButton of queryAll(document, '[data-close]', HTMLButtonElement)) {
    closeButton.addEventListener('click', () => {
      closeButton.closest('dialog')?.close();
    });
  }
  if (!('serial' in navigator)) {
    usbButton.disabled = true;
    requireChild(usbButton, 'small', HTMLElement).textContent =
      'geht nur in Chrome oder Edge am Computer';
  }
  if (!('bluetooth' in navigator)) {
    bleButton.disabled = true;
    requireChild(bleButton, 'small', HTMLElement).textContent =
      'geht in diesem Browser nicht (Chrome, Edge oder Bluefy nehmen)';
  }
  updateUi();

  const queryProtocol = async (): Promise<number> => {
    if (protocol !== null) return protocol;
    const reply = link.waitForLine((line) => parseVersionReply(line) !== null, 2000);
    void link.send('version');
    try {
      await reply;
    } catch {
      return LEGACY_PROTOCOL;
    }
    return protocol ?? LEGACY_PROTOCOL;
  };

  return {
    link,
    get protocol(): number | null {
      return protocol;
    },
    queryProtocol,
    openDialog: () => {
      dialog.showModal();
    },
    celebrate: () => {
      if (!link.connected) return;
      ignoredPulses += 1;
      void link.send('pulse');
      link.burst();
    },
  };
}
