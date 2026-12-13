// Drag a person into the DM panel (src/client/dragToDm.ts, board 1373 item 4):
// what a drop does, the keys, and that the prompt never opens under the pointer.
import { readFileSync } from 'node:fs'
import {
  DRAG_THRESHOLD_PX, dropAction, inside, pastThreshold, promptKey, promptPlacement,
} from '../src/client/dragToDm.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

console.log('== a press becomes a drag only past the threshold')
check('still is a click', !pastThreshold(0, 0) && !pastThreshold(DRAG_THRESHOLD_PX - 1, 0) && !pastThreshold(3, 3))
check('past it is a drag', pastThreshold(DRAG_THRESHOLD_PX, 0) && pastThreshold(0, -DRAG_THRESHOLD_PX) && pastThreshold(5, 5))

console.log('== what a drop does')
const base = { userId: '@b:x', me: '@a:x', existingRoomId: null, confirm: true }
check('yourself: nothing', same(dropAction({ ...base, userId: '@a:x' }), { kind: 'ignore' }))
check('signed out: nothing', same(dropAction({ ...base, me: null }), { kind: 'ignore' }))
check('no one: nothing', same(dropAction({ ...base, userId: '' }), { kind: 'ignore' }))
check('an existing DM opens, confirmation on', same(dropAction({ ...base, existingRoomId: '!d:x' }), { kind: 'open', roomId: '!d:x' }))
check('an existing DM opens, confirmation off', same(dropAction({ ...base, existingRoomId: '!d:x', confirm: false }), { kind: 'open', roomId: '!d:x' }))
check('a new one asks first', same(dropAction(base), { kind: 'ask' }))
check('with the confirmation off it is created', same(dropAction({ ...base, confirm: false }), { kind: 'create' }))

console.log('== the keys')
check('y and Y confirm', promptKey('y') === 'yes' && promptKey('Y') === 'yes')
check('n, N and Escape decline', promptKey('n') === 'no' && promptKey('N') === 'no' && promptKey('Escape') === 'no')
check('anything else does nothing', [' ', 'Enter', 'Tab', 'x', 'Yes'].every((k) => promptKey(k) === null))

console.log('== the prompt never opens under the pointer')
let placed = 0
const misses: unknown[] = []
const box = { w: 260, h: 96 }
for (const view of [{ w: 1920, h: 1080 }, { w: 1280, h: 720 }, { w: 400, h: 800 }, { w: 320, h: 200 }, { w: 300, h: 140 }]) {
  for (let x = 0; x <= view.w; x += 7) {
    for (let y = 0; y <= view.h; y += 7) {
      const at = promptPlacement({ x, y }, box, view)
      placed++
      if (inside({ x, y }, at, box)) misses.push({ view, x, y, at })
    }
  }
}
check(`the pointer is outside the box at every one of ${placed} drops`, placed > 10000 && misses.length === 0, misses.slice(0, 3))
let inView = 0
let roomy = 0
for (let x = 0; x <= 1280; x += 11) {
  for (let y = 0; y <= 720; y += 11) {
    const at = promptPlacement({ x, y }, box, { w: 1280, h: 720 })
    roomy++
    if (at.x >= 8 && at.y >= 8 && at.x + box.w <= 1272 && at.y + box.h <= 712) inView++
  }
}
check('on a roomy window it is always wholly on screen', roomy > 1000 && inView === roomy, { roomy, inView })
check('it opens below and right when there is room', same(promptPlacement({ x: 100, y: 100 }, box, { w: 1280, h: 720 }), { x: 114, y: 114 }))
check('near the bottom-right corner it opens above-left',
  same(promptPlacement({ x: 1270, y: 710 }, box, { w: 1280, h: 720 }), { x: 1270 - 14 - 260, y: 710 - 14 - 96 }))

console.log('== the wiring')
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const gesture = read('ui/personGesture.ts')
check('every person can be picked up: personGestures carries the drag', /onPointerDown: \(e\) => startPersonDrag\(userId, e\)/.test(gesture))
const drag = read('ui/personDrag.ts')
check('capture is taken only past the threshold (G-bf01)', /if \(!pastThreshold\([^)]*\)\) return[\s\S]*?setPointerCapture/.test(drag))
check('the drop finds its zone under the pointer', /closest(<HTMLElement>)?\('\[data-dm-drop\]'\)/.test(drag))
check('both the DM section and the DM window are drop zones',
  /data-dm-drop/.test(read('ui/DmList.tsx')) && /data-dm-drop/.test(read('ui/DmDock.tsx')))
const prompt = read('ui/DmDropPrompt.tsx')
check('the prompt is placed by promptPlacement', /promptPlacement\(/.test(prompt))
check('its keys are promptKey', /promptKey\(e\.key\)/.test(prompt))
check('it says the Developer\'s words', /Create DM with/.test(prompt))
check('focus goes back where it was', /back\.focus\?\.\(/.test(prompt))
const members = read('ui/MemberList.tsx')
check('the drop decides through dropAction with the setting', /dropAction\(\{[\s\S]*?confirm: io\.dmDropConfirm/.test(members))

console.log(failures ? `\n${failures} FAILED` : '\ndragToDm: all ok')
if (failures) process.exit(1)
