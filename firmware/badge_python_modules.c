// Python-Module für Programme auf dem Badge: schwamm, time und random.
//
// schwamm und time müssen sich genau wie web/src/code/schwammModule.ts verhalten (gleiche
// Argumente, Standardwerte, Begrenzungen und Fehlertexte), damit ein Programm im Browser und auf
// dem Badge dasselbe tut. Die Module werden nach jedem mp_embed_init zur Laufzeit angelegt und
// brauchen deshalb keine Einträge in den generierten qstr-Tabellen.
#include "micropython_embed.h" // zuerst: damit erkennen Arduino IDE und PlatformIO die Bibliothek

#include <math.h>
#include <string.h>

#include "py/objstr.h"
#include "py/runtime.h"

#include "badge_python.h"
#include "badge_python_hal.h"

#define CANVAS_W 48
#define CANVAS_H 40

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------
// Math.round aus JavaScript: .5 rundet immer nach oben
static mp_float_t js_round(mp_float_t v) { return MICROPY_FLOAT_C_FUN(floor)(v + (mp_float_t)0.5); }

static const char *type_name_de(mp_obj_t v)
{
  const char *name = mp_obj_get_type_str(v);
  if (!strcmp(name, "str")) return "einen Text";
  if (!strcmp(name, "NoneType")) return "nichts (None)";
  if (!strcmp(name, "bool")) return "True/False";
  if (!strcmp(name, "dict")) return "ein Wörterbuch";
  return name;
}

static bool is_number(mp_obj_t v) { return mp_obj_is_integer(v) || mp_obj_is_float(v); }

// Zahl so ausgeben, wie JavaScript sie in einen Text schreibt (200 statt 200.0)
static const char *number_text(mp_obj_t v, mp_float_t f)
{
  vstr_t vstr;
  mp_print_t print;
  vstr_init_print(&vstr, 16, &print);
  if (mp_obj_is_integer(v)) mp_obj_print_helper(&print, mp_obj_new_int(mp_obj_get_int_truncated(v)), PRINT_STR);
  else if (isfinite(f) && f == MICROPY_FLOAT_C_FUN(floor)(f) && MICROPY_FLOAT_C_FUN(fabs)(f) < (mp_float_t)1e9)
    mp_printf(&print, "%d", (int)f);
  else mp_obj_print_helper(&print, v, PRINT_STR);
  return vstr_null_terminated_str(&vstr);
}

static mp_float_t to_number(mp_obj_t v, const char *what)
{
  if (mp_obj_is_type(v, &mp_type_list) || mp_obj_is_type(v, &mp_type_tuple))
    mp_raise_msg_varg(&mp_type_TypeError,
                      MP_ERROR_TEXT("%s muss eine einzelne Zahl sein, keine Liste. Tipp: for nr in liste: led(nr)"), what);
  if (!is_number(v))
    mp_raise_msg_varg(&mp_type_TypeError, MP_ERROR_TEXT("%s muss eine Zahl sein, du hast %s angegeben"), what, type_name_de(v));
  return mp_obj_get_float(v);
}

static int to_led_number(mp_obj_t v)
{
  mp_float_t n = to_number(v, "Die LED-Nummer");
  if (n != MICROPY_FLOAT_C_FUN(floor)(n))
    mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("Die LED-Nummer muss eine ganze Zahl sein, du hast %s angegeben"),
                      number_text(v, n));
  if (n < 0 || n >= BP_LED_COUNT)
    mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("Die LED-Nummer muss zwischen 0 und %d liegen, du hast %s angegeben"),
                      BP_LED_COUNT - 1, number_text(v, n));
  return (int)n;
}

static uint8_t to_brightness(size_t n_args, const mp_obj_t *args, size_t index)
{
  if (n_args <= index) return 255;
  mp_float_t v = js_round(to_number(args[index], "Die Helligkeit"));
  if (isnan(v) || v < 0) return 0;
  return v > 255 ? 255 : (uint8_t)v;
}

static int to_text_size(size_t n_args, const mp_obj_t *args, size_t index)
{
  if (n_args <= index) return 3;
  mp_float_t v = js_round(to_number(args[index], "Die Schriftgröße"));
  if (isnan(v) || v < 1) return 1;
  return v > 5 ? 5 : (int)v;
}

static int to_coordinate(size_t n_args, const mp_obj_t *args, size_t index, int fallback, const char *what)
{
  if (n_args <= index) return fallback;
  mp_float_t v = js_round(to_number(args[index], what));
  if (isnan(v)) return 0;
  if (v > 100000) return 100000;
  if (v < -100000) return -100000;
  return (int)v;
}

static mp_obj_t int_list(const uint8_t *values, size_t n)
{
  mp_obj_t list = mp_obj_new_list(0, NULL);
  for (size_t i = 0; i < n; ++i) mp_obj_list_append(list, MP_OBJ_NEW_SMALL_INT(values[i]));
  return list;
}

// Wie toBadgeText: str(), Großbuchstaben, Umlaute ohne Punkte, alles außerhalb 0x20..0x5A wird "?".
// Ergebnis liegt im GC-Heap.
static const char *badge_text(mp_obj_t value, size_t *out_len)
{
  mp_obj_t s = mp_call_function_1(MP_OBJ_FROM_PTR(&mp_type_str), value);
  size_t len;
  const uint8_t *p = (const uint8_t *)mp_obj_str_get_data(s, &len);
  vstr_t out;
  vstr_init(&out, len + 1);
  const uint8_t *end = p + len;
  while (p < end)
  {
    uint32_t cp = *p++;
    if (cp >= 0xC0)
    {
      int extra = cp >= 0xF0 ? 3 : cp >= 0xE0 ? 2 : 1;
      cp &= 0x3F >> extra;
      for (int i = 0; i < extra && p < end; ++i) cp = (cp << 6) | (*p++ & 0x3F);
    }
    if (cp >= 'a' && cp <= 'z') cp -= 32;
    else if (cp == 0xC4 || cp == 0xE4) cp = 'A';
    else if (cp == 0xD6 || cp == 0xF6) cp = 'O';
    else if (cp == 0xDC || cp == 0xFC) cp = 'U';
    else if (cp == 0x131) cp = 'I'; // dotless i
    else if (cp == 0x17F) cp = 'S'; // langes s
    else if (cp == 0xDF) // ß wird in JavaScript zu SS
    {
      vstr_add_byte(&out, 'S');
      cp = 'S';
    }
    else if (cp > 0xFFFF) vstr_add_byte(&out, '?'); // JavaScript zählt hier zwei Zeichen
    vstr_add_byte(&out, (cp >= 0x20 && cp <= 0x5A) ? (char)cp : '?');
  }
  *out_len = out.len;
  return vstr_null_terminated_str(&out);
}

static int text_width(size_t len, int size) { return len > 0 ? (int)len * 6 * size - size : 0; }

static uint8_t canvas[CANVAS_W * CANVAS_H];

static void sample_canvas(int radius)
{
  for (int i = 0; i < BP_LED_COUNT; ++i)
  {
    int cx = (bp_board->led_x[i] * CANVAS_W) >> 8, cy = (bp_board->led_y[i] * CANVAS_H) >> 8;
    uint8_t m = 0;
    for (int dy = -radius; dy <= radius; ++dy)
      for (int dx = -radius; dx <= radius; ++dx)
      {
        int x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < CANVAS_W && y < CANVAS_H && canvas[y * CANVAS_W + x] > m) m = canvas[y * CANVAS_W + x];
      }
    bp_frame[i] = m;
  }
}

static void draw_text(const char *text, size_t len, int left, int top, int size, uint8_t brightness)
{
  memset(canvas, 0, sizeof(canvas));
  int advance = 6 * size;
  for (size_t ci = 0; ci < len; ++ci)
  {
    int glyph_left = left + (int)ci * advance;
    int code = (uint8_t)text[ci];
    if (code < bp_board->font_first || code > bp_board->font_last) continue;
    if (glyph_left + 5 * size < 0 || glyph_left >= CANVAS_W) continue;
    const uint8_t *glyph = bp_board->font[code - bp_board->font_first];
    for (int col = 0; col < 5; ++col)
      for (int row = 0; row < 7; ++row)
      {
        if (!(glyph[col] & (1 << row))) continue;
        for (int ox = 0; ox < size; ++ox)
          for (int oy = 0; oy < size; ++oy)
          {
            int x = glyph_left + col * size + ox, y = top + row * size + oy;
            if (x >= 0 && y >= 0 && x < CANVAS_W && y < CANVAS_H) canvas[y * CANVAS_W + x] = brightness;
          }
      }
  }
  sample_canvas(size >= 3 ? 0 : 1);
}

// ---------------------------------------------------------------------------
// Modul schwamm
// ---------------------------------------------------------------------------
static mp_obj_t schwamm_led(size_t n_args, const mp_obj_t *args)
{
  int nr = to_led_number(args[0]);
  bp_frame[nr] = to_brightness(n_args, args, 1);
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(schwamm_led_obj, 1, 2, schwamm_led);

static mp_obj_t schwamm_get(mp_obj_t nr) { return MP_OBJ_NEW_SMALL_INT(bp_frame[to_led_number(nr)]); }
static MP_DEFINE_CONST_FUN_OBJ_1(schwamm_get_obj, schwamm_get);

static mp_obj_t schwamm_fill(size_t n_args, const mp_obj_t *args)
{
  memset(bp_frame, to_brightness(n_args, args, 0), BP_LED_COUNT);
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(schwamm_fill_obj, 0, 1, schwamm_fill);

static mp_obj_t schwamm_clear(void)
{
  memset(bp_frame, 0, BP_LED_COUNT);
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(schwamm_clear_obj, schwamm_clear);

static mp_obj_t schwamm_pos(mp_obj_t nr_in)
{
  int nr = to_led_number(nr_in);
  mp_obj_t xy[2] = {MP_OBJ_NEW_SMALL_INT(bp_board->led_x[nr]), MP_OBJ_NEW_SMALL_INT(bp_board->led_y[nr])};
  return mp_obj_new_tuple(2, xy);
}
static MP_DEFINE_CONST_FUN_OBJ_1(schwamm_pos_obj, schwamm_pos);

static mp_obj_t schwamm_nearest(mp_obj_t x_in, mp_obj_t y_in)
{
  mp_float_t tx = to_number(x_in, "x"), ty = to_number(y_in, "y");
  int closest = 0;
  mp_float_t closest_d = INFINITY;
  for (int i = 0; i < BP_LED_COUNT; ++i)
  {
    mp_float_t dx = bp_board->led_x[i] - tx, dy = bp_board->led_y[i] - ty;
    mp_float_t d = dx * dx + dy * dy;
    if (d < closest_d)
    {
      closest_d = d;
      closest = i;
    }
  }
  return MP_OBJ_NEW_SMALL_INT(closest);
}
static MP_DEFINE_CONST_FUN_OBJ_2(schwamm_nearest_obj, schwamm_nearest);

static mp_obj_t schwamm_area(mp_obj_t which)
{
  mp_float_t index = -1;
  if (is_number(which)) index = mp_obj_get_float(which);
  else if (mp_obj_is_str(which))
  {
    size_t len;
    const char *wanted = mp_obj_str_get_data(which, &len);
    for (int a = 0; a < bp_board->area_count; ++a)
    {
      const char *name = bp_board->area_names[a];
      if (strlen(name) != len) continue;
      size_t i = 0;
      while (i < len && unichar_tolower((uint8_t)name[i]) == unichar_tolower((uint8_t)wanted[i])) ++i;
      if (i == len)
      {
        index = a;
        break;
      }
    }
  }
  if (!(index >= 0 && index < bp_board->area_count))
  {
    vstr_t names;
    vstr_init(&names, 128);
    for (int a = 0; a < bp_board->area_count; ++a)
    {
      if (a) vstr_add_str(&names, ", ");
      vstr_add_str(&names, bp_board->area_names[a]);
    }
    vstr_t repr;
    mp_print_t print;
    vstr_init_print(&repr, 16, &print);
    mp_obj_print_helper(&print, which, PRINT_REPR);
    mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("Das Areal %s gibt es nicht. Es gibt: %s"),
                      vstr_null_terminated_str(&repr), vstr_null_terminated_str(&names));
  }
  mp_obj_t list = mp_obj_new_list(0, NULL);
  for (int i = 0; i < BP_LED_COUNT; ++i)
    if (bp_board->led_area[i] == index) mp_obj_list_append(list, MP_OBJ_NEW_SMALL_INT(i));
  return list;
}
static MP_DEFINE_CONST_FUN_OBJ_1(schwamm_area_obj, schwamm_area);

static mp_obj_t schwamm_button(void)
{
  bool pressed = bp_presses > 0;
  bp_presses = 0;
  return mp_obj_new_bool(pressed);
}
static MP_DEFINE_CONST_FUN_OBJ_0(schwamm_button_obj, schwamm_button);

static mp_obj_t schwamm_text(size_t n_args, const mp_obj_t *args)
{
  size_t len;
  const char *text = badge_text(args[0], &len);
  int left = to_coordinate(n_args, args, 1, 0, "x");
  int top = to_coordinate(n_args, args, 2, 6, "y");
  int size = to_text_size(n_args, args, 3);
  uint8_t brightness = to_brightness(n_args, args, 4);
  draw_text(text, len, left, top, size, brightness);
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(schwamm_text_obj, 1, 5, schwamm_text);

static mp_obj_t schwamm_textwidth(size_t n_args, const mp_obj_t *args)
{
  size_t len;
  badge_text(args[0], &len);
  return MP_OBJ_NEW_SMALL_INT(text_width(len, to_text_size(n_args, args, 1)));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(schwamm_textwidth_obj, 1, 2, schwamm_textwidth);

static mp_obj_t schwamm_scroll(size_t n_args, const mp_obj_t *args)
{
  size_t len;
  const char *text = badge_text(args[0], &len);
  mp_float_t speed = n_args > 1 ? to_number(args[1], "Das Tempo") : 1;
  int top = to_coordinate(n_args, args, 2, 6, "y");
  int size = to_text_size(n_args, args, 3);
  if (!(speed > 0))
    mp_raise_msg(&mp_type_ValueError, MP_ERROR_TEXT("Das Tempo muss größer als 0 sein, zum Beispiel scroll(\"HALLO\", 2)"));
  int width = text_width(len, size);
  double deadline = (double)(uint32_t)(bp_hal_millis() - bp_run_start);
  for (int left = CANVAS_W;; --left)
  {
    draw_text(text, len, left, top, size, 255);
    if (left - 1 < -width) break;
    deadline += 30.0 / speed;
    bp_sleep_until(deadline);
  }
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(schwamm_scroll_obj, 1, 4, schwamm_scroll);

// ---------------------------------------------------------------------------
// Modul time
// ---------------------------------------------------------------------------
static mp_float_t to_duration(mp_obj_t v, const char *name)
{
  if (!is_number(v)) mp_raise_msg_varg(&mp_type_TypeError, MP_ERROR_TEXT("%s() braucht eine Zahl, zum Beispiel %s(0.5)"), name, name);
  mp_float_t d = mp_obj_get_float(v);
  if (d < 0)
    mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("%s() kann nicht rückwärts warten, die Zahl muss 0 oder größer sein"), name);
  return d;
}

static void wait_ms(double ms)
{
  bp_sleep_until((double)(uint32_t)(bp_hal_millis() - bp_run_start) + ms);
}

static mp_obj_t time_sleep(mp_obj_t s)
{
  wait_ms((double)to_duration(s, "sleep") * 1000.0);
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(time_sleep_obj, time_sleep);

static mp_obj_t time_sleep_ms(mp_obj_t ms)
{
  wait_ms(to_duration(ms, "sleep_ms"));
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(time_sleep_ms_obj, time_sleep_ms);

static mp_obj_t time_ticks_ms(void) { return mp_obj_new_int_from_uint(bp_hal_millis() - bp_run_start); }
static MP_DEFINE_CONST_FUN_OBJ_0(time_ticks_ms_obj, time_ticks_ms);

static mp_obj_t time_ticks_diff(mp_obj_t later, mp_obj_t earlier)
{
  return mp_binary_op(MP_BINARY_OP_SUBTRACT, later, earlier);
}
static MP_DEFINE_CONST_FUN_OBJ_2(time_ticks_diff_obj, time_ticks_diff);

// ---------------------------------------------------------------------------
// Modul random (extmod/modrandom.c ist nicht im Embed-Paket). xorshift32, Startwert aus esp_random().
// ---------------------------------------------------------------------------
static uint32_t rng_state = 1;

static uint32_t rng_next(void)
{
  uint32_t x = rng_state;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  return rng_state = x;
}

static void rng_seed(uint32_t seed) { rng_state = seed ? seed : 0x9E3779B9u; }

// Gleichverteilt in 0..n-1 (n > 0), ohne Modulo-Schieflage
static mp_uint_t rng_below(mp_uint_t n)
{
  if (n <= 1) return 0;
  uint64_t limit = UINT64_MAX - (UINT64_MAX % n);
  for (;;)
  {
    uint64_t r = ((uint64_t)rng_next() << 32) | rng_next();
    if (r < limit) return (mp_uint_t)(r % n);
  }
}

static mp_float_t rng_float(void) { return (mp_float_t)(rng_next() >> 8) * (mp_float_t)(1.0 / 16777216.0); }

static mp_obj_t random_seed(size_t n_args, const mp_obj_t *args)
{
  rng_seed(n_args == 0 || args[0] == mp_const_none ? bp_hal_random() : (uint32_t)mp_obj_get_int_truncated(args[0]));
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(random_seed_obj, 0, 1, random_seed);

static mp_obj_t random_getrandbits(mp_obj_t k_in)
{
  mp_int_t k = mp_obj_get_int(k_in);
  if (k < 0 || k > 32) mp_raise_ValueError(MP_ERROR_TEXT("bits must be 32 or less"));
  if (k == 0) return MP_OBJ_NEW_SMALL_INT(0);
  return mp_obj_new_int_from_uint(rng_next() >> (32 - k));
}
static MP_DEFINE_CONST_FUN_OBJ_1(random_getrandbits_obj, random_getrandbits);

static mp_obj_t random_randrange(size_t n_args, const mp_obj_t *args)
{
  mp_int_t start = mp_obj_get_int(args[0]);
  if (n_args == 1)
  {
    if (start <= 0) mp_raise_ValueError(MP_ERROR_TEXT("empty range for randrange()"));
    return mp_obj_new_int(rng_below(start));
  }
  mp_int_t stop = mp_obj_get_int(args[1]);
  mp_int_t step = n_args == 3 ? mp_obj_get_int(args[2]) : 1;
  mp_int_t count;
  if (step > 0) count = (stop - start + step - 1) / step;
  else if (step < 0) count = (stop - start + step + 1) / step;
  else mp_raise_ValueError(MP_ERROR_TEXT("zero step for randrange()"));
  if (count <= 0) mp_raise_ValueError(MP_ERROR_TEXT("empty range for randrange()"));
  return mp_obj_new_int(start + step * (mp_int_t)rng_below(count));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(random_randrange_obj, 1, 3, random_randrange);

static mp_obj_t random_randint(mp_obj_t a_in, mp_obj_t b_in)
{
  mp_int_t a = mp_obj_get_int(a_in), b = mp_obj_get_int(b_in);
  if (a > b) mp_raise_ValueError(MP_ERROR_TEXT("empty range for randrange()"));
  return mp_obj_new_int(a + (mp_int_t)rng_below((mp_uint_t)(b - a) + 1));
}
static MP_DEFINE_CONST_FUN_OBJ_2(random_randint_obj, random_randint);

static mp_obj_t random_random(void) { return mp_obj_new_float(rng_float()); }
static MP_DEFINE_CONST_FUN_OBJ_0(random_random_obj, random_random);

static mp_obj_t random_uniform(mp_obj_t a_in, mp_obj_t b_in)
{
  mp_float_t a = mp_obj_get_float(a_in), b = mp_obj_get_float(b_in);
  return mp_obj_new_float(a + (b - a) * rng_float());
}
static MP_DEFINE_CONST_FUN_OBJ_2(random_uniform_obj, random_uniform);

static mp_obj_t random_choice(mp_obj_t seq)
{
  mp_int_t len = mp_obj_get_int(mp_obj_len(seq));
  if (len == 0) mp_raise_type(&mp_type_IndexError);
  return mp_obj_subscr(seq, MP_OBJ_NEW_SMALL_INT(rng_below(len)), MP_OBJ_SENTINEL);
}
static MP_DEFINE_CONST_FUN_OBJ_1(random_choice_obj, random_choice);

static mp_obj_t random_shuffle(mp_obj_t list)
{
  mp_int_t len = mp_obj_get_int(mp_obj_len(list));
  for (mp_int_t i = len - 1; i > 0; --i)
  {
    mp_obj_t j = MP_OBJ_NEW_SMALL_INT(rng_below(i + 1)), k = MP_OBJ_NEW_SMALL_INT(i);
    mp_obj_t a = mp_obj_subscr(list, k, MP_OBJ_SENTINEL);
    mp_obj_subscr(list, k, mp_obj_subscr(list, j, MP_OBJ_SENTINEL));
    mp_obj_subscr(list, j, a);
  }
  return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(random_shuffle_obj, random_shuffle);

// ---------------------------------------------------------------------------
// Anlegen
// ---------------------------------------------------------------------------
static void store(mp_obj_t module, const char *name, mp_obj_t value) { mp_store_attr(module, qstr_from_str(name), value); }

void bp_register_modules(void)
{
  mp_obj_t m = mp_obj_new_module(qstr_from_str("schwamm"));
  store(m, "LEDS", MP_OBJ_NEW_SMALL_INT(BP_LED_COUNT));
  mp_obj_t areas = mp_obj_new_list(0, NULL);
  for (int a = 0; a < bp_board->area_count; ++a) mp_obj_list_append(areas, mp_obj_new_str_from_cstr(bp_board->area_names[a]));
  store(m, "AREAS", areas);
  store(m, "PATH", int_list(bp_path, BP_LED_COUNT));
  store(m, "led", MP_OBJ_FROM_PTR(&schwamm_led_obj));
  store(m, "get", MP_OBJ_FROM_PTR(&schwamm_get_obj));
  store(m, "fill", MP_OBJ_FROM_PTR(&schwamm_fill_obj));
  store(m, "clear", MP_OBJ_FROM_PTR(&schwamm_clear_obj));
  store(m, "pos", MP_OBJ_FROM_PTR(&schwamm_pos_obj));
  store(m, "nearest", MP_OBJ_FROM_PTR(&schwamm_nearest_obj));
  store(m, "area", MP_OBJ_FROM_PTR(&schwamm_area_obj));
  store(m, "button", MP_OBJ_FROM_PTR(&schwamm_button_obj));
  store(m, "text", MP_OBJ_FROM_PTR(&schwamm_text_obj));
  store(m, "textwidth", MP_OBJ_FROM_PTR(&schwamm_textwidth_obj));
  store(m, "scroll", MP_OBJ_FROM_PTR(&schwamm_scroll_obj));

  m = mp_obj_new_module(qstr_from_str("time"));
  store(m, "sleep", MP_OBJ_FROM_PTR(&time_sleep_obj));
  store(m, "sleep_ms", MP_OBJ_FROM_PTR(&time_sleep_ms_obj));
  store(m, "ticks_ms", MP_OBJ_FROM_PTR(&time_ticks_ms_obj));
  store(m, "ticks_diff", MP_OBJ_FROM_PTR(&time_ticks_diff_obj));

  rng_seed(bp_hal_random());
  m = mp_obj_new_module(qstr_from_str("random"));
  store(m, "seed", MP_OBJ_FROM_PTR(&random_seed_obj));
  store(m, "getrandbits", MP_OBJ_FROM_PTR(&random_getrandbits_obj));
  store(m, "randrange", MP_OBJ_FROM_PTR(&random_randrange_obj));
  store(m, "randint", MP_OBJ_FROM_PTR(&random_randint_obj));
  store(m, "random", MP_OBJ_FROM_PTR(&random_random_obj));
  store(m, "uniform", MP_OBJ_FROM_PTR(&random_uniform_obj));
  store(m, "choice", MP_OBJ_FROM_PTR(&random_choice_obj));
  store(m, "shuffle", MP_OBJ_FROM_PTR(&random_shuffle_obj));
}
