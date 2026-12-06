// Deck's decisions (src/deck/deck.ts) and the wiring that must hold for them
// to mean anything (ledger DECK_PLAN D8).
//
// WHAT THIS CANNOT SEE: the panel in a browser. Source checks below hold the
// wiring's shape (the composer falls back to the bare picker with Deck off;
// the dock says it is a DM; the panel embeds the one picker instead of a
// second one); how it looks and behaves is a render and the operator's.
import { readFileSync } from 'node:fs'
import { deckEnabledFrom, deckSurfaceFor, deckAllows, deckTabs, DECK_TAB_LABEL } from '../src/deck/deck.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const store = (v: string | null) => ({ read: () => v })
const throwing = { read: (): string | null => { throw new Error('blocked') } }

console.log('1. held: off unless exactly "1", a dev server, or this browser opted in')
check('build flag "1" turns it on', deckEnabledFrom({ flag: '1' }, store(null)))
check('flag "true", 1, "0" do not', !deckEnabledFrom({ flag: 'true' }, store(null)) && !deckEnabledFrom({ flag: 1 }, store(null)) && !deckEnabledFrom({ flag: '0' }, store(null)))
check('a dev server has it', deckEnabledFrom({ dev: true }, store(null)))
check('dev "true" string does not', !deckEnabledFrom({ dev: 'true' }, store(null)))
check('opt-in "1" turns it on', deckEnabledFrom({}, store('1')))
check('opt-in "yes" does not', !deckEnabledFrom({}, store('yes')))
check('a store that throws is off', !deckEnabledFrom({}, throwing))
check('no store is off', !deckEnabledFrom({}, null))

console.log('2. the surface and what it allows')
check('dock says dm', deckSurfaceFor({ dm: true, threadId: '$t' }) === 'dm')
check('thread id makes a thread', deckSurfaceFor({ threadId: '$t' }) === 'thread')
check('empty thread id is a room', deckSurfaceFor({ threadId: '' }) === 'room')
check('nothing is a room', deckSurfaceFor({}) === 'room')
check('a DM never offers stock submission', deckAllows('dm').stockSubmit === false)
check('a room and a thread do', deckAllows('room').stockSubmit && deckAllows('thread').stockSubmit)

console.log('3. tabs: emoji first, every tab labelled')
{
  const t = deckTabs()
  check('emoji first', t[0] === 'emoji', t)
  check('every tab has a label', t.every((x) => typeof DECK_TAB_LABEL[x] === 'string' && DECK_TAB_LABEL[x].length > 0))
}

console.log('4. wiring')
const composer = readFileSync(new URL('../src/ui/Composer.tsx', import.meta.url), 'utf8')
const dock = readFileSync(new URL('../src/ui/DmDock.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('../src/deck/DeckPanel.tsx', import.meta.url), 'utf8')
const picker = readFileSync(new URL('../src/ui/EmojiPicker.tsx', import.meta.url), 'utf8')
check('composer: Deck off opens the bare picker', /deckOn \? \([\s\S]*<DeckPanel[\s\S]*\) : \([\s\S]*<EmojiPicker onPick=\{insertEmoji\}/.test(composer))
check('composer: the flag is read once per mount', /useState\(deckEnabled\)/.test(composer))
check('dock composer says dm', /<Composer room=\{dockRoom as Room\} dm \/>/.test(dock))
check('panel embeds the one picker', /<EmojiPicker embedded /.test(panel) && !/function EmojiPicker/.test(panel))
check('panel keeps the picker class (Enter in it never sends)', /className="tc-emoji-picker tc-deck"/.test(panel))
check('embedded picker adds no outside-click listener', /if \(embedded\) return\s*\n\s*const onDown/.test(picker))

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
