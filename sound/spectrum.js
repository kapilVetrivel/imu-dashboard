/* Reads the microphone's spectrum as the board sends it. The board works it out
   (firmware/src/spectrum.c): each FFT bin on its own up to about 350 Hz, then 16
   bands per octave. The bands here must be the same ones; test-spectrum.js checks. */

const SOUND = { rate: 31250, size: 2048, firstBin: 2, endBin: 983, perBand: 1.0442737824274138, floor: -121.5, step: 1.5 };

/* From and to in Hz, for every band. A bin reaches half a bin to either side. */
const SOUND_BANDS = (() => {
  const { rate, size, firstBin, endBin, perBand } = SOUND, bands = [];
  const hz = (edge) => (edge - 0.5) * rate / size;
  for (let edge = firstBin; edge < endBin;) {
    const next = Math.min(endBin, Math.max(edge + 1, Math.floor(edge * perBand + 0.5)));
    bands.push({ from: hz(edge), to: hz(next), middle: Math.sqrt(hz(edge) * hz(next)) });
    edge = next;
  }
  return bands;
})();

/* The fields of a $MIC line, or null if they make no sense. Levels are in dBFS. */
function readSpectrum(fields) {
  const [seq, hz, db, total] = fields.slice(0, 4).map(Number), text = fields[4];
  if (fields.length !== 5 || ![seq, hz, db, total].every(Number.isInteger) || text.length !== SOUND_BANDS.length) return null;
  const levels = Float32Array.from(text, (c) => (c.charCodeAt(0) - 45) * SOUND.step + SOUND.floor);
  if (levels.some((v) => v < SOUND.floor || v > 0)) return null;
  return { seq, peakHz: hz / 10, peakDb: db / 10, total: total / 10, levels };
}

/* The strongest frequency counts as a tone only if it stands well above the rest. */
const TONE_ABOVE_DB = 20;
function hasTone({ peakDb, levels }) {
  return peakDb - Float32Array.from(levels).sort()[levels.length >> 1] >= TONE_ABOVE_DB;
}

/* The nearest note on a piano tuned to A4 = 440 Hz, such as "A4". */
function noteName(hz) {
  const note = Math.round(69 + 12 * Math.log2(hz / 440));
  return ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][note % 12] + (Math.floor(note / 12) - 1);
}

if (typeof module !== "undefined") module.exports = { SOUND, SOUND_BANDS, readSpectrum, hasTone, noteName };
