// Python-Interpreter (MicroPython) für Programme von der Programmieren-Seite.
//
// Auf dem Badge: ein eigener FreeRTOS-Task wartet auf ein Programm, legt für jeden Lauf den
// GC-Heap neu an und räumt danach wieder ab. Ausgaben und Statusmeldungen gehen als fertige
// "prog …"-Zeilen in eine Warteschlange, die loop() in firmware.ino leert.
// Mit -DBP_HOST (tools/mpy_host) läuft alles direkt im Aufrufer, Meldungen gehen nach stdout.
#include "micropython_embed.h" // zuerst: damit erkennen Arduino IDE und PlatformIO die Bibliothek

#include <string.h>
#include <stdio.h>
#include <stdlib.h>

#include "py/compile.h"
#include "py/gc.h"
#include "py/mpstate.h"
#include "py/runtime.h"
#include "py/stackctrl.h"

#include "badge_python.h"
#include "badge_python_hal.h"

#ifndef BP_HOST
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <esp_random.h>
#endif

#define BP_TASK_STACK 16384          // Bytes
// GC-Heap von MicroPython. Auf dem 64-Bit-PC (tools/mpy_host) ist jedes Objekt doppelt so groß
// wie auf dem 32-Bit-Badge, dort wächst der Heap mit, damit der Test dem Badge entspricht.
#define BP_HEAP_SIZE (48 * 1024 * (sizeof(void *) / 4))
#define BP_LINE_MAX 200              // längste Ausgabezeile, danach wird umgebrochen
#define BP_MSG_SIZE 224              // Größe eines Eintrags in der Warteschlange
#define BP_QUEUE_LEN 32

static uint8_t bp_heap[BP_HEAP_SIZE];

const bp_board_t *bp_board;
uint8_t *bp_frame;
uint8_t bp_path[BP_LED_COUNT];
volatile uint32_t bp_presses;
uint32_t bp_run_start;

static volatile bp_state_t state = BP_IDLE;
static volatile bool stop_requested = false;
static volatile bool mp_active = false; // MicroPython ist gerade initialisiert
static uint32_t last_yield;

// Ausgabe-Zeilenpuffer, nur im Python-Task benutzt
static char out_line[BP_LINE_MAX + 8];
static size_t out_len;
static uint32_t out_dropped;

// ---------------------------------------------------------------------------
// Plattform
// ---------------------------------------------------------------------------
#ifndef BP_HOST
static TaskHandle_t task;
static QueueHandle_t queue;
static SemaphoreHandle_t lock; // bp_start/bp_stop können aus loop() und dem BLE-Task kommen
static char *pending_src;
static size_t pending_len;

uint32_t bp_hal_millis(void) { return (uint32_t)(xTaskGetTickCount() * portTICK_PERIOD_MS); }

void bp_hal_delay_ms(uint32_t ms)
{
  TickType_t ticks = pdMS_TO_TICKS(ms);
  vTaskDelay(ticks ? ticks : 1);
}

uint32_t bp_hal_random(void) { return esp_random(); }

// Statusmeldungen dürfen nicht verloren gehen, Ausgaben schon (wenn niemand abholt)
static bool queue_push(const char *msg, bool is_status)
{
  char item[BP_MSG_SIZE];
  strncpy(item, msg, sizeof(item) - 1);
  item[sizeof(item) - 1] = 0;
  if (is_status) return xQueueSend(queue, item, portMAX_DELAY) == pdTRUE;
  for (int i = 0; i <= 20; ++i)
  {
    if (xQueueSend(queue, item, 0) == pdTRUE) return true;
    bp_hal_delay_ms(1);
  }
  return false;
}
#else
static bool queue_push(const char *msg, bool is_status)
{
  (void)is_status;
  fputs(msg, stdout);
  fputc('\n', stdout);
  fflush(stdout);
  return true;
}
#endif

uint32_t badge_python_random_seed(void) { return bp_hal_random(); }

// Kein Terminal, also auch kein Strg+C-Zeichen; gestoppt wird über bp_stop()
void mp_hal_set_interrupt_char(int c) { (void)c; }

// ---------------------------------------------------------------------------
// Ausgabe von print()
// ---------------------------------------------------------------------------
static void push_out_line(void)
{
  char msg[BP_MSG_SIZE];
  if (out_dropped)
  {
    snprintf(msg, sizeof(msg), "prog out (… %u Zeilen übersprungen)", (unsigned)out_dropped);
    if (queue_push(msg, false)) out_dropped = 0;
    else
    {
      ++out_dropped;
      out_len = 0;
      return;
    }
  }
  snprintf(msg, sizeof(msg), "prog out %.*s", (int)out_len, out_line); // leere Zeile = "prog out "
  if (!queue_push(msg, false)) ++out_dropped;
  out_len = 0;
}

void badge_python_stdout(const char *str, size_t len)
{
  for (size_t i = 0; i < len; ++i)
  {
    char c = str[i];
    if (c == '\r') continue;
    if (c == '\n')
    {
      push_out_line();
      continue;
    }
    // Lange Zeilen umbrechen, aber nie mitten in einem UTF-8-Zeichen
    if (out_len >= BP_LINE_MAX && ((uint8_t)c & 0xC0) != 0x80) push_out_line();
    if (out_len < sizeof(out_line) - 1) out_line[out_len++] = c;
  }
}

// ---------------------------------------------------------------------------
// Stopp und Rechenzeit
// ---------------------------------------------------------------------------
// Löst den KeyboardInterrupt erneut aus, solange gestoppt werden soll (Kinder fangen ihn
// manchmal mit try/except ab)
static void rearm_stop(void)
{
  if (stop_requested && MP_STATE_MAIN_THREAD(mp_pending_exception) == MP_OBJ_NULL) mp_sched_keyboard_interrupt();
}

// Gibt alle 20 ms Rechenzeit ab, damit der Idle-Task den Watchdog füttern kann
static void maybe_yield(void)
{
  uint32_t now = bp_hal_millis();
  if (now - last_yield > 20)
  {
    bp_hal_delay_ms(1);
    last_yield = bp_hal_millis();
  }
}

// Läuft alle 64 Sprünge in der VM. Hier nur Flag setzen, die VM wirft den Interrupt direkt danach.
void badge_python_vm_hook(void)
{
  maybe_yield();
  rearm_stop();
}

void bp_sleep_until(double deadline_ms)
{
  for (;;)
  {
    rearm_stop();
    mp_handle_pending(MP_HANDLE_PENDING_CALLBACKS_AND_EXCEPTIONS);
    double rest = deadline_ms - (double)(uint32_t)(bp_hal_millis() - bp_run_start);
    if (rest <= 0) break;
    uint32_t step = rest > 10 ? 10 : (uint32_t)(rest + 0.999);
    bp_hal_delay_ms(step);
    last_yield = bp_hal_millis();
  }
  maybe_yield();
}

// ---------------------------------------------------------------------------
// Ein Programm ausführen
// ---------------------------------------------------------------------------
static bool is_instance_of(mp_obj_t exc, const mp_obj_type_t *type)
{
  return mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(mp_obj_get_type(exc)), MP_OBJ_FROM_PTR(type));
}

// "prog err <zeile> <Typ>: <meldung>", Meldung höchstens 200 Zeichen ohne Zeilenumbrüche
static void report_error(mp_obj_t exc, char *msg, size_t size)
{
  size_t n = 0, *values = NULL;
  mp_obj_exception_get_traceback(exc, &n, &values);
  unsigned line = n >= 3 ? (unsigned)values[1] : 0; // erstes Tripel = innerster Aufruf
  const char *type = mp_obj_get_type_str(exc);

  char text[BP_LINE_MAX + 8];
  size_t len = 0;
  nlr_buf_t nlr;
  if (nlr_push(&nlr) == 0)
  {
    vstr_t vstr;
    mp_print_t print;
    vstr_init_print(&vstr, 64, &print);
    mp_obj_print_helper(&print, exc, PRINT_STR);
    const char *s = vstr_str(&vstr);
    for (size_t i = 0; i < vstr_len(&vstr) && len < sizeof(text) - 1; ++i)
    {
      char c = s[i];
      if (len >= BP_LINE_MAX && ((uint8_t)c & 0xC0) != 0x80) break;
      text[len++] = (c == '\n' || c == '\r') ? ' ' : c;
    }
    nlr_pop();
  }
  text[len] = 0;
  snprintf(msg, size, "prog err %u %s: %s", line, type, text);
}

static void run_program(const char *src, size_t len)
{
  int stack_top;
  char status[BP_MSG_SIZE];
  bp_state_t result = BP_DONE;

  out_len = 0;
  out_dropped = 0;
  bp_presses = 0;
  bp_run_start = bp_hal_millis();
  last_yield = bp_run_start;

  if (stop_requested)
  {
    state = BP_STOPPED;
    queue_push("prog stopped", true);
    return;
  }

  mp_embed_init(bp_heap, sizeof(bp_heap), &stack_top);
  mp_stack_set_limit(BP_TASK_STACK - 2048);
  mp_active = true;

  nlr_buf_t nlr;
  if (nlr_push(&nlr) == 0)
  {
    bp_register_modules();
    mp_lexer_t *lex = mp_lexer_new_from_str_len(qstr_from_str("main.py"), src, len, 0);
    qstr source_name = lex->source_name;
    mp_parse_tree_t tree = mp_parse(lex, MP_PARSE_FILE_INPUT);
    mp_obj_t fun = mp_compile(&tree, source_name, false);
    mp_call_function_0(fun);
    nlr_pop();
    strcpy(status, "prog done");
  }
  else
  {
    mp_obj_t exc = MP_OBJ_FROM_PTR(nlr.ret_val);
    if (stop_requested || is_instance_of(exc, &mp_type_KeyboardInterrupt))
    {
      result = BP_STOPPED;
      strcpy(status, "prog stopped");
    }
    else if (is_instance_of(exc, &mp_type_SystemExit))
    {
      strcpy(status, "prog done");
    }
    else
    {
      result = BP_ERROR;
      if (out_len) push_out_line();
      report_error(exc, status, sizeof(status));
    }
  }
  if (out_len) push_out_line(); // angefangene Zeile ohne \n (print(..., end=""))

  mp_active = false;
  mp_embed_deinit();
  state = result; // vor der Meldung: bp_stop() wartet nur auf den Zustand
  queue_push(status, true);
}

// ---------------------------------------------------------------------------
// PATH wie buildPath() in web/src/code/python.ts: links beginnen, dann immer zur nächsten
// noch freien LED, bei Gleichstand die mit der kleinsten Nummer
// ---------------------------------------------------------------------------
static void build_path(void)
{
  bool used[BP_LED_COUNT] = {false};
  int current = 0;
  for (int i = 1; i < BP_LED_COUNT; ++i)
    if (bp_board->led_x[i] < bp_board->led_x[current]) current = i;
  bp_path[0] = current;
  used[current] = true;
  for (int n = 1; n < BP_LED_COUNT; ++n)
  {
    int best = -1;
    int32_t best_d = INT32_MAX;
    for (int i = 0; i < BP_LED_COUNT; ++i)
    {
      if (used[i]) continue;
      int32_t dx = bp_board->led_x[i] - bp_board->led_x[current], dy = bp_board->led_y[i] - bp_board->led_y[current];
      int32_t d = dx * dx + dy * dy;
      if (d < best_d)
      {
        best_d = d;
        best = i;
      }
    }
    bp_path[n] = best;
    used[best] = true;
    current = best;
  }
}

// ---------------------------------------------------------------------------
// Öffentliche Schnittstelle
// ---------------------------------------------------------------------------
#ifndef BP_HOST
static void python_task(void *arg)
{
  (void)arg;
  for (;;)
  {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    xSemaphoreTake(lock, portMAX_DELAY);
    char *src = pending_src;
    size_t len = pending_len;
    pending_src = NULL;
    xSemaphoreGive(lock);
    if (!src) continue;
    run_program(src, len);
    free(src);
  }
}
#endif

void bp_init(const bp_board_t *board, uint8_t *frame)
{
  bp_board = board;
  bp_frame = frame;
  build_path();
#ifndef BP_HOST
  if (task) return;
  queue = xQueueCreate(BP_QUEUE_LEN, BP_MSG_SIZE);
  lock = xSemaphoreCreateMutex();
  xTaskCreate(python_task, "python", BP_TASK_STACK, NULL, 1, &task);
#endif
}

bool bp_start(const char *src, size_t len)
{
  if (len > BP_MAX_SOURCE) return false;
  bp_stop();
  if (state == BP_RUNNING) return false; // altes Programm hängt noch
#ifndef BP_HOST
  char *copy = (char *)malloc(len + 1);
  if (!copy) return false;
  memcpy(copy, src, len);
  copy[len] = 0;
  xSemaphoreTake(lock, portMAX_DELAY);
  free(pending_src);
  pending_src = copy;
  pending_len = len;
  stop_requested = false;
  state = BP_RUNNING;
  xSemaphoreGive(lock);
  xTaskNotifyGive(task);
#else
  stop_requested = false;
  state = BP_RUNNING;
  run_program(src, len);
#endif
  return true;
}

void bp_stop(void)
{
  if (state != BP_RUNNING) return;
  stop_requested = true;
  if (mp_active) mp_sched_keyboard_interrupt();
#ifndef BP_HOST
  for (int i = 0; i < 50 && state == BP_RUNNING; ++i) bp_hal_delay_ms(10);
#endif
}

bp_state_t bp_state(void) { return state; }

void bp_press(void) { ++bp_presses; }

bool bp_next_message(char *buf, size_t size)
{
#ifndef BP_HOST
  char item[BP_MSG_SIZE];
  if (!queue || xQueueReceive(queue, item, 0) != pdTRUE) return false;
  strncpy(buf, item, size - 1);
  buf[size - 1] = 0;
  return true;
#else
  (void)buf;
  (void)size;
  return false;
#endif
}

uint32_t bp_heap_free(void)
{
  if (!mp_active) return BP_HEAP_SIZE;
  gc_info_t info;
  gc_info(&info);
  return (uint32_t)info.free;
}
