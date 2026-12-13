# Plan: Save Python programs from the learning page onto the badge

Implementation plan for an agent. Read it fully before starting. Every decision below is final
unless a step explicitly says "verify" and gives a fallback. Work through the phases in order;
each phase ends with a check that must pass before the next one starts.

## Goal

On the learning page (`web/code.html`, `/code`) a kid presses **"Aufs Badge"**. The Python code in
the editor is sent to the badge over USB (Web Serial) or Bluetooth, stored in the badge's flash
file system and run **on the badge itself** by a MicroPython interpreter that is part of the normal
firmware. The program keeps running without a computer, survives power cycles (autostart) and can
be left and re-entered with the button. The firmware is never overwritten by this; uploading a
program only writes a file.

Today the page runs Python in the browser (Skulpt) and streams every frame with `frame <hex>`.
That stays exactly as it is. The new feature is an additional path.

## Background you need (already verified)

- Board: Waveshare ESP32-C3-Zero (RISC-V, single core, 4 MB flash, ~320 KB usable RAM),
  Arduino core via PlatformIO (`platformio.ini` in repo root, `src_dir = firmware`, pioarduino
  platform 55.03.31, NimBLE-Arduino 2.x). The README also promises Arduino IDE builds.
- Partition table currently flashed (`web/public/flash/partitions.bin`, default 4 MB layout):

  | name | type | offset | size |
  | --- | --- | --- | --- |
  | nvs | data | 0x9000 | 20 KB |
  | otadata | data | 0xe000 | 8 KB |
  | app0 | app | 0x10000 | 1280 KB |
  | app1 | app | 0x150000 | 1280 KB |
  | spiffs | data/spiffs | 0x290000 | 1408 KB (unused today) |
  | coredump | data | 0x3f0000 | 64 KB |

  Do **not** change the partition table. The program file goes into `spiffs` using LittleFS.
- Current firmware: `firmware.bin` 683 KB (fits 1280 KB app slot), static RAM ≈ 27 KB
  (`.dram0.data` 9.8 KB + `.dram0.bss` 16.8 KB).
- `firmware/firmware.ino` structure: Charlieplex ISR reads `rowMask`; `loop()` (Arduino loop task,
  priority 1) polls Serial, `handleButton()`, `renderFrame()` (mode switch → `fb[110]`, then
  `renderWaves()`, then `show()`), `sendMirror()`, `saveSettingsIfDue()`, adverts, `delay(16)`.
  Commands go through `handleCommand(String line, CommandSource)`; replies via `reply()` (Serial +
  BLE notify). Serial line length is capped at 300 characters (`serialLine.length() < 300`).
- Mode enum: `NEURONS, PULSE, CORTEX, RADAR, TEXT, TEST, REMOTE, MODE_COUNT`. Modes `>= TEST`
  are not synced and are saved as `NEURONS`. Long press rotates `(mode + 1) % REMOTE`.
- Versions: `firmware/version.h` has `FIRMWARE_VERSION "1.1.0"` and `PROTOCOL_VERSION 2`.
  `firmware/CHANGELOG.yml` must have a top entry matching `FIRMWARE_VERSION` (web build and
  `tools/export_firmware.sh` enforce it).
- Web: Vite + TypeScript strict in `web/`. Relevant files:
  - `web/src/shared/badgeLink.ts`: `BadgeLink` with `send(command)`, `onLine` callback,
    `paused` (stops `pushFrame`), `connected`, `kind`.
  - `web/src/shared/firmwareVersion.ts`: `parseVersionReply()`, `compareVersions()`,
    protocol constants.
  - `web/src/code/connection.ts`: connect dialog, `handleLine` (`ok pulse` → button press).
  - `web/src/code/main.ts`: `start()`, `finishRun()`, `showError()`, `setRunUi()`, toolbar wiring.
  - `web/src/code/python.ts`: Skulpt runner, `explainError()` and helpers (German kid-friendly
    errors), `PATH` (greedy nearest-neighbour path, see `buildPath()`).
  - `web/src/code/schwammModule.ts`: the reference implementation of the `schwamm` module and the
    `time` extensions. **The firmware module must behave identically** (same arguments, defaults,
    clamping, error texts).
  - `web/src/code/selftest.ts`: `code#selftest` runs every lesson solution and its check.
  - `web/src/code/lessons.ts`: lessons; `IMPORTS = 'from schwamm import *\nfrom time import sleep\n'`.
  - `web/code.html`: toolbar in `#bench` (`#run`, `#stop`, `#reset`, `#runState`), connect dialog
    `#connDlg` with `#connOn` panel (`#release`, `#disconnect`).
  - Control page: `web/index.html` mode buttons `data-mode=…`, `web/src/control/main.ts`,
    `web/src/control/simulation.ts` (`BadgeMode`, `isBadgeMode`).
- Python features used by the lessons (must work on the badge): `def`, `for/while/if`, lists
  (`append`, `pop`, `index`, `count`, `sort`, slicing), `dict` (`values`, `items`, `keys`), `set()`,
  `sorted`, `zip`, `sum`, `min`, `max`, `abs`, `round`, `len`, `range`, `str`, `int`, `chr`, `ord`,
  `str.join/split/upper/lower`, f-strings, `print(..., end=...)`, `import random`
  (`randint`, `random`, `choice`), `import math` (`sqrt`, more in examples), `from time import
  sleep, sleep_ms, ticks_ms, ticks_diff`, `from schwamm import *`.

## Architecture decision

Embed **MicroPython** via its official embed port (`ports/embed` in the MicroPython repo, the
example lives in `examples/embedding`). It produces a self-contained folder of C sources
(`micropython_embed/`) that compiles into any program. No conversion to C++, no own interpreter,
no reflashing.

```
Browser (code.html)                    Badge firmware
 editor ──"Aufs Badge"──► prog begin/data/end ──► LittleFS /prog.py
                                                       │ (mode CODE, autostart)
                          ◄── prog out/err/done ◄── Python task (MicroPython, own GC heap)
                                                       │ writes progFb[110]
                                                  loop(): renderFrame CODE → fb = progFb + waves
```

## Repository layout after the change

```
lib/micropython_embed/            # NEW Arduino/PlatformIO library (vendored, generated + config)
  library.properties
  src/
    micropython_embed.h           # shim header so Arduino detects the library
    mpconfigport.h                # our MicroPython configuration (hand written)
    genhdr/ py/ shared/ port/ extmod/   # generated by tools/build_micropython.sh, do not edit
  UPSTREAM.md                     # MicroPython tag + commit, how to regenerate
tools/build_micropython.sh        # NEW: regenerates lib/micropython_embed/src from a MicroPython checkout
tools/micropython_embed.mk        # NEW: makefile fed to the embed port
tools/mpy_host/                   # NEW: host test harness (runs lesson solutions on the PC)
firmware/
  firmware.ino                    # changed: mode CODE, prog commands, LittleFS, button, render
  badge_python.h                  # NEW: C API between firmware.ino and the interpreter (extern "C")
  badge_python.c                  # NEW: task, run/stop, output queue, HAL, mp_hal_* functions
  badge_python_modules.c          # NEW: modules schwamm and time (C, MicroPython API)
  badge_python_hal.h              # NEW: tiny platform layer so the host harness can stub it
  led_map.h                       # regenerated: areas get names
  version.h                       # 1.2.0, protocol 3
  CHANGELOG.yml                   # entry 1.2.0
tools/gen_led_map.py              # changed: emit area names into led_map.h
web/src/shared/badgeLink.ts       # changed: waitForLine helper
web/src/shared/firmwareVersion.ts # changed: BADGE_PROGRAM_PROTOCOL = 3
web/src/code/badgeProgram.ts      # NEW: upload / download / run protocol client
web/src/code/connection.ts        # changed: version query, prog line routing
web/src/code/main.ts              # changed: "Aufs Badge" button, badge output/errors
web/src/code/python.ts            # changed: export explainError for badge errors, MicroPython message variants
web/src/code/selftest.ts          # changed: #selftest-badge mode
web/code.html                     # changed: buttons
web/src/control/*, web/index.html # changed: know mode "code"
README.md                         # changed: docs
```

Why `lib/` at the repo root: PlatformIO picks up `<project>/lib/*` automatically, and an Arduino
library adds `-I<lib>/src` to the include path, which the generated sources need
(`#include "py/mpconfig.h"`). A folder inside the sketch (`firmware/src/…`) would not get that
include path in the Arduino IDE. Arduino IDE users copy or symlink `lib/micropython_embed` into
their sketchbook `libraries/` folder (document in README).

---

## Phase 1: MicroPython library

1. Clone MicroPython **outside the repo** (e.g. `/tmp/micropython`), check out the newest stable
   release tag (`git tag --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -1`).
   Record tag and commit hash in `lib/micropython_embed/UPSTREAM.md`.
   Build `mpy-cross` is **not** needed.
2. Read `ports/embed/README.md`, `ports/embed/embed.mk` and `examples/embedding/` (Makefile,
   `micropython_embed.mk`, `mpconfigport.h`, `main.c`) of that tag. Follow their API
   (`mp_embed_init(heap, heap_size, stack_top)`, `mp_embed_exec_str(src)`, `mp_embed_deinit()`)
   unless a step below says otherwise.
3. Write `tools/micropython_embed.mk` modelled on the example:
   `MICROPYTHON_TOP`, `PACKAGE_DIR` pointing to a temp dir, `include $(MICROPYTHON_TOP)/ports/embed/embed.mk`.
   Our `mpconfigport.h` is passed via the include path the example uses.
4. Write `tools/build_micropython.sh <path-to-micropython-checkout>`:
   runs `make -f tools/micropython_embed.mk` with our config, then replaces
   `lib/micropython_embed/src/{genhdr,py,shared,port,extmod}` with the generated package
   (keep `mpconfigport.h`, `micropython_embed.h` untouched). `set -e`, German comments like the other
   scripts in `tools/`.
5. `lib/micropython_embed/src/mpconfigport.h` (hand written). Required settings:
   - `#define MICROPY_CONFIG_ROM_LEVEL (MICROPY_CONFIG_ROM_LEVEL_EXTRA_FEATURES)`
   - `#define MICROPY_ENABLE_GC (1)`, `MICROPY_ENABLE_COMPILER (1)`
   - `#define MICROPY_FLOAT_IMPL (MICROPY_FLOAT_IMPL_FLOAT)` (the C3 has no FPU; float is
     enough and smaller than double)
   - `#define MICROPY_LONGINT_IMPL (MICROPY_LONGINT_IMPL_MPZ)`
   - `#define MICROPY_ERROR_REPORTING (MICROPY_ERROR_REPORTING_DETAILED)` (names in messages,
     the web translation needs `name 'x'`)
   - `#define MICROPY_ENABLE_SOURCE_LINE (1)` (line numbers in tracebacks)
   - `#define MICROPY_PY_BUILTINS_STR_UNICODE (1)`, `MICROPY_PY_FSTRINGS (1)`,
     `MICROPY_PY_BUILTINS_SET (1)`, `MICROPY_PY_BUILTINS_STR_CENTER (1)`,
     `MICROPY_PY_BUILTINS_STR_PARTITION (1)`, `MICROPY_PY_MATH (1)`, `MICROPY_PY_RANDOM (1)`,
     `MICROPY_PY_RANDOM_EXTRA_FUNCS (1)`,
     `#define MICROPY_PY_RANDOM_SEED_INIT_FUNC (badge_python_random_seed())` (declare
     `uint32_t badge_python_random_seed(void);` in this header; implemented in `badge_python.c`
     with `esp_random()`)
   - `#define MICROPY_KBD_EXCEPTION (1)` and `MICROPY_ENABLE_SCHEDULER (1)` (stop = KeyboardInterrupt)
   - `#define MICROPY_STACK_CHECK (1)` (deep recursion → RuntimeError instead of crash)
   - VM hook so a `while True:` without `sleep` never starves other tasks:
     ```c
     void badge_python_vm_hook(void);
     #define MICROPY_VM_HOOK_COUNT (64)
     #define MICROPY_VM_HOOK_INIT static unsigned int vm_hook_divisor = MICROPY_VM_HOOK_COUNT;
     #define MICROPY_VM_HOOK_POLL if (--vm_hook_divisor == 0) { vm_hook_divisor = MICROPY_VM_HOOK_COUNT; badge_python_vm_hook(); }
     #define MICROPY_VM_HOOK_LOOP MICROPY_VM_HOOK_POLL
     #define MICROPY_VM_HOOK_RETURN MICROPY_VM_HOOK_POLL
     ```
   - Output: `void badge_python_stdout(const char *str, size_t len);` and
     `#define MP_PLAT_PRINT_STRN(str, len) badge_python_stdout(str, len)`;
     `#define MICROPY_PY_SYS_STDFILES (0)` so `print()` goes through `mp_plat_print`.
   - Off (need OS/HAL we don't provide): `MICROPY_PY_OS`, `MICROPY_PY_IO` file parts if they break,
     `MICROPY_PY_SELECT`, `MICROPY_PY_TIME` (we provide our own `time` module),
     `MICROPY_PY_THREAD`, `MICROPY_PY_MACHINE`, `MICROPY_PY_NETWORK`, `MICROPY_PY_BLUETOOTH`,
     `MICROPY_PY_SOCKET`, `MICROPY_PY_SSL`, `MICROPY_VFS`, `MICROPY_PY_ASYNCIO`,
     `MICROPY_HELPER_REPL`, `MICROPY_ROM_TEXT_COMPRESSION` (0 in the makefile).
   - Rule while iterating: if something from EXTRA_FEATURES fails to compile or link because it
     needs a port function we don't have, switch that feature off here, never patch generated files.
6. **Verify** the generated package contains `extmod/modrandom.c` and `py/modmath.c`. Fallback if
   `modrandom.c` is missing from the package: set `MICROPY_PY_RANDOM (0)` and implement module
   `random` yourself in `badge_python_modules.c` (`seed`, `getrandbits`, `randint`, `randrange`,
   `random`, `uniform`, `choice`) with `esp_random()`.
7. **Verify** how the generated `port/mphalport.c` writes stdout. If `print()` output does not end
   up in `badge_python_stdout` after Phase 2 (test with the host harness), add to
   `build_micropython.sh` a step that replaces the body of `mp_hal_stdout_tx_strn_cooked` in the
   generated `port/mphalport.c` with a call to `badge_python_stdout` (scripted `sed`, so
   regeneration stays reproducible).
8. `library.properties`: `name=micropython_embed`, `version=<micropython version>`,
   `architectures=esp32`, `sentence=MicroPython embed port for the Schwammhirn badge`.
   `src/micropython_embed.h`: `#pragma once` + `#include "port/micropython_embed.h"` (adjust to the
   generated path).
9. Licence: MicroPython is MIT; keep its `LICENSE` file in `lib/micropython_embed/`.

**Check:** `tools/build_micropython.sh /tmp/micropython` runs cleanly; files appear under
`lib/micropython_embed/src/`.

## Phase 2: Interpreter glue (C) and host harness

All glue is **C**, not C++: MicroPython headers are not C++-clean. `firmware.ino` talks to it only
through `badge_python.h` (wrapped in `extern "C"`). The glue must not include `led_map.h`
(it uses `constexpr`, C++ only); the firmware hands the board data over in a config struct.

### `firmware/badge_python_hal.h`

Platform functions, implemented for ESP32 in `badge_python.c` (`#ifdef ARDUINO`) and for the PC in
`tools/mpy_host/hal_host.c`:

```c
uint32_t bp_hal_millis(void);
void bp_hal_delay_ms(uint32_t ms);      // ESP32: vTaskDelay(pdMS_TO_TICKS(ms) ?: 1)
uint32_t bp_hal_random(void);           // ESP32: esp_random()
```

### `firmware/badge_python.h` (C API, `extern "C"` guards)

```c
#define BP_LED_COUNT 110
#define BP_MAX_SOURCE 16384              // max program size in bytes

typedef struct {
  const uint8_t *led_x, *led_y;          // 110 each, 0..255, LED order D1..D110
  const uint8_t *led_area;               // 110, index into area_names
  const char *const *area_names; int area_count;
  const uint8_t (*font)[5]; uint8_t font_first, font_last;  // FONT5X7 from font5x7.h
} bp_board_t;

typedef enum { BP_IDLE, BP_RUNNING, BP_DONE, BP_ERROR, BP_STOPPED } bp_state_t;

void bp_init(const bp_board_t *board, uint8_t *frame /* progFb[110] */);  // creates the task once
bool bp_start(const char *src, size_t len);  // copies src, stops a running program first
void bp_stop(void);                          // blocks ≤ 500 ms until the task is idle
bp_state_t bp_state(void);
void bp_press(void);                         // one button press for button()
bool bp_next_message(char *buf, size_t size); // drains output/status lines, called from loop()
uint32_t bp_heap_free(void);                 // free bytes in the MicroPython GC heap
```

### `firmware/badge_python.c`

- **Task:** created once in `bp_init` with `xTaskCreate(…, "python", 16384 /* bytes */, …,
  priority 1, …)` (same priority as the Arduino loop task, so FreeRTOS time-slices; NimBLE runs
  higher). It waits on a task notification for a run request.
- **Heap:** `static uint8_t bp_heap[48 * 1024];` passed to `mp_embed_init` at every run start,
  `mp_embed_deinit` after every run (clean state per run). Call `mp_stack_set_limit(16384 - 2048)`
  after init. `mp_embed_init` must be called from inside the task, with the address of a local
  variable as stack top.
- **Run:** inside `nlr_push`: register modules (see below), `mp_embed_exec_str(source)`. Instead
  of relying on `mp_embed_exec_str`'s own exception printing, compile and execute with the same
  calls it uses internally (`mp_lexer_new_from_str_len`, `mp_parse`, `mp_compile`, `mp_call_function_0`
  inside `nlr_push`) so we get the exception object. Source name `"main.py"`.
  Use input kind `MP_PARSE_FILE_INPUT`.
- **Exception reporting:** on an uncaught exception other than KeyboardInterrupt:
  get type name (`mp_obj_get_type_str`), message (`mp_obj_print_helper` of the args with
  `PRINT_STR` into a `vstr`), and the line: `mp_obj_exception_get_traceback(exc, &n, &values)`,
  values are triplets (file, line, block); take `values[1]` of the **first** triplet (innermost
  frame), 0 if `n == 0`. Queue message `prog err <line> <Type>: <message>` (message cut to 200
  chars, newlines replaced by spaces). State → `BP_ERROR`.
  KeyboardInterrupt → `prog stopped`, state `BP_STOPPED`. Normal end → `prog done`, `BP_DONE`.
- **Stop:** `bp_stop()` sets `stop_requested = true`, calls `mp_sched_keyboard_interrupt()`,
  then waits in 10 ms steps up to 500 ms for state != `BP_RUNNING`. `badge_python_vm_hook()` and
  every sleep slice re-raise the interrupt while `stop_requested` is still set (kids may wrap
  code in `try/except`).
- **VM hook (`badge_python_vm_hook`)**: if more than 20 ms passed since the last yield,
  `bp_hal_delay_ms(1)` (lets the idle task feed the watchdog), then `mp_handle_pending(true)`.
- **Output:** `badge_python_stdout()` collects bytes into a line buffer; on `\n` or 200 chars it
  pushes `prog out <line>` into a FreeRTOS queue (32 entries × 224 bytes). If the queue is full,
  wait up to 20 ms (in 1 ms delays), then drop and count; the next successful line is preceded by
  `prog out (… <n> Zeilen übersprungen)`. Empty lines are sent as `prog out ` (with the space) so
  the web can reproduce blank lines. Status messages (`prog err`, `prog done`, `prog stopped`) go
  into the same queue and are never dropped (block until space).
- `bp_next_message` is called by `loop()`; only `loop()` calls `reply()`. The Python task never
  touches Serial or BLE directly.
- Implement any other `mp_hal_*` / `nlr_jump_fail` functions the linker asks for here
  (`nlr_jump_fail` → `abort()`).

### `firmware/badge_python_modules.c`

Modules are created **at runtime** after each `mp_embed_init`, so they need no entries in
MicroPython's generated qstr tables:

```c
mp_obj_t m = mp_obj_new_module(qstr_from_str("schwamm"));   // registers in sys.modules
mp_store_attr(m, qstr_from_str("led"), MP_OBJ_FROM_PTR(&bp_led_obj));
```

Functions are `MP_DEFINE_CONST_FUN_OBJ_*` / `MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN` objects. The
`time` module is created the same way (name `time`). **Verify** with the host harness that
`from schwamm import *` and `from time import sleep` work; if `import` does not find runtime
modules in this MicroPython version, store them additionally via
`mp_map_lookup(&MP_STATE_VM(mp_loaded_modules_dict).map, …, MP_MAP_LOOKUP_ADD_IF_NOT_FOUND)`.

Behaviour must match `web/src/code/schwammModule.ts` exactly, including German error texts
(copy them verbatim; raise with `mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("…%d…"), …)`
or `mp_type_TypeError`):

| Name | Behaviour |
| --- | --- |
| `LEDS` | int 110 |
| `AREAS` | list of area names (strings) from `bp_board_t` |
| `PATH` | list of 110 ints. Compute once in `bp_init` with exactly the algorithm of `buildPath()` in `web/src/code/python.ts`: start = first LED with the smallest x (strict `<`); repeatedly go to the remaining LED with the smallest squared distance, ties → lowest LED index (the JS iterates a Set in ascending insertion order with strict `<`). |
| `led(nr, hell=255)` | sets `progFb[nr]`. `toLedNumber`: list/tuple → TypeError "Die LED-Nummer muss eine einzelne Zahl sein, keine Liste. Tipp: for nr in liste: led(nr)"; non-number → TypeError "Die LED-Nummer muss eine Zahl sein, du hast <typ> angegeben" (type names: str → "einen Text", NoneType → "nichts (None)", bool → "True/False", dict → "ein Wörterbuch", else the Python type name); float with fraction → ValueError "…ganze Zahl…"; out of range → ValueError "Die LED-Nummer muss zwischen 0 und 109 liegen, du hast <n> angegeben". Brightness: `round()` then clamp 0..255, default 255, same type errors with "Die Helligkeit". Note: in JS `checkNumber` accepts bool; MicroPython `mp_obj_is_int(True)` is also true, keep that. |
| `get(nr)` | `progFb[nr]` |
| `fill(hell=255)`, `clear()` | all LEDs |
| `pos(nr)` | tuple `(x, y)` |
| `nearest(x, y)` | LED with smallest squared distance, ties → lowest index |
| `area(name_or_index)` | int index or case-insensitive name → list of LED numbers; else ValueError "Das Areal <repr> gibt es nicht. Es gibt: <names, comma separated>" |
| `button()` | True if presses are pending, resets the counter (counter is `volatile uint32_t`, incremented by `bp_press()`) |
| `text(s, x=0, y=6, size=3, hell=255)` | port `drawText` + `sampleCanvas` from the TS file 1:1: canvas 48×40 on the task stack or static, glyph advance `6*size`, pixel = brightness (assignment, not max), sample radius 0 if size ≥ 3 else 1, every LED of `progFb` is overwritten. Text conversion like `toBadgeText`: `str()`, uppercase, Ä/Ö/Ü (and ä/ö/ü via uppercase) → A/O/U, any code point outside 0x20..0x5A → `?`. Size: round, clamp 1..5, default 3. |
| `textwidth(s, size=3)` | `len * 6 * size - size`, 0 for empty |
| `scroll(s, speed=1, y=6, size=3)` | `speed <= 0` → ValueError "Das Tempo muss größer als 0 sein, zum Beispiel scroll(\"HALLO\", 2)". Left from 48 down to `-width`, each step `text(…)` then sleep `30 / speed` ms using the interruptible sleep. |
| `time.sleep(s)`, `time.sleep_ms(ms)` | non-number → TypeError "sleep() braucht eine Zahl, zum Beispiel sleep(0.5)" (name adapted), negative → ValueError "sleep() kann nicht rückwärts warten, die Zahl muss 0 oder größer sein". Interruptible: loop of `bp_hal_delay_ms(min(rest, 10))` + `mp_handle_pending(true)`. |
| `time.ticks_ms()` | `bp_hal_millis() - run_start` |
| `time.ticks_diff(a, b)` | `a - b` |

The frame (`progFb`) is written by the Python task and read by `loop()`. Byte writes are atomic,
tearing between two frames is acceptable; no lock.

### Host harness `tools/mpy_host/`

Purpose: check MicroPython compatibility of all lesson code without hardware.

- `Makefile`: compiles `lib/micropython_embed/src/**/*.c`, `firmware/badge_python.c`,
  `firmware/badge_python_modules.c`, `hal_host.c`, `main_host.c` with the host `cc`
  (`-DBP_HOST`, `-I lib/micropython_embed/src -I firmware`). In `badge_python.c`, `#ifdef BP_HOST`
  replaces the FreeRTOS task with a direct call and the queue with `fputs` to stdout.
- `hal_host.c`: `bp_hal_millis` returns a **fake clock**; `bp_hal_delay_ms` advances the fake
  clock instantly (programs with long sleeps run in milliseconds). `bp_hal_random` → `rand()`.
- `main_host.c`: `mpy_host <file.py> <simulated_ms> [press_every_ms]`: runs the file, stops it
  (KeyboardInterrupt) when the fake clock passes `simulated_ms`, simulates button presses, prints
  all `prog …` messages, exits 1 if a `prog err` occurred, and prints `PATH` once with `--path`.
  Board data: write a tiny generator step into `tools/gen_led_map.py` that also emits
  `tools/mpy_host/board_host.h` (plain C arrays: x, y, area, names), or read them from
  `web/src/shared/ledMap.ts`; pick the generator, it already has the data.
- `tools/mpy_host/run_lessons.sh`: exports lesson code to `tools/mpy_host/out/*.py` and runs each
  with `mpy_host` (8000 ms, presses every 700 ms for lessons that use `button()`). Export:
  `web/scripts/exportLessonCode.ts` executed with **tsx** (add `tsx` as devDependency in
  `web/package.json`, script `"export-lessons": "tsx scripts/exportLessonCode.ts"`). It imports
  `LESSONS` and `fillPlayerName`-equivalent logic (replace `{{NAME}}` with `TEST`) and writes
  `example`, `solution`, `starter` of every lesson (skip undefined). If importing `lessons.ts` in
  Node fails because of browser globals, stub them at the top of the script
  (`globalThis.localStorage`, `window`) instead of changing `lessons.ts`.
- `tools/mpy_host/out/` goes into `.gitignore`.

**Check:** every lesson example and solution runs on the host without `prog err` (except code that
intentionally errors; there should be none). `PATH` printed by the host equals the browser's
(`console.log(JSON.stringify(PATH))` in the browser, compare). For every failure decide:
enable a MicroPython feature in `mpconfigport.h` (preferred), or, only if impossible, rewrite the
lesson code so it works in both Skulpt and MicroPython (keep the lesson's teaching intent; re-run
`code#selftest` afterwards).

## Phase 3: Firmware integration (`firmware/firmware.ino`)

1. **Area names:** change `tools/gen_led_map.py` so `led_map.h` gets
   `struct Area { uint8_t x, y; const char* name; };` with the names (same as in `ledMap.ts`).
   Run `python3 tools/gen_led_map.py` from the repo root; check the diff of `led_map.h` only adds
   names and `ledMap.ts` is unchanged (apart from intended additions).
2. **Mode:** append `CODE` after `REMOTE`: `enum Mode { NEURONS, PULSE, CORTEX, RADAR, TEXT, TEST,
   REMOTE, CODE, MODE_COUNT }`, `MODE_NAMES` gets `"code"`. Order matters: values `< TEST` are
   synced between badges; `CODE` must stay `>= TEST` (not synced). Update the header comment and the
   `mode <0-7|…|code>` description.
3. **Program buffer and storage:** `uint8_t progFb[LED_COUNT];`. `#include <LittleFS.h>`;
   in `setup()` before `loadSettings()`: `LittleFS.begin(true /* format on fail */, "/littlefs", 4, "spiffs")`.
   If it fails, reply/log `err fs` once; prog commands then answer `err prog fs`.
   Files: `/prog.py` (current program), `/prog.tmp` (upload in progress).
4. **Init:** after `setupBle()` call `bp_init(&board, progFb)` with `board` filled from `LEDS`,
   `AREAS`, `FONT5X7` (copy x/y/area into static arrays once).
5. **Starting/stopping:** helper `startProgram()`: read `/prog.py` into a heap buffer, `bp_start`,
   free buffer, `memset(progFb, 0, …)` before start, `st.mode = CODE`. `setMode()` and every other
   place that leaves `CODE` (`frame` → REMOTE, `text`, `tsize`, `ty`, button long press, sync can't
   because CODE is not synced) calls `bp_stop()` first. Put this in one place: a function
   `leaveCodeIfNeeded(Mode next)` called by `setMode` and the commands that set `st.mode` directly.
6. **Render:** `case CODE: memcpy(fb, progFb, LED_COUNT); break;` then waves as usual (waves on
   short press are wanted, they never touch `progFb`).
7. **Button:** short press additionally calls `bp_press()` when `st.mode == CODE`. Long press
   rotation: `NEURONS → PULSE → CORTEX → RADAR → TEXT → TEST → CODE (only if /prog.py exists) →
   NEURONS`. Leaving CODE stops the program; entering CODE starts `/prog.py` from the beginning.
8. **Persistence:** `saveSettingsIfDue` saves `CODE` as `CODE` (other modes `>= TEST` still as
   `NEURONS`). `loadSettings` keeps `CODE` if `/prog.py` exists. At the end of `setup()`, if mode
   is `CODE`, start the program — **unless** `esp_reset_reason()` is `ESP_RST_PANIC`,
   `ESP_RST_INT_WDT`, `ESP_RST_TASK_WDT` or `ESP_RST_WDT`: then switch to `NEURONS`, remember
   `progCrashed = true` (reported by `prog info`), blink the status LED red 3× (`rgbLedWrite(STATUS_LED, 16, 0, 0)`, 150 ms on/off).
9. **Messages:** in `loop()`, after Serial handling: `while (bp_next_message(buf, sizeof buf)) reply(buf);`
   (limit to 8 messages per loop iteration). On `prog err` also blink the status LED red once.
10. **Serial line limit:** raise the 300 char limit to 320 (a `prog data` line is ≤ 280 chars).
11. **Commands** (`handleCommand`, all replies start with `ok prog …` or `err prog …`):

    | Command | Behaviour | Reply |
    | --- | --- | --- |
    | `prog begin <bytes>` | `bytes` 1..16384 else `err prog size`. Stops a running program, opens `/prog.tmp` for writing (truncate), remembers expected size, `uploadOffset = 0`. | `ok prog begin <bytes>` |
    | `prog data <offset> <hex>` | `offset` must equal `uploadOffset` else `err prog offset <uploadOffset>`; hex even length, ≤ 256 chars (128 bytes), valid (reuse `hexVal`) else `err prog hex`; must not exceed expected size else `err prog size`. Append, advance. | `ok prog data <uploadOffset>` |
    | `prog end <crc32 as 8 hex>` | close file; size must match (`err prog size`), CRC-32 (IEEE, poly 0xEDB88320, init/xorout 0xFFFFFFFF; implement in `firmware.ino`) must match (`err prog crc`, delete tmp). Then remove `/prog.py`, rename tmp → `/prog.py`, `progCrashed = false`, `setMode(CODE)` + `startProgram()`, `markDirty()` (persists mode). | `ok prog saved <bytes> <crc>` |
    | `prog run` | start `/prog.py` (mode CODE) | `ok prog run` or `err prog none` |
    | `prog stop` | `bp_stop()`, mode stays CODE, last frame stays | `ok prog stop` |
    | `prog press` | `bp_press()` (on-screen button of the web page, selftest) | no reply (would flood) |
    | `prog get` | stream `/prog.py`: lines `prog src <offset> <hex of ≤ 100 bytes>`, then `prog src end <bytes> <crc>`. Use `reply()`; between lines `delay(5)` so BLE notifies are not dropped. | as described, `err prog none` if no file |
    | `prog del` | stop, delete `/prog.py`; if mode CODE → `setMode(NEURONS)` | `ok prog del` |
    | `prog info` | | `prog info size=<n|0> crc=<x|-> state=<none|idle|running|done|error|stopped|crashed> heap=<bp_heap_free()> sys=<ESP.getFreeHeap()>` |

    An upload is aborted (tmp deleted) if no `prog data`/`prog end` arrives for 5 s (check in
    `loop()`), or if a new `prog begin` arrives.
    Uploads and `prog get` work over Serial and BLE alike; replies go out on both as today.
12. `status` additionally reports `prog=<state>`. `version` unchanged in format.
13. **Versions:** `FIRMWARE_VERSION "1.2.0"`, `PROTOCOL_VERSION 3` with comment line
    `//   3  "prog"-Kommandos (Python-Programme auf dem Badge), Modus "code"`.
    `firmware/CHANGELOG.yml` top entry `'1.2.0'`, date of the day you finish, group `neu`,
    highlight: `'**Programme aufs Badge:** Auf der Programmieren-Seite schickt „Aufs Badge“ dein Python-Programm auf das Badge. Es läuft dann auch ohne Computer weiter.'`
    plus item `Lang drücken führt jetzt auch zu deinem eigenen Programm (Modus „Eigenes Programm“).`
    Follow the rules in the file header.

**Check:** `pio run` builds. Report flash usage (must stay below 1280 KB, expected ~1.0 MB) and
RAM (`riscv32-esp-elf-size -A .pio/build/esp32c3zero/firmware.elf`). If a badge is attached:
`pio run -t upload`, then over `pio device monitor`: `prog info`, upload a 3-line program by hand
(hex), `prog run`, `prog stop`, long press, power cycle (autostart). Free system heap after start
(`prog info sys=`) must be ≥ 40 KB; if not, reduce the GC heap to 40 KB and note it.

## Phase 4: Web

### `web/src/shared/firmwareVersion.ts`
`export const BADGE_PROGRAM_PROTOCOL = 3;` with doc comment.

### `web/src/shared/badgeLink.ts`
Add a line waiter used by the upload, without changing existing behaviour:

```ts
/** Resolves with the first reply line matching `test`, rejects after `timeoutMs`. */
waitForLine(test: (line: string) => boolean, timeoutMs = 3000): Promise<string>
```
Implementation: a `Set` of pending waiters checked in `appendText` before `onLine` is called
(the line is still passed to `onLine`). Reject all waiters in `handleClosed` with
`new Error('Verbindung getrennt')`.

### `web/src/code/badgeProgram.ts` (new)
- `crc32(bytes: Uint8Array): number` (same parameters as firmware).
- `uploadProgram(link, code, onProgress: (fraction) => void): Promise<void>`:
  UTF-8 encode, reject if > 16384 bytes with German message
  „Das Programm ist zu lang fürs Badge (höchstens 16 KB).“; `prog begin <n>` → wait `ok prog begin`;
  for each 128-byte chunk send `prog data <offset> <hex>` and wait for `ok prog data <next>` (one
  chunk in flight; on `err prog offset <n>` resend from `n`, max 3 retries per chunk; on any other
  `err prog` reject); `prog end <crc>` → wait `ok prog saved`. Use `toHex` from `shared/dom.ts`.
  Timeout per reply 3 s.
- `downloadProgram(link): Promise<string | null>`: `prog get`, collect `prog src` lines until
  `prog src end`, verify CRC, decode UTF-8; `err prog none` → null.
- `parseProgramLine(line): ProgramEvent | null` for `prog out <text>`, `prog err <line> <Type>: <msg>`,
  `prog done`, `prog stopped` (typed union).

### `web/src/code/python.ts`
- Export a function `explainBadgeError(type: string, message: string, code: string, line: number): PythonError`
  that reuses `explainError` (no duplicated logic).
- Extend the translations with MicroPython wordings (keep the Skulpt ones):
  - TypeError: `unsupported types for` with `'str'`, `can't convert … to str implicitly` → the
    "Text und Zahlen…" text; `isn't callable` like `not callable`; `isn't iterable` like
    `not iterable`; `function takes … positional arguments` already matches `takes`.
  - NameError: MicroPython says `name 'x' isn't defined`; the regex `name '(\w+)'` already works.
  - ZeroDivisionError message `divide by zero`: already handled by type.
  - ImportError `no module named 'x'`: regex `named (\S+)` works; strip quotes in the output.

### `web/src/code/connection.ts`
- On connect send `version`; parse replies with `parseVersionReply`; store
  `badgeProtocol: number | null` (legacy → 1). Expose it on `BadgeConnection` as a getter and add
  `onProgramLine?: (event: ProgramEvent) => void` to `ConnectionOptions`; route `prog …` lines there.
- In `#connOn` add a button `#loadFromBadge` „Programm vom Badge holen“
  (icon `i-mingcute-download-2-line`), enabled only with protocol ≥ 3.

### `web/code.html` and `web/src/code/main.ts`
- Toolbar after `#reset`: `<button id="toBadge" title="Programm aufs Badge speichern, es läuft dann ohne Computer weiter">`
  with icon `i-mingcute-upload-2-line` and label „Aufs Badge“. **Verify** both icon names exist in
  `web/node_modules/@iconify-json/mingcute/icons.json`; pick the closest existing one otherwise.
  Icons must be written as full class names (UnoCSS).
- Click behaviour:
  1. Not connected → open `#connDlg` (like `sendNameToBadge`).
  2. Protocol < 3 → toast: „Dein Badge kann das noch nicht. Spiel auf der Steuerungsseite neue
     Firmware auf (Firmware flashen), dann klappt’s.“ with a link to `/`.
  3. Otherwise: `python.stop()`, `link.paused = true`, button disabled, `#runState` shows
     „Speichere aufs Badge… 40 %“, `uploadProgram`. Success → toast
     „<b>Gespeichert!</b><br>Dein Programm läuft jetzt auf dem Badge, auch ohne Computer.
     Lange drücken wechselt zu den anderen Modi.“, console line (sys) „Läuft jetzt auf dem Badge“.
     Failure → toast with the error text, `link.paused = false`.
  - New state `badgeRunning = true` until `prog done/stopped/err`, a browser run starts, or the
    connection closes. While true, the on-screen button (`#btnTaster`, Space key) sends
    `prog press` instead of `python.press()`; `#stop` sends `prog stop`.
- `onProgramLine` handling: `out` → `output.append(text + '\n')` (prefix the first line after
  upload with a sys line „Ausgabe vom Badge:“); `err` → `showError(explainBadgeError(…), false)`
  plus sys line „Fehler auf dem Badge“ (marks the editor line only if the editor content is still
  the uploaded code); `done` → „Programm auf dem Badge fertig“; `stopped` → „gestoppt“.
- Starting a browser run (`start()`) sets `badgeRunning = false`; its `frame` commands switch the
  badge to REMOTE, which stops the badge program (firmware step 5). That is the intended
  behaviour: Start = browser, „Aufs Badge“ = badge.
- `#loadFromBadge`: `downloadProgram`; null → toast „Auf dem Badge ist noch kein Programm.“;
  else `confirm('Den Editor durch das Programm vom Badge ersetzen?')` then `editor.setValue(code)`
  (existing per-lesson saving takes over).
- Game: add an achievement only if trivial with the existing `award()` system (id `badge`,
  „Für immer“, „Ein Programm aufs Badge gespeichert“); skip if it needs structural changes.

### `web/src/code/selftest.ts`: `code#selftest-badge`
Same list as `#selftest`, but each probe runs on the connected badge:
`uploadProgram`, send `mirror on`, collect `F<hex>` lines into `history`/`frame` (decode hex),
collect `prog out` text into `prints`, send `prog press` every 700 ms for probes with
`presses: true`, evaluate `check` every 250 ms, stop after `durationMs` with `prog stop`, then
`mirror off`. Pass = no `prog err` and (if a check exists) the check passed. Show a connect button
on the selftest card if not connected. Report per lesson: ok / check failed / error text.
Mirror frames include wave overlays only on physical presses, `prog press` does not trigger waves.

### Control page (`web/index.html`, `web/src/control/`)
- `simulation.ts`: add `'code'` to `BadgeMode`/`isBadgeMode`; simulation renders a dark frame for it
  (the live mirror image shows the real content when connected).
- `index.html`: mode button `<button data-mode="code" hidden>Eigenes Programm</button>` after
  „Löt-Test“; `main.ts` shows it only when the badge reported protocol ≥ 3 (the page already
  queries `version`). Mode hint text: „Dein Programm von der Programmieren-Seite läuft auf dem Badge.“
  `mode code` without a stored program: the firmware replies `err mode no program` (add this
  check to the `mode` command); the control page shows it as a toast
  „Auf dem Badge ist noch kein Programm. Speichere eins auf der Programmieren-Seite.“

**Check:** `cd web && npm run build && npm run lint && npm run format:check` pass. `code#selftest`
still all green in the browser (nothing in the Skulpt path may change behaviour).

## Phase 5: Docs

`README.md`:
- „Modi“ table: row „Eigenes Programm | `mode code` | läuft das Python-Programm, das von der
  Programmieren-Seite gespeichert wurde. Startet nach dem Einschalten automatisch, wenn es zuletzt lief.“
- „Kommandos“ table: `prog …` commands (short form of the table in Phase 3), `mode <0-7>`.
- „Programmieren lernen“: paragraph about „Aufs Badge“, that programs run on MicroPython on the
  badge, differences (no `frame` streaming needed, output comes back when connected), that
  flashing firmware with „erase“ deletes the stored program, `code#selftest-badge`.
- „Zum Mitentwickeln“: Arduino IDE users copy/symlink `lib/micropython_embed` into their
  `libraries/` folder; regenerating MicroPython with `tools/build_micropython.sh`; host harness
  `tools/mpy_host/run_lessons.sh`.
- Mark `docs/plan-programmieren-lernen.md` statement „Keine Firmware-Änderung“ as superseded by a
  one-line note pointing to this feature (do not rewrite that doc).

## Verification checklist (report results for each)

1. `tools/build_micropython.sh` reproducible (running it twice gives no git diff).
2. Host harness: all lesson examples and solutions run without error; `PATH` identical to browser.
3. `pio run` OK; flash and RAM numbers reported.
4. Web build, lint, format, `code#selftest` green.
5. With a badge (if none is attached, say so explicitly and list these as open for the user):
   - USB: „Aufs Badge“ with lesson solutions 1, 9 (random), 11 (button), 13 (math), 16 (scroll/text),
     19 (netz, biggest program); output and errors appear in the console; error line marked.
   - `while True:` without `sleep` (e.g. `while True: led(1)`): badge stays responsive to `status`,
     BLE stays connected, stop works, no watchdog reset.
   - Deep recursion (`def f(): f()` then `f()`): `prog err … RuntimeError`, no crash.
   - Big list (`a = [0] * 100000`): `MemoryError` reported, no crash.
   - Power cycle → program autostarts; long press cycles through modes incl. CODE; button() works.
   - Bluetooth (Chrome desktop or Android): upload, `prog get` round trip of the largest lesson.
   - Browser Start after upload: badge switches to remote and shows the browser frames.
   - `code#selftest-badge` all green.
   - Control page shows „Eigenes Programm“ and the mirror image while CODE runs.
6. Badge with **old** firmware 1.1.0: „Aufs Badge“ shows the update toast, nothing else breaks.

## Out of scope / rules

- No partition table change, no OTA, no multiple program slots (one `/prog.py`).
- Do not change the Skulpt runtime behaviour or the lessons' checks (except a lesson code tweak
  forced by a MicroPython incompatibility, see Phase 2 check).
- Do not run `tools/export_firmware.sh` and do not commit, stage or push; the user does that.
- Keep the code style of each area: German comments in firmware and tools, English JSDoc in web
  TypeScript, existing naming. User-facing texts are German and kid-friendly (Du-Form, short).
