#pragma once

// Firmware-Version für Menschen, bei jeder neuen Firmware für den Web-Flasher hochzählen.
// tools/export_firmware.sh schreibt sie ins Manifest für den Web-Flasher, die Web-Seite
// vergleicht sie mit der Antwort auf "version".
#define FIRMWARE_VERSION "1.2.0"

// Stand des Text-Protokolls. Bei jedem neuen oder geänderten Kommando hochzählen, damit
// Web-Seiten Funktionen daran erkennen können:
//   1  ohne "version"-Kommando (alles vor 1.1.0)
//   2  "version"-Kommando, "mirror on" auch über Serial
//   3  "prog"-Kommandos (Python-Programme auf dem Badge), Modus "code"
#define PROTOCOL_VERSION 3
