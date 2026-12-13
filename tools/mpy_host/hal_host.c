// Plattform-Schicht für das Host-Testprogramm: eine künstliche Uhr statt echter Zeit.
// sleep() springt sofort vor, so laufen Programme mit langen Pausen in Millisekunden durch.
#include <stdlib.h>

#include "badge_python_hal.h"
#include "hal_host.h"

static uint64_t clock_us;
void (*hal_host_tick)(uint32_t now_ms);

static uint32_t now_ms(void) { return (uint32_t)(clock_us / 1000); }

static void tick(void)
{
  if (hal_host_tick) hal_host_tick(now_ms());
}

// Jeder Blick auf die Uhr kostet 1 ms Rechenzeit, damit auch Schleifen ohne sleep() voranschreiten
uint32_t bp_hal_millis(void)
{
  clock_us += 1000;
  tick();
  return now_ms();
}

void bp_hal_delay_ms(uint32_t ms)
{
  clock_us += (uint64_t)ms * 1000;
  tick();
}

uint32_t bp_hal_random(void) { return ((uint32_t)rand() << 16) ^ (uint32_t)rand(); }
