// No animation runs forever (Developer, 2026-12-02). A motion plays a fixed
// count when its state appears and then rests showing that state.
//
// Why: an infinite animation costs CPU for as long as the page is open, and
// the costly states are the rare ones, so nobody measures them. fourier-sampling's
// curation surface idled at 45% of a core per tab on one infinite box-shadow
// lamp (memory infinite-animations-cost-a-core); chanbooru measured one hyped
// tag pill under a resting pointer at 31% of a core in Firefox, and its page
// fell to about 1% once every motion ended. Even an opacity-only loop costs a
// core at idle in Firefox; only an end reaches zero.
//
// What this check enforces, read from the sources whether or not anything is on
// screen:
//   1. no `infinite` anywhere except the named entries below;
//   2. every motion ruled to end is still WORN somewhere with a count, so a
//      name nobody uses does not pass trivially;
//   3. what is still infinite touches transform and opacity only, the two
//      properties a compositor runs without layout or paint. A finite
//      animation may animate anything: its cost ends with it.
//
// The named entries, and the rule that keeps them honest: each must still be
// infinite, or it FAILS and is deleted, so the list cannot outlive what it
// names.
//   EXEMPT  bounded by something other than the page being open; the entry
//           says by what.
//   HELD    still infinite only until the Developer rules on it (loaders: a
//           finite loader stops while still loading). Not exemptions.
//
// The scanner -- which sources, which keyframes, which lines run forever -- is
// checks/_cssAnim.ts, shared with reducedMotionAudit.check.ts.
import { readSources, scanInfinite, scanKeyframes, uncomment } from './_cssAnim.ts'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// The two a compositor can run on its own.
const COMPOSITABLE = new Set(['transform', 'opacity'])

// Exempt from both rules: still infinite AND not compositable. The bar for an
// entry is not "this was hard to fix" -- it is that the animation's exposure is
// bounded by something other than the page being open, and the entry says by
// what.
const EXEMPT: Record<string, string> = {
  'uitransform-ants':
    'Marching ants on a selection outline: stroke-dashoffset is the only way to '
    + 'make a dash pattern travel along a path, and there is no transform or '
    + 'opacity equivalent. Bounded by the user being INSIDE the layout editor '
    + 'with something selected -- it does not exist on the ordinary surface, '
    + 'which is what the rule is about. One small SVG rect.',
}

// Infinite until the Developer rules on them (coordinator, 2026-12-02). They
// must still touch transform and opacity only.
const HELD: Record<string, string> = {
  'tc-ticker-crawl': 'the ticker crawl: whether a ticker may stop is a Developer call',
  tcBootSweep: 'loader: a finite loader stops while still loading',
  tcMediaWait: 'loader: a picture still waiting would stop saying so',
  bootBar: 'loader: the boot screen bar',
  keysIndeterminate: 'loader: keys arriving',
}

// Ruled to end, each worn with a fixed count.
const ENDS = [
  'mod-sweep', 'mod-hype-move', 'mod-hype-spin', 'mod-hype-sparkle', 'mod-lamp-swirl',
  'tcDmPulse', 'tcDmPing', 'tcHonorPulse', 'navStaleDot', 'roomLetterPulse', 'domainTtdBlink',
  'tcWaveFlow',
]

const text = readSources('src')
const files = [...text.keys()]
const { frames, dupes } = scanKeyframes(text)
const { infinite, unresolved } = scanInfinite(text, frames)

// The scanner on sources made for it: on a clean tree its failure paths never
// run, so a scanner that stopped reporting dupes or unresolved lines would
// still pass every check below (found by mutation, tc.113).
console.log('\n-- the scanner, on made-up sources --')
{
  const t = new Map([
    ['a.css', '@keyframes k { to { transform: none; } }\n@keyframes k { to { opacity: 0; } }\n.x { animation: nosuch 1s infinite; }'],
    ['b.tsx', '// animation: k 1s infinite\nconst u = { animation: `k 0ms infinite` }'],
  ])
  const sk = scanKeyframes(t)
  check('a name defined twice is reported', sk.dupes.join() === 'k', sk.dupes)
  const si = scanInfinite(t, sk.frames)
  check('an infinite naming no keyframes is unresolved, not skipped',
    si.unresolved.length === 1 && si.unresolved[0].file === 'a.css', si.unresolved)
  check('a commented-out infinite is not a use; a template one is',
    si.infinite.length === 1 && si.infinite[0].file === 'b.tsx' && si.infinite[0].line === 2, si.infinite)
}

console.log('\n-- the sources parsed at all --')
{
  check('there are stylesheets and components to read', files.length > 10, files.length)
  check('keyframes were found', frames.size > 10, frames.size)
  check('at least one infinite animation was found -- a parser that finds none proves nothing',
    infinite.length > 0, infinite.length)
  // A keyframes name defined twice means one of the two definitions is not the
  // one running, and this check would then be reading the wrong body.
  check('no keyframes name is defined twice', dupes.length === 0, dupes)
}

console.log('\n-- every infinite animation resolves to keyframes --')
{
  // An `infinite` this cannot tie to a keyframes block is NOT a pass. It is a
  // hole in the check, reported as one.
  check('no unresolved `infinite` declaration', unresolved.length === 0, unresolved)
}

console.log('\n-- nothing runs forever but the named entries --')
{
  const stray = infinite.filter((u) => !EXEMPT[u.name] && !HELD[u.name])
  check('every infinite animation is EXEMPT or HELD by name', stray.length === 0,
    stray.map((u) => `${u.name} (${u.file}:${u.line}) -- give it a count`))
  for (const name of Object.keys(HELD)) {
    check(`HELD ${name} is still infinite (else delete the entry)`,
      infinite.some((u) => u.name === name))
  }
}

console.log('\n-- the motions ruled to end, end --')
{
  // A count in a stylesheet (`animation: name 1s ease 3;`) or in an inline
  // style string (`'name 1s ease 3'`).
  for (const name of ENDS) {
    const forever = infinite.filter((u) => u.name === name)
    const re = new RegExp(`(animation:\\s*|['"\`])${name}\\s[^;'"\`]*\\s\\d+(\\s+alternate)?\\s*[;'"\`]`)
    const counted = [...text].flatMap(([file, src]) => uncomment(src).split('\n')
      .filter((l) => re.test(l)).map(() => file))
    check(`${name} runs a fixed count and ends`, forever.length === 0 && counted.length > 0,
      { forever: forever.map((u) => `${u.file}:${u.line}`), countedIn: counted })
  }
}

console.log('\n-- an infinite animation touches transform and opacity only --')
const violating = new Set<string>()
{
  for (const use of infinite) {
    const f = frames.get(use.name)
    if (!f) continue
    const bad = [...f.props].filter((p) => !COMPOSITABLE.has(p))
    if (bad.length > 0) violating.add(use.name)
    if (EXEMPT[use.name]) {
      console.log(`  --   ${use.name} (${use.file}:${use.line}) EXEMPT: ${EXEMPT[use.name]}`)
      continue
    }
    check(
      `${use.name} (${use.file}:${use.line})`,
      bad.length === 0,
      bad.length ? `animates ${bad.join(', ')} -- see infinite-animations-cost-a-core` : '',
    )
  }
}

console.log('\n-- the exemptions are still real --')
{
  // A stale exemption is worse than no exemption: it reads as a known cost
  // that somebody weighed, when the thing it excuses may have been rewritten
  // or deleted years ago.
  for (const [name, why] of Object.entries(EXEMPT)) {
    check(`${name} is still an infinite animation that needs excusing`,
      violating.has(name),
      violating.has(name) ? '' : `no longer violates -- delete the entry. Reason on file: ${why}`)
  }
}

if (failures > 0) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
