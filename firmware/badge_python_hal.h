// Kleine Plattform-Schicht für den Python-Interpreter. Auf dem Badge in badge_python.c
// implementiert, auf dem PC (Testprogramm tools/mpy_host) in tools/mpy_host/hal_host.c.
// Reines C, wird nur von badge_python.c und badge_python_modules.c eingebunden.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "badge_python.h"

#ifdef __cplusplus
extern "C" {
#endif

uint32_t bp_hal_millis(void);
void bp_hal_delay_ms(uint32_t ms); // Badge: vTaskDelay, mindestens ein Tick
uint32_t bp_hal_random(void);      // Badge: esp_random()

// ---------------------------------------------------------------------------
// Intern zwischen badge_python.c und badge_python_modules.c
// ---------------------------------------------------------------------------
extern const bp_board_t *bp_board;
extern uint8_t *bp_frame;          // progFb[110] der Firmware
extern uint8_t bp_path[BP_LED_COUNT];
extern volatile uint32_t bp_presses; // noch nicht von button() abgeholte Tastendrücke
extern uint32_t bp_run_start;      // bp_hal_millis() beim Start des Programms

// Legt die Module schwamm, time und random an. Nach jedem mp_embed_init aufrufen.
void bp_register_modules(void);

// Wartet unterbrechbar (Stopp-Knopf) bis bp_hal_millis() >= deadline_ms (Kommazahl erlaubt).
void bp_sleep_until(double deadline_ms);

#ifdef __cplusplus
}
#endif
