// Checks for the sound picker and the slots it fills (Developer, 2026-12-05;
// src/client/soundSlots.ts, soundPatch.ts, patchVoice.ts, shippedSounds.ts,
// src/ui/SoundPickerHost.tsx, SoundPicker.tsx, src/vendor/soundbench/).
//
// Proven here, with no DOM and no audio device: the vendored engine is the
// pinned soundbench file byte for byte; it refuses and admits exactly the
// bench's own 45 shared cases; a patch's licences are read and the ship rule
// holds; the copy-out is ASCII, reads back as the same patch, and that patch
// renders to sound; a slot plays the picker's choice only while one is set,
// else what ships; every slot is marked once in the tree; and the picker is
// reachable only through the host-gated lazy door.
//
// WHAT THIS CANNOT SEE: a sound coming out of a speaker, the panel in a real
// browser, or production's served bundle (the preview and the live site are
// read for those).
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'
import { renderPatch, validatePatch } from '../src/vendor/soundbench/engine.js'
import { patchAsCode, readPatch, shipRefusal } from '../src/client/soundPatch.ts'
import { isSoundSlot, setSlotOverride, slotPatch, SOUND_SLOTS } from '../src/client/soundSlots.ts'
import { SHIPPED_PATCHES } from '../src/client/shippedSounds.ts'
import { provenanceAvailable } from '../src/client/provenanceMode.ts'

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
check('its .d.ts names the same commit and blob', code('src/vendor/soundbench/engine.d.ts').includes(ENGINE_COMMIT) && code('src/vendor/soundbench/engine.d.ts').includes(ENGINE_BLOB))
check('the vendored engine is ASCII, as committed content must be', ![...bytes].some((b) => b > 0x7f))

console.log('sound picker: refusal is the bench\'s own (its 45 shared cases)')
const cases = JSON.parse(code('checks/fixtures/soundbench-patch-cases.json')).cases as { name: string; valid: boolean; patch: unknown }[]
const disagree = cases.filter((c) => (validatePatch(c.patch).length === 0) !== c.valid || readPatch(c.patch).ok !== c.valid).map((c) => c.name)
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
check('the README\'s example patch is read', readPatch(example()).ok)
for (const [where, mutate] of [
  ['the top level', (p: Record<string, any>) => { p.colour = 1 }],
  ['engine', (p: Record<string, any>) => { p.engine.reverb = 1 }],
  ['a layer', (p: Record<string, any>) => { p.engine.layers[0].pan = 0 }],
  ['provenance', (p: Record<string, any>) => { p.provenance.owner = 'x' }],
  ['a seed', (p: Record<string, any>) => { p.provenance.seeds[0].artist = 'x' }],
] as const) {
  const p = example(); mutate(p)
  check(`an unknown key in ${where} is refused`, !readPatch(p).ok)
}

console.log('sound picker: licences and the ship rule')
const ex = readPatch(example())
check('a seed\'s licence is read', ex.ok && ex.info.seeds.map((s) => s.license).join() === 'unknown')
check('a seed with no licence reads as unknown, the bench\'s default', (() => { const p = example(); delete p.provenance.seeds[0].license; const r = readPatch(p); return r.ok && r.info.seeds[0].license === 'unknown' })())
check('a patch that carries no audio may ship, its licences shown', shipRefusal(ex) === null)
for (const lic of ['own-recording', 'cc0']) {
  const p = example(); p.provenance.audio = lic
  check(`a patch carrying ${lic} audio may ship`, shipRefusal(readPatch(p)) === null)
}
{
  const p = example(); p.provenance.audio = 'unknown'
  check('a patch carrying audio of unknown licence may not ship', shipRefusal(readPatch(p)) !== null)
}
check('an invalid patch may not ship', shipRefusal(readPatch({ format: 'fourier-soundbench-patch', version: 2 })) !== null)
const shippedBad = Object.entries(SHIPPED_PATCHES).filter(([, p]) => p !== null && shipRefusal(readPatch(p)) !== null).map(([k]) => k)
check('every patch shipped in shippedSounds.ts passes the same rule', shippedBad.length === 0, shippedBad)
check('shippedSounds.ts lists exactly the slots', JSON.stringify(Object.keys(SHIPPED_PATCHES).sort()) === JSON.stringify(Object.keys(SOUND_SLOTS).sort()))

console.log('sound picker: the copy-out')
if (ex.ok) {
  const out = patchAsCode('unfold', ex)
  check('it is ASCII', !/[^\x00-\x7f]/.test(out))
  const m = /\n {2}"unfold": ([^]*),$/.exec(out)
  const back = m ? JSON.parse(m[1]) : null
  check('it is one "unfold": entry that reads back as the same patch', back !== null && JSON.stringify(back) === JSON.stringify(ex.patch))
  check('...and as a patch the engine admits', readPatch(back).ok)
  setSlotOverride(() => back)
  const played = slotPatch('unfold')
  setSlotOverride(null)
  const s = renderPatch(played, 48000)
  let peak = 0
  for (const v of s) peak = Math.max(peak, Math.abs(v))
  check('the unfold slot plays it, and it renders to sound (0.35 s at 48 kHz)', s.length === Math.round(0.35 * 48000) && peak > 0.01, { length: s.length, peak })
}

console.log('sound picker: a slot plays the choice only while one is set')
const P = { marker: 1 }
check('with nothing chosen, every slot plays what ships', (Object.keys(SOUND_SLOTS) as (keyof typeof SOUND_SLOTS)[]).every((k) => slotPatch(k) === (SHIPPED_PATCHES[k] ?? null)))
setSlotOverride((s) => (s === 'unfold' ? P : null))
check('a choice for one slot is that slot\'s sound', slotPatch('unfold') === P)
check('...and no other slot\'s', slotPatch('chime') === (SHIPPED_PATCHES.chime ?? null))
setSlotOverride(null)
check('cleared, the slot plays what ships again', slotPatch('unfold') === (SHIPPED_PATCHES.unfold ?? null))
check('a slot name is checked, not trusted', isSoundSlot('unfold') && !isSoundSlot('toString') && !isSoundSlot(null))

console.log('sound picker: every slot is marked once in the tree')
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n)
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : []
})
const files = walk(join(root, 'src')).map((f) => [relative(root, f).split('\\').join('/'), readFileSync(f, 'utf8')] as const)
const marks = files.filter(([f]) => f.endsWith('.tsx')).flatMap(([f, s]) => [...s.matchAll(/\bdata-sound-slot="([^"]*)"/g)].map((m) => `${m[1]}@${f}`))
const marked = marks.map((m) => m.split('@')[0]).sort()
check('each slot is marked exactly once, and nothing else is marked', JSON.stringify(marked) === JSON.stringify(Object.keys(SOUND_SLOTS).sort()), marks)
check('the unfold slot is the room list', marks.includes('unfold@src/ui/NavTree.tsx'))

console.log('sound picker: each slot plays through its own path')
const fx = code('src/client/soundEffects.ts')
const chime = code('src/client/notificationChime.ts')
check('the unfold hook plays the unfold slot as the first row arrives, else nothing',
  /const patch = slotPatch\('unfold'\)\s*return patch === null \? SILENT : playPatch\(patch, volume, plan\.clanksMs\[0\] \?\? 0, 'room list sound'\)/.test(fx))
check('the static gives way to the user list slot', /const patch = slotPatch\('user-list'\)\s*if \(patch !== null\) \{\s*playPatch\(patch, volume, plan\.atMs/.test(fx))
check('the chime gives way to the chime slot, after its own volume test', /if \(!\(volume > 0\)\) return\s*\/\/[^]*?const patch = slotPatch\('chime'\)\s*if \(patch !== null\) \{\s*playPatch\(patch, volume, 0, SCOPE\)/.test(chime))

console.log('sound picker: reachable only through the host-gated door')
const importsOf = (target: RegExp, kind: 'static' | 'dynamic') => files.filter(([, s]) =>
  kind === 'static' ? new RegExp(`^\\s*import[^(\\n]*from\\s+['"][^'"]*${target.source}['"]`, 'm').test(s) : new RegExp(`import\\(\\s*['"][^'"]*${target.source}['"]\\s*\\)`).test(s)).map(([f]) => f)
check('nothing imports the picker panel statically', importsOf(/\/SoundPicker/, 'static').length === 0, importsOf(/\/SoundPicker/, 'static'))
check('only the host loads it, lazily', JSON.stringify(importsOf(/\/SoundPicker/, 'dynamic')) === '["src/ui/SoundPickerHost.tsx"]')
check('the patch reader is imported only by the panel', JSON.stringify(importsOf(/\/soundPatch/, 'static')) === '["src/ui/SoundPicker.tsx"]', importsOf(/\/soundPatch/, 'static'))
check('the engine is imported statically only by the patch reader', JSON.stringify(importsOf(/\/vendor\/soundbench\/engine\.js/, 'static')) === '["src/client/soundPatch.ts"]', importsOf(/\/vendor\/soundbench\/engine\.js/, 'static'))
check('and loaded lazily only by the player', JSON.stringify(importsOf(/\/vendor\/soundbench\/engine\.js/, 'dynamic')) === '["src/client/patchVoice.ts"]')
const setters = files.filter(([f, s]) => f !== 'src/client/soundSlots.ts' && /setSlotOverride\(/.test(s)).map(([f]) => f)
check('only the panel sets a slot\'s choice', JSON.stringify(setters) === '["src/ui/SoundPicker.tsx"]', setters)
check('...and the panel gives it back when it closes', /return \(\) => setSlotOverride\(null\)/.test(code('src/ui/SoundPicker.tsx')))
const host = code('src/ui/SoundPickerHost.tsx')
check('the host is live only where provenance mode exists AND is on', /const live = prov\.available && prov\.on/.test(host))
check('...listens only while live, and renders nothing otherwise', /useEffect\(\(\) => \{\s*if \(!live\) return/.test(host) && /if \(!live \|\| slot === null\) return null/.test(host))
check('production\'s host is not one where provenance mode exists', !provenanceAvailable('tc.41chan.net', false) && provenanceAvailable('build.tc.41chan.net', false))
check('the app renders the host', /<SoundPickerHost \/>/.test(code('src/App.tsx')))

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
