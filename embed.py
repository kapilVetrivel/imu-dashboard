"""Puts the path tracer, the spectrum reader, the firmware installers, the board list, the built firmware, the version and the
licenses into xiao-imu-dashboard.html, which must stay a single file."""
import base64
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).parent
PAGE = ROOT / "xiao-imu-dashboard.html"
FIRMWARE = ROOT / "firmware"
BOARDS = {  # the board's name in the page: its build, where that starts in the chip's memory, its settings
    "nrf54lm20a": ("seeed-xiao-nrf54lm20a", 0, "xiao_nrf54lm20a_*"),
    "nrf54l15": ("seeed-xiao-nrf54l15", 0, "xiao_nrf54l15_*"),
    "nrf52840": ("seeed-xiao-nrf52840-sense", 0x27000, "xiao_ble_*"),
}


def read_hex(path):
    image, base = bytearray(), 0
    for line in path.read_text().split():
        record = bytes.fromhex(line[1:])
        if sum(record) & 0xFF:
            sys.exit(f"{path} is damaged. Build the firmware again.")
        count, address, kind, data = record[0], record[1] << 8 | record[2], record[3], record[4:-1]
        if kind == 4:
            base = int.from_bytes(data, "big") << 16
        elif kind == 2:
            base = int.from_bytes(data, "big") << 4
        elif kind == 0:
            end = base + address + count
            image.extend(b"\xff" * (end - len(image)))
            image[base + address:end] = data
    return bytes(image)


def put(html, name, code):
    start, end = f"/* >>> {name} */\n", f"/* <<< {name} */\n"
    head, rest = html.split(start)
    _, tail = rest.split(end)
    return head + start + code.rstrip() + "\n" + end + tail


shared = [f for d in ("src", "zephyr") for f in (FIRMWARE / d).glob("*") if f.is_file()] + [FIRMWARE / "platformio.ini"]
hexes = {kind: FIRMWARE / ".pio/build" / build / "firmware.hex" for kind, (build, *_) in BOARDS.items()}
if any(not hexes[kind].exists() or s.stat().st_mtime > hexes[kind].stat().st_mtime
       for kind, (*_, own) in BOARDS.items() for s in [*shared, *FIRMWARE.glob(f"zephyr/boards/{own}")]):
    sys.exit("The firmware build is missing or older than its source. Build it first: "
             "cd firmware && ~/.platformio/penv/bin/pio run")

html = PAGE.read_text()
for name in ("path/path-tracer.js", "sound/spectrum.js", "flash/flasher.js", "flash/serial-installer.js", "flash/boards.js"):
    html = put(html, name, (ROOT / name).read_text().split("if (typeof module")[0])
built = date.fromtimestamp(max(h.stat().st_mtime for h in hexes.values())).isoformat()
images = {}
for kind, (_, start, _) in BOARDS.items():
    whole = read_hex(hexes[kind])
    if whole[:start].strip(b"\xff"):
        sys.exit(f"The {kind} firmware would overwrite the board's bootloader.")
    images[kind] = base64.b64encode(whole[start:]).decode()
html = put(html, "firmware", f'const FIRMWARE = {{ built: "{built}", images: {{\n'
           + "".join(f'{kind}: "{data}",\n' for kind, data in images.items()) + "} };")
about = {"version": (ROOT / "VERSION").read_text().strip(),
         "notices": (ROOT / "LICENSE").read_text() + "\n" + (ROOT / "THIRD-PARTY-NOTICES.txt").read_text()}
html = put(html, "about", "const ABOUT = " + json.dumps(about).replace("</", "<\\/") + ";")
PAGE.write_text(html)
print(f"Version {about['version']}. Embedded firmware for {len(images)} boards, built {built}.")
