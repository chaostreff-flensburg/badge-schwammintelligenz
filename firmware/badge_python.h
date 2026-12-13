// Schnittstelle zwischen firmware.ino und dem Python-Interpreter (MicroPython, siehe
// lib/micropython_embed). Reines C, damit die MicroPython-Header nie in C++ landen.
//
// Das Programm läuft in einem eigenen FreeRTOS-Task mit eigenem GC-Heap. Es schreibt nur in den
// Framebuffer progFb und in eine Nachrichten-Warteschlange; Serial und BLE fasst es nie an.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define BP_LED_COUNT 110
#define BP_MAX_SOURCE 16384 // größtes Programm in Bytes

// Platinendaten, die firmware.ino aus led_map.h und font5x7.h übergibt (led_map.h ist C++)
typedef struct {
  const uint8_t *led_x, *led_y;  // je 110, 0..255, Reihenfolge D1..D110
  const uint8_t *led_area;       // 110, Index in area_names
  const char *const *area_names;
  int area_count;
  const uint8_t (*font)[5];      // FONT5X7
  uint8_t font_first, font_last;
} bp_board_t;

typedef enum { BP_IDLE, BP_RUNNING, BP_DONE, BP_ERROR, BP_STOPPED } bp_state_t;

void bp_init(const bp_board_t *board, uint8_t *frame); // legt den Task einmal an
bool bp_start(const char *src, size_t len);            // kopiert src, stoppt vorher ein laufendes Programm
void bp_stop(void);                                    // wartet höchstens 500 ms, bis der Task frei ist
bp_state_t bp_state(void);
void bp_press(void);                                   // ein Tastendruck für button()
bool bp_next_message(char *buf, size_t size);          // holt "prog …"-Zeilen ab, aus loop() aufrufen
uint32_t bp_heap_free(void);                           // freie Bytes im GC-Heap von MicroPython

#ifdef __cplusplus
}
#endif
