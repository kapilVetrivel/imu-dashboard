/* Runs the board's own spectrum code on made-up sounds, and reads the result the
   way the page does. Run: node sound/test-spectrum.js (needs a C compiler) */
const { execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const { SOUND_BANDS, readSpectrum, hasTone, noteName } = require("./spectrum.js");

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "spectrum-")), program = path.join(folder, "spectrum");
const from = (...p) => path.join(__dirname, ...p);
let failed = false;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${detail}`);
  if (!ok) failed = true;
}
try {
  execFileSync("cc", ["-O2", `-I${from("host")}`, `-I${from("../firmware/src")}`, from("host/main.c"),
    from("../firmware/src/spectrum.c"), "-lm", "-o", program]);
  const measure = (sounds) => execFileSync(program, { input: sounds.map((s) => s.join(" ")).join("\n") })
    .toString().trim().split("\n").map((line) => readSpectrum(line.split(",")));

  const tones = Array.from({ length: 300 }, (_, i) => 40 * (14500 / 40) ** (i / 299));
  const results = measure(tones.map((hz) => [hz, 0.1, 0.05, 0]));
  check("the page can read every line", results.every(Boolean), `${SOUND_BANDS.length} bands`);
  const worst = (f) => Math.max(...results.map((r, i) => Math.abs(f(r, tones[i]))));
  const hzError = worst((r, hz) => r.peakHz - hz);
  check("frequency of a tone, 40 Hz to 14.5 kHz", hzError < 0.5, `off by ${hzError.toFixed(2)} Hz at most`);
  const dbError = worst((r) => r.peakDb + 20);
  check("level of a tone at a tenth of full scale is -20 dB", dbError < 0.2, `off by ${dbError.toFixed(2)} dB at most`);
  const totalError = worst((r) => r.total + 20);
  check("overall level of a single tone", totalError < 0.5, `off by ${totalError.toFixed(2)} dB at most`);
  const misplaced = results.filter((r, i) => {
    const band = r.levels.indexOf(Math.max(...r.levels)), half = 31250 / 2048 / 2;
    return tones[i] < SOUND_BANDS[band].from - half || tones[i] > SOUND_BANDS[band].to + half;
  }).length;
  check("the tone shows in the right band", misplaced === 0, `${misplaced} of ${tones.length} wrong`);

  const [silence, loud, noise] = measure([[1000, 0, 0.3, 0], [1000, 1, 0, 0], [1000, 0, 0, 0.1]]);
  check("silence with an offset is empty", silence.total <= -120, `${silence.total} dB`);
  check("the loudest tone reads 0 dB", Math.abs(loud.peakDb) < 0.2, `${loud.peakDb} dB`);
  const expected = 20 * Math.log10(0.1 / Math.sqrt(3) * Math.SQRT2) + 10 * Math.log10(981 / 1024);
  check("overall level of noise", Math.abs(noise.total - expected) < 0.7, `${noise.total} dB, should be ${expected.toFixed(1)}`);
  check("noise is not called a tone, a tone is", !hasTone(noise) && hasTone(loud), "");
  check("note names", noteName(440) === "A4" && noteName(261.6) === "C4" && noteName(987.8) === "B5", "A4 C4 B5");
  check("a damaged line is refused", readSpectrum(["1", "2", "3", "4", "abc"]) === null && readSpectrum(["1"]) === null, "");
} finally {
  fs.rmSync(folder, { recursive: true });
}
process.exit(failed ? 1 : 0);
