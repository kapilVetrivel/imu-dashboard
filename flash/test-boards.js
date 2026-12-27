/* Runs the nRF52840 installer against a simulated bootloader and against a recording
   of Seeed's own tool, and checks the board list.  Run: node test-boards.js [page.html] */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const page = process.argv[2];
const files = ["flasher.js", "serial-installer.js", "boards.js"];
const names = "{ installOverSerial, judgeBoard, BOARDS, USB_BOARDS, FlashError";
let source, firmware = "";
if (page) {
  const html = fs.readFileSync(page, "utf8"), cut = (n) => html.split(`/* >>> ${n} */`)[1].split(`/* <<< ${n} */`)[0];
  source = files.map((f) => cut(`flash/${f}`)).join("\n") + cut("firmware"); firmware = ", FIRMWARE";
} else source = files.map((f) => fs.readFileSync(path.join(__dirname, f), "utf8").split("if (typeof module")[0]).join("\n");
const api = new Function(`${source} return ${names}${firmware} };`)();
const testImage = Uint8Array.from({ length: 5003 }, (_, n) => n * 7 ^ n >> 5);

/* The other end, written from the protocol rather than from the installer. */
function crc16(bytes) { // CRC-16/CCITT-FALSE, one bit at a time
  let c = 0xFFFF;
  for (const b of bytes) { c ^= b << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000 ? c << 1 ^ 0x1021 : c << 1) & 0xFFFF; }
  return c;
}
class FakeBootloader {
  constructor(options = {}) { Object.assign(this, { cutAfter: Infinity, silentAfter: Infinity, spoil: false, inUse: false }, options);
    this.sent = []; this.packets = 0; this.expect = 1; this.data = []; this.started = null; this.running = false; this.isOpen = false; this.problems = []; }
  async open({ baudRate }) {
    if (this.inUse) throw new Error("port is busy");
    this.isOpen = true; this.baud = baudRate;
    this.readable = new ReadableStream({ start: (c) => { this.out = c; } });
    this.writable = new WritableStream({ write: (bytes) => this.take(bytes) });
  }
  async setSignals() {}
  async close() { if (this.readable.locked || this.writable.locked) throw new Error("locked"); this.isOpen = false; }
  take(bytes) {
    if (++this.packets > this.cutAfter) { try { this.out.error(new Error("gone")); } catch {} throw new Error("The device has been lost."); }
    this.sent.push(...bytes);
    if (this.packets > this.silentAfter) return;
    const plain = [];
    for (let i = 1; i < bytes.length - 1; i++) plain.push(bytes[i] === 0xDB ? (bytes[++i] === 0xDC ? 0xC0 : 0xDB) : bytes[i]);
    const crc = plain.pop() << 8 | plain.pop(), length = plain[1] >> 4 | plain[2] << 4, body = plain.slice(4);
    if (crc16(plain) !== crc || (plain[0] + plain[1] + plain[2] + plain[3] & 255) || body.length !== length || (plain[0] & 7) !== this.expect) this.problems.push(`packet ${this.packets}`);
    this.expect = (this.expect + 1) % 8;
    const word = (at) => Buffer.from(body).readUInt32LE(at);
    if (word(0) === 3) this.started = { mode: word(4), radio: word(8), boot: word(12), app: word(16) };
    if (word(0) === 1) this.crc = body[16] | body[17] << 8;
    if (word(0) === 4) this.data.push(...body.slice(4));
    if (word(0) === 5) this.running = this.data.length === this.started.app && crc16(this.data) === this.crc && !this.spoil;
    const answer = [0xC0, this.expect << 3, 0, 0, -(this.expect << 3) & 255, 0xC0];
    this.out.enqueue(Uint8Array.from(answer.slice(0, 2))); this.out.enqueue(Uint8Array.from(answer.slice(2))); // in two pieces
  }
}
let failed = 0;
const check = (name, ok, note = "") => { console.log(ok ? "PASS" : "FAIL", name, note); if (!ok) failed++; };
(async () => {
  const run = async (options, image = testImage) => {
    const board = new FakeBootloader(options), steps = []; let error;
    try { await api.installOverSerial(board, image, { pause: async () => {}, onStep: (s) => { if (steps.at(-1) !== s) steps.push(s); } }); } catch (e) { error = e; }
    return { board, error, steps };
  };
  let r = await run({});
  const recording = JSON.parse(fs.readFileSync(path.join(__dirname, "nrfutil-recording.json"), "utf8"));
  check("sends exactly what Seeed's tool sends", crypto.createHash("sha256").update(Uint8Array.from(r.board.sent)).digest("hex") === recording.sha256, `${r.board.sent.length} bytes`);
  check("the bootloader accepts every packet", !r.error && !r.board.problems.length && r.board.running, r.error?.message || r.board.problems.join());
  check("only the application is replaced", r.board.started.mode === 4 && !r.board.started.radio && !r.board.started.boot);
  check("steps are reported and the port is closed", r.steps.join() === "connect,write,restart" && !r.board.isOpen, r.steps.join());
  const odd = Uint8Array.from({ length: 1536 }, (_, n) => n % 2 ? 0xC0 : 0xDB);
  r = await run({}, odd);
  check("marker bytes inside the firmware survive", r.board.running && Buffer.compare(Buffer.from(r.board.data), Buffer.from(odd)) === 0);
  r = await run({ cutAfter: 5 });
  check("unplugging is reported", r.error?.code === "lost" && !r.board.isOpen, r.error?.message);
  r = await run({ silentAfter: 3 });
  check("a silent board times out", r.error?.code === "lost" && !r.board.isOpen, r.error?.message);
  r = await run({ inUse: true });
  check("a port in use is reported", r.error?.code === "busy");
  r = await run({}, new Uint8Array(0));
  check("empty firmware is refused", r.error?.code === "failed");
  r = await run({}, new Uint8Array(0xC5001));
  check("firmware that would reach the bootloader is refused", r.error?.code === "failed" && r.board.packets === 0);
  if (page) {
    for (const kind of Object.keys(api.BOARDS)) check(`the page has firmware for ${kind}`, api.FIRMWARE.images[kind]?.length > 100000);
    const image = new Uint8Array(Buffer.from(api.FIRMWARE.images.nrf52840, "base64")), view = new DataView(image.buffer);
    check("the nRF52840 firmware is built to start after the bootloader", view.getUint32(0, true) >>> 20 === 0x200 && view.getUint32(4, true) > 0x27000 && view.getUint32(4, true) < 0x27000 + image.length);
    r = await run({}, image);
    check("the real nRF52840 firmware installs", !r.error && r.board.running, r.error?.message);
  }
  const judge = (v, p, name, chip) => api.judgeBoard({ vendorId: v, productId: p, productName: name }, chip);
  check("nRF52840 Sense works", judge(0x2886, 0x8045).verdict === (api.BOARDS.nrf52840.tested ? "yes" : "likely") && judge(0x2886, 0x0045).kind === "nrf52840");
  check("plain nRF52840 is a maybe", judge(0x2886, 0x8044).verdict === "maybe");
  check("the chip decides for boards with a debugger", judge(0x2886, 0x1234, "?", { kind: "nrf54l15" }).kind === "nrf54l15");
  check("version 2 isn't called version 1", judge(0x2886, 0x0068, "XIAO nRF54LM20A").verdict === "no");
  check("boards without a sensor are refused", [[0x2886, 0x802F], [0x303A, 0x1001], [0x2E8A, 0x000A]].every(([v, p]) => judge(v, p).verdict === "no"));
  check("an unknown board is not promised", judge(0x2886, 0x9999, "").verdict === "no");
  process.exit(failed ? 1 : 0);
})();
