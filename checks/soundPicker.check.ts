// Checks for the sound picker and Technetium's sounds through formant
// (Developer, 2026-12-05; src/client/soundSlots.ts, formantSounds.ts,
// src/ui/SoundPickerHost.tsx, SoundPicker.tsx; delivered from canon:
// src/formant-sounds.js, src/formant-sounds.json, src/vendor/soundbench/).
//
// Proven here, with no DOM and no audio device: the engine is the pinned
// soundbench file byte for byte, and formant's pin is the same; it refuses and
// admits exactly the bench's own 45 shared cases; every slot's action is in
// the delivered manifest; formant's writers refuse what may not ship; the
// copy-out (formant's manifestText) reads back as a manifest whose
// "list.unfold" formant's player plays as sound at the unfold's moment; each
// sound plays its action, with the builtin fallback where one exists; every
// slot is marked once in the tree; the picker is reachable only through the
// host-gated lazy door.
//
// WHAT THIS CANNOT SEE: a sound coming out of a speaker, the panel in a real
// browser, or production's served bundle (the preview and the live site are
// read for those).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'
import * as engine from '../src/vendor/soundbench/engine.js'
import { createSounds, ENGINE_PIN, manifestText, resolveAction, withAssignment, withSound } from '../src/formant-sounds.js'
import { isSoundSlot, SOUND_SLOTS } from '../src/client/soundSlots.ts'
import { provenanceAvailable } from '../src/client/provenanceMode.ts'
const { renderPatch, validatePatch } = engine

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const code = (p: string) => readFileSync(join(root, p), 'utf8')

console.log('sound picker: the engine is the pinned soundbench file')
const ENGINE_COMMIT = 'cefd97d1c17da4342e62d815c6b8bd6a318b2d12'
const ENGINE_BLOB = 'fb389534b7079dbcc1df5e9f6cb4a084e9a2f0fc'
const bytes = readFileSync(join(root, 'src/vendor/soundbench/engine.js'))
const blob = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
check('engine.js is soundbench static/sb/engine.js at cefd97d, byte for byte', blob === ENGINE_BLOB,
  `\n    got blob ${blob}; fix: git -C ~/fourier-soundbench show ${ENGINE_COMMIT}:static/sb/engine.js > src/vendor/soundbench/engine.js`)
check('formant was written against the same engine', ENGINE_PIN.blob === ENGINE_BLOB && ENGINE_COMMIT.startsWith(ENGINE_PIN.commit))
check('its .d.ts names the same commit and blob', code('src/vendor/soundbench/engine.d.ts').includes(ENGINE_COMMIT) && code('src/vendor/soundbench/engine.d.ts').includes(ENGINE_BLOB))
check('the vendored engine is ASCII, as committed content must be', ![...bytes].some((b) => b > 0x7f))

console.log('sound picker: refusal is the bench\'s own (its 45 shared cases)')
const cases = JSON.parse(code('checks/fixtures/soundbench-patch-cases.json')).cases as { name: string; valid: boolean; patch: unknown }[]
const disagree = cases.filter((c) => (validatePatch(c.patch).length === 0) !== c.valid).map((c) => c.name)
check(`every case is admitted or refused as the bench says (${cases.length} cases)`, cases.length === 45 && disagree.length === 0, disagree)

const example = () => ({
  format: 'fourier-soundbench-patch', version: 1, name: 'unfold',
  engine: {
    sampleRate: 48000, duration: 0.35, seed: 1234567, gain: -6,
    layers: [
      { kind: 'osc', wave: 'sine', label: 'body', gain: 0, detune: 0, freq: [[0, 880], [0.35, 660]], env: [[0, 0], [0.005, 1], [0.35, 0]] },
      { kind: 'noise', color: 'pink', label: 'air', gain: -12, env: [[0, 0], [0.002, 1], [0.08, 0]], filter: { type: 'bandpass', freq: [[0, 4000], [0.08, 2000]], q: [[0, 2]] } },
    ],
    master: { pitch: 0, stretch: 1, highpass: 40, lowpass: 0, reverse: false, fadeIn: 0, fadeOut: 0.01 },
  },
  provenance: {
    method: 'fit-v1', created: '2026-12-05T12:00:00Z',
    seeds: [{ kind: 'url', source: 'https://example.invalid/v', title: 'caf\u00e9 \u{1F600}', clip: [0.12, 0.47], license: 'unknown' }],
  },
} as Record<string, any>)
const shipped = JSON.parse(code('src/formant-sounds.json'))
check('the README\'s example patch is valid', validatePatch(example()).length === 0)
for (const [where, mutate] of [
  ['the top level', (p: Record<string, any>) => { p.colour = 1 }],
  ['engine', (p: Record<string, any>) => { p.engine.reverb = 1 }],
  ['a layer', (p: Record<string, any>) => { p.engine.layers[0].pan = 0 }],
  ['provenance', (p: Record<string, any>) => { p.provenance.owner = 'x' }],
  ['a seed', (p: Record<string, any>) => { p.provenance.seeds[0].artist = 'x' }],
] as const) {
  const p = example(); mutate(p)
  check(`an unknown key in ${where} is refused`, validatePatch(p).length > 0)
}

console.log('sound picker: the delivered manifest and the slots')
const acts = Object.values(SOUND_SLOTS).flatMap((x) => x.actions)
check('every slot\'s action is in the delivered manifest', acts.every((a) => Object.hasOwn(shipped.actions, a)), acts.filter((a) => !Object.hasOwn(shipped.actions, a)))
check('the unfold is "list.unfold"; the chime "message.arrive" and "mention.arrive"; the user list "member.arrive"',
  JSON.stringify(Object.fromEntries(Object.entries(SOUND_SLOTS).map(([k, v]) => [k, v.actions]))) === JSON.stringify({ unfold: ['list.unfold'], chime: ['message.arrive', 'mention.arrive'], 'user-list': ['member.arrive'] }))
check('a slot name is checked, not trusted', isSoundSlot('unfold') && !isSoundSlot('toString') && !isSoundSlot(null))

console.log('sound picker: formant refuses what may not ship')
const throwsOn = (f: () => unknown) => { try { f(); return false } catch { return true } }
check('a patch carrying no audio may be assigned', !throwsOn(() => withSound(shipped, 'probe_001', example(), engine)))
{
  const p = example(); p.provenance.audio = 'cc0'; p.provenance.seeds[0].license = 'cc0'
  check('a patch carrying cc0 audio from cc0 seeds may be assigned', !throwsOn(() => withSound(shipped, 'probe_001', p, engine)))
}
{
  const p = example(); p.provenance.audio = 'own-recording'
  check('a patch carrying audio from a seed of unknown licence is refused', throwsOn(() => withSound(shipped, 'probe_001', p, engine)))
}
{
  const p = example(); delete p.provenance.method
  check('a patch that does not say how it was made is refused', throwsOn(() => withSound(shipped, 'probe_001', p, engine)))
}
check('an invalid patch is refused', throwsOn(() => withSound(shipped, 'probe_001', { format: 'fourier-soundbench-patch', version: 2 }, engine)))

console.log('sound picker: the copy-out is a sounds.json the unfold plays')
{
  const m = withAssignment(withSound(shipped, 'probe_001', example(), engine), 'list.unfold', 'probe_001', engine)
  const text = manifestText(m)
  check('it is ASCII, the whole file, ending in a newline', !/[^\x00-\x7f]/.test(text) && text.endsWith('}\n') && text.includes('"format": "fourier-formant-sounds"'))
  const back = JSON.parse(text)
  check('it reads back as the same manifest (formant\'s text is canonical: sorted keys)', manifestText(back) === text && JSON.stringify(back.sounds.probe_001) === JSON.stringify(JSON.parse(manifestText(m.sounds.probe_001))))
  check('...in which the unfold is the new sound and nothing else moved',
    resolveAction(back, 'list.unfold').sound === 'probe_001' &&
    Object.keys(shipped.actions).filter((a) => a !== 'list.unfold').every((a) => back.actions[a] === shipped.actions[a]))
  // formant's own player, on a stand-in audio context: what Technetium's
  // playUnfoldSound calls, with the unfold's first-row delay.
  const started: number[] = []
  let samples: Float32Array | null = null
  const ctx = {
    sampleRate: 48000, currentTime: 0,
    createBuffer: (_c: number, n: number) => ({ length: n, copyToChannel(s: Float32Array) { samples = s } }),
    createBufferSource: () => ({ buffer: null, connect() {}, start(t: number) { started.push(t) }, stop() {} }),
    createGain: () => ({ gain: { value: 1 }, connect() {} }),
  }
  const sounds = createSounds({ manifest: back, engine, output: async () => ({ context: ctx as unknown as AudioContext, destination: {} as AudioNode }) })
  const h = sounds.play('list.unfold', { delayMs: 220 })
  const ok = await h.done
  let peak = 0
  for (const v of samples ?? []) peak = Math.max(peak, Math.abs(v))
  check('formant\'s player plays it as the unfold, 220 ms on, and it is sound', ok && h.reason === 'sound' && Math.abs(started[0] - 0.22) < 1e-9 && peak > 0.01, { ok, reason: h.reason, started, peak })
  check('...while the delivered manifest leaves the unfold silent', resolveAction(shipped, 'list.unfold').reason === 'silent')
  check('the same render the engine gives', samples !== null && (samples as Float32Array).length === renderPatch(example(), 48000).length)
}

console.log('sound picker: every slot is marked once in the tree')
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n)
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : []
})
const files = walk(join(root, 'src')).map((f) => [relative(root, f).split('\\').join('/'), readFileSync(f, 'utf8')] as const)
const marks = files.filter(([f]) => f.endsWith('.tsx')).flatMap(([f, s]) => [...s.matchAll(/\bdata-sound-slot="([^"]*)"/g)].map((m) => `${m[1]}@${f}`))
const marked = marks.map((m) => m.split('@')[0]).sort()
// The chime's control is the dock's sound button (board #1647), in the dock's
// shadow root: the host finds it on the event's path instead of a mark.
const pickerHost = readFileSync(join(root, 'src/ui/SoundPickerHost.tsx'), 'utf8')
const chimeByDock = /n\.getAttribute\('data-button'\) === 'sound' && \(n\.getRootNode\(\) as ShadowRoot\)\.host\?\.localName === 'fourier-dock'/.test(pickerHost) && /const s = inDock \? 'chime' :/.test(pickerHost)
check('each slot is marked exactly once (the chime by the dock\'s sound button), and nothing else is marked',
  chimeByDock && JSON.stringify([...marked, 'chime'].sort()) === JSON.stringify(Object.keys(SOUND_SLOTS).sort()), marks)
check('the unfold slot is the room list', marks.includes('unfold@src/ui/NavTree.tsx'))

console.log('sound picker: each sound plays its formant action')
const fx = code('src/client/soundEffects.ts')
const chime = code('src/client/notificationChime.ts')
const fs = code('src/client/formantSounds.ts')
check('the unfold plays "list.unfold" as the first row arrives, and nothing of its own',
  /const h = playAction\('list\.unfold', volume, plan\.clanksMs\[0\] \?\? 0\)\s*return \{ stop: h\.stop \}/.test(fx))
check('the user list plays "member.arrive", and its static only for "builtin"',
  /playAction\('member\.arrive', volume, plan\.atMs\)\.reason\.then\(\(r\) => \{\s*if \(r === 'builtin'\) builtinStatic\(plan, volume\)/.test(fx))
check('the chime plays "mention.arrive" or "message.arrive", and its notes only for "builtin", after its own volume test',
  /if \(!\(volume > 0\)\) return\s*\/\/[^]*?if \(\(await playAction\(kind === 'highlight' \? 'mention\.arrive' : 'message\.arrive', volume, 0\)\.reason\) !== 'builtin'\) return/.test(chime))
check('an action the manifest does not name is reported, and silent', /if \(r\.reason === 'unassigned'\) \{\s*reportIgnored\(/.test(fs))
check('the player plays on the page\'s one audio context', /output: async \(lengthS\) => \{\s*const got = await soundBus\(/.test(fs))
check('the old patch path is gone', !['src/client/patchVoice.ts', 'src/client/soundPatch.ts', 'src/client/shippedSounds.ts'].some((p) => existsSync(join(root, p))))

console.log('sound picker: reachable only through the host-gated door')
const importsOf = (target: RegExp, kind: 'static' | 'dynamic') => files.filter(([, s]) =>
  kind === 'static' ? new RegExp(`^\\s*import(?! type\\b)(?:[^(\\n]*from)?\\s*['"][^'"]*${target.source}['"]`, 'm').test(s) : new RegExp(`import\\(\\s*['"][^'"]*${target.source}['"]\\s*\\)`).test(s)).map(([f]) => f)
check('nothing imports the picker panel statically', importsOf(/\/SoundPicker/, 'static').length === 0, importsOf(/\/SoundPicker/, 'static'))
check('only the host loads it, lazily', JSON.stringify(importsOf(/\/SoundPicker/, 'dynamic')) === '["src/ui/SoundPickerHost.tsx"]')
for (const [what, re] of [['the engine', /\/vendor\/soundbench\/engine\.js/], ['formant\'s module', /\/formant-sounds\.js/], ['formant\'s manifest', /\/formant-sounds\.json/]] as const) {
  check(`${what} is imported statically only by the panel`, JSON.stringify(importsOf(re, 'static')) === '["src/ui/SoundPicker.tsx"]', importsOf(re, 'static'))
  check(`...and loaded lazily only by the player`, JSON.stringify(importsOf(re, 'dynamic')) === '["src/client/formantSounds.ts"]', importsOf(re, 'dynamic'))
}
const setters = files.filter(([f, s]) => f !== 'src/client/formantSounds.ts' && /setPreviewManifest\(/.test(s)).map(([f]) => f)
check('only the panel sets the page\'s manifest', JSON.stringify(setters) === '["src/ui/SoundPicker.tsx"]', setters)
check('...and the panel gives it back when it closes', /return \(\) => setPreviewManifest\(null\)/.test(code('src/ui/SoundPicker.tsx')))
check('the panel writes only through formant\'s writers, and copies out formant\'s text',
  /withAssignment\(withSound\(shipped, soundName, current\.patch, engine\), action, soundName, engine\)/.test(code('src/ui/SoundPicker.tsx')) && /const text = manifestText\(built\.manifest\)/.test(code('src/ui/SoundPicker.tsx')))
const host = code('src/ui/SoundPickerHost.tsx')
check('the host is live only where provenance mode exists AND is on', /const live = prov\.available && prov\.on/.test(host))
check('...listens only while live, and renders nothing otherwise', /useEffect\(\(\) => \{\s*if \(!live\) return/.test(host) && /if \(!live \|\| slot === null\) return null/.test(host))
check('production\'s host is not one where provenance mode exists', !provenanceAvailable('tc.41chan.net', false) && provenanceAvailable('build.tc.41chan.net', false))
check('the app renders the host', /<SoundPickerHost \/>/.test(code('src/App.tsx')))

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
