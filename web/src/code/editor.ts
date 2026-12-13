import CodeMirror from 'codemirror';

import 'codemirror/lib/codemirror.css';
import 'codemirror/mode/python/python';
import 'codemirror/addon/edit/matchbrackets';
import 'codemirror/addon/edit/closebrackets';
import 'codemirror/addon/runmode/runmode';

const INDENT = 4;

/** Names of the `schwamm` and `time` modules, highlighted like built-ins. */
const API_NAMES: string[] = [
  'led',
  'get',
  'fill',
  'clear',
  'pos',
  'nearest',
  'area',
  'button',
  'text',
  'scroll',
  'textwidth',
  'sleep',
  'sleep_ms',
  'ticks_ms',
  'ticks_diff',
  'LEDS',
  'AREAS',
  'PATH',
];

const PYTHON_MODE: CodeMirror.ModeSpec<CodeMirror.ModeSpecOptions> = {
  name: 'python',
  version: 3,
  extra_builtins: API_NAMES,
};

function insertTab(editor: CodeMirror.Editor): void {
  if (editor.somethingSelected()) {
    editor.indentSelection('add');
    return;
  }
  editor.replaceSelection(' '.repeat(INDENT - (editor.getCursor().ch % INDENT)));
}

function deleteIndent(editor: CodeMirror.Editor): typeof CodeMirror.Pass | undefined {
  if (editor.somethingSelected()) return CodeMirror.Pass;
  const cursor = editor.getCursor();
  const before = editor.getLine(cursor.line).slice(0, cursor.ch);
  if (cursor.ch === 0 || !/^ +$/.test(before)) return CodeMirror.Pass;
  const removed = cursor.ch % INDENT || INDENT;
  editor.replaceRange('', { line: cursor.line, ch: cursor.ch - removed }, cursor);
  return undefined;
}

/**
 * Creates the code editor with Python highlighting and kid friendly indentation keys.
 * @param onRun Called for Ctrl+Enter and Cmd+Enter.
 */
export function createEditor(parent: HTMLElement, onRun: () => void): CodeMirror.Editor {
  return CodeMirror(parent, {
    mode: PYTHON_MODE,
    theme: 'schwamm',
    lineNumbers: true,
    indentUnit: INDENT,
    tabSize: INDENT,
    indentWithTabs: false,
    matchBrackets: true,
    autoCloseBrackets: true,
    viewportMargin: Infinity,
    extraKeys: {
      Tab: insertTab,
      'Shift-Tab': 'indentLess',
      Backspace: deleteIndent,
      'Ctrl-Enter': onRun,
      'Cmd-Enter': onRun,
    },
  });
}

/** Replaces the content of `element` with `code`, highlighted in the editor colors. */
export function highlight(element: HTMLElement, code: string): void {
  element.classList.add('cm-s-schwamm');
  element.textContent = '';
  CodeMirror.runMode(code, PYTHON_MODE, element);
}
