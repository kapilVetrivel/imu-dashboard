/* ---- Firmware installer ----
   Programs a XIAO nRF54LM20A (V1) or nRF54L15 from a web page. These boards have a
   second chip that works as a CMSIS-DAP debugger, which WebUSB can reach. Through it this halts the
   main chip, writes the firmware into its memory (RRAM), reads it back to check it,
   and restarts the board. The debugger itself is never changed, so a failed or
   interrupted install can always be repeated. */

const FLASH = {
  FICR_PART: 0x00FFC31C,
  FICR_ADDRESS: 0x00FFC3A4,  // Bluetooth address, which ends the board's name
  RRAMC_READY: 0x400,        // from the start of the memory controller
  RRAMC_CONFIG: 0x500,
  WRITE_ON: 0x101,           // writing on, one 16-byte line buffered
  LINE: 16,
  AIRCR: 0xE000ED0C, DHCSR: 0xE000EDF0, DEMCR: 0xE000EDFC,
  CTRL_AP: 2, CTRL_AP_ID: 0x32880000,
  CLOCK_HZ: 4000000,
  TIMEOUT_MS: 3000,
};
/* By the part number in the chip. */
const FLASH_CHIPS = {
  0x054BC20A: { kind: "nrf54lm20a", memory: 0x1FD000, rramc: 0x5004E000 },
  0x00054B15: { kind: "nrf54l15", memory: 0x17D000, rramc: 0x5004B000 },
};
const FLASH_CHOOSER = { filters: [{ vendorId: 0x2886, classCode: 0xFF }] }; // only boards with the debugger

/* code: "locked", "wrong-chip", "busy", "lost" or "failed" */
class FlashError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const flashPause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* The debugger's own protocol, one command at a time. */
class DebugLink {
  constructor(device) { this.device = device; }

  async open() {
    const { device } = this;
    try {
      await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      const isBulk = (e) => e.type === "bulk";
      const found = device.configuration.interfaces.find(({ alternate: a }) => a.interfaceClass === 0xFF
        && a.endpoints.some((e) => isBulk(e) && e.direction === "out") && a.endpoints.some((e) => isBulk(e) && e.direction === "in"));
      if (!found) throw new FlashError("wrong-chip", "This device has no debugger the page can use.");
      const [out, back] = ["out", "in"].map((way) => found.alternate.endpoints.find((e) => isBulk(e) && e.direction === way));
      await device.claimInterface(found.interfaceNumber);
      Object.assign(this, { number: found.interfaceNumber, out: out.endpointNumber, in: back.endpointNumber, size: 64 });
    } catch (error) {
      if (error instanceof FlashError) throw error;
      throw new FlashError("busy", `Can't open the board's debugger (${error.message}).`);
    }
    const size = await this.command([0x00, 0xFF]);
    if (size[1] === 2) this.size = Math.min(1024, size[2] | size[3] << 8);
    if ((await this.command([0x02, 1]))[1] !== 1) throw new FlashError("failed", "The debugger refused to start.");
    const hz = FLASH.CLOCK_HZ;
    await this.command([0x11, hz & 255, hz >> 8 & 255, hz >> 16 & 255, hz >> 24 & 255]);
    await this.command([0x04, 2, 200, 0, 0, 0]); // retry while the chip says "wait"
    await this.command([0x13, 0]);
  }

  async close() {
    const { device } = this;
    try { await this.command([0x03]); } catch {}
    try { await device.releaseInterface(this.number); } catch {}
    try { await device.close(); } catch {}
  }

  async command(bytes) {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new FlashError("lost", "The board stopped answering.")), FLASH.TIMEOUT_MS);
    });
    const talk = async () => {
      await this.device.transferOut(this.out, Uint8Array.from(bytes));
      const { data } = await this.device.transferIn(this.in, this.size);
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    };
    try {
      const talking = talk();
      talking.catch(() => {}); // it may fail later, after the timeout
      const answer = await Promise.race([talking, late]);
      if (answer[0] !== bytes[0]) throw new FlashError("lost", "The debugger gave an unexpected answer.");
      return answer;
    } catch (error) {
      if (error instanceof FlashError) throw error;
      throw new FlashError("lost", `The connection to the board was lost (${error.message}).`);
    } finally {
      clearTimeout(timer);
    }
  }
}

/* The main chip, seen through the debugger. */
class DebugTarget {
  constructor(link) { this.link = link; this.select = null; }

  static word(v) { return [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255]; }

  /* ap: register of an access port, otherwise of the debug port */
  async transfer(ap, read, register, value) {
    const request = (ap ? 1 : 0) | (read ? 2 : 0) | (register & 0xC);
    const r = await this.link.command([0x05, 0, 1, request, ...(read ? [] : DebugTarget.word(value))]);
    if (r[1] !== 1 || (r[2] & 0x1F) !== 1) {
      throw new FlashError("failed", `The chip refused a debug request (${ap ? "AP" : "DP"} ${register}, answer ${r[2]}).`);
    }
    return read ? new DataView(r.buffer, r.byteOffset + 3, 4).getUint32(0, true) : undefined;
  }
  readDp(register) { return this.transfer(false, true, register); }
  writeDp(register, value) { return this.transfer(false, false, register, value); }
  async choose(port, register) {
    const select = (port << 24 | register & 0xF0) >>> 0;
    if (select !== this.select) await this.writeDp(0x8, select);
    this.select = select;
  }
  async readAp(port, register) { await this.choose(port, register); return this.transfer(true, true, register); }
  async writeAp(port, register, value) { await this.choose(port, register); return this.transfer(true, false, register, value); }

  async sequence(bytes) {
    const r = await this.link.command([0x12, bytes.length * 8 & 255, ...bytes]);
    if (r[1] !== 0) throw new FlashError("failed", "The debugger couldn't signal the chip.");
  }

  async connect() {
    const ones = new Array(8).fill(0xFF);
    const wake = [0xFF, 0x92, 0xF3, 0x09, 0x62, 0x95, 0x2D, 0x85, 0x86, 0xE9, 0xAF, 0xDD, 0xE3, 0xA2, 0x0E, 0xBC, 0x19, 0xA0, 0x01];
    let problem;
    for (const start of [[...ones, 0x9E, 0xE7], wake]) { // the usual way in, then from the dormant state
      try {
        for (let n = 0; n < start.length; n += 16) await this.sequence(start.slice(n, n + 16));
        await this.sequence([...ones, 0x00]);
        await this.readDp(0x0);
        problem = null;
        break;
      } catch (error) {
        if (error.code === "lost") throw error;
        problem = error;
      }
    }
    if (problem) throw new FlashError("failed", "The main chip doesn't answer the debugger.");
    this.select = null;
    await this.writeDp(0x0, 0x1E); // clear old errors
    await this.writeDp(0x4, 0x50000000);
    for (let tries = 0; ((await this.readDp(0x4)) & 0xA0000000) >>> 0 !== 0xA0000000; tries++) {
      if (tries > 50) throw new FlashError("failed", "The chip's debug port didn't power up.");
      await flashPause(5);
    }
  }

  async prepareMemory() {
    const status = await this.readAp(0, 0x0);
    if (!(status & 0x40)) throw new FlashError("locked", "This board is locked against changes.");
    await this.writeAp(0, 0x0, 0xA2000012); // 32-bit accesses, address counting up
  }

  async read(address) { await this.writeAp(0, 0x4, address); return this.readAp(0, 0xC); }
  async write(address, value) { await this.writeAp(0, 0x4, address); return this.writeAp(0, 0xC, value); }

  /* Whole words. The address counter only works within 1 kB. */
  async block(address, bytes, read, onProgress) {
    const most = Math.floor((this.link.size - (read ? 4 : 5)) / 4), out = read ? new Uint8Array(bytes.length) : null;
    for (let at = 0; at < bytes.length;) {
      const kilobyte = Math.min(bytes.length, at + 1024 - (address + at) % 1024);
      await this.writeAp(0, 0x4, address + at);
      await this.choose(0, 0xC);
      while (at < kilobyte) {
        const words = Math.min(most, (kilobyte - at) / 4), part = bytes.subarray(at, at + words * 4);
        const r = await this.link.command([0x06, 0, words & 255, words >> 8, read ? 0x0F : 0x0D, ...(read ? [] : part)]);
        if ((r[1] | r[2] << 8) !== words || (r[3] & 0x1F) !== 1) {
          throw new FlashError("failed", `${read ? "Reading" : "Writing"} stopped at address 0x${(address + at).toString(16)}.`);
        }
        if (read) out.set(r.subarray(4, 4 + words * 4), at);
        at += words * 4;
      }
      onProgress?.(at / bytes.length);
    }
    return out;
  }

  async restart() {
    try { await this.write(FLASH.AIRCR, 0x05FA0004); } catch (error) { if (error.code === "lost") throw error; }
    await flashPause(20);
    for (let tries = 0; ; tries++) { // the port may refuse requests during the reset
      try {
        await this.writeDp(0x0, 0x1E);
        await this.prepareMemory();
        return;
      } catch (error) {
        if (error.code === "lost" || tries > 40) throw error;
        await flashPause(10);
      }
    }
  }

  /* Restarts the chip and stops it before its first instruction. */
  async haltAtStart() {
    await this.write(FLASH.DHCSR, 0xA05F0003);
    await this.write(FLASH.DEMCR, 1);
    await this.restart();
    for (let tries = 0; !((await this.read(FLASH.DHCSR)) & 0x20000); tries++) {
      if (tries > 50) throw new FlashError("failed", "The chip didn't stop for the update.");
      await flashPause(5);
    }
    await this.write(FLASH.DEMCR, 0);
  }

  async run() {
    await this.restart();
    await this.write(FLASH.DHCSR, 0xA05F0000); // let go of the processor
  }

  /* Erases the whole chip, which is the only way to open a locked one. */
  async unlock() {
    const { CTRL_AP: ap } = FLASH;
    if ((await this.readAp(ap, 0xFC)) !== FLASH.CTRL_AP_ID) throw new FlashError("wrong-chip", "This is not an nRF54L chip.");
    await this.writeAp(ap, 0x4, 0);
    await this.writeAp(ap, 0x4, 1);
    for (let tries = 0; ; tries++) {
      const status = await this.readAp(ap, 0x8); // 0 ready, 1 ready to reset, 2 busy, 3 error
      if (status === 1) break;
      if (status === 3 || tries > 300) throw new FlashError("failed", "The board couldn't be erased.");
      await flashPause(50);
    }
    await flashPause(10);
    await this.writeAp(ap, 0x0, 2);
    await flashPause(10);
    await this.writeAp(ap, 0x0, 0);
    await this.writeAp(ap, 0x4, 0);
    await flashPause(200);
    await this.connect();
  }
}

/* Reads which chip is behind the debugger and changes nothing.
   Returns { kind, part }, where kind is undefined for a chip it doesn't know. */
async function identifyChip(device) {
  const link = new DebugLink(device), target = new DebugTarget(link);
  try {
    await link.open();
    await target.connect();
    await target.prepareMemory();
    const part = await target.read(FLASH.FICR_PART);
    return { kind: FLASH_CHIPS[part]?.kind, part };
  } finally {
    await link.close();
  }
}

/* Installs firmware on a device from navigator.usb. `images` has the bytes, from
   address 0, for each kind of chip; the chip itself decides which one it gets.
   onStep(name, fraction): "connect", "erase", "write", "check", "restart".
   Returns { name, kind }: the board's Bluetooth name and its chip. Throws FlashError. */
async function installFirmware(device, images, { unlock = false, onStep = () => {} } = {}) {
  const link = new DebugLink(device), target = new DebugTarget(link);
  try {
    onStep("connect", 0);
    await link.open();
    await target.connect();
    try {
      await target.prepareMemory();
    } catch (error) {
      if (error.code !== "locked" || !unlock) throw error;
      onStep("erase", 0);
      await target.unlock();
      await target.prepareMemory();
    }
    const part = await target.read(FLASH.FICR_PART);
    const chip = FLASH_CHIPS[part], image = images[chip?.kind];
    if (!image) {
      throw new FlashError("wrong-chip", `This board has a different chip (0x${part.toString(16)}). Nothing was changed.`);
    }
    const padded = new Uint8Array(Math.ceil(image.length / FLASH.LINE) * FLASH.LINE).fill(0xFF);
    padded.set(image);
    if (!image.length || padded.length > chip.memory) throw new FlashError("failed", "The firmware doesn't fit this chip.");
    const address = await target.read(FLASH.FICR_ADDRESS);

    await target.haltAtStart();
    onStep("write", 0);
    await target.write(chip.rramc + FLASH.RRAMC_CONFIG, FLASH.WRITE_ON);
    await target.block(0, padded, false, (f) => onStep("write", f));
    for (let tries = 0; !((await target.read(chip.rramc + FLASH.RRAMC_READY)) & 1); tries++) {
      if (tries > 100) throw new FlashError("failed", "The chip's memory didn't finish writing.");
      await flashPause(5);
    }
    await target.write(chip.rramc + FLASH.RRAMC_CONFIG, 0);

    onStep("check", 0);
    const stored = await target.block(0, padded, true, (f) => onStep("check", f));
    if (stored.some((b, n) => b !== padded[n])) throw new FlashError("failed", "The firmware on the board doesn't match.");

    onStep("restart", 0);
    await target.run();
    return { name: `XIAO IMU ${(address & 0xFFFF).toString(16).toUpperCase().padStart(4, "0")}`, kind: chip.kind };
  } finally {
    await link.close();
  }
}

if (typeof module !== "undefined") module.exports = { installFirmware, identifyChip, FlashError, FLASH, DebugLink, DebugTarget };
