// formant sounds: one sound per semantic action, on every surface.
//
// The Developer, 2026-12-05: "Prepare formant to accept sound file assignments
// as well. i.e. slide_001 is linked to any action that results in a panel
// sliding open or closed."
//
// Two layers, the way tokens.css has values and the names that map onto them:
//
//   sounds   named sounds (slide_001), each a fourier-soundbench patch,
//            format v1, kept verbatim. A patch is a closed schema of numbers
//            that the engine renders sample by sample; it holds no audio.
//   actions  semantic action names (panel.open, message.arrive) assigned to a
//            named sound, to null (silence), or to "builtin" (the surface's
//            own sound, for an action whose current sound is still code on
//            one surface and not yet a patch).
//
// Both live in ONE file, sounds.json, which is the single source: changing an
// assignment there changes it on every surface the next time it is hydrated.
// Which user-visible actions count as which action is the sound grammar
// (docs/grammar-sounds.md, canon in fourier-basis).
//
// This module is plain ES with no import, no build and no DOM at load time.
// The soundbench engine is INJECTED (createSounds({ engine })) rather than
// imported, so each surface keeps its delivered copy wherever its stack wants
// it; formant's own copy is vendor/soundbench/engine.js, pinned in
// ENGINE_PIN. Nothing here fetches anything and nothing reports anywhere: a
// problem goes to the caller's onProblem and no further.

export const MANIFEST_FORMAT = "fourier-formant-sounds";
export const MANIFEST_VERSION = 1;

// The engine formant was written and tested against: fourier-soundbench's
// static/sb/engine.js at this commit, vendored verbatim. `blob` is its git
// blob hash; sounds.test.mjs holds the vendored copy to it.
export const ENGINE_PIN = Object.freeze({
  repo: "fourier-channel/fourier-soundbench",
  commit: "cefd97d",
  path: "static/sb/engine.js",
  blob: "fb389534b7079dbcc1df5e9f6cb4a084e9a2f0fc",
});

// An action assigned to this plays the surface's own sound. formant cannot
// play it (it is code on that surface, not a patch), so play() answers
// reason "builtin" and the surface plays its own; a surface with none is
// silent. It is a transitional state: it goes when a patch is picked.
export const BUILTIN = "builtin";

// Licences under which a patch whose provenance says it carries audio may
// ship (memory ui-sounds-are-ours-not-stock: never a sample of unknown origin
// or under someone else's licence).
export const SHIPPABLE_AUDIO_LICENSES = Object.freeze(["own-recording", "cc0"]);

// <thing>.<event>, lowercase: panel.open, message.arrive.
export const ACTION_RE = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;
// slide_001: lowercase words joined by underscores.
export const SOUND_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const MAX_NAME = 40;

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ------------------------------------------------------------------ refusals

// Why a patch may not ship on licence grounds, or null. Checked HERE and not
// left to the engine: the engine's schema refuses an unknown audio licence
// today, but a patch whose provenance claims audio of a shippable licence
// while one of its seeds is of unknown origin passes the schema, and is
// refused only by this.
export function licenceRefusal(patch) {
  const pv = isObj(patch) ? patch.provenance : undefined;
  if (!isObj(pv) || pv.audio === undefined) return null;
  if (!SHIPPABLE_AUDIO_LICENSES.includes(pv.audio)) {
    return `it carries audio licensed ${JSON.stringify(pv.audio)}; only ${SHIPPABLE_AUDIO_LICENSES.join(" or ")} may ship`;
  }
  const seeds = Array.isArray(pv.seeds) ? pv.seeds : [];
  for (let i = 0; i < seeds.length; i++) {
    const lic = isObj(seeds[i]) && seeds[i].license !== undefined ? seeds[i].license : "unknown";
    if (!SHIPPABLE_AUDIO_LICENSES.includes(lic)) {
      return `it carries audio but seed ${i} is licensed ${JSON.stringify(lic)}; only ${SHIPPABLE_AUDIO_LICENSES.join(" or ")} may ship`;
    }
  }
  return null;
}

// A shipped sound records how it was made (the same memory: "record each
// shipped sound's source next to it"). The bench stamps method on every
// export; a patch without it came from somewhere nobody wrote down.
export function provenanceRefusal(patch) {
  const pv = isObj(patch) ? patch.provenance : undefined;
  if (!isObj(pv) || typeof pv.method !== "string" || !pv.method) {
    return "it has no provenance.method; a shipped sound records how it was made";
  }
  return null;
}

// Every problem with a manifest; an empty list means it is valid. `engine`
// is the soundbench engine module (its validatePatch is the patch schema).
export function validateManifest(m, engine) {
  if (!engine || typeof engine.validatePatch !== "function") return ["engine: the soundbench engine module is required"];
  if (!isObj(m)) return ["manifest: must be an object"];
  const errs = [];
  for (const k of Object.keys(m)) {
    if (!["format", "version", "actions", "sounds"].includes(k)) errs.push(`manifest: unknown key "${k}"`);
  }
  if (m.format !== MANIFEST_FORMAT) errs.push(`format: must be "${MANIFEST_FORMAT}"`);
  if (m.version !== MANIFEST_VERSION) errs.push(`version: must be ${MANIFEST_VERSION}`);
  const sounds = m.sounds;
  if (!isObj(sounds)) errs.push("sounds: must be an object of name -> patch");
  else {
    for (const name of Object.keys(sounds)) {
      const w = `sounds.${name}`;
      if (!SOUND_RE.test(name) || name.length > MAX_NAME || name === BUILTIN) {
        errs.push(`${w}: a sound name is lowercase words joined by _ (slide_001), at most ${MAX_NAME} characters, and not "${BUILTIN}"`);
      }
      const patch = sounds[name];
      const lic = licenceRefusal(patch);
      if (lic) errs.push(`${w}: refused: ${lic}`);
      const prov = provenanceRefusal(patch);
      if (prov) errs.push(`${w}: refused: ${prov}`);
      for (const e of engine.validatePatch(patch)) errs.push(`${w}: ${e}`);
    }
  }
  const actions = m.actions;
  if (!isObj(actions)) errs.push("actions: must be an object of action -> sound name, null or \"builtin\"");
  else {
    for (const action of Object.keys(actions)) {
      const w = `actions.${action}`;
      if (!ACTION_RE.test(action) || action.length > MAX_NAME) {
        errs.push(`${w}: an action name is <thing>.<event>, lowercase (panel.open), at most ${MAX_NAME} characters`);
      }
      const v = actions[action];
      if (v === null || v === BUILTIN) continue;
      if (typeof v !== "string") errs.push(`${w}: must be a sound name, null (silence) or "${BUILTIN}"`);
      else if (!isObj(sounds) || !has(sounds, v)) errs.push(`${w}: names "${v}", which is not in sounds`);
    }
  }
  return errs;
}

function mustValidate(m, engine) {
  const errs = validateManifest(m, engine);
  if (errs.length) throw new Error("invalid sound manifest: " + errs.slice(0, 8).join("; "));
  return m;
}

// ------------------------------------------------------------------ reading

// What an action plays. reason is one of:
//   "sound"       a named sound; `sound` is its name
//   "silent"      assigned to null
//   "builtin"     the surface's own sound
//   "unassigned"  not in the manifest at all (a typo, or a new action
//                 nobody has assigned yet): silent, and worth reporting
export function resolveAction(m, action) {
  const actions = isObj(m) && isObj(m.actions) ? m.actions : {};
  if (typeof action !== "string" || !has(actions, action)) return { action, sound: null, reason: "unassigned" };
  const v = actions[action];
  if (v === null) return { action, sound: null, reason: "silent" };
  if (v === BUILTIN) return { action, sound: null, reason: "builtin" };
  return { action, sound: v, reason: "sound" };
}

// How long a patch sounds, seconds: the engine's own rule, duration times
// master.stretch.
export function soundLength(patch) {
  const e = isObj(patch) ? patch.engine : null;
  const d = e && typeof e.duration === "number" ? e.duration : 0;
  const k = e && isObj(e.master) && typeof e.master.stretch === "number" ? e.master.stretch : 1;
  return Math.max(0, d * k);
}

// ------------------------------------------------------------------ writing

// The manifest with `name` holding `patch` (added or replaced). Pure; throws
// when the result is invalid, so a refused patch never reaches a file.
export function withSound(m, name, patch, engine) {
  const next = JSON.parse(JSON.stringify(m));
  if (!isObj(next.sounds)) next.sounds = {};
  next.sounds[name] = JSON.parse(JSON.stringify(patch));
  return mustValidate(next, engine);
}

// The manifest with `action` assigned to `value`: a sound name, null or
// "builtin". Pure; throws when the result is invalid.
export function withAssignment(m, action, value, engine) {
  const next = JSON.parse(JSON.stringify(m));
  if (!isObj(next.actions)) next.actions = {};
  next.actions[action] = value;
  return mustValidate(next, engine);
}

// The canonical text of a manifest: keys sorted at every level, two-space
// indent, an array of plain values (a curve point, a range) on one line,
// every character outside printable ASCII as a \u escape, and a final
// newline. JSON.parse reads it back unchanged, and the same manifest always
// gives the same bytes, so a reassignment is a one-line diff.
export function manifestText(m) {
  return emit(m, "") + "\n";
}

function emit(v, pad) {
  if (v === null || typeof v !== "object") return ascii(JSON.stringify(v));
  const inner = pad + "  ";
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    if (v.every((x) => x === null || typeof x !== "object")) return "[" + v.map((x) => emit(x, inner)).join(", ") + "]";
    return "[\n" + v.map((x) => inner + emit(x, inner)).join(",\n") + "\n" + pad + "]";
  }
  const keys = Object.keys(v).sort();
  if (!keys.length) return "{}";
  return "{\n" + keys.map((k) => inner + ascii(JSON.stringify(k)) + ": " + emit(v[k], inner)).join(",\n") + "\n" + pad + "}";
}

function ascii(s) {
  return s.replace(/[^\x20-\x7e]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
}

// ------------------------------------------------------------------ playing

const NOOP = () => {};

// One page's sound player. Options:
//   manifest   the parsed sounds.json (required; refused loudly if invalid)
//   engine     the soundbench engine module (required)
//   enabled    sound on or off (default true)
//   volume     0..1 (default 1); 0 is off
//   output     async (lengthS) => { context, destination } | null. Where a
//              sound plays: an AudioContext and the node to connect to,
//              kept awake for lengthS. Default: one AudioContext of this
//              player's own, resumed on demand, its destination. A surface
//              that already holds a context (Technetium) passes its own.
//   onProblem  (scope, error) => void, for what went wrong and played
//              nothing. Default: ignore.
//
// play(action, { delayMs }) never throws and never waits: it answers at once
// with { action, sound, reason, done, stop }. reason is resolveAction's, or
// "off" when sound is off; done resolves true once the sound has started and
// false when it will not play.
export function createSounds(opts) {
  const engine = opts && opts.engine;
  let manifest = mustValidate(opts && opts.manifest, engine);
  let enabled = opts.enabled === undefined ? true : !!opts.enabled;
  let volume = clampVolume(opts.volume === undefined ? 1 : opts.volume);
  const onProblem = typeof opts.onProblem === "function" ? opts.onProblem : NOOP;
  const output = typeof opts.output === "function" ? opts.output : defaultOutput(onProblem);

  // Rendered samples by sound and rate: rendering is the expensive part and
  // depends on nothing else, so each sound renders once per rate.
  const samples = new Map();
  // AudioBuffers by context, then by sound and rate.
  let buffers = new WeakMap();

  function rendered(name, rate) {
    const key = name + "@" + rate;
    let s = samples.get(key);
    if (!s) {
      s = engine.renderPatch(manifest.sounds[name], rate);
      samples.set(key, s);
    }
    return s;
  }

  function bufferFor(context, name) {
    let byKey = buffers.get(context);
    if (!byKey) buffers.set(context, (byKey = new Map()));
    const key = name + "@" + context.sampleRate;
    let b = byKey.get(key);
    if (!b) {
      const s = rendered(name, context.sampleRate);
      b = context.createBuffer(1, Math.max(1, s.length), context.sampleRate);
      b.copyToChannel(s, 0);
      byKey.set(key, b);
    }
    return b;
  }

  function play(action, playOpts) {
    const r = resolveAction(manifest, action);
    const quiet = (reason) => ({ ...r, reason, done: Promise.resolve(false), stop: NOOP });
    if (r.reason === "unassigned") {
      onProblem("sounds: " + String(action), new Error(`no action "${String(action)}" in the sound manifest; it plays silence`));
      return quiet(r.reason);
    }
    if (r.reason !== "sound") return quiet(r.reason);
    if (!enabled || !(volume > 0)) return quiet("off");

    const delayS = Math.max(0, Number((playOpts && playOpts.delayMs) || 0) / 1000) || 0;
    const name = r.sound;
    const gainNow = volume;
    let stopped = false;
    let source = null;
    const done = (async () => {
      try {
        const out = await output(delayS + soundLength(manifest.sounds[name]) + 0.2);
        if (!out || stopped) return false;
        const { context, destination } = out;
        const src = context.createBufferSource();
        src.buffer = bufferFor(context, name);
        const g = context.createGain();
        g.gain.value = gainNow;
        src.connect(g);
        g.connect(destination);
        src.start(context.currentTime + delayS);
        source = src;
        return true;
      } catch (err) {
        onProblem("sounds: " + action, err);
        return false;
      }
    })();
    return {
      ...r,
      done,
      stop() {
        stopped = true;
        if (source) {
          try { source.stop(); } catch (err) { onProblem("sounds: " + action, err); }
        }
      },
    };
  }

  return {
    play,
    // Call from inside a user gesture (a click, a key): answers whether sound
    // can play now. Browsers start a page's audio only after one.
    prime: () => Promise.resolve(output(0)).then((o) => !!o, () => false),
    resolve: (action) => resolveAction(manifest, action),
    settings: () => ({ enabled, volume }),
    set(s) {
      if (s && s.enabled !== undefined) enabled = !!s.enabled;
      if (s && s.volume !== undefined) volume = clampVolume(s.volume);
    },
    // Replace the manifest (a picker previewing a patch). Validated like the
    // first one; rendered samples are dropped since a name may now hold a
    // different patch, and so are the buffers built from them.
    setManifest(m) {
      manifest = mustValidate(m, engine);
      samples.clear();
      buffers = new WeakMap();
    },
    manifest: () => manifest,
  };
}

function clampVolume(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

// ------------------------------------------------------------------ the person's preference

// Sound on or off and how loud: the person's, set from the dock on every
// surface (board #1647; names agreed with technetium, #1648). The dock draws
// the control and a page's player follows it. The two meet only through
// NAMES, never an import, since dock.js imports nothing and each consumer
// renames its delivered copies; dock.js mirrors these and dock.test.mjs holds
// the two equal:
//
//   SOUND_PREF_KEY    where it is kept when the surface keeps nothing of the
//                     person's: this origin's localStorage, as JSON text,
//                     beside "fourier-dock-corner". A purge clears it like the
//                     corner, and the preference returns to DEFAULT_SOUND_PREF.
//   DOCK_PREFS_EVENT  the event the dock dispatches on `window` after it has
//                     KEPT any of its preferences (sound, animations). A
//                     follower re-reads the store; it does not trust a
//                     detail. Other tabs follow through the browser's own
//                     "storage" event.
//   the shape         { on: boolean, volume: integer 0..100 }. 0..100 is the
//                     slider's own scale and Technetium's (soundVolume), and
//                     no float reaches account data; the player's 0..1 is
//                     computed only when it plays (playerSettings).
//
// Where the surface keeps the person's settings (Tc: account data), it lends
// "dock.sound.load" (returns a preference, or null for none) and
// "dock.sound.save" (takes one), exactly as it lends "dock.corner.load" and
// "dock.corner.save"; both are synchronous. A surface that makes no sound
// still keeps the preference, so it is there when one does.
export const SOUND_PREF_KEY = "fourier-dock-sound";
export const DOCK_PREFS_EVENT = "fourier-dock-prefs";
// Technetium's defaults today: no sound until the person turns it on (a page
// that makes noise unasked is a page people close), and quiet when they do.
export const DEFAULT_SOUND_PREF = Object.freeze({ on: false, volume: 5 });

// A preference from an object or its JSON text, or null when it is not one.
// The volume is rounded and held to 0..100; anything else is refused, not
// guessed at, so a corrupt store reads as "none" and the default applies.
export function asSoundPref(v) {
  let o = v;
  if (typeof o === "string") {
    try { o = JSON.parse(o); } catch { return null; }
  }
  if (!isObj(o) || typeof o.on !== "boolean") return null;
  const n = typeof o.volume === "number" ? o.volume : NaN;
  if (!Number.isFinite(n)) return null;
  return { on: o.on, volume: Math.min(100, Math.max(0, Math.round(n))) };
}

// What createSounds().set() takes for a preference: its volume is 0..1.
export function playerSettings(pref) {
  const p = asSoundPref(pref) || DEFAULT_SOUND_PREF;
  return { enabled: p.on, volume: p.volume / 100 };
}

const prefEnv = (o) => ({
  load: o && typeof o.load === "function" ? o.load : null,
  save: o && typeof o.save === "function" ? o.save : null,
  storage: o && o.storage !== undefined ? o.storage : globalThis.localStorage,
  window: o && o.window !== undefined ? o.window : globalThis,
  onProblem: o && typeof o.onProblem === "function" ? o.onProblem : NOOP,
});

// The person's preference now: the surface's when it lends a load, else this
// origin's stored one, else DEFAULT_SOUND_PREF. Never throws; a store that
// cannot be read, or holds something that is not a preference, is reported
// and reads as the default.
export function readSoundPref(opts) {
  const env = prefEnv(opts);
  try {
    const raw = env.load ? env.load() : env.storage ? env.storage.getItem(SOUND_PREF_KEY) : null;
    if (raw === null || raw === undefined) return { ...DEFAULT_SOUND_PREF };
    const p = asSoundPref(raw);
    if (p) return p;
    env.onProblem("sound preference", new Error("the stored sound preference is not { on, volume 0..100 }; using the default. fix: set it again from the dock"));
  } catch (err) {
    env.onProblem("sound preference", err);
  }
  return { ...DEFAULT_SOUND_PREF };
}

// Keep a preference (the surface's save, else this origin's localStorage),
// then dispatch DOCK_PREFS_EVENT so this page follows: what the dock does,
// for a surface that sets sound some other way. Throws on something that is
// not a preference (a caller bug, refused loudly) and when it could not be
// kept. Returns the preference as kept.
export function writeSoundPref(pref, opts) {
  const p = asSoundPref(pref);
  if (!p) throw new Error(`not a sound preference: ${JSON.stringify(pref)}; it is { on: boolean, volume: 0..100 }`);
  const env = prefEnv(opts);
  if (env.save) env.save({ ...p });
  else if (env.storage) env.storage.setItem(SOUND_PREF_KEY, JSON.stringify(p));
  else throw new Error("nowhere to keep the sound preference: no dock.sound.save was lent and there is no localStorage");
  const w = env.window;
  if (w && typeof w.dispatchEvent === "function" && typeof Event === "function") w.dispatchEvent(new Event(DOCK_PREFS_EVENT));
  return p;
}

// Make `player` (a createSounds player) follow the person's preference: set
// now, then again on every DOCK_PREFS_EVENT on this page and every change to
// SOUND_PREF_KEY from another tab (a purge there included: a storage event
// with key null, which returns it to the default). Turning sound on calls
// player.prime(): the change comes from a click on the dock, the gesture a
// browser waits for before a page may sound, so the first sound after it is
// heard. Options are readSoundPref's plus `window`, where both events arrive
// (default globalThis). Returns a function that stops following.
export function followSoundPref(player, opts) {
  const env = prefEnv(opts);
  let audible = null;
  const sync = () => {
    const p = readSoundPref(opts);
    const was = audible;
    player.set(playerSettings(p));
    audible = p.on && p.volume > 0;
    if (audible && was === false && typeof player.prime === "function") {
      Promise.resolve(player.prime()).catch((err) => env.onProblem("sound preference", err));
    }
  };
  const onStorage = (e) => {
    if (!env.load && e && (e.key === SOUND_PREF_KEY || e.key === null)) sync();
  };
  sync();
  const w = env.window;
  if (w && typeof w.addEventListener === "function") {
    w.addEventListener(DOCK_PREFS_EVENT, sync);
    w.addEventListener("storage", onStorage);
  }
  return () => {
    if (w && typeof w.removeEventListener === "function") {
      w.removeEventListener(DOCK_PREFS_EVENT, sync);
      w.removeEventListener("storage", onStorage);
    }
  };
}

// The default output: one AudioContext, made on first use and resumed when
// suspended. A browser keeps a context suspended until the page has had a
// user gesture, and forever where there is no audio device; sounds played
// meanwhile are reported and dropped.
function defaultOutput(onProblem) {
  let ctx = null;
  return async function output() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = ctx || new AC();
      if (ctx.state !== "running") {
        await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 1000))]);
      }
      if (ctx.state !== "running") {
        onProblem("sounds", new Error("the audio context did not start: no click or key on this page yet, or no audio device; later sounds will play once it does"));
        return null;
      }
      return { context: ctx, destination: ctx.destination };
    } catch (err) {
      onProblem("sounds", err);
      return null;
    }
  };
}
