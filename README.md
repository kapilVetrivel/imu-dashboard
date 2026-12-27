# Motion dashboard for the XIAO board

**Move a tiny circuit board in your hand and watch it move on your screen, live.**

### ▶ [Open the dashboard](https://kapilvetrivel.github.io/imu-dashboard/)

Use Google Chrome or Microsoft Edge on a computer. There is nothing to install.

[![Latest version](https://img.shields.io/github/v/release/kapilVetrivel/imu-dashboard?label=latest%20version)](https://github.com/kapilVetrivel/imu-dashboard/releases/latest)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

![The dashboard showing the board in 3D, with its tilt and turn as angles](docs/orientation.png)

The board has a motion sensor inside, like the one in your phone. This project shows what
the sensor feels, in your web browser.

## What you can do

| See how it is tilted | Draw in the air |
|:---:|:---:|
| <img src="docs/orientation.png" alt="3D board with angles" width="400"> | <img src="docs/path.png" alt="A triangle drawn in the air" width="400"> |
| Turn the board and the 3D picture follows | Move your hand and see the path in 3D |

| See the sounds around it | Watch the sensor |
|:---:|:---:|
| <img src="docs/sound.png" alt="Loudness of each pitch, now and over the last ten seconds" width="400"> | <img src="docs/data.png" alt="Live graphs" width="400"> |
| See how loud each pitch is, live | Live graphs of every movement |

*The pictures show example data.*

The microphone is on only while the **Sound** tab is open, and the sound itself never leaves
the board.

## What you need

- A **supported board** from the list below
- A **USB cable** that carries data, not only power
- A **computer** with **Google Chrome** or Microsoft Edge (Safari and Firefox won't work)

You don't need to write any code.

### Supported boards

The board needs a motion sensor, which only the **Sense** boards have.

| Board | Does it work? |
|---|---|
| XIAO nRF54LM20A Sense, version 1 | ✅ Yes |
| XIAO nRF54L15 Sense | 🧪 Should work, not yet tried on a real board |
| XIAO nRF52840 Sense | 🧪 Should work, not yet tried on a real board |
| XIAO MG24 Sense | ⏳ Not yet |
| XIAO nRF54LM20A Sense, version 2 | ⏳ Not yet |
| Every other XIAO | ❌ No motion sensor |

**Not sure which one you have?** Plug it in, open the dashboard and press **Check my board**.

## Get started

**1. [Open the dashboard](https://kapilvetrivel.github.io/imu-dashboard/)** in Google Chrome.

**2. Plug in the board, press "Install firmware" and pick your board.** This puts the dashboard's program on
the board, replacing what was there. You only do it once per board, and it takes a few seconds.

**3. Press "USB cable"** and choose your board.

![The start screen, with the Bluetooth, USB cable, Check my board and Install firmware buttons](docs/connect.png)

**4. Press "Calibrate"** and follow the pictures. It takes about a minute and makes everything
more accurate.

That's it. Pick up the board and move it!

> **No internet where you'll use it?** [Download the dashboard](https://github.com/kapilVetrivel/imu-dashboard/releases/latest/download/xiao-imu-dashboard.html)
> and open the file in Chrome. It works the same way. Calibrate your board again there,
> because each copy keeps its own calibrations.

> **Want to go wireless?** Power the board from a battery or power bank and choose
> **Bluetooth** instead. Attach the small antenna that comes with the board first.

## Draw in the air

1. Open the **Hand path** tab.
2. Hold the board still until it says **Ready**.
3. Draw a shape, about one second per side. Pause briefly at each corner.
4. Hold still again, and your shape appears.

## Something not working?

| Problem | Try this |
|---|---|
| The board isn't in the USB list | Try another cable. Many only charge. |
| The board isn't in the Bluetooth list | Check the antenna, then turn your computer's Bluetooth off and on and restart Chrome. |
| It connects, but no data arrives | Press **Install firmware**, and close other programs or tabs using the board. |
| The **Sound** tab stays empty | Press **Install firmware**. Older firmware can't use the microphone. |
| The 3D board points the wrong way | Press **Face forward**. If it still looks wrong, press **Calibrate**. |
| The board slowly turns by itself | This is normal, as the sensor has no compass. Press **Face forward**. |

## Is my version the latest?

The [web page](https://kapilvetrivel.github.io/imu-dashboard/) always is. If you downloaded
the file, compare the version number at its bottom with the
[newest release](https://github.com/kapilVetrivel/imu-dashboard/releases/latest), and download
it again to update. [What changed in each version](CHANGELOG.md)

## Words you may meet

- **Pitch:** the USB end tips up or down, like nodding "yes".
- **Roll:** it leans to one side, like tilting your head.
- **Yaw:** it turns left or right, like shaking your head "no".
- **IMU:** the motion sensor. It feels movement and turning.
- **Firmware:** the program that runs on the board.

## Want to know more?

- [Technical notes](docs/TECHNICAL.md): how it works, and how to change it
- [How the air drawing works](path/NOTES.md), and how accurate it is
- [Report a problem or suggest something](https://github.com/kapilVetrivel/imu-dashboard/issues)

## Credits and license

Built by [Kapil Vetrivel](https://github.com/kapilVetrivel), with help from
[Claude Code](https://claude.com/claude-code). Thanks to:

- [VQF](https://github.com/dlaidig/vqf) by Daniel Laidig and Thomas Seel, the method for
  finding how the board is turned
- the [1€ filter](https://gery.casiez.net/1euro/) by Géry Casiez, Nicolas Roussel and Daniel
  Vogel, the idea behind "Reduce noise"
- [Zephyr](https://www.zephyrproject.org), [nrfx](https://github.com/NordicSemiconductor/nrfx)
  and [picolibc](https://github.com/picolibc/picolibc), the open-source code inside the firmware
- [CMSIS-DSP](https://github.com/ARM-software/CMSIS-DSP) by Arm, which works out the sound spectrum

Free to use, change and share under the [MIT License](LICENSE). The open-source code inside
the firmware keeps [its own licenses](THIRD-PARTY-NOTICES.txt). This project is not made or
endorsed by Seeed Studio or Nordic Semiconductor.
