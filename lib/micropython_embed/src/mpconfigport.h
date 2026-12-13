// MicroPython-Konfiguration für das Schwammhirn-Badge (von Hand gepflegt, nicht generiert).
// Wird sowohl beim Erzeugen des Pakets (tools/build_micropython.sh) als auch beim Bauen der
// Firmware und des Host-Testprogramms (tools/mpy_host) benutzt.
#pragma once

#include <stdint.h>
#include <stddef.h>

// newlib auf dem ESP32 kennt SSIZE_MAX nicht; size_t ist so breit wie ein Zeiger
#define MP_SSIZE_MAX                            (INTPTR_MAX)

// Gemeinsame Einstellungen des Embed-Ports
#include <port/mpconfigport_common.h>

// Keine assert()-Prüfungen: spart Flash und vermeidet ein doppeltes __assert_func
// (ESP-IDF bringt eins mit, embed_util.c definiert sonst ein eigenes).
#ifndef NDEBUG
#define NDEBUG
#endif

// Grundausstattung: viele Komfortfunktionen der Sprache an
#define MICROPY_CONFIG_ROM_LEVEL                (MICROPY_CONFIG_ROM_LEVEL_EXTRA_FEATURES)

#define MICROPY_ENABLE_COMPILER                 (1)
#define MICROPY_ENABLE_GC                       (1)
#define MICROPY_PY_GC                           (1)

// Der C3 hat keine FPU, float reicht und ist kleiner als double
#define MICROPY_FLOAT_IMPL                      (MICROPY_FLOAT_IMPL_FLOAT)
#define MICROPY_LONGINT_IMPL                    (MICROPY_LONGINT_IMPL_MPZ)

// Fehlermeldungen mit Namen und Zeilennummern, die Web-Seite übersetzt sie für Kinder
#define MICROPY_ERROR_REPORTING                 (MICROPY_ERROR_REPORTING_DETAILED)
#define MICROPY_ENABLE_SOURCE_LINE              (1)

// Sprachfunktionen, die die Lektionen brauchen
#define MICROPY_PY_BUILTINS_STR_UNICODE         (1)
#define MICROPY_PY_FSTRINGS                     (1)
#define MICROPY_PY_BUILTINS_SET                 (1)
#define MICROPY_PY_BUILTINS_STR_CENTER          (1)
#define MICROPY_PY_BUILTINS_STR_PARTITION       (1)
#define MICROPY_PY_MATH                         (1)
#define MICROPY_PY_RANDOM                       (0) // extmod/modrandom.c fehlt im Embed-Paket, eigenes Modul in badge_python_modules.c
#define MICROPY_PY_RANDOM_EXTRA_FUNCS           (1)
uint32_t badge_python_random_seed(void);
#define MICROPY_PY_RANDOM_SEED_INIT_FUNC        (badge_python_random_seed())

// Stopp-Knopf = KeyboardInterrupt, ausgelöst aus einem anderen Task
#define MICROPY_KBD_EXCEPTION                   (1)
#define MICROPY_ENABLE_SCHEDULER                (1)

// Tiefe Rekursion gibt RuntimeError statt Absturz
#define MICROPY_STACK_CHECK                     (1)

// VM-Haken: auch "while True:" ohne sleep gibt regelmäßig Rechenzeit ab
void badge_python_vm_hook(void);
#define MICROPY_VM_HOOK_COUNT                   (64)
#define MICROPY_VM_HOOK_INIT static unsigned int vm_hook_divisor = MICROPY_VM_HOOK_COUNT;
#define MICROPY_VM_HOOK_POLL if (--vm_hook_divisor == 0) { vm_hook_divisor = MICROPY_VM_HOOK_COUNT; badge_python_vm_hook(); }
#define MICROPY_VM_HOOK_LOOP MICROPY_VM_HOOK_POLL
#define MICROPY_VM_HOOK_RETURN MICROPY_VM_HOOK_POLL

// Ausgabe von print() landet in badge_python.c
void badge_python_stdout(const char *str, size_t len);
#define MP_PLAT_PRINT_STRN(str, len) badge_python_stdout(str, len)
#define MICROPY_PY_SYS_STDFILES                 (0)

// Aus: braucht Betriebssystem oder Hardware-Schicht, die wir nicht anbieten
#define MICROPY_PY_OS                           (0)
#define MICROPY_PY_SELECT                       (0)
#define MICROPY_PY_TIME                         (0) // eigenes time-Modul
#define MICROPY_PY_THREAD                       (0)
#define MICROPY_PY_MACHINE                      (0)
#define MICROPY_PY_NETWORK                      (0)
#define MICROPY_PY_BLUETOOTH                    (0)
#define MICROPY_PY_SOCKET                       (0)
#define MICROPY_PY_SSL                          (0)
#define MICROPY_VFS                             (0)
#define MICROPY_PY_ASYNCIO                      (0)
#define MICROPY_HELPER_REPL                     (0)
#define MICROPY_PY_BUILTINS_INPUT               (0) // braucht readline, es gibt keine Tastatur
#define MICROPY_PY_IO                           (0) // open() bräuchte ein Dateisystem
#define MICROPY_PY_UCTYPES                      (0)
#define MICROPY_PY_BUILTINS_EXECFILE            (0)
#define MICROPY_ENABLE_EXTERNAL_IMPORT          (0) // nur eingebaute Module (schwamm, time, random, math)

// Für sys.implementation
#define MICROPY_HW_BOARD_NAME                   "Schwammhirn-Badge"
#define MICROPY_HW_MCU_NAME                     "ESP32-C3"

// Für micropython.kbd_intr(), auf dem Badge ohne Wirkung (implementiert in badge_python.c)
void mp_hal_set_interrupt_char(int c);
