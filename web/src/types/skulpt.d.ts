import type { SchwammHost } from '../code/python';

declare global {
  /** Any value of the Skulpt Python runtime. */
  interface PyObject {
    readonly tp$name?: string;
  }

  /** Python string. */
  interface PyString extends PyObject {
    readonly v: string;
  }

  /** Python exception as thrown by Skulpt. */
  interface PyException extends PyObject {
    readonly tp$name: string;
    readonly traceback?: readonly { readonly lineno?: number }[];
    toString(): string;
  }

  /** Suspension handed back to Skulpt while a promise is pending. */
  interface PySuspension {
    readonly $isSuspension: true;
  }

  /** Python built-in types and helpers used by this project. */
  interface SkulptBuiltins {
    readonly func: new (implementation: (...args: unknown[]) => unknown) => PyObject;
    readonly list: new (items: readonly PyObject[]) => PyObject;
    readonly tuple: new (items: readonly PyObject[]) => PyObject;
    readonly int_: new (value: number) => PyObject;
    readonly str: new (value: unknown) => PyString;
    readonly TypeError: new (message: string) => PyException;
    readonly ValueError: new (message: string) => PyException;
    readonly ImportError: new (message: string) => PyException;
    readonly bool: { readonly true$: PyObject; readonly false$: PyObject };
    readonly none: { readonly none$: PyObject };
    checkNumber(value: unknown): boolean;
    checkString(value: unknown): boolean;
    asnum$(value: unknown): number | string;
    pyCheckArgsLen(name: string, count: number, minimum: number, maximum: number): void;
  }

  /** Options of `Sk.configure`. */
  interface SkulptConfiguration {
    readonly output: (text: string) => void;
    readonly read: (fileName: string) => string;
    readonly __future__: unknown;
    readonly yieldLimit: number;
    readonly killableWhile: boolean;
    readonly killableFor: boolean;
  }

  /** The global `Sk` object of the Skulpt runtime. */
  interface SkulptGlobal {
    readonly builtin: SkulptBuiltins;
    readonly abstr: { typeName(value: unknown): string };
    readonly ffi: { remapToJs(value: unknown): unknown };
    readonly misceval: {
      objectRepr(value: unknown): string;
      promiseToSuspension(promise: Promise<unknown>): PySuspension;
      asyncToPromise<T>(body: () => T, handlers: Readonly<Record<string, () => void>>): Promise<T>;
    };
    readonly python3: unknown;
    builtinFiles?: { files: Record<string, string> };
    schwammHost?: SchwammHost;
    configure(options: SkulptConfiguration): void;
    importMainWithBody(name: string, dumpJs: boolean, body: string, canSuspend: boolean): unknown;
  }

  const Sk: SkulptGlobal;
}
