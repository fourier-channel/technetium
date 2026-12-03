// The room list's unfold cue, the user list's static, and the sound pill's
// preview (Developer, 2026-12-03). The plans are pure (ui/soundCues.ts) and
// are proved here over their input space; the wiring is read from source, so
// it proves the text and not the sound. What a speaker plays is checked live.
import { readFileSync } from 'node:fs'
import {
  CLANK_MIN_GAP_MS, ICON_LAND_MS, INTRO_START_MS, INTRO_STEP_MS, LOCK_TAIL_MS, MAX_CLANKS,
  STATIC_MAX_MS, STATIC_MIN_GAP_MS, STATIC_TAIL_MS, UNFOLD_CANDIDATES, UNFOLD_SOUND_DEFAULT,
  parseUnfoldSound, staticBurstPlan, unfoldCuePlan,
} from '../src/ui/soundCues.ts'
import { isTrialBuild } from '../src/client/releaseInfo.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const nav = read('src/ui/NavTree.tsx')
const members = read('src/ui/MemberList.tsx')
const pop = read('src/ui/pop.ts')
const fx = read('src/client/soundEffects.ts')
const chime = read('src/client/notificationChime.ts')

console.log('== the unfold cue follows the intro')
check('no rows, no cue', unfoldCuePlan(0) === null && unfoldCuePlan(-3) === null && unfoldCuePlan(NaN) === null && unfoldCuePlan(Infinity) === null)
{
  const bad: unknown[] = []
  for (let n = 1; n <= 400; n++) {
    const p = unfoldCuePlan(n)
    if (!p) { bad.push({ n, p }); continue }
    const lastRow = INTRO_START_MS + (n - 1) * INTRO_STEP_MS
    const gapsOk = p.clanksMs.every((t, i) => i === 0 || t - p.clanksMs[i - 1] >= CLANK_MIN_GAP_MS)
    const onRows = p.clanksMs.every((t) => (t - INTRO_START_MS) % INTRO_STEP_MS === 0 && t >= INTRO_START_MS && t <= lastRow)
    if (!gapsOk || !onRows || p.clanksMs.length < 1 || p.clanksMs.length > MAX_CLANKS ||
      p.clanksMs[0] !== INTRO_START_MS || p.lockMs !== lastRow + ICON_LAND_MS || p.endMs !== p.lockMs + LOCK_TAIL_MS ||
      p.clanksMs.some((t) => t >= p.lockMs)) bad.push({ n, p })
  }
  check('1..400 rows: a clank on a row\'s arrival, the first on the first row, never closer than the gap, at most the cap, all before the lock', bad.length === 0, bad.slice(0, 3))
  check('the lock lands as the last row\'s icon lands, and rings LOCK_TAIL_MS', unfoldCuePlan(5)!.lockMs === INTRO_START_MS + 4 * INTRO_STEP_MS + ICON_LAND_MS)
  check('a long list is a sequence, not a drum roll: the cap is reached', unfoldCuePlan(400)!.clanksMs.length === MAX_CLANKS)
}

console.log('== the static follows the pop')
check('inside the quiet gap: silent', staticBurstPlan(90, 100, STATIC_MIN_GAP_MS - 1) === null && staticBurstPlan(90, 100, NaN) === null)
check('the first static ever plays', staticBurstPlan(90, 0, Infinity) !== null)
{
  const bad: unknown[] = []
  for (const lead of [-50, 0, 90, 300]) for (const span of [NaN, -10, 0, 14, 100, 260, 1000]) {
    const b = staticBurstPlan(lead, span, STATIC_MIN_GAP_MS)
    if (!b || b.atMs !== Math.max(0, lead) || !(b.lengthMs >= STATIC_TAIL_MS) || b.lengthMs > STATIC_MAX_MS) bad.push({ lead, span, b })
  }
  check('starts with the first pop, lasts through the last, never longer than the cap', bad.length === 0, bad.slice(0, 3))
}

console.log('== one fact, one place (D-tc01)')
check('NavTree takes the intro timing from soundCues, not its own copy',
  /import \{[^}]*INTRO_START_MS[^}]*INTRO_STEP_MS[^}]*\} from '\.\/soundCues'/.test(nav) && !/const INTRO_(START|STEP)_MS\s*=/.test(nav))
check('the icon lands when NavTree\'s dust poof does: its delay is ICON_LAND_MS',
  new RegExp(`animation: epiPoof \\d+ms [a-z-]+ calc\\(${ICON_LAND_MS}ms \\+`).test(nav))
check('the pop reports its own lead and stagger to the listener',
  /onPop\?\.\(fresh\.length, ENTER_LEAD_MS, Math\.min\(\(fresh\.length - 1\) \* ENTER_STEP_MS, ENTER_MAX_STAGGER_MS\), fresh\.map\(/.test(pop))

console.log('== silent when sound is off')
check('the unfold cue plays only with sound on and a volume above 0',
  /const voiced = soundEnabled && soundVolume > 0 && /.test(nav) && /const plan = voiced \? unfoldCuePlan\(order\.length\) : null/.test(nav) && /if \(plan\) cueRef\.current = playUnfoldSound\(unfoldSound, plan, soundVolume\)/.test(nav))
check('the static plays only with sound on and a volume above 0',
  /if \(!soundEnabled \|\| !\(soundVolume > 0\) \|\| !client\) return/.test(members) && /usePopEnter\(listRef, orderKey, onPop\)/.test(members))
check('the bus is silent at volume 0', /if \(!\(volume > 0\)\) return null|if \(volume <= 0\) return null/.test(chime))
check('folding the list, or touching it mid-intro, stops the cue',
  /cueRef\.current\?\.stop\(\)/.test(nav) && /mountedRef\.current = false\s*setTimeout\(\(\) => \{\s*if \(!mountedRef\.current\) cueRef\.current\?\.stop\(\)/.test(nav))
check('a StrictMode rehearsal does not stop the cue: the stop waits and checks the list came back',
  /useEffect\(\(\) => \{\s*mountedRef\.current = true\s*return/.test(nav) && !/useEffect\(\(\) => \(\) => cueRef\.current\?\.stop\(\), \[\]\)/.test(nav))

console.log('== the sound pill previews the chime when switched on, and only then')
{
  const m = /if \(!soundEnabled\) \{\s*void primeChime\(\)\.then\(\(ok\) => \{\s*if \(ok\) void playChime\('unread', soundVolume\)\s*\}\)\s*\}\s*setSoundEnabled\(!soundEnabled\)/.exec(nav)
  check('turning sound on primes and plays the chime once; turning it off plays nothing', !!m)
  check('the pill is the only place NavTree plays the chime', (nav.match(/playChime\(/g) ?? []).length === 1)
}

console.log('== synthesized, never a recording')
check('soundEffects loads nothing: no fetch, no Audio element, no media file, no decodeAudioData',
  !/fetch\(|new Audio\(|decodeAudioData|\.(mp3|ogg|wav|flac|m4a|opus|webm)\b|import\s+\w+\s+from\s+['"][^'"]+\.(mp3|ogg|wav)/.test(fx))
check('and builds every sound from oscillators and generated noise', /createOscillator\(\)/.test(fx) && /createBuffer\(/.test(fx) && /Math\.random\(\)/.test(fx))

console.log('== the unfold sound on trial: quieter candidates, preview builds only')
{
  // The function body for one synthesized sound, from its name to the next
  // top-level function.
  const body = (name: string) => (new RegExp(`\nfunction ${name}\\([^]*?\n\\}\n`).exec(fx) ?? [''])[0]
  check('two or three candidates, each named and described', UNFOLD_CANDIDATES.length >= 2 && UNFOLD_CANDIDATES.length <= 3 &&
    UNFOLD_CANDIDATES.every((x) => /^[a-z]+$/.test(x.name) && x.label.length > 0 && x.what.length > 0) &&
    new Set(UNFOLD_CANDIDATES.map((x) => x.name)).size === UNFOLD_CANDIDATES.length)
  check('each is short: under 300 ms, against the servo\'s seconds',
    UNFOLD_CANDIDATES.every((x) => x.lengthMs > 0 && x.lengthMs < 300) && unfoldCuePlan(1)!.endMs > 2000)
  check('each candidate has its own synthesis in soundEffects', UNFOLD_CANDIDATES.every((x) => body(x.name).length > 0))
  const bends = UNFOLD_CANDIDATES.filter((x) => /\.frequency\.(setValueAtTime|linearRampToValueAtTime|exponentialRampToValueAtTime|setTargetAtTime)|\.detune\.|depth\.connect|wobble/.test(body(x.name)))
  check('no candidate moves a pitch or a filter: no bend, no sweep, no wobble', bends.length === 0, bends.map((x) => x.name))
  const high = UNFOLD_CANDIDATES.filter((x) => [...body(x.name).matchAll(/frequency\.value = (\d+)/g)].some((m) => Number(m[1]) > 2500))
  check('and none reaches above 2.5 kHz', high.length === 0, high.map((x) => x.name))
  check('a stored name is a candidate, anything else the default',
    UNFOLD_CANDIDATES.every((x) => parseUnfoldSound(x.name) === x.name) &&
    [null, undefined, '', 'boing', 'servo ', 42, {}].every((v) => parseUnfoldSound(v) === UNFOLD_SOUND_DEFAULT))
  check('only a preview or the dev server is a trial build; doubt is not',
    isTrialBuild('dev') && isTrialBuild({ release: 'r', commit: 'c', version: null }) &&
    !isTrialBuild({ release: 'r', commit: 'c', version: '2026.12.03.5' }) && !isTrialBuild('checking') && !isTrialBuild('unreadable'))
  check('production plays the default; only a trial build plays this browser\'s pick',
    /const unfoldSound: UnfoldSound = trialBuild \? auditioned : UNFOLD_SOUND_DEFAULT/.test(nav) &&
    /const trialBuild = isTrialBuild\(useReleaseState\(\)\)/.test(nav))
  check('the chooser renders only on a trial build', /\{trialBuild && \(\s*<div role="radiogroup"/.test(nav))
  check('the candidates share the servo\'s bus level and its stop', /export function playUnfoldSound[^]*?bus\.gain\.value \*= CUE_LEVEL[^]*?handle = stopper\(c, bus\)/.test(fx))
}

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nsound cues: all checks passed')
