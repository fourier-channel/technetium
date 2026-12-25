// Checks for the order of the tags in an open tag popup (board post 3841).
//
// What could go wrong without throwing: a later answer re-sorts the tags
// under the pointer (the a161c6b failure, 23 to 28 tags moved); a recoloured
// tag jumps to its new category; a tag the booru dropped vanishes and closes
// the gap; a new tag is inserted between drawn ones; an unchanged answer
// returns a fresh object and a caller holding it in state loops.
import { firstOrder, nextOrder, slotsInOrder, LIVE_WAIT_MS } from '../src/client/tagPanelOrder.ts'
import type { PanelOrder } from '../src/client/tagPanelOrder.ts'
import type { MediaTag, TagCategory } from '../src/client/mediaTags.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const t = (name: string, category: TagCategory = 'general'): MediaTag => ({ name, category })
const names = (o: PanelOrder) => slotsInOrder(o).map((s) => s.tag.name)

console.log('\n-- the first draw --')
const o0 = firstOrder([t('a', 'artist')], [t('b'), t('c')], false)
check('shelf then flow', names(o0).join() === 'a,b,c')
check('nothing gone or added at first', slotsInOrder(o0).every((s) => !s.gone && !s.added))
check('live flag kept', o0.live === false && firstOrder([], [], true).live === true)

console.log('\n-- a later answer --')
check('same set returns the same object', nextOrder(o0, [t('c'), t('b'), t('a', 'artist')]) === o0)
const o1 = nextOrder(o0, [t('a', 'artist'), t('b', 'character'), t('c')])
check('recolour keeps the slot', names(o1).join() === 'a,b,c' && slotsInOrder(o1)[1].tag.category === 'character')
check('recolour does not move it to the shelf', o1.shelf.length === 1 && o1.flow[0].tag.name === 'b')
const o2 = nextOrder(o1, [t('a', 'artist'), t('c')])
check('a dropped tag stays in place, gone', names(o2).join() === 'a,b,c' && slotsInOrder(o2)[1].gone)
check('dropping it again is no change', nextOrder(o2, [t('a', 'artist'), t('c')]) === o2)
const o3 = nextOrder(o2, [t('z'), t('a', 'artist'), t('b'), t('c'), t('y')])
check('new tags appended in arrival order', names(o3).join() === 'a,b,c,z,y')
check('appended tags are marked added', slotsInOrder(o3).slice(3).every((s) => s.added))
check('a gone tag that comes back is live again in place', !slotsInOrder(o3)[1].gone)
check('an added tag stays added after a recolour',
  slotsInOrder(nextOrder(o3, [t('z', 'meta'), t('a', 'artist'), t('b'), t('c'), t('y')]))[3].added)

console.log('\n-- fuzz: a drawn tag never changes slot while the popup is open --')
let seed = 3841
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296)
const CATS: TagCategory[] = ['general', 'artist', 'character', 'copyright', 'meta']
const pool = Array.from({ length: 40 }, (_, i) => 'made_up_tag_' + i)
const pick = (): MediaTag[] => pool.filter(() => rnd() < 0.5).map((n) => t(n, CATS[Math.floor(rnd() * CATS.length)]))
let moved = 0
let lost = 0
let loops = 0
for (let run = 0; run < 500; run++) {
  let o = firstOrder([], pick(), false)
  const slotOf = new Map(names(o).map((n, i) => [n, i]))
  for (let step = 0; step < 12; step++) {
    const now = pick()
    const n = nextOrder(o, now)
    if (nextOrder(n, now) !== n) loops++
    names(n).forEach((nm, i) => {
      const was = slotOf.get(nm)
      if (was === undefined) slotOf.set(nm, i)
      else if (was !== i) moved++
    })
    for (const nm of slotOf.keys()) if (!names(n).includes(nm)) lost++
    o = n
  }
}
check('no drawn tag changed slot (500 openings x 12 answers)', moved === 0, moved)
check('no drawn tag left the list', lost === 0, lost)
check('a repeated answer is always no change', loops === 0, loops)

console.log('\n-- the wait --')
check('the wait is under a second and above the measured round trip', LIVE_WAIT_MS > 115 && LIVE_WAIT_MS < 1000)

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
