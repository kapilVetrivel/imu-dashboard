/* Runs the installer against a simulated board: a CMSIS-DAP debugger with an
   nRF54LM20A or nRF54L15 behind it, written from the protocol and chip documents and sharing no
   code with flasher.js.   Run: node test-flasher.js [xiao-imu-dashboard.html] */
const fs = require("fs");

class FakeBoard {
  constructor(options = {}) {
    Object.assign(this, { part: 0x054BC20A, config: 0x5004E500, size: 0x1FD000, locked: false, cutAfter: Infinity, stuckBit: -1, packet: 64, hang: false, inUse: false }, options);
    this.memory = new Map(); // words
    for (let a = 0; a < 0x30000; a += 4) this.memory.set(a, 0xDEADBEEF);
    this.regs = new Map([[0x00FFC31C, this.part], [0x00FFC3A4, 0x6142A00F], [this.config - 0x100, 1], [0xE000EDF0, 0]]);
    this.dp = { select: 0, power: 0, sticky: false }; this.csw = 0; this.tar = 0; this.ctrl = {};
    this.halted = false; this.ran = false; this.erased = false; this.commands = 0; this.opened = this.claimed = false; this.line = [];
  }
  async open() { if (this.inUse) throw new Error("Access denied."); this.opened = true; }
  get configuration() {
    const ep = (endpointNumber, direction, type) => ({ endpointNumber, direction, type });
    return { interfaces: [
      { interfaceNumber: 0, alternate: { interfaceClass: 3, endpoints: [ep(1, "in", "interrupt"), ep(1, "out", "interrupt")] } },
      { interfaceNumber: 1, alternate: { interfaceClass: 255, endpoints: [ep(2, "out", "bulk"), ep(3, "in", "bulk")] } }] };
  }
  async claimInterface(n) { if (n !== 1) throw new Error("wrong interface"); this.claimed = true; }
  async releaseInterface() { this.claimed = false; }
  async close() { this.opened = false; }
  async transferOut(ep, data) {
    if (ep !== 2 || !this.claimed) throw new Error("bad endpoint");
    if (data.length > this.packet) throw new Error("packet too long");
    if (++this.commands > this.cutAfter) throw new Error("The device was disconnected.");
    this.answer = this.handle(data);
  }
  async transferIn() {
    if (this.hang && this.commands > 40) return new Promise(() => {});
    return { data: new DataView(Uint8Array.from(this.answer).buffer) };
  }
  handle(d) {
    const le = (n, i) => (d[i] | d[i + 1] << 8 | d[i + 2] << 16 | d[i + 3] << 24) >>> 0;
    const word = (v) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
    switch (d[0]) {
      case 0x00: return [0, 2, this.packet & 255, this.packet >> 8];
      case 0x02: return [2, 1];
      case 0x05: {
        const r = this.access(d[3], le(4, 4));
        return [5, r.ok ? 1 : 0, r.ok ? 1 : 4, ...(d[3] & 2 ? word(r.value || 0) : [])];
      }
      case 0x06: {
        const count = d[2] | d[3] << 8, out = [];
        for (let n = 0; n < count; n++) {
          const r = this.access(d[4], d[4] & 2 ? 0 : le(4, 5 + 4 * n));
          if (!r.ok) return [6, n & 255, n >> 8, 4, ...out];
          if (d[4] & 2) out.push(...word(r.value));
        }
        return [6, count & 255, count >> 8, 1, ...out];
      }
      default: return [d[0], 0];
    }
  }
  access(request, value) {
    const read = !!(request & 2), reg = request & 0xC;
    if (!(request & 1)) { // debug port
      if (read) return { ok: true, value: reg === 0 ? 0x6BA02477 : reg === 4 ? this.dp.power : 0 };
      if (reg === 0) this.dp.sticky = false;
      if (reg === 4) this.dp.power = value & 0x50000000 ? 0xF0000000 : 0;
      if (reg === 8) this.dp.select = value;
      return { ok: true };
    }
    if (this.dp.sticky) return { ok: false };
    const port = this.dp.select >>> 24, full = this.dp.select & 0xF0 | reg;
    if (port === 2) {
      if (read) {
        if (full === 0xFC) return { ok: true, value: 0x32880000 };
        if (full === 0x8) return { ok: true, value: this.erasing ? (--this.erasing ? 2 : 1) : this.erased ? 1 : 0 };
        return { ok: true, value: 0 };
      }
      if (full === 4 && value === 1) { this.erasing = 4; this.erased = true; this.memory.clear(); }
      if (full === 0 && value === 2 && this.erased) this.locked = false;
      return { ok: true };
    }
    if (full === 0) { if (read) return { ok: true, value: this.csw | (this.locked ? 0 : 0x40) }; this.csw = value; return { ok: true }; }
    if (this.locked) { this.dp.sticky = true; return { ok: false }; }
    if (full === 4) { this.tar = value; return { ok: true }; }
    const at = this.tar;
    if (this.csw & 0x10) this.tar = (at & ~1023 | at + 4 & 1023) >>> 0; // wraps within 1 kB
    return read ? { ok: true, value: this.load(at) } : { ok: this.store(at, value) };
  }
  load(a) {
    if (a === 0xE000EDF0) return (this.halted ? 0x20000 : 0) | 1;
    return this.regs.get(a) ?? this.memory.get(a) ?? 0xFFFFFFFF;
  }
  store(a, v) {
    if (a === 0xE000EDF0) { this.halted = !!(v & 2); if (v === 0xA05F0000) this.ran = true; this.released = !(v & 1); }
    else if (a === 0xE000ED0C && v === 0x05FA0004) { this.halted = !!(this.regs.get(0xE000EDFC) & 1); this.regs.set(this.config, 0); this.csw = 0; }
    else if (a < this.size) {
      if (this.regs.get(this.config) !== 0x101 || !this.halted) { this.dp.sticky = true; return false; }
      this.line.push([a, v]); // a 16-byte line is stored only once it is complete
      if ((a & 15) === 12) { for (const [b, w] of this.line) this.memory.set(b, b === this.stuckBit ? (w ^ 1) >>> 0 : w); this.line = []; }
    } else this.regs.set(a, v);
    return true;
  }
  holds(image) { return image.every((b, n) => ((this.memory.get(n & ~3) ?? 0xFFFFFFFF) >>> 8 * (n & 3) & 255) === b); }
}
module.exports = { FakeBoard };

if (require.main === module) (async () => {
  const page = process.argv[2];
  let api = require("./flasher.js"), images = {
    nrf54lm20a: Uint8Array.from({ length: 5003 }, (_, n) => n * 7 ^ n >> 5), nrf54l15: Uint8Array.from({ length: 4001 }, (_, n) => n * 5 ^ n >> 3) };
  if (page) { // the copy inside the dashboard, with the real firmware
    const html = fs.readFileSync(page, "utf8"), cut = (n) => html.split(`/* >>> ${n} */`)[1].split(`/* <<< ${n} */`)[0];
    api = new Function(`${cut("flash/flasher.js")}${cut("firmware")} return { installFirmware, identifyChip, FlashError, FIRMWARE };`)();
    for (const kind in images) images[kind] = new Uint8Array(Buffer.from(api.FIRMWARE.images[kind], "base64"));
  }
  const image = images.nrf54lm20a, L15 = { part: 0x00054B15, config: 0x5004B500, size: 0x17D000 };
  let failed = 0;
  const check = (name, ok, note = "") => { console.log(ok ? "PASS" : "FAIL", name, note); if (!ok) failed++; };
  const run = async (options, how) => {
    const board = options instanceof FakeBoard ? options : new FakeBoard(options), steps = [];
    let result, error;
    try { result = await api.installFirmware(board, images, { ...how, onStep: (s) => { if (steps.at(-1) !== s) steps.push(s); } }); } catch (e) { error = e; }
    return { board, result, error, steps, code: error?.code };
  };
  const clean = (b) => !b.opened && !b.claimed;

  let r = await run({});
  check("a normal install stores every byte", !r.error && r.board.holds(image), r.error?.message);
  check("the board is let go and running, with writing off", r.board.released && !r.board.halted && r.board.regs.get(0x5004E500) === 0 && clean(r.board));
  check("the name comes from the board's address", r.result?.name === "XIAO IMU A00F", r.result?.name);
  check("steps are reported in order", r.steps.join() === "connect,write,check,restart");
  check("memory after the firmware is untouched", r.board.memory.get(Math.ceil(image.length / 16) * 16) === 0xDEADBEEF);
  r = await run({ packet: 512 });
  check("a debugger with bigger packets works", !r.error && r.board.holds(image), r.error?.message);
  r = await run(L15);
  check("an nRF54L15 gets its own firmware", !r.error && r.board.holds(images.nrf54l15) && r.result.kind === "nrf54l15" && r.board.released, r.error?.message);
  r = await run({ ...L15, config: 0x5004E500 });
  check("the memory controller is the chip's own", !!r.error);
  let board = new FakeBoard(L15), seen = await api.identifyChip(board);
  check("checking a board tells its chip and changes nothing", seen.kind === "nrf54l15" && !board.halted && board.memory.get(0) === 0xDEADBEEF && clean(board));
  board = new FakeBoard({ part: 0x00054B05 }); seen = await api.identifyChip(board);
  check("an unknown chip is reported as unknown", seen.kind === undefined && clean(board));
  r = await run({ part: 0x00054B05 });
  check("another chip is refused before any change", r.code === "wrong-chip" && r.board.memory.get(0) === 0xDEADBEEF && clean(r.board));
  r = await run({ locked: true });
  check("a locked board is not erased without asking", r.code === "locked" && !r.board.erased && clean(r.board), r.code);
  r = await run(r.board, { unlock: true });
  check("a locked board installs after agreeing", !r.error && r.board.erased && r.board.holds(image), r.error?.message);
  r = await run({}, { unlock: true });
  check("an open board is never erased", !r.error && !r.board.erased);
  r = await run({ stuckBit: 0x400 });
  check("a wrong byte in memory is caught", r.code === "failed" && /match/.test(r.error.message) && clean(r.board));
  r = await run({ cutAfter: 120 });
  check("unplugging is reported", r.code === "lost" && !r.board.opened, r.error?.message);
  r.board.cutAfter = Infinity; r.board.line = [];
  r = await run(r.board);
  check("and the install can be repeated", !r.error && r.board.holds(image), r.error?.message);
  r = await run({ hang: true });
  check("a board that stops answering times out", r.code === "lost");
  r = await run({ inUse: true });
  check("a debugger in use is reported", r.code === "busy", r.error?.message);
  process.exit(failed ? 1 : 0);
})();
