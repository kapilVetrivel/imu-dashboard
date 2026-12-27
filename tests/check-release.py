"""Checks that VERSION, CHANGELOG.md, the notices and the dashboard file agree, then prints
the release notes. Run: python3 tests/check-release.py [tag, such as v1.0.0]"""
import json
import re
import sys
from pathlib import Path

root = Path(__file__).parent.parent
version = (root / "VERSION").read_text().strip()
page = (root / "xiao-imu-dashboard.html").read_text()
about = re.search(r"^const ABOUT = (.*);$", page, re.M)
about = json.loads(about[1]) if about else {}
notes = re.search(rf"^## {re.escape(version)} .*?\n(.*?)(?=^## |\Z)", (root / "CHANGELOG.md").read_text(), re.M | re.S)
legal = (root / "LICENSE").read_text() + "\n" + (root / "THIRD-PARTY-NOTICES.txt").read_text()

if len(sys.argv) > 1 and sys.argv[1] != f"v{version}":
    sys.exit(f"The tag is {sys.argv[1]}, but VERSION says {version}.")
if about.get("version") != version or about.get("notices") != legal:
    sys.exit("The dashboard file is out of date. Run: python3 embed.py")
for name in ("path/path-tracer.js", "flash/flasher.js"):
    if (root / name).read_text().split("if (typeof module")[0].rstrip() not in page:
        sys.exit(f"{name} in the dashboard file is out of date. Run: python3 embed.py")
if not notes:
    sys.exit(f"CHANGELOG.md has no section for {version}.")
print(notes[1].strip())
print("\n**To use it:** download `xiao-imu-dashboard.html` below and open it in Google Chrome.")
