"""Puts the path tracer, the firmware installer, the built firmware, the version and the
licenses into xiao-imu-dashboard.html, which must stay a single file."""
import base64
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).parent
PAGE = ROOT / "xiao-imu-dashboard.html"
FIRMWARE = ROOT / "firmware"
HEX = FIRMWARE / ".pio/build/seeed-xiao-nrf54lm20a/firmware.hex"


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


sources = [*FIRMWARE.glob("src/*"), *FIRMWARE.glob("zephyr/*"), FIRMWARE / "platformio.ini"]
if not HEX.exists() or any(s.stat().st_mtime > HEX.stat().st_mtime for s in sources):
    sys.exit("The firmware build is missing or older than its source. Build it first: "
             "cd firmware && ~/.platformio/penv/bin/pio run")

html = PAGE.read_text()
for name in ("path/path-tracer.js", "flash/flasher.js"):
    html = put(html, name, (ROOT / name).read_text().split("if (typeof module")[0])
image, built = read_hex(HEX), date.fromtimestamp(HEX.stat().st_mtime).isoformat()
html = put(html, "firmware", f'const FIRMWARE = {{ built: "{built}", size: {len(image)}, data:\n'
           f'"{base64.b64encode(image).decode()}" }};')
about = {"version": (ROOT / "VERSION").read_text().strip(),
         "notices": (ROOT / "LICENSE").read_text() + "\n" + (ROOT / "THIRD-PARTY-NOTICES.txt").read_text()}
html = put(html, "about", "const ABOUT = " + json.dumps(about).replace("</", "<\\/") + ";")
PAGE.write_text(html)
print(f"Version {about['version']}. Embedded {len(image)} bytes of firmware built {built}.")
