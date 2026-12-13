// Haken des Host-Testprogramms in die künstliche Uhr (hal_host.c)
#pragma once
#include <stdint.h>

// Wird bei jedem Fortschritt der Uhr aufgerufen (Stopp nach Zeit, simulierte Tastendrücke)
extern void (*hal_host_tick)(uint32_t now_ms);
