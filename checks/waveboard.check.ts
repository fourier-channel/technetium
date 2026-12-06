// Waveboard's decisions (src/waveboard/waveboard.ts) and the wiring that must hold for them
// to mean anything (ledger WAVEBOARD_PLAN D8).
//
// WHAT THIS CANNOT SEE: the panel in a browser. Source checks below hold the
// wiring's shape (the composer falls back to the bare picker with Waveboard off;
// the dock says it is a DM; the panel embeds the one picker instead of a
// second one); how it looks and behaves is a render and the operator's.
import { readFileSync } from 'node:fs'
import { waveboardEnabledFrom, waveboardSurfaceFor, waveboardAllows, waveboardTabs, WAVEBOARD_TAB_LABEL } from '../src/waveboard/waveboard.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const store = (v: string | null) => ({ read: () => v })
const throwing = { read: (): string | null => { throw new Error('blocked') } }

console.log('1. held: off unless exactly "1", a dev server, or this browser opted in')
check('build flag "1" turns it on', waveboardEnabledFrom({ flag: '1' }, store(null)))
check('flag "true", 1, "0" do not', !waveboardEnabledFrom({ flag: 'true' }, store(null)) && !waveboardEnabledFrom({ flag: 1 }, store(null)) && !waveboardEnabledFrom({ flag: '0' }, store(null)))
check('a dev server has it', waveboardEnabledFrom({ dev: true }, store(null)))
check('dev "true" string does not', !waveboardEnabledFrom({ dev: 'true' }, store(null)))
check('opt-in "1" turns it on', waveboardEnabledFrom({}, store('1')))
check('opt-in "yes" does not', !waveboardEnabledFrom({}, store('yes')))
check('a store that throws is off', !waveboardEnabledFrom({}, throwing))
check('no store is off', !waveboardEnabledFrom({}, null))

console.log('2. the surface and what it allows')
check('dock says dm', waveboardSurfaceFor({ dm: true, threadId: '$t' }) === 'dm')
check('thread id makes a thread', waveboardSurfaceFor({ threadId: '$t' }) === 'thread')
check('empty thread id is a room', waveboardSurfaceFor({ threadId: '' }) === 'room')
check('nothing is a room', waveboardSurfaceFor({}) === 'room')
check('a DM never offers stock submission', waveboardAllows('dm').stockSubmit === false)
check('a room and a thread do', waveboardAllows('room').stockSubmit && waveboardAllows('thread').stockSubmit)

console.log('3. tabs: emoji first, every tab labelled')
{
  const t = waveboardTabs()
  check('emoji first', t[0] === 'emoji', t)
  check('every tab has a label', t.every((x) => typeof WAVEBOARD_TAB_LABEL[x] === 'string' && WAVEBOARD_TAB_LABEL[x].length > 0))
}

console.log('4. wiring')
const composer = readFileSync(new URL('../src/ui/Composer.tsx', import.meta.url), 'utf8')
const dock = readFileSync(new URL('../src/ui/DmDock.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('../src/waveboard/WaveboardPanel.tsx', import.meta.url), 'utf8')
const picker = readFileSync(new URL('../src/ui/EmojiPicker.tsx', import.meta.url), 'utf8')
check('composer: Waveboard off opens the bare picker', /waveboardOn \? \([\s\S]*<WaveboardPanel[\s\S]*\) : \([\s\S]*<EmojiPicker onPick=\{insertEmoji\}/.test(composer))
check('composer: the flag is read once per mount', /useState\(waveboardEnabled\)/.test(composer))
check('dock composer says dm', /<Composer room=\{dockRoom as Room\} dm \/>/.test(dock))
check('panel embeds the one picker', /<EmojiPicker embedded /.test(panel) && !/function EmojiPicker/.test(panel))
check('panel keeps the picker class (Enter in it never sends)', /className="tc-emoji-picker tc-waveboard"/.test(panel))
check('embedded picker adds no outside-click listener', /if \(embedded\) return\s*\n\s*const onDown/.test(picker))

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
