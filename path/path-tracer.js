/* ---- Path tracing ----
   Rebuilds the 3D path of a short move that starts and ends at rest.

   Integrating acceleration twice drifts within a second or two, mostly because a
   small tilt error lets gravity leak in. But at both ends the board is still, so
   its velocity is zero and gravity points down. pathReconstruct finds the small
   sensor errors that best explain those facts (a least-squares fit in which each
   error has a likely size), and integrates with them removed. The same fit says
   how uncertain the path is. Brief pauses on the way are found and used in the
   same way, so that drift only builds up from one pause to the next.

   Samples are { t: ms, accel: m/s², gyro: °/s }, each the average since the
   previous one. Quaternions are [w, x, y, z], sensor to room, z up. */

const PATH_G = 9.80665;
const PATH_RAD = Math.PI / 180;

const PathMath = {
  mul: (a, b) => [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]],
  turn: (q, v) => { // rotates v by q
    const [w, x, y, z] = q;
    const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
  },
  exp: (r) => { // rotation vector to quaternion
    const angle = Math.hypot(...r), k = angle < 1e-9 ? 0.5 : Math.sin(angle / 2) / angle;
    return [Math.cos(angle / 2), r[0] * k, r[1] * k, r[2] * k];
  },
  level: (q, up) => { // smallest correction of q that makes sensor direction `up` point up
    const v = PathMath.turn(q, up), n = Math.hypot(...v);
    const s = Math.hypot(v[0], v[1]), angle = Math.atan2(s, v[2]);
    const fix = s < 1e-9 * n ? [angle, 0, 0] : [v[1] / s * angle, -v[0] / s * angle, 0];
    return PathMath.mul(PathMath.exp(fix), q);
  },
  mean: (rows, key) => [0, 1, 2].map((i) => rows.reduce((sum, r) => sum + r[key][i], 0) / rows.length),
  spread: (rows, key) => { // rms distance from the mean
    const m = PathMath.mean(rows, key);
    return Math.sqrt(rows.reduce((sum, r) => sum + r[key].reduce((s, v, i) => s + (v - m[i]) ** 2, 0), 0) / rows.length);
  },
  invert: (A) => { // Gauss-Jordan, for a symmetric positive matrix
    const n = A.length, M = A.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      const d = M[c][c];
      for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
      for (let r = 0; r < n; r++) {
        const k = M[r][c];
        if (r !== c && k) for (let j = 0; j < 2 * n; j++) M[r][j] -= k * M[c][j];
      }
    }
    return M.map((r) => r.slice(n));
  },
};

const PATH_PAUSE = 17; // samples of about 20 ms in a brief pause

const PATH_DEFAULTS = {
  qStart: [1, 0, 0, 0], // only its heading is used
  pauses: true,         // look for brief pauses
  closed: false,        // the caller knows the move ends where it began
  gyroBias: [0, 0, 0],  // best estimate from longer rests, °/s
  // likely size (one sigma) of each error
  gyroBiasSigma: 0.3,   // °/s
  accelBiasSigma: 0.03, // m/s²; use about 0.3 for an uncalibrated sensor
  gyroScaleSigma: 0.008,  // scale and axis misalignment
  accelScaleSigma: 0.004,
};

/* samples: the whole recording. from, to: first and last moving sample. The
   samples before `from` and after `to` must be at rest. */
function pathReconstruct(samples, from, to, options = {}) {
  const o = { ...PATH_DEFAULTS, ...options }, { mul, turn, exp, level, mean, spread, invert } = PathMath;
  const before = samples.slice(0, from), after = samples.slice(to + 1), move = samples.slice(from, to + 1);
  const rest = [before, after].map((rows) => ({
    accel: mean(rows, "accel"), gyro: mean(rows, "gyro"),
    // Tremor averages out over a rest, but only partly.
    accelSigma: 0.01 + 0.25 * spread(rows, "accel") / Math.sqrt(rows.length / 10),
    gyroSigma: 0.03 + 0.4 * spread(rows, "gyro") / Math.sqrt(rows.length / 10),
  }));
  const q0 = level(o.qStart, rest[0].accel);
  const steps = move.map((s, i) => (s.t - (i ? move[i - 1].t : samples[from - 1].t)) / 1000);

  /* Unknowns, each in units of its likely size:
     0-2 gyro bias, 3-5 accelerometer bias, 6-7 starting tilt,
     8-16 gyro scale and misalignment, 17-19 accelerometer scale */
  const N = 20, tiltSigma = rest[0].accelSigma / PATH_G + o.accelBiasSigma / PATH_G;
  const integrate = (x, pauses) => {
    const bg = [0, 1, 2].map((i) => o.gyroBias[i] + x[i] * o.gyroBiasSigma);
    const fixA = (a) => a.map((v, i) => (v - x[3 + i] * o.accelBiasSigma) * (1 - x[17 + i] * o.accelScaleSigma));
    let q = mul(exp([x[6] * tiltSigma, x[7] * tiltSigma, 0]), q0);
    const up0 = turn(q, fixA(rest[0].accel));
    let v = [0, 0, 0], p = [0, 0, 0];
    const path = [];
    move.forEach((s, n) => {
      const dt = steps[n], w = s.gyro.map((g, i) => g - bg[i]);
      const half = [0, 1, 2].map((i) => (w[i] - o.gyroScaleSigma
        * (x[8 + 3 * i] * w[0] + x[9 + 3 * i] * w[1] + x[10 + 3 * i] * w[2])) * PATH_RAD * dt / 2);
      const dq = exp(half);
      q = mul(q, dq); // the averaged acceleration belongs to the middle of the step
      const a = turn(q, fixA(s.accel));
      a[2] -= PATH_G;
      q = mul(q, dq);
      p = p.map((c, i) => c + v[i] * dt + a[i] * dt * dt / 2);
      v = v.map((c, i) => c + a[i] * dt);
      path.push({ p, v, q, a });
    });
    const up1 = turn(q, fixA(rest[1].accel));
    // Everything that should be zero, divided by how far from zero it may be
    const miss = [...x];
    rest.forEach((r) => r.gyro.forEach((g, i) => miss.push((g - bg[i]) / r.gyroSigma)));
    [up0, up1].forEach((up, k) => up.forEach((c, i) => miss.push((c - (i === 2 ? PATH_G : 0)) / rest[k].accelSigma)));
    v.forEach((c) => miss.push(c / 0.01));
    for (const at of pauses) {
      const w = path.slice(at, at + PATH_PAUSE);
      mean(w, "v").forEach((c) => miss.push(c / 0.01));
      mean(w, "a").forEach((c) => miss.push(c / 0.06));
    }
    if (o.closed) p.forEach((c) => miss.push(c / 0.01));
    return { path, miss };
  };

  const fit = (pauses, start = new Array(N).fill(0)) => {
    let x = start, run = integrate(x, pauses), spreadOfX, slopes;
    const D = 1e-3;
    for (let pass = 0; pass < 3; pass++) {
      slopes = x.map((_, j) => integrate(x.map((v, k) => v + (k === j ? D : 0)), pauses));
      const J = slopes.map((s) => s.miss.map((m, r) => (m - run.miss[r]) / D)); // J[unknown][row]
      spreadOfX = invert(J.map((a) => J.map((b) => a.reduce((sum, v, r) => sum + v * b[r], 0))));
      const g = J.map((a) => a.reduce((sum, v, r) => sum + v * run.miss[r], 0));
      x = x.map((v, i) => v - spreadOfX[i].reduce((sum, c, j) => sum + c * g[j], 0));
      if (pass < 2) run = integrate(x, pauses);
    }
    // Uncertainty (variance) of each point's place or speed, from that of the unknowns
    const last = run;
    run = integrate(x, pauses);
    run.x = x;
    run.variance = (key, n) => {
      let total = 0;
      for (let c = 0; c < 3; c++) {
        const d = slopes.map((s) => (s.path[n][key][c] - last.path[n][key][c]) / D);
        total += d.reduce((sum, a, i) => sum + a * d.reduce((t, b, j) => t + spreadOfX[i][j] * b, 0), 0);
      }
      return total;
    };
    return run;
  };

  /* A pause feels just like gliding at a steady speed, so steadiness is not enough:
     the speed worked out so far must also be about zero, and known well enough to
     tell. Each pause found makes the speed near it better known, so the surest is
     taken first and the rest are looked at again. */
  const pauses = [];
  let run = fit(pauses);
  while (o.pauses && pauses.length < 30) {
    let best = null;
    for (let at = 10; at + PATH_PAUSE + 10 <= move.length; at++) {
      if (pauses.some((other) => Math.abs(other - at) < PATH_PAUSE + 8)) continue;
      const rows = move.slice(at, at + PATH_PAUSE), w = run.path.slice(at, at + PATH_PAUSE);
      if (spread(rows, "accel") > 0.35 || spread(rows, "gyro") > 6) continue;
      if (Math.hypot(...mean(rows, "gyro").map((g, i) => g - rest[0].gyro[i])) > 4 || Math.hypot(...mean(w, "a")) > 0.12) continue;
      const v = mean(w, "v"), speed = Math.hypot(...v), sigma = Math.sqrt(run.variance("v", at + (PATH_PAUSE >> 1)));
      // There must be a real stroke on both sides, or it is just a slow start or end.
      const last = Math.max(0, ...pauses.filter((p) => p < at).map((p) => p + PATH_PAUSE));
      const next = Math.min(move.length, ...pauses.filter((p) => p > at));
      const fastest = (a, b) => Math.max(0, ...run.path.slice(a, b).map((s) => Math.hypot(...s.v.map((c, i) => c - v[i]))));
      const stroke = Math.min(fastest(last, at), fastest(at + PATH_PAUSE, next));
      if (speed > 0.012 + 2 * sigma || stroke < 0.08 || speed + sigma > 0.35 * stroke) continue;
      const score = sigma + speed / 2;
      if (!best || score < best.score) best = { at, score };
    }
    if (!best) break;
    pauses.push(best.at);
    pauses.sort((a, b) => a - b);
    run = fit(pauses, run.x);
  }
  run.sigma = run.path.map((_, n) => run.variance("p", n));

  // The little speed still left at each pause and at the end is taken out, spread
  // evenly over the time since the one before.
  const anchors = [...pauses.map((at) => ({ n: at + (PATH_PAUSE >> 1), v: mean(run.path.slice(at, at + PATH_PAUSE), "v") })),
    { n: move.length - 1, v: run.path[move.length - 1].v }];
  const points = [{ t: samples[from - 1].t, p: [0, 0, 0], q: q0 }];
  let shift = [0, 0, 0], vWas = [0, 0, 0];
  const gaps = [];
  for (const { n: stop, v: vStop } of anchors) {
    const first = points.length - 1, gap = steps.slice(first, stop + 1).reduce((a, b) => a + b, 0);
    let t = 0, moved = shift;
    for (let n = first; n <= stop; n++) {
      t += steps[n];
      moved = shift.map((c, i) => c + vWas[i] * t + (vStop[i] - vWas[i]) * t * t / (2 * gap));
      points.push({ t: move[n].t, p: run.path[n].p.map((c, i) => c - moved[i]), q: run.path[n].q });
    }
    shift = moved;
    vWas = vStop;
    gaps.push(gap);
  }
  if (o.closed) {
    const end = points[points.length - 1].p;
    points.forEach((pt, n) => { pt.p = pt.p.map((c, i) => c - end[i] * n / (points.length - 1)); });
  }

  let length = 0;
  for (let n = 1; n < points.length; n++) length += Math.hypot(...points[n].p.map((c, i) => c - points[n - 1].p[i]));
  // Tremor and quick jolts the fit cannot model add a little more. A long, slow
  // move also hides its start and end in the tremor, which the fit cannot see.
  const slow = Math.max(...gaps) > 4.3;
  const expectedError = (slow ? 2 : 1) * 0.9 * Math.sqrt(run.sigma.reduce((a, b) => a + b, 0) / run.sigma.length) + 0.001 + 0.001 * Math.sqrt(gaps.reduce((sum, s) => sum + s ** 3, 0));
  const misfit = Math.sqrt(run.miss.reduce((sum, m) => sum + m * m, 0) / (run.miss.length - N));
  const reasons = [];
  if (slow) reasons.push("The move was long or slow, so drift had time to build up. Aim for 1 to 3 seconds, or pause for half a second along the way.");
  if (misfit > 2.5) reasons.push("The rests at the start and end don't agree well. Hold stiller before and after.");
  if (move.some((s) => Math.max(...s.accel.map(Math.abs)) > 75)) reasons.push("The move was too fast for the sensor's range.");
  const displacement = Math.hypot(...points[points.length - 1].p);
  const level_ = slow || misfit > 2.5 || expectedError > 0.06 ? "poor" : expectedError > 0.025 ? "fair" : "good";
  // The rests included at both ends are not part of the move the person made.
  const far = (q, end) => Math.hypot(...q.p.map((c, i) => c - end.p[i])) > 0.005;
  const first = points.findIndex((q) => far(q, points[0])), final = points.findLastIndex((q) => far(q, points[points.length - 1]));
  const seconds = Math.max(0, points[Math.max(final, 0)].t - points[Math.max(first, 0)].t) / 1000;
  return { points, pauses: pauses.map((at) => at + (PATH_PAUSE >> 1) + 1), seconds, length, displacement, misfit, quality: { level: level_, reasons, expectedError } };
}

/* Watches a stream of samples, finds the moves and reconstructs each one.
   Hands start and stop gently, with accelerations smaller than their tremor. But
   tremor is quick (4-12 Hz), so averages over a third of a second show the slow
   trend without it. Counts below are in samples of about 20 ms. */
const PATH_TREND = 15;   // averaging length
const PATH_REST = 50;    // rest remembered before a move
const PATH_HOLD = 55;    // rest needed to end a move, longer than a pause
const PATH_SURE = 80;    // rest that ends it even if the rough speed has drifted
const PATH_REFERENCE = 30; // the last part of it, used as the reference

class PathTracer {
  constructor(options = {}) {
    this.options = { maxMs: 20000, minSize: 0.04, ...options };
    this.reset();
  }

  reset() {
    this.rows = [];         // recent rest, then the move in progress
    this.state = "settling";
    this.live = [];         // rough path while moving
    this.last = null;       // the finished move
    this.problem = "";      // why the latest move was dropped
  }

  /* How far the acceleration trend of `rows` strays from the steady pull of
     gravity seen in `rest`, allowing for the turn in between. */
  static drift(rest, between, rows) {
    const { mean } = PathMath, a = mean(rest, "accel"), b = mean(rest, "gyro"), now = mean(rows, "accel");
    const turned = [0, 0, 0], dt = 0.02 * PATH_RAD;
    const add = (list, share) => list.forEach((s, n) => s.gyro.forEach((g, i) => { turned[i] += (g - b[i]) * dt * share(n); }));
    add(rest, (n) => n / rest.length);          // from the middle of the rest on average
    add(between, () => 1);
    add(rows, (n) => 1 - n / rows.length);      // to the middle of the rows on average
    const [x, y, z] = turned;
    const expected = [a[0] - (y * a[2] - z * a[1]), a[1] - (z * a[0] - x * a[2]), a[2] - (x * a[1] - y * a[0])];
    return Math.hypot(...now.map((v, i) => v - expected[i]));
  }

  static steady(rows, limit) {
    const { spread } = PathMath, third = Math.floor(rows.length / 3);
    if (spread(rows, "accel") > 0.6 || spread(rows, "gyro") > 8) return false;
    const [a, b, c] = [rows.slice(0, third), rows.slice(third, 2 * third), rows.slice(2 * third)];
    return PathTracer.drift(a, b, c) < limit && PathTracer.drift(a, [], b) < limit;
  }

  add(sample, qStart) {
    const { maxMs, minSize } = this.options, { mean } = PathMath;
    const previous = this.rows[this.rows.length - 1];
    if (previous && (sample.t <= previous.t || sample.t - previous.t > 70)) {
      if (this.state === "moving") this.problem = "Some readings were lost during the move.";
      this.rows = [];
      this.state = "settling";
    }
    this.rows.push(sample);

    if (this.state === "settling") {
      if (this.rows.length > PATH_HOLD) this.rows.shift();
      if (this.rows.length === PATH_HOLD && PathTracer.steady(this.rows, 0.12)) this.state = "ready";
      return;
    }
    if (this.state === "ready") {
      if (this.rows.length > PATH_REST + PATH_TREND) this.rows.shift();
      const rest = this.rows.slice(0, -PATH_TREND), recent = this.rows.slice(-PATH_TREND);
      const bias = mean(rest, "gyro"), rate = mean(recent, "gyro").map((v, i) => v - bias[i]);
      const jolt = Math.hypot(...sample.accel.map((v, i) => v - mean(rest, "accel")[i]));
      if (PathTracer.drift(rest, [], recent) < 0.09 && Math.hypot(...rate) < 5 && jolt < 1) return;
      this.state = "moving";
      this.problem = "";
      this.from = Math.max(15, this.rows.length - PATH_TREND - 10); // it began before it was noticed
      this.qStart = qStart || [1, 0, 0, 0];
      this.live = [];
      this.rough = null;
    }
    this.follow();

    const { rows, from } = this;
    if (sample.t - rows[from].t > maxMs) {
      this.problem = `The move lasted longer than ${maxMs / 1000} seconds.`;
      this.rows = [];
      this.live = [];
      this.state = "settling";
      return;
    }
    if (rows.length - from < PATH_HOLD + 5) return;
    const hold = rows.slice(-PATH_HOLD), bias = mean(rows.slice(0, from), "gyro");
    if (Math.hypot(...mean(hold, "gyro").map((v, i) => v - bias[i])) > 3 || !PathTracer.steady(hold, 0.06)) return;
    // Steady gliding feels like rest. Real rest also has almost no speed left,
    // though the rough speed gets less certain with time and with turning.
    const seconds = (sample.t - rows[from].t) / 1000, q0 = this.rough.q0, q = this.rough.q;
    const turned = 2 * Math.acos(Math.min(1, Math.abs(q.reduce((sum, v, i) => sum + v * q0[i], 0))));
    if (Math.hypot(...this.rough.v) > 0.05 + 0.06 * seconds + 0.35 * turned && !PathTracer.steady(rows.slice(-PATH_SURE), 0.06)) return;

    const to = rows.length - 1 - PATH_REFERENCE, options = { ...this.options, qStart: this.qStart };
    const move = pathReconstruct(rows, from, to, options);
    move.again = (changes) => pathReconstruct(rows, from, to, { ...options, ...changes });
    const size = Math.max(...move.points.map((q) => Math.hypot(...q.p)));
    if (size >= minSize) this.last = move; // smaller ones are just an unsteady hand
    this.rows = hold;
    this.live = [];
    this.state = "ready";
  }

  /* Plain integration, good enough to show something at once. */
  follow() {
    const { rows, from } = this, { mul, turn, exp, level, mean } = PathMath;
    if (!this.rough) {
      const rest = rows.slice(0, from), up = mean(rest, "accel");
      const q0 = level(this.qStart, up);
      this.rough = { n: from, q0, q: q0, bias: mean(rest, "gyro"), g: Math.hypot(...up), v: [0, 0, 0], p: [0, 0, 0],
        shown: { v: [0, 0, 0], since: 0, top: 0 }, a: [] };
    }
    const r = this.rough;
    for (; r.n < rows.length; r.n++) {
      const s = rows[r.n], dt = (s.t - rows[r.n - 1].t) / 1000, { shown } = r;
      const dq = exp(s.gyro.map((g, i) => (g - r.bias[i]) * PATH_RAD * dt / 2));
      r.q = mul(r.q, dq);
      const a = turn(r.q, s.accel);
      a[2] -= r.g;
      r.q = mul(r.q, dq);
      r.p = r.p.map((c, i) => c + shown.v[i] * dt + a[i] * dt * dt / 2);
      r.v = r.v.map((c, i) => c + a[i] * dt); // never corrected, to judge the end of the move
      shown.v = shown.v.map((c, i) => c + a[i] * dt);
      shown.top = Math.max(shown.top, Math.hypot(...shown.v));
      r.a.push({ a });
      this.live.push({ t: s.t, p: r.p, q: r.q });
      this.previewPause(rows.slice(r.n + 1 - PATH_PAUSE, r.n + 1));
    }
  }

  /* Keeps the preview from running away: at what looks like a pause, the speed left
     is drift. pathReconstruct decides properly later. */
  previewPause(rows) {
    const { mean, spread } = PathMath, r = this.rough, { shown } = r, { live } = this, speed = Math.hypot(...shown.v);
    const gap = (live[live.length - 1].t - live[shown.since].t) / 1000;
    if (gap < 0.6 || shown.top < 0.12 || speed > Math.min(0.5 * shown.top, 0.05 + 0.06 * gap)) return;
    if (spread(rows, "accel") > 0.35 || spread(rows, "gyro") > 6 || Math.hypot(...mean(r.a.slice(-PATH_PAUSE), "a")) > 0.12) return;
    for (let n = shown.since + 1; n < live.length; n++) {
      const t = (live[n].t - live[shown.since].t) / 1000;
      live[n].p = live[n].p.map((c, i) => c - shown.v[i] * t * t / (2 * gap));
    }
    r.p = live[live.length - 1].p;
    r.shown = { v: [0, 0, 0], since: live.length - 1, top: 0 };
  }
}

if (typeof module !== "undefined") module.exports = { PathTracer, pathReconstruct, PathMath };
