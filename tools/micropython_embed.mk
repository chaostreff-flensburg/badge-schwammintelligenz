# Makefile für den Embed-Port von MicroPython, aufgerufen von tools/build_micropython.sh.
# Erwartet MICROPYTHON_TOP (MicroPython-Checkout) und PACKAGE_DIR (Ausgabeordner).
# Unsere mpconfigport.h liegt im Arbeitsverzeichnis (make -C …), der Embed-Port nimmt sie über -I.

MICROPYTHON_TOP ?= /tmp/micropython
PACKAGE_DIR ?= micropython_embed

# Ohne komprimierte Fehlertexte, die Meldungen sollen lesbar ankommen
MICROPY_ROM_TEXT_COMPRESSION = 0

include $(MICROPYTHON_TOP)/ports/embed/embed.mk
