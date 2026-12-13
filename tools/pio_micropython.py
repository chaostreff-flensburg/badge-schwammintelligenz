# PlatformIO-Vorab-Skript (platformio.ini: extra_scripts = pre:tools/pio_micropython.py):
# erzeugt lib/micropython_embed/src aus dem Submodul third_party/micropython, bevor PlatformIO die
# Bibliotheken einsammelt. Ist schon alles aktuell, kostet das nur ein paar Millisekunden.
import subprocess
from os.path import join

Import("env")  # noqa: F821 (von PlatformIO/SCons bereitgestellt)

project = env.subst("$PROJECT_DIR")  # noqa: F821
result = subprocess.run(["bash", join(project, "tools", "build_micropython.sh"), "--if-needed"], cwd=project)
if result.returncode != 0:
    print("MicroPython-Paket konnte nicht erzeugt werden, siehe oben (tools/build_micropython.sh).")
    env.Exit(1)  # noqa: F821
