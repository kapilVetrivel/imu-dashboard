# Technical notes

For people who want to change the project or know how it works. To just use it, see the
[main page](../README.md).

## Using the dashboard file

Open `xiao-imu-dashboard.html` in Google Chrome or Microsoft Edge on a computer. It
needs no server and no internet. Safari and Firefox can't reach the board, and Brave
has these features turned off by default.

- USB cable: press "USB cable" and choose the XIAO. Later visits connect by themselves.
- Bluetooth: power the board from anything, press "Bluetooth" and choose "XIAO IMU" plus
  four characters. The blue LED is on while a computer is connected. The page reconnects
  by itself after a dropout, but Chrome asks you to choose the board again after a reload.
  One computer or tab at a time.
- Board missing from the Bluetooth list: check that its external antenna is attached (it
  has none built in), then quit Chrome and turn the computer's Bluetooth off and on.
  "Show every nearby Bluetooth device" appears after a failed search. The macOS Bluetooth
  settings usually don't list the board, even when it works.

Once a board is connected, the page shows a 3D view of it. The "Live data" button opens
the plots and values in a floating window: drag its title bar or press ⇄ to move it, drag
its corner to resize it, and press Esc to close it. Readings that stopped arriving are
faded and marked "not live". This is only in this version.

Press Calibrate the first time and follow the guide: six positions, two seconds
each. It corrects the accelerometer's offset and scale and the gyro's offset, and
learns which way the sensor sits on the board. ("USB end is up" does only the last
part.) The result is saved in that browser for each board, by the ID the board sends:
calibrate each board once, and again in another browser or on another computer.

- Method: the six-axis part of VQF (Laidig and Seel, 2023, arXiv:2203.17024),
  which also learns the gyro's offset whenever the board is still for two seconds.
- The 3D view and the dials show pitch, roll and yaw from the dashed reference: level and forward, or any
  pose after "Set this pose as zero". "Face forward" goes back to level.
- "Reduce noise" (in Live data, on by default) smooths what is shown: strongly when the
  board is still, hardly at all when it moves. Orientation, calibration and hand path
  use the untouched readings.
- Pitch and roll do not drift. Yaw does, slowly, because the sensor has no
  compass; press "Face forward" to reset it.

The "Hand path" tab traces hand moves in 3D: hold still, move for 1 to 3 seconds, hold
still for about a second and a half. For a longer path, up to 20 seconds, make strokes of
about a second and pause for half a second at each corner: drift is corrected at every
pause, and small rings mark them. Calibrate first. See [the path notes](../path/NOTES.md) for the method and
accuracy.

## Set up more boards

Press "Install firmware" in `xiao-imu-dashboard.html`, plug in a board and choose it. It
takes about four seconds per board. The firmware is inside the file, so nothing else needs
to be installed. An interrupted install can be repeated. The nRF52840 Sense has no debugger,
so press its reset button twice first; its own bootloader then takes the firmware.

The page shows each board's Bluetooth name ("XIAO IMU" plus four characters) and keeps a
calibration for each. Boards with firmware from before 26 December 2026 don't send their
ID, so install the new firmware on them before calibrating.

## Change the firmware

```bash
cd firmware && ~/.platformio/penv/bin/pio run
```

Then run `python3 embed.py` to put the new firmware into `xiao-imu-dashboard.html`. It also
copies in `path/path-tracer.js` and the files from `flash/`.

After any change, run every test (it needs Node.js, not the board):

```bash
sh tests/run.sh
```

One source builds for three boards, all with the LSM6DS3TR-C sensor: nRF54LM20A Sense V1,
nRF54L15 Sense and nRF52840 Sense. Only the first has been tried on a real board. What differs
is in `firmware/zephyr/boards/`. The nRF54LM20A Sense V2 has a different sensor and upload method.

To add a board: add its build to `firmware/platformio.ini` and `embed.py`, its name to `BOARDS`
in `flash/boards.js` (with `tested: false` until it has run on a real one), and its kind to
`firmware/src/main.c`.

## Release a new version

1. Put the new number in `VERSION` and describe the change in `CHANGELOG.md`.
2. If firmware libraries changed, update `THIRD-PARTY-NOTICES.txt`.
3. Run `python3 embed.py`, `sh tests/run.sh` and `python3 tests/check-release.py`.
4. Commit and push to `main`.

GitHub then runs the tests, adds the tag and publishes the release with the dashboard file
attached. It also puts the newest release on the website,
https://kapilvetrivel.github.io/imu-dashboard/. A push that leaves `VERSION` alone makes no
new release. The website needs Settings > Pages > Source set to "GitHub Actions" once.

## How it works

`firmware/src/imu.c` collects 833 measurements a second in the sensor's own buffer and
averages every 17, allowing for the board turning meanwhile. `firmware/src/main.c` sends
the averages, about 49 a second, as checksummed lines, and the board's ID and kind once a second.
`dashboard/serve.py` checks them and relays them to `dashboard/index.html`.

`flash/flasher.js` installs firmware from the page: over WebUSB it drives the board's
CMSIS-DAP debugger to halt the chip, write its memory, read it back and restart it. The chip's
part number decides which firmware it gets. `flash/serial-installer.js` does the nRF52840 through
its bootloader and Web Serial. `flash/boards.js` tells boards apart for "Check my board".

- Range: ±8 g and ±2000 °/s.
- The board sends uncalibrated values; only `xiao-imu-dashboard.html` can correct them.
- Keep the rate near 50 Hz unless you re-measure delay. The board's USB serial bridge
  holds data back for seconds when the gaps between lines get short (100 Hz did this).
- An LED blinks once a second while data is streaming.
- `firmware/src/ble.c` sends the same lines over Bluetooth, using the Nordic UART
  Service, at the same time as USB. Twice a second it
  adds `$SIG,dBm*CK`, the strength at which the board receives the computer, because web
  pages can't read that themselves. There is no pairing or encryption: anyone in range
  can connect and read the sensor values.

## Older versions

`artifact/index.html` is an early version made to run as an app inside Claude. The one below
uses a local server. Neither has the newer features.

Plug in the board, then:

```bash
python3 dashboard/serve.py
```

Open http://localhost:8000. The script finds the board by itself and reconnects
if it is unplugged. If you have several serial devices, choose one with
`--serial /dev/cu.usbmodemXXXX`.

Only one program can use the serial port reliably at a time, so close any serial
monitor first.

