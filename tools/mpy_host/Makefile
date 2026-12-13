# Host-Testprogramm für den Python-Interpreter des Badges (ohne Hardware).
# Aufruf aus dem Repo-Root: make -C tools/mpy_host

ROOT := ../..
EMBED := $(ROOT)/lib/micropython_embed/src
BUILD := build

# Erzeugt den Embed-Port aus dem Submodul, bevor die Quellen unten eingesammelt werden
ifneq ($(MAKECMDGOALS),clean)
$(shell $(ROOT)/tools/build_micropython.sh --if-needed >&2)
endif

CFLAGS += -DBP_HOST -std=gnu99 -Os -g -Wall -Wno-unused-function -fno-common
CFLAGS += -I$(EMBED) -I$(ROOT)/firmware -I.

SRC := $(wildcard $(EMBED)/*/*.c) $(wildcard $(EMBED)/*/*/*.c)
SRC += $(ROOT)/firmware/badge_python.c $(ROOT)/firmware/badge_python_modules.c
SRC += hal_host.c main_host.c

# Objektname aus dem Pfad, damit gleichnamige Dateien sich nicht überschreiben
obj = $(BUILD)/$(subst /,_,$(subst $(ROOT)/,,$(1:.c=.o)))
OBJ := $(foreach s,$(SRC),$(call obj,$(s)))
HDR := $(wildcard $(ROOT)/firmware/badge_python*.h) $(EMBED)/mpconfigport.h $(EMBED)/.generated board_host.h hal_host.h

mpy_host: $(OBJ)
	$(CC) -o $@ $^ -lm

define compile
$(call obj,$(1)): $(1) $(HDR) | $(BUILD)
	$$(CC) $$(CFLAGS) -c -o $$@ $$<
endef
$(foreach s,$(SRC),$(eval $(call compile,$(s))))

$(BUILD):
	mkdir -p $@

clean:
	$(RM) -r $(BUILD) mpy_host

.PHONY: clean
