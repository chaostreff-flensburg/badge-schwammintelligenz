#!/bin/sh
# Sammelt die Binaries des letzten PlatformIO-Builds nach web/public/flash/ und schreibt das
# Manifest für ESP Web Tools. Vorher: pio run. Danach committen, dann kann jeder unter
# https://schwammhirn.c3fl.de/ im Browser flashen.
set -e
cd "$(dirname "$0")/.."
BUILD=.pio/build/esp32c3zero
BOOT_APP0=$(find ~/.platformio/packages/framework-arduinoespressif32 -name boot_app0.bin | head -1)
FLASH=web/public/flash
VERSION=$(sed -n 's/^#define FIRMWARE_VERSION "\(.*\)"$/\1/p' firmware/version.h)
[ -n "$VERSION" ] || { echo "FIRMWARE_VERSION fehlt in firmware/version.h" >&2; exit 1; }
# Der oberste Eintrag in firmware/CHANGELOG.yml speist das Popup „Neue Firmware“ der Web-Seite.
CHANGELOG_VERSION=$(sed -n "s/^- version: '\(.*\)'$/\1/p" firmware/CHANGELOG.yml | head -1)
[ "$CHANGELOG_VERSION" = "$VERSION" ] || {
  echo "firmware/CHANGELOG.yml: oberster Eintrag ist '$CHANGELOG_VERSION', version.h sagt '$VERSION'." >&2
  echo "Erst einen Changelog-Eintrag für $VERSION anlegen." >&2
  exit 1
}
BUILD_ID=$(git describe --always --dirty) # vor dem Kopieren, sonst macht $FLASH den Baum "dirty"
cp "$BUILD/bootloader.bin" "$BUILD/partitions.bin" "$BUILD/firmware.bin" "$BOOT_APP0" "$FLASH/"
cat > "$FLASH/manifest.json" <<JSON
{
  "name": "Schwammhirn",
  "version": "$VERSION",
  "build": "$BUILD_ID",
  "new_install_prompt_erase": true,
  "builds": [
    {
      "chipFamily": "ESP32-C3",
      "parts": [
        { "path": "bootloader.bin", "offset": 0 },
        { "path": "partitions.bin", "offset": 32768 },
        { "path": "boot_app0.bin", "offset": 57344 },
        { "path": "firmware.bin", "offset": 65536 }
      ]
    }
  ]
}
JSON
echo "$FLASH/ aktualisiert, Version $VERSION ($BUILD_ID)"
