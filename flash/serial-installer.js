/* ---- Firmware installer for the nRF52840 ----
   This board has no debugger. Its own bootloader, which starts when the reset button
   is pressed twice, takes firmware over the USB serial port. The packets are the same
   as those of Seeed's upload tool (adafruit-nrfutil). The bootloader checks the
   firmware before it runs it and can't be overwritten this way, so a failed install
   can always be repeated. */

const SERIAL_INSTALL = {
  START: 3, INIT: 1, DATA: 4, STOP: 5,
  APPLICATION: 4,
  PACKET: 512,
  PAGE: 4096,
  ERASE_MS: 90, WRITE_MS: 103,   // for each page, as Seeed's tool allows
  MEMORY_SIZE: 0xC5000,
  ANSWER_MS: 4000,
};
const BOOTLOADER_CHOOSER = { filters: [{ usbVendorId: 0x2886, usbProductId: 0x0045 }, { usbVendorId: 0x2886, usbProductId: 0x0044 }] };

function serialCrc(bytes) {
  let crc = 0xFFFF;
  for (const b of bytes) {
    crc = (crc >> 8 | crc << 8) & 0xFFFF;
    crc ^= b;
    crc ^= (crc & 0xFF) >> 4;
    crc ^= crc << 12 & 0xFFFF;
    crc ^= (crc & 0xFF) << 5;
  }
  return crc;
}
const little = (value, size) => Array.from({ length: size }, (_, n) => value >>> 8 * n & 255);

/* A packet with its header and check value, between two 0xC0 marks. */
function serialPacket(sequence, body) {
  const head = [sequence | (sequence + 1) % 8 << 3 | 0xC0, 14 | (body.length & 15) << 4, body.length >> 4 & 255];
  const inside = [...head, -(head[0] + head[1] + head[2]) & 255, ...body];
  inside.push(...little(serialCrc(inside), 2));
  return Uint8Array.from([0xC0, ...inside.flatMap((b) => b === 0xC0 ? [0xDB, 0xDC] : b === 0xDB ? [0xDB, 0xDD] : [b]), 0xC0]);
}

/* Installs `firmware` (bytes, from the application's start) through a port from
   navigator.serial. onStep(name, fraction): "connect", "write", "restart".
   `pause` is there for the tests. Throws FlashError. */
async function installOverSerial(port, firmware, { onStep = () => {}, pause = flashPause } = {}) {
  const S = SERIAL_INSTALL;
  const image = new Uint8Array(Math.ceil(firmware.length / 4) * 4).fill(0xFF); // whole words
  image.set(firmware);
  if (!image.length || image.length > S.MEMORY_SIZE) throw new FlashError("failed", "The firmware doesn't fit this chip.");
  onStep("connect", 0);
  try {
    await port.open({ baudRate: 115200 });
  } catch (error) {
    throw new FlashError("busy", `Can't open the board's USB port (${error.message}).`);
  }
  const reader = port.readable.getReader(), writer = port.writable.getWriter();
  let received = [], heard = () => {}, ended = false;
  const listening = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        received.push(...value);
        heard();
      }
    } catch {}
    ended = true;
    heard();
  })();

  /* The bootloader answers each packet with the number of the next one it wants. */
  const answered = async (wanted) => {
    const until = Date.now() + S.ANSWER_MS;
    for (;;) {
      const from = received.indexOf(0xC0), to = received.indexOf(0xC0, from + 1);
      if (from >= 0 && to === from + 1) { received.splice(0, to); continue; } // the end of one, the start of the next
      if (from >= 0 && to > 0) {
        const [, first] = received.splice(0, to + 1).slice(from);
        if ((first >> 3 & 7) === wanted) return;
        continue;
      }
      if (ended) throw new FlashError("lost", "The connection to the board was lost.");
      const left = until - Date.now();
      if (left <= 0) throw new FlashError("lost", "The board didn't answer.");
      let timer;
      await new Promise((resolve) => { heard = resolve; timer = setTimeout(resolve, left); });
      clearTimeout(timer);
    }
  };
  let sequence = 0;
  const send = async (kind, body) => {
    sequence = (sequence + 1) % 8;
    try {
      await writer.write(serialPacket(sequence, [...little(kind, 4), ...body]));
    } catch (error) {
      throw new FlashError("lost", `The connection to the board was lost (${error.message}).`);
    }
    await answered((sequence + 1) % 8);
  };

  try {
    await pause(100);
    await port.setSignals({ dataTerminalReady: false });
    await pause(50);
    await port.setSignals({ dataTerminalReady: true });
    await pause(100);
    await send(S.START, [...little(S.APPLICATION, 4), ...little(0, 4), ...little(0, 4), ...little(image.length, 4)]);
    onStep("write", 0);
    await pause(Math.max(500, (Math.floor(image.length / S.PAGE) + 1) * S.ERASE_MS));
    // any device type, revision and version; one entry, "any" radio firmware; then the check value
    await send(S.INIT, [...little(0xFFFFFFFF, 4), ...little(0xFFFFFFFF, 4), ...little(1, 2), ...little(0xFFFE, 2), ...little(serialCrc(image), 2), 0, 0]);
    for (let at = 0, n = 0; at < image.length; at += S.PACKET, n++) {
      await send(S.DATA, image.subarray(at, at + S.PACKET));
      if (n % 8 === 0) await pause(S.WRITE_MS);
      onStep("write", Math.min(1, (at + S.PACKET) / image.length));
    }
    await pause(S.WRITE_MS);
    onStep("restart", 0);
    await send(S.STOP, []);
    await pause(S.ERASE_MS + S.WRITE_MS);
  } finally {
    await reader.cancel().catch(() => {});
    await listening;
    reader.releaseLock();
    writer.releaseLock();
    await port.close().catch(() => {});
  }
}

if (typeof module !== "undefined") module.exports = { installOverSerial, serialPacket, serialCrc };
