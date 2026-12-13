import { describeError, icon, iconElement, requireElement } from '../shared/dom';
import type { IconClass } from '../shared/dom';
import {
  clearPrograms,
  deleteProgram,
  downloadProgram,
  listPrograms,
  MAX_PROGRAMS,
  programNameProblem,
  runProgram,
} from './badgeProgram';
import type { StoredProgram } from './badgeProgram';
import type { BadgeConnection } from './connection';
import { toast } from './effects';

/** Texts of a {@link ProgramDialogs.confirm} question. */
export interface ConfirmOptions {
  readonly title: string;
  readonly text: string;
  /** Label of the button that agrees, it is styled as dangerous. */
  readonly yes: string;
  /** Label of the button that keeps everything as it is. */
  readonly no?: string;
}

/** Inputs of {@link setupProgramDialogs}. */
export interface ProgramDialogOptions {
  readonly connection: BadgeConnection;
  /** Called after a stored program was started on the badge, with its source. */
  readonly onRun: (name: string, code: string) => void;
  /** Called with the source of a stored program the user wants in the editor. */
  readonly onLoad: (name: string, code: string) => void;
}

/** The dialogs around programs stored on the badge. */
export interface ProgramDialogs {
  /**
   * Asks how the program should be called on the badge. If the name is taken, asks whether to
   * overwrite that program.
   * @param suggestion Prefilled name.
   * @param existing Programs already on the badge.
   * @returns The chosen name, or null if the user cancelled.
   */
  askName(suggestion: string, existing: readonly StoredProgram[]): Promise<string | null>;
  /**
   * Asks a yes/no question in a dialog.
   * @returns True if the user agreed.
   */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Opens the list of programs stored on the connected badge. */
  showPrograms(): void;
}

/** Resolves with the dialog's return value once it closes, however that happens. */
function closed(dialog: HTMLDialogElement): Promise<string> {
  return new Promise<string>((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        resolve(dialog.returnValue);
      },
      { once: true },
    );
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? '1 Byte' : `${bytes} Bytes`;
  return `${(bytes / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} KB`;
}

function failed(what: string, error: unknown): void {
  console.warn(`${what} failed`, { error });
  toast(
    `<span class="big">${icon('i-mingcute-alert-line')}</span><div><b>${what} hat nicht geklappt</b><br>${describeError(error)}</div>`,
  );
}

/** Icon-only button of a program row. */
function programButton(
  iconClass: IconClass,
  label: string,
  onClick: () => Promise<void>,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(iconElement(iconClass));
  button.addEventListener('click', () => {
    void onClick();
  });
  return button;
}

/** Wires the save-name, confirm and program list dialogs of the coding page. */
export function setupProgramDialogs(options: ProgramDialogOptions): ProgramDialogs {
  const { connection } = options;
  const saveDialog = requireElement('saveDlg', HTMLDialogElement);
  const saveForm = requireElement('saveForm', HTMLFormElement);
  const nameInput = requireElement('progName', HTMLInputElement);
  const nameHint = requireElement('progNameHint', HTMLElement);
  const nameList = requireElement('progNames', HTMLDataListElement);
  const confirmDialog = requireElement('confirmDlg', HTMLDialogElement);
  const confirmTitle = requireElement('confirmTitle', HTMLElement);
  const confirmText = requireElement('confirmText', HTMLElement);
  const confirmYes = requireElement('confirmYes', HTMLButtonElement);
  const confirmNo = requireElement('confirmNo', HTMLButtonElement);
  const listDialog = requireElement('progsDlg', HTMLDialogElement);
  const listState = requireElement('progsState', HTMLElement);
  const list = requireElement('progList', HTMLUListElement);
  const clearButton = requireElement('progsClear', HTMLButtonElement);
  let existingNames: readonly StoredProgram[] = [];
  let busy = false;

  const confirm = async (question: ConfirmOptions): Promise<boolean> => {
    confirmTitle.textContent = question.title;
    confirmText.textContent = question.text;
    confirmYes.textContent = question.yes;
    confirmNo.textContent = question.no ?? 'Nein, lieber nicht';
    confirmDialog.returnValue = '';
    const answer = closed(confirmDialog);
    confirmDialog.showModal();
    confirmNo.focus();
    return (await answer) === 'yes';
  };

  const showNameHint = (text: string, isError: boolean): void => {
    nameHint.textContent = text;
    nameHint.classList.toggle('error', isError);
  };

  const defaultNameHint = (): string => {
    if (existingNames.length === 0) return 'Auf dem Badge ist noch kein Programm.';
    return `Schon auf dem Badge: ${existingNames.map(({ name }) => name).join(', ')}`;
  };

  saveForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    nameInput.value = name;
    const problem = programNameProblem(name);
    if (problem !== null) {
      showNameHint(problem, true);
      nameInput.focus();
      return;
    }
    const taken = existingNames.some((program) => program.name === name);
    if (!taken && existingNames.length >= MAX_PROGRAMS) {
      showNameHint(
        `Auf dem Badge sind schon ${MAX_PROGRAMS} Programme. Überschreib eins oder lösch erst ein altes.`,
        true,
      );
      return;
    }
    if (!taken) {
      saveDialog.close('save');
      return;
    }
    void confirm({
      title: `„${name}“ gibt es schon`,
      text: `Auf dem Badge ist schon ein Programm mit dem Namen „${name}“. Willst du es durch dein neues Programm ersetzen? Das alte ist dann weg.`,
      yes: 'Ja, überschreiben',
      no: 'Nein, anderer Name',
    }).then((overwrite) => {
      if (overwrite) {
        saveDialog.close('save');
      } else {
        nameInput.select();
      }
    });
  });
  nameInput.addEventListener('input', () => {
    showNameHint(defaultNameHint(), false);
  });
  confirmYes.addEventListener('click', () => {
    confirmDialog.close('yes');
  });
  confirmNo.addEventListener('click', () => {
    confirmDialog.close('no');
  });

  const askName = async (
    suggestion: string,
    existing: readonly StoredProgram[],
  ): Promise<string | null> => {
    existingNames = existing;
    nameList.replaceChildren(
      ...existing.map(({ name }) => {
        const option = document.createElement('option');
        option.value = name;
        return option;
      }),
    );
    nameInput.value = suggestion;
    showNameHint(defaultNameHint(), false);
    saveDialog.returnValue = '';
    const result = closed(saveDialog);
    saveDialog.showModal();
    nameInput.select();
    return (await result) === 'save' ? nameInput.value : null;
  };

  /** Runs a badge action with all list buttons disabled, then reloads the list. */
  const act = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    for (const button of listDialog.querySelectorAll('button')) {
      button.disabled = true;
    }
    try {
      await action();
    } finally {
      busy = false;
      for (const button of listDialog.querySelectorAll('button')) {
        button.disabled = false;
      }
    }
    if (listDialog.open) await refresh();
  };

  const download = async (name: string): Promise<string> => {
    const code = await downloadProgram(connection.link, name);
    if (code === null) throw new Error('Das Programm gibt es auf dem Badge nicht mehr.');
    return code;
  };

  const start = (name: string): Promise<void> =>
    act(async () => {
      try {
        // The source first, so errors reported by the badge can point at the right line.
        const code = await download(name);
        options.onRun(name, code);
        await runProgram(connection.link, name);
      } catch (error) {
        failed('Starten', error);
      }
    });

  const load = (name: string): Promise<void> =>
    act(async () => {
      let code: string;
      try {
        code = await download(name);
      } catch (error) {
        failed('Laden', error);
        return;
      }
      const replace = await confirm({
        title: `„${name}“ in den Editor holen?`,
        text: 'Der Code im Editor wird durch das Programm vom Badge ersetzt.',
        yes: 'Ja, ersetzen',
      });
      if (!replace) return;
      listDialog.close();
      options.onLoad(name, code);
    });

  const remove = (program: StoredProgram): Promise<void> =>
    act(async () => {
      const sure = await confirm({
        title: `„${program.name}“ löschen?`,
        text: program.active
          ? 'Das Programm läuft gerade auf dem Badge. Nach dem Löschen zeigt das Badge wieder seine eigenen Animationen. Das kann man nicht rückgängig machen.'
          : 'Das Programm ist dann vom Badge weg. Das kann man nicht rückgängig machen.',
        yes: 'Ja, löschen',
      });
      if (!sure) return;
      try {
        await deleteProgram(connection.link, program.name);
      } catch (error) {
        failed('Löschen', error);
      }
    });

  const render = (programs: readonly StoredProgram[], freeBytes: number): void => {
    list.replaceChildren(
      ...programs.map((program) => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'pname';
        const name = document.createElement('b');
        name.textContent = program.name;
        const details = document.createElement('small');
        details.textContent = `${program.active ? 'aktiv · ' : ''}${formatBytes(program.bytes)}`;
        label.append(name, details);
        item.classList.toggle('active', program.active);
        const deleteButton = programButton('i-mingcute-delete-2-line', 'Löschen', () =>
          remove(program),
        );
        deleteButton.classList.add('danger');
        item.append(
          label,
          programButton('i-mingcute-play-line', 'Auf dem Badge starten', () => start(program.name)),
          programButton('i-mingcute-download-2-line', 'In den Editor holen', () =>
            load(program.name),
          ),
          deleteButton,
        );
        return item;
      }),
    );
    clearButton.hidden = programs.length === 0;
    listState.textContent =
      programs.length === 0
        ? 'Auf dem Badge ist noch kein Programm. Speichere eins mit „Aufs Badge“.'
        : `${programs.length} von ${MAX_PROGRAMS} Programmen, noch ${formatBytes(freeBytes)} frei. Das aktive läuft auch ohne Computer.`;
  };

  const refresh = async (): Promise<void> => {
    try {
      const { programs, freeBytes } = await listPrograms(connection.link);
      render(programs, freeBytes);
    } catch (error) {
      listState.textContent = `Die Liste kam nicht an: ${describeError(error)}`;
    }
  };

  clearButton.addEventListener('click', () => {
    void act(async () => {
      const sure = await confirm({
        title: 'Alle Programme löschen?',
        text: 'Alle Programme auf dem Badge sind dann weg, und es zeigt wieder seine eigenen Animationen. Das kann man nicht rückgängig machen.',
        yes: 'Ja, alle löschen',
      });
      if (!sure) return;
      try {
        const count = await clearPrograms(connection.link);
        toast(
          `<span class="big">${icon('i-mingcute-delete-2-line')}</span><div>${count === 1 ? 'Ein Programm' : `${count} Programme`} vom Badge gelöscht.</div>`,
        );
      } catch (error) {
        failed('Löschen', error);
      }
    });
  });

  const showPrograms = (): void => {
    list.replaceChildren();
    clearButton.hidden = true;
    listState.textContent = 'Frage das Badge …';
    if (!listDialog.open) listDialog.showModal();
    void refresh();
  };

  return { askName, confirm, showPrograms };
}
