// Host-Testprogramm: führt ein Python-Programm mit dem Badge-Interpreter auf dem PC aus.
//
//   mpy_host <datei.py> <simulierte_ms> [tastendruck_alle_ms]
//   mpy_host --path
//
// Stoppt das Programm (KeyboardInterrupt), sobald die künstliche Uhr <simulierte_ms> erreicht,
// gibt alle "prog …"-Meldungen aus und endet mit 1, wenn ein "prog err" kam.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "badge_python.h"
#include "board_host.h"
#include "hal_host.h"

static uint8_t frame[BP_LED_COUNT];
static uint32_t stop_at, press_every, next_press;
static int stopped;

extern uint8_t bp_path[BP_LED_COUNT];

static void on_tick(uint32_t now)
{
  if (!stopped && now >= stop_at)
  {
    stopped = 1;
    bp_stop();
  }
  if (press_every && now >= next_press)
  {
    next_press += press_every;
    bp_press();
  }
}

int main(int argc, char **argv)
{
  static const bp_board_t board = {HOST_LED_X, HOST_LED_Y, HOST_LED_AREA, HOST_AREA_NAMES, HOST_AREA_COUNT, HOST_FONT, 32, 90};
  bp_init(&board, frame);

  if (argc == 2 && !strcmp(argv[1], "--path"))
  {
    for (int i = 0; i < BP_LED_COUNT; ++i) printf("%s%d", i ? "," : "[", bp_path[i]);
    printf("]\n");
    return 0;
  }
  if (argc < 3)
  {
    fprintf(stderr, "Aufruf: %s <datei.py> <simulierte_ms> [tastendruck_alle_ms] | --path\n", argv[0]);
    return 2;
  }

  FILE *f = fopen(argv[1], "rb");
  if (!f)
  {
    perror(argv[1]);
    return 2;
  }
  static char src[BP_MAX_SOURCE + 1];
  size_t len = fread(src, 1, BP_MAX_SOURCE + 1, f);
  fclose(f);
  if (len > BP_MAX_SOURCE)
  {
    fprintf(stderr, "Programm zu lang\n");
    return 2;
  }

  srand(1);
  stop_at = (uint32_t)atol(argv[2]);
  press_every = argc > 3 ? (uint32_t)atol(argv[3]) : 0;
  next_press = press_every;
  hal_host_tick = on_tick;
  bp_start(src, len);
  return bp_state() == BP_ERROR ? 1 : 0;
}
