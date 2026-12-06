// Soundbench patch engine, format "fourier-soundbench-patch" version 1.
//
// One dependency-free ES module. It runs unchanged in a browser (to play a
// patch, wrap the Float32Array from renderPatch() in an AudioBuffer) and in
// node (tools/render.mjs, which the server uses to render exports). It needs
// no server and no Web Audio graph: the whole sound is computed sample by
// sample from the patch, so a patch is the complete description of its sound.
//
// The patch format is documented in README.md ("Patch format"). The limits in
// LIMITS are the contract; patchschema.py enforces the same ones server-side
// and tests/fixtures/patch-cases.json holds both validators to the same cases.

export const PATCH_FORMAT = "fourier-soundbench-patch";
export const PATCH_VERSION = 1;

export const LIMITS = Object.freeze({
  maxDuration: 10,          // seconds, before master.stretch
  maxStretch: 4,
  minStretch: 0.25,
  maxPitch: 24,             // semitones either way
  maxLayers: 12,
  maxPoints: 64,            // per curve
  minFreq: 10,
  maxFreq: 22000,
  minQ: 0.1,
  maxQ: 40,
  minDb: -96,
  maxDb: 24,
  maxEnv: 1,
  maxFade: 10,
  sampleRates: [22050, 44100, 48000, 96000],
});

export const WAVES = ["sine", "triangle", "square", "saw"];
export const COLORS = ["white", "pink", "brown"];
export const FILTERS = ["none", "lowpass", "bandpass", "highpass"];
export const KINDS = ["noise", "osc"];

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// ------------------------------------------------------------------ validate

function checkCurve(errs, where, c, lo, hi, maxT) {
  if (!Array.isArray(c) || c.length < 1 || c.length > LIMITS.maxPoints) {
    errs.push(`${where}: must be a list of 1..${LIMITS.maxPoints} [time, value] points`);
    return;
  }
  let prev = 0;
  c.forEach((pt, i) => {
    if (!Array.isArray(pt) || pt.length !== 2 || !isNum(pt[0]) || !isNum(pt[1])) {
      errs.push(`${where}[${i}]: must be [time, value] numbers`);
      return;
    }
    const [t, v] = pt;
    if (t < 0 || t > maxT) errs.push(`${where}[${i}]: time ${t} outside 0..${maxT}`);
    if (t < prev) errs.push(`${where}[${i}]: times must not decrease`);
    prev = t;
    if (v < lo || v > hi) errs.push(`${where}[${i}]: value ${v} outside ${lo}..${hi}`);
  });
}

function checkKeys(errs, where, obj, allowed) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) errs.push(`${where}: unknown key "${k}"`);
  }
}

function checkFilter(errs, where, f, maxT) {
  if (f === undefined) return;
  if (!f || typeof f !== "object" || Array.isArray(f)) { errs.push(`${where}: must be an object`); return; }
  checkKeys(errs, where, f, ["type", "freq", "q"]);
  if (!FILTERS.includes(f.type)) errs.push(`${where}.type: one of ${FILTERS.join(", ")}`);
  if (f.type && f.type !== "none") {
    checkCurve(errs, `${where}.freq`, f.freq, LIMITS.minFreq, LIMITS.maxFreq, maxT);
    if (f.q !== undefined) checkCurve(errs, `${where}.q`, f.q, LIMITS.minQ, LIMITS.maxQ, maxT);
  }
}

// Returns a list of problems; an empty list means the patch is valid.
export function validatePatch(p) {
  const errs = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["patch: must be an object"];
  checkKeys(errs, "patch", p, ["format", "version", "name", "engine", "provenance"]);
  if (p.format !== PATCH_FORMAT) errs.push(`format: must be "${PATCH_FORMAT}"`);
  if (p.version !== PATCH_VERSION) errs.push(`version: must be ${PATCH_VERSION}`);
  if (p.name !== undefined && (typeof p.name !== "string" || p.name.length > 80)) errs.push("name: string of at most 80 characters");
  const e = p.engine;
  if (!e || typeof e !== "object" || Array.isArray(e)) { errs.push("engine: must be an object"); return errs; }
  checkKeys(errs, "engine", e, ["sampleRate", "duration", "seed", "gain", "layers", "master"]);
  if (!LIMITS.sampleRates.includes(e.sampleRate)) errs.push(`engine.sampleRate: one of ${LIMITS.sampleRates.join(", ")}`);
  if (!isNum(e.duration) || e.duration <= 0 || e.duration > LIMITS.maxDuration) errs.push(`engine.duration: seconds in (0, ${LIMITS.maxDuration}]`);
  if (!Number.isInteger(e.seed) || e.seed < 0 || e.seed > 0xffffffff) errs.push("engine.seed: integer 0..4294967295");
  if (!isNum(e.gain) || e.gain < LIMITS.minDb || e.gain > LIMITS.maxDb) errs.push(`engine.gain: dB in ${LIMITS.minDb}..${LIMITS.maxDb}`);
  const maxT = isNum(e.duration) ? e.duration : LIMITS.maxDuration;
  if (!Array.isArray(e.layers) || e.layers.length < 1 || e.layers.length > LIMITS.maxLayers) {
    errs.push(`engine.layers: 1..${LIMITS.maxLayers} layers`);
  } else {
    e.layers.forEach((L, i) => {
      const w = `engine.layers[${i}]`;
      if (!L || typeof L !== "object" || Array.isArray(L)) { errs.push(`${w}: must be an object`); return; }
      if (!KINDS.includes(L.kind)) { errs.push(`${w}.kind: one of ${KINDS.join(", ")}`); return; }
      const common = ["kind", "gain", "env", "filter", "mute", "label"];
      if (L.kind === "noise") {
        checkKeys(errs, w, L, [...common, "color"]);
        if (!COLORS.includes(L.color)) errs.push(`${w}.color: one of ${COLORS.join(", ")}`);
      } else {
        checkKeys(errs, w, L, [...common, "wave", "freq", "detune"]);
        if (!WAVES.includes(L.wave)) errs.push(`${w}.wave: one of ${WAVES.join(", ")}`);
        checkCurve(errs, `${w}.freq`, L.freq, LIMITS.minFreq, LIMITS.maxFreq, maxT);
        if (L.detune !== undefined && (!isNum(L.detune) || Math.abs(L.detune) > 1200)) errs.push(`${w}.detune: cents in -1200..1200`);
      }
      if (!isNum(L.gain) || L.gain < LIMITS.minDb || L.gain > LIMITS.maxDb) errs.push(`${w}.gain: dB in ${LIMITS.minDb}..${LIMITS.maxDb}`);
      checkCurve(errs, `${w}.env`, L.env, 0, LIMITS.maxEnv, maxT);
      checkFilter(errs, `${w}.filter`, L.filter, maxT);
      if (L.mute !== undefined && typeof L.mute !== "boolean") errs.push(`${w}.mute: boolean`);
      if (L.label !== undefined && (typeof L.label !== "string" || L.label.length > 40)) errs.push(`${w}.label: string of at most 40 characters`);
    });
  }
  const m = e.master;
  if (m !== undefined) {
    if (!m || typeof m !== "object" || Array.isArray(m)) errs.push("engine.master: must be an object");
    else {
      checkKeys(errs, "engine.master", m, ["pitch", "stretch", "highpass", "lowpass", "reverse", "fadeIn", "fadeOut"]);
      const num = (k, lo, hi) => { if (m[k] !== undefined && (!isNum(m[k]) || m[k] < lo || m[k] > hi)) errs.push(`engine.master.${k}: ${lo}..${hi}`); };
      num("pitch", -LIMITS.maxPitch, LIMITS.maxPitch);
      num("stretch", LIMITS.minStretch, LIMITS.maxStretch);
      num("highpass", 0, LIMITS.maxFreq);
      num("lowpass", 0, LIMITS.maxFreq);
      num("fadeIn", 0, LIMITS.maxFade);
      num("fadeOut", 0, LIMITS.maxFade);
      if (m.reverse !== undefined && typeof m.reverse !== "boolean") errs.push("engine.master.reverse: boolean");
    }
  }
  if (p.provenance !== undefined) checkProvenance(errs, p.provenance);
  if (!errs.length && JSON.stringify(p).length > MAX_PATCH_BYTES) errs.push(`patch: larger than ${MAX_PATCH_BYTES} bytes`);
  return errs;
}

export const LICENSES = ["unknown", "own-recording", "cc0"];
const SEED_KINDS = ["file", "url", "none"];
const MAX_PATCH_BYTES = 256 * 1024;
const MAX_PROV_STR = 300;

function checkProvenance(errs, pv) {
  if (!pv || typeof pv !== "object" || Array.isArray(pv)) { errs.push("provenance: must be an object"); return; }
  checkKeys(errs, "provenance", pv, ["method", "created", "exported", "tool", "parent", "notes", "seeds", "audio"]);
  const str = (w, v) => { if (typeof v !== "string" || v.length > MAX_PROV_STR) errs.push(`${w}: string of at most ${MAX_PROV_STR} characters`); };
  for (const k of ["method", "created", "exported", "tool", "parent", "notes"]) if (pv[k] !== undefined) str(`provenance.${k}`, pv[k]);
  if (pv.audio !== undefined && !LICENSES.slice(1).includes(pv.audio)) errs.push("provenance.audio: one of own-recording, cc0");
  const seeds = pv.seeds === undefined ? [] : pv.seeds;
  if (!Array.isArray(seeds) || seeds.length > LIMITS.maxLayers) { errs.push(`provenance.seeds: list of at most ${LIMITS.maxLayers}`); return; }
  seeds.forEach((s, i) => {
    const w = `provenance.seeds[${i}]`;
    if (!s || typeof s !== "object" || Array.isArray(s)) { errs.push(`${w}: must be an object`); return; }
    checkKeys(errs, w, s, ["kind", "source", "title", "clip", "videoTime", "license"]);
    if (!SEED_KINDS.includes(s.kind)) errs.push(`${w}.kind: one of ${SEED_KINDS.join(", ")}`);
    for (const k of ["source", "title"]) if (s[k] !== undefined) str(`${w}.${k}`, s[k]);
    if (!LICENSES.includes(s.license === undefined ? "unknown" : s.license)) errs.push(`${w}.license: one of ${LICENSES.join(", ")}`);
    for (const k of ["clip", "videoTime"]) {
      if (s[k] !== undefined && !(Array.isArray(s[k]) && s[k].length === 2 && s[k].every((v) => isNum(v) && v >= 0))) errs.push(`${w}.${k}: [start, end] in seconds`);
    }
  });
}

// ------------------------------------------------------------------ helpers

export function dbToLin(db) { return Math.pow(10, db / 20); }
export function linToDb(v) { return v > 0 ? 20 * Math.log10(v) : -Infinity; }

// mulberry32: small, fast, deterministic, the same in every JS engine.
export function rng32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A curve is [[t, v], ...] with non-decreasing t. Before the first point it
// holds the first value, after the last it holds the last. "exp" interpolates
// geometrically (frequencies), "lin" linearly (amplitudes, Q).
function curveReader(points, tScale, mode) {
  const n = points.length;
  let i = 0;
  return function (t) {
    if (n === 1 || t <= points[0][0] * tScale) return points[0][1];
    while (i < n - 1 && points[i + 1][0] * tScale <= t) i++;
    if (i >= n - 1) return points[n - 1][1];
    const t0 = points[i][0] * tScale, t1 = points[i + 1][0] * tScale;
    const v0 = points[i][1], v1 = points[i + 1][1];
    const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
    if (mode === "exp" && v0 > 0 && v1 > 0) return v0 * Math.pow(v1 / v0, u);
    return v0 + (v1 - v0) * u;
  };
}

// Topology-preserving state-variable filter (Zavalishin). Stable under fast
// modulation, which a direct-form biquad is not.
export function makeSvf() {
  let ic1 = 0, ic2 = 0, a1 = 0, a2 = 0, a3 = 0, k = 1;
  return {
    set(fc, q, sr) {
      const f = Math.min(Math.max(fc, 1), sr * 0.49);
      const g = Math.tan(Math.PI * f / sr);
      k = 1 / Math.max(q, 0.01);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    },
    run(x, type) {
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      if (type === "lowpass") return v2;
      if (type === "highpass") return x - k * v1 - v2;
      return k * v1; // bandpass, unity gain at the centre
    },
  };
}

function polyblep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

const CTRL_BLOCK = 16; // samples between filter coefficient updates

// ------------------------------------------------------------------ render

function renderLayer(L, li, out, sr, tScale, pitchRatio, seed) {
  const n = out.length;
  const gain = dbToLin(L.gain);
  const env = curveReader(L.env, tScale, "lin");
  const f = L.filter && L.filter.type && L.filter.type !== "none" ? L.filter : null;
  const fFreq = f ? curveReader(f.freq, tScale, "exp") : null;
  const fQ = f ? curveReader(f.q || [[0, 0.707]], tScale, "lin") : null;
  const svf = f ? makeSvf() : null;
  const ftype = f ? f.type : null;

  let src;
  if (L.kind === "noise") {
    const rnd = rng32((seed ^ Math.imul(li + 1, 0x9e3779b1)) >>> 0);
    let b0 = 0, b1 = 0, b2 = 0, br = 0;
    const color = L.color;
    src = () => {
      const w = rnd() * 2 - 1;
      if (color === "white") return w;
      if (color === "pink") {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        return (b0 + b1 + b2 + w * 0.1848) * 0.2;
      }
      br = (br + 0.02 * w) / 1.02;
      return br * 3.5;
    };
  } else {
    const freq = curveReader(L.freq, tScale, "exp");
    const det = Math.pow(2, (L.detune || 0) / 1200) * pitchRatio;
    const wave = L.wave;
    let ph = 0;
    let i = 0;
    src = () => {
      const hz = Math.min(freq(i / sr) * det, sr * 0.49);
      i++;
      const dt = hz / sr;
      let v;
      if (wave === "sine") v = Math.sin(2 * Math.PI * ph);
      else if (wave === "triangle") v = 4 * Math.abs(ph - 0.5) - 1;
      else if (wave === "saw") v = 2 * ph - 1 - polyblep(ph, dt);
      else v = (ph < 0.5 ? 1 : -1) + polyblep(ph, dt) - polyblep((ph + 0.5) % 1, dt);
      ph += dt;
      if (ph >= 1) ph -= Math.floor(ph);
      return v;
    };
  }

  for (let s = 0; s < n; s++) {
    const t = s / sr;
    let v = src();
    if (svf) {
      if (s % CTRL_BLOCK === 0) svf.set(fFreq(t) * pitchRatio, fQ(t), sr);
      v = svf.run(v, ftype);
    }
    out[s] += v * env(t) * gain;
  }
}

// Render a patch to mono samples. Pure: the output depends on the patch and
// the sample rate and nothing else.
export function renderPatch(patch, sampleRate) {
  const errs = validatePatch(patch);
  if (errs.length) throw new Error("invalid patch: " + errs.slice(0, 5).join("; "));
  const e = patch.engine;
  const m = e.master || {};
  const sr = sampleRate || e.sampleRate;
  const stretch = m.stretch ?? 1;
  const pitchRatio = Math.pow(2, (m.pitch ?? 0) / 12);
  const n = Math.max(1, Math.round(e.duration * stretch * sr));
  const out = new Float32Array(n);
  e.layers.forEach((L, li) => { if (!L.mute) renderLayer(L, li, out, sr, stretch, pitchRatio, e.seed); });

  for (const [type, fc] of [["highpass", m.highpass], ["lowpass", m.lowpass]]) {
    if (!fc) continue;
    const svf = makeSvf();
    svf.set(fc, Math.SQRT1_2, sr);
    for (let s = 0; s < n; s++) out[s] = svf.run(out[s], type);
  }
  if (m.reverse) out.reverse();
  const fi = Math.min(n, Math.round((m.fadeIn || 0) * sr));
  const fo = Math.min(n, Math.round((m.fadeOut || 0) * sr));
  for (let s = 0; s < fi; s++) out[s] *= s / fi;
  for (let s = 0; s < fo; s++) out[n - 1 - s] *= s / fo;
  const g = dbToLin(e.gain);
  for (let s = 0; s < n; s++) out[s] *= g;
  return out;
}

// ------------------------------------------------------------------ variation

function gauss(rnd) {
  const u = Math.max(rnd(), 1e-12), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const r1 = (v) => Math.round(v * 10) / 10;

export function clonePatch(p) { return JSON.parse(JSON.stringify(p)); }

// A variation of `patch`. amount ~0.1 is a nudge ("mutate"), ~0.5 a new take
// on the same idea ("roll"). Times, levels, frequencies and Qs move by
// log-normal factors; order and limits are kept, so the result is valid.
export function mutatePatch(patch, amount, rngSeed, opts = {}) {
  const rnd = rng32(rngSeed >>> 0);
  const p = clonePatch(patch);
  const e = p.engine;
  const dur = e.duration;
  e.seed = Math.floor(rnd() * 0xffffffff) >>> 0;
  for (const L of e.layers) {
    L.gain = r1(clamp(L.gain + gauss(rnd) * 4 * amount, LIMITS.minDb, LIMITS.maxDb));
    const ts = Math.exp(gauss(rnd) * 0.35 * amount);
    L.env = L.env.map(([t, v], i) => [
      i === 0 ? t : r4(clamp(t * ts, 0, dur)),
      r4(clamp(v * Math.exp(gauss(rnd) * 0.4 * amount), 0, LIMITS.maxEnv)),
    ]);
    L.env.sort((a, b) => a[0] - b[0]);
    const moveCurve = (c, lo, hi, spread) => {
      const k = Math.exp(gauss(rnd) * spread * amount);
      return c.map(([t, v]) => [t, r1(clamp(v * k * Math.exp(gauss(rnd) * spread * 0.25 * amount), lo, hi))]);
    };
    if (L.kind === "osc") {
      L.freq = moveCurve(L.freq, LIMITS.minFreq, LIMITS.maxFreq, 0.25);
      if (opts.swapTimbre && rnd() < 0.3) L.wave = WAVES[Math.floor(rnd() * WAVES.length)];
    } else if (opts.swapTimbre && rnd() < 0.2) {
      L.color = COLORS[Math.floor(rnd() * COLORS.length)];
    }
    if (L.filter && L.filter.type !== "none") {
      L.filter.freq = moveCurve(L.filter.freq, LIMITS.minFreq, LIMITS.maxFreq, 0.4);
      if (L.filter.q) L.filter.q = moveCurve(L.filter.q, LIMITS.minQ, LIMITS.maxQ, 0.4);
    }
  }
  return p;
}
