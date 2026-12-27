/* Simulated hand moves with known paths, realistic sensor errors and tremor.
   The simulator shares no code with path-tracer.js.
   Run: node test-path.js [trials]            (still recording: STILL=file) */
const fs = require("fs");
const { PathTracer } = require(process.env.TRACER || "./path-tracer.js");
const G = 9.80665, RAD = Math.PI / 180, TRIALS = +process.argv[2] || 100;

let seed = 1;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const vec = (s) => [gauss() * s, gauss() * s, gauss() * s];
const unit = (v) => { const n = Math.hypot(...v); return v.map((c) => c / n); };
const rodrigues = (k, a) => { // matrix for a turn of a radians about unit axis k
  const c = Math.cos(a), s = Math.sin(a), d = 1 - c, [x, y, z] = k;
  return [[c + x * x * d, x * y * d - z * s, x * z * d + y * s], [y * x * d + z * s, c + y * y * d, y * z * d - x * s], [z * x * d - y * s, z * y * d + x * s, c + z * z * d]];
};
const mm = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const tv = (A, v) => [0, 1, 2].map((j) => A[0][j] * v[0] + A[1][j] * v[1] + A[2][j] * v[2]); // transpose times v
const smooth = (u) => u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u); // least-jerk hand motion

const TAU = 2 * Math.PI;
const SHAPES = {
  "line x 30 cm": (s) => [0.3 * s, 0, 0], "line y 30 cm": (s) => [0, 0.3 * s, 0], "line z 30 cm": (s) => [0, 0, 0.3 * s],
  "circle 20 cm": (s) => [0.1 * Math.sin(TAU * s), 0, 0.1 - 0.1 * Math.cos(TAU * s)],
  "figure 8": (s) => [0.12 * Math.sin(TAU * s), 0, 0.08 * Math.sin(2 * TAU * s)],
  "helix": (s) => [0.08 * Math.sin(2 * TAU * s), 0.08 - 0.08 * Math.cos(2 * TAU * s), 0.2 * s],
};
const square = (u) => { // each side is its own small move
  const k = Math.min(3, Math.floor(u * 4)), s = 0.2 * smooth(u * 4 - k);
  return u <= 0 || u >= 1 ? [0, 0, 0] : [[s, 0, 0], [0.2, 0, s], [0.2 - s, 0, 0.2], [0, 0, 0.2 - s]][k];
};

/* Straight strokes of 10 to 25 cm between random places, each from rest to rest,
   with a pause after each. each: seconds per stroke. */
const strokes = (count, each, rest) => {
  const stops = [[0, 0, 0]];
  while (stops.length <= count) {
    const from = stops[stops.length - 1], d = unit(vec(1)), size = 0.1 + 0.15 * rnd(), to = from.map((c, i) => c + d[i] * size);
    if (Math.hypot(...to) < 0.4) stops.push(to);
  }
  const T = count * each + (count - 1) * rest;
  const at = (u) => {
    const t = Math.min(Math.max(u * T, 0), T - 1e-9), k = Math.min(count - 1, Math.floor(t / (each + rest)));
    return [k, smooth((t - k * (each + rest)) / each)];
  };
  return { T, turned: (u) => { const [k, s] = at(u); return (k + s) / count; }, shape: (u) => {
    const [k, s] = at(u);
    return stops[k].map((c, i) => c + (stops[k + 1][i] - c) * s);
  } };
};

/* Returns 50 Hz samples and the true path. */
function simulate(shape, T, { turn = 20, calibrated = true, tremor = 1, pause = 0, before = 1.2, hz = 1000, raw = false, turned = smooth } = {}) {
  const after = 2, total = before + T + pause + after, dt = 1 / hz, half = before + T / 2;
  const progress = (t) => { // 0 to 1 through the move, optionally stopping half way
    if (!pause) return (t - before) / T;
    return t < half ? smooth((t - before) / (T / 2)) / 2 : 0.5 + smooth((t - half - pause) / (T / 2)) / 2;
  };
  const place = (t) => { const u = progress(t); return shape === square ? square(u) : shape(pause || raw ? u : smooth(u)); };
  const waves = (rms) => [0, 1, 2].map(() => [0, 1, 2].map(() => ({ f: 4 + 8 * rnd(), a: rms * Math.sqrt(2 / 3) * (0.6 + 0.8 * rnd()), h: TAU * rnd() })));
  // Tremor: 0.06 m/s² and 1.2 °/s rms per axis
  const shakeA = waves(0.06 * tremor), shakeW = waves(1.2 * RAD * tremor);
  const tremorPos = (t) => shakeA.map((ws) => ws.reduce((s, { f, a, h }) => s - a / (TAU * f) ** 2 * Math.sin(TAU * f * t + h), 0));
  const tremorRot = (t) => shakeW.map((ws) => ws.reduce((s, { f, a, h }) => s - a / (TAU * f) * Math.cos(TAU * f * t + h), 0));
  const p = (t) => { const a = place(t), b = tremorPos(t); return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; };
  const axis = unit(vec(1)), base = rodrigues(unit(vec(1)), Math.PI * rnd());
  const R = (t) => { const r = tremorRot(t), n = Math.hypot(...r); return mm(mm(rodrigues(axis, turn * RAD * turned((t - before) / (T + pause))), base), rodrigues(r.map((c) => c / (n || 1)), n)); };

  // sensor errors
  const ba = vec(calibrated ? 0.02 : 0.2), bg = vec(calibrated ? 0.05 : 1.5);
  const small = (s) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => +(i === j) + gauss() * s(i === j)));
  const Ma = small((d) => d ? (calibrated ? 0.003 : 0.015) : 0.5 * RAD / 2), Mg = small((d) => d ? 0.005 : 0.5 * RAD / 2);
  const na = 90e-6 * G * Math.sqrt(hz / 2), ng = 0.005 * Math.sqrt(hz / 2), e = 1e-3;

  const samples = [], truth = [], per = hz / 50;
  let block = [], pl = p(-e), p0 = p(0);
  for (let n = 0; n < total * hz; n++) {
    const t = (n + 0.5) * dt, a0 = p(t - e), a1 = p(t), a2 = p(t + e), Rt = R(t), dR = R(t + e / 2), dL = R(t - e / 2);
    const acc = [0, 1, 2].map((i) => (a0[i] - 2 * a1[i] + a2[i]) / (e * e));
    acc[2] += G;
    const f = tv(Rt, acc);
    const D = [0, 1, 2].map((i) => tv(Rt, [0, 1, 2].map((k) => (dR[k][i] - dL[k][i]) / e))); // columns of RᵀṘ
    const w = [D[1][2], D[2][0], D[0][1]].map((v) => v / RAD);
    block.push([
      Ma.map((r, i) => r[0] * f[0] + r[1] * f[1] + r[2] * f[2] + ba[i] + gauss() * na),
      Mg.map((r, i) => r[0] * w[0] + r[1] * w[1] + r[2] * w[2] + bg[i] + gauss() * ng)]);
    if (block.length === per) { // what the board does: average, with each acceleration turned to mid-interval
      const mid = block.length / 2, A = [0, 0, 0], W = [0, 0, 0];
      let angle = [0, 0, 0];
      const angles = block.map(([, g]) => { const c = angle.map((v, i) => v + g[i] * RAD * dt / 2); angle = angle.map((v, i) => v + g[i] * RAD * dt); return c; });
      block.forEach(([a, g], k) => {
        const r = angles[k].map((v, i) => v - (angles[mid - 1][i] + angles[mid][i]) / 2);
        const c = [r[1] * a[2] - r[2] * a[1], r[2] * a[0] - r[0] * a[2], r[0] * a[1] - r[1] * a[0]];
        for (let i = 0; i < 3; i++) { A[i] += (a[i] + c[i]) / per; W[i] += g[i] / per; }
      });
      const T1 = Math.round((n + 1) * dt * 1000);
      samples.push({ t: T1, accel: A.map((v) => Math.round(v * 1000) / 1000), gyro: W.map((v) => Math.round(v * 1000) / 1000) });
      truth.push({ t: T1, p: p((n + 1) * dt), R: R((n + 1) * dt) });
      block = [];
    }
  }
  return { samples, truth, base: R(before), start: before * 1000, end: (before + T + pause) * 1000 };
}

/* The tracer cannot know the heading, so the best heading is found before comparing. */
function compare(points, truth) {
  const at = new Map(truth.map((s) => [s.t, s.p])), pairs = points.filter((q) => at.has(q.t)).map((q) => [q.p, at.get(q.t)]);
  const o = pairs[0][1], rel = pairs.map(([a, b]) => [a, b.map((c, i) => c - o[i])]);
  let s = 0, c = 0;
  for (const [a, b] of rel) { s += a[0] * b[1] - a[1] * b[0]; c += a[0] * b[0] + a[1] * b[1]; }
  const h = Math.atan2(s, c), ch = Math.cos(h), sh = Math.sin(h);
  const miss = rel.map(([a, b]) => Math.hypot(ch * a[0] - sh * a[1] - b[0], sh * a[0] + ch * a[1] - b[1], a[2] - b[2]));
  return { rms: Math.sqrt(miss.reduce((t, m) => t + m * m, 0) / miss.length), end: miss[miss.length - 1] };
}
const pct = (list, f) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(f * list.length))];
const cm = (v) => (v * 100).toFixed(1).padStart(5);

function trial(shape, T, sim = {}, options = {}) {
  const run = simulate(shape, T, sim), tracer = new PathTracer(options), found = [];
  let rough = null;
  for (const s of run.samples) {
    const live = tracer.live;
    tracer.add(s);
    if (live.length) rough = live;
    if (tracer.last) { found.push(tracer.last); tracer.last = null; }
  }
  if (found.length !== 1) return { ok: false, found: found.length, problem: tracer.problem };
  const r = found[0], e = compare(r.points, run.truth);
  const inMove = (rough || []).filter((q) => q.t <= run.end);
  if (!inMove.length || r.points[0].t > run.end) return { ok: false, found: 1, problem: "found outside the real move" };
  return { ok: true, ...e, plain: compare(inMove, run.truth).rms, honest: e.rms <= r.quality.expectedError, expected: r.quality.expectedError, pauses: r.pauses?.length || 0 };
}

function row(name, shape, T, sim, options, trials = TRIALS) {
  const all = Array.from({ length: trials }, () => { // a function of no arguments makes a new shape each time
    const s = shape.make ? shape.make() : { shape, T };
    T = s.T;
    return trial(s.shape, s.T, { ...sim, raw: !!shape.make, ...(s.turned && { turned: s.turned }) }, options);
  }), good = all.filter((r) => r.ok);
  if (!good.length) { console.log(name.padEnd(30), "never detected"); return { found: 0 }; }
  const rms = good.map((r) => r.rms), end = good.map((r) => r.end);
  const out = { median: pct(rms, 0.5), found: good.length / trials, pauses: good.reduce((s, r) => s + r.pauses, 0) / good.length, honest: good.filter((r) => r.honest).length / good.length };
  console.log(name.padEnd(30), `${T} s`, `rms ${cm(out.median)} /${cm(pct(rms, 0.95))}`, ` end ${cm(pct(end, 0.5))} /${cm(pct(end, 0.95))}`,
    ` plain ${cm(pct(good.map((r) => r.plain), 0.5))}`, ` stated ${cm(pct(good.map((r) => r.expected), 0.5))}`, ` honest ${(out.honest * 100).toFixed(0).padStart(3)}%`, ` found ${(out.found * 100).toFixed(0)}%`, ` pauses ${out.pauses.toFixed(1)}`);
  return out;
}

if (require.main === module) {
  let failed = 0;
  const check = (name, ok, note = "") => { console.log(ok ? "PASS" : "FAIL", name, note); if (!ok) failed++; };
  const only = process.env.ONLY; // lets several parts run side by side
  if (!only || only === "main") {
    console.log("errors in cm: median / 95th percentile");
    for (const T of process.env.SECONDS ? [+process.env.SECONDS] : [1, 2, 3, 5]) {
      const rows = Object.entries({ ...SHAPES, "square 20 cm": square }).map(([n, s]) => row(n, s, T));
      const med = pct(rows.map((r) => r.median ?? 9), 0.5), honest = rows.reduce((a, r) => a + (r.honest || 0), 0) / rows.length;
      const target = { 1: 0.02, 2: 0.02, 3: 0.04 }[T];
      if (target) {
        check(`${T} s: median error under ${target * 100} cm for every shape`, rows.every((r) => r.median <= target));
        check(`${T} s: moves found`, rows.every((r) => r.found >= 0.95), rows.map((r) => (r.found * 100).toFixed(0)).join(" "));
      }
      check(`${T} s: stated error is honest`, honest >= 0.8, `${(honest * 100).toFixed(0)}% (typical ${cm(med)} cm)`);
    }
  }
  if (!only || only === "pauses") {
    const part = process.env.PART; // which of these, to run them side by side
    for (const [count, each, rest] of [[2, 1.2, 0.5], [4, 1.2, 0.5], [8, 1.2, 0.5], [4, 1.2, 0.35], [4, 2, 0.5]].filter((_, i) => !part || i === +part)) {
      const make = { make: () => strokes(count, each, rest) }, name = `${count} strokes, ${each} s, rest ${rest}`, was = seed;
      const without = row(name + ", off", make, 0, {}, { pauses: false });
      seed = was; // the same moves again
      const on = row(name + ", on", make, 0, {});
      const slow = each >= 2; // slow strokes end so gently that a pause can look like the end of the move
      check("pauses make it better", on.median < without.median && on.found >= (slow ? 0.7 : 0.95), `${cm(without.median)} -> ${cm(on.median)} cm${slow ? " (slow strokes: a known limit)" : ""}`);
      check("stated error is honest", on.honest >= 0.8);
    }
  }
  if (!only || only === "glide") { // moves without a stop must not get worse
    for (const [name, shape, T] of [["line x 30 cm", SHAPES["line x 30 cm"], 3], ["line x 30 cm", SHAPES["line x 30 cm"], 5], ["line y 30 cm", SHAPES["line y 30 cm"], 7], ["helix", SHAPES.helix, 7], ["circle 20 cm", SHAPES["circle 20 cm"], 5], ["figure 8", SHAPES["figure 8"], 5]].filter((_, i) => !process.env.PART || i === +process.env.PART)) {
      const was = seed, without = row(name + ", off", shape, T, {}, { pauses: false });
      seed = was;
      const on = row(name + ", on", shape, T, {});
      check("not worse without a pause", on.median <= without.median * 1.1 + 0.001, `false pauses per move ${on.pauses.toFixed(2)}`);
    }
  }
  if (!only || only === "extra") {
    const circle = SHAPES["circle 20 cm"], n = TRIALS;
    row("circle, turned 90°", circle, 2, { turn: 90 }); row("helix, turned 90°", SHAPES.helix, 3, { turn: 90 });
    row("circle, known closed", circle, 3, {}, { closed: true }); row("circle, no tremor", circle, 2, { tremor: 0.05 });
    row("circle, double tremor", circle, 2, { tremor: 2 });
    const u = row("circle, uncalibrated", circle, 2, { calibrated: false }, { accelBiasSigma: 0.3, gyroBiasSigma: 2, accelScaleSigma: 0.02 });
    check("uncalibrated: stated error is honest", u.honest >= 0.8);
    const p = row("line, 0.2 s pause half way", SHAPES["line x 30 cm"], 2, { pause: 0.2 });
    check("a brief pause does not split the move", p.found >= 0.9);
    const run = simulate(circle, 2), tr = new PathTracer();
    run.samples.forEach((s, i) => { if (i < 100 || i > 108) tr.add(s); });
    check("lost readings are reported, not guessed", !tr.last && /lost/.test(tr.problem), tr.problem);
    if (process.env.STILL) {
      const tracer = new PathTracer({ accelBiasSigma: 0.3 });
      let moves = 0, starts = 0, was = "";
      for (const l of fs.readFileSync(process.env.STILL, "utf8").split("\n")) {
        const f = l.split("*")[0].split(",").map(Number);
        if (f.length !== 9) continue;
        tracer.add({ t: f[2], accel: f.slice(3, 6).map((v) => v / 1000), gyro: f.slice(6, 9).map((v) => v / 1000) });
        if (tracer.state === "moving" && was !== "moving") starts++;
        was = tracer.state;
        if (tracer.last) { moves++; tracer.last = null; }
      }
      check("no false moves in a real still recording", moves === 0, `${starts} false starts`);
    }
  }
  process.exit(failed ? 1 : 0);
}
module.exports = { simulate, SHAPES, square, strokes, smooth };
