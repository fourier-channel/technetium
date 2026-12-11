// Renaming a room for everyone (src/client/roomName.ts, board #1106): who may,
// what is written, and what someone below the level is told.
import { readFileSync } from 'node:fs'
import {
  describeRenameError, nameLevel, renameEdit, renameRefusal, ROOM_NAME_MAX, writeRoomName,
} from '../src/client/roomName.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}

console.log('== the level m.room.name needs')
check('its own entry wins', nameLevel({ events: { 'm.room.name': 75 }, state_default: 50 }) === 75)
check('else state_default', nameLevel({ events: {}, state_default: 30 }) === 30)
check('else 50, the spec default', nameLevel({}) === 50 && nameLevel(null) === 50)
check('a non-integer is ignored', nameLevel({ events: { 'm.room.name': '0' }, state_default: 60 }) === 60)

console.log('== who may')
const pl = { users: { '@mod:x': 50, '@admin:x': 100 }, users_default: 0, events: { 'm.room.name': 50 } }
check('a moderator at the level may', renameRefusal(pl, '@mod:x') === null)
check('an admin may', renameRefusal(pl, '@admin:x') === null)
const no = renameRefusal(pl, '@member:x')
check('a member is refused, with both numbers and what to do instead',
  !!no && no.includes('power level 50') && no.includes('yours is 0') && no.includes('Customize name'), no)
check('a room-version-12 creator (never in users) may', renameRefusal(pl, '@creator:x', ['@creator:x']) === null)
check('users_default applies', renameRefusal({ users_default: 50 }, '@anyone:x') === null)

console.log('== what Rename writes')
check('trimmed and one line', renameEdit('  /trash/ \n', 'basuda').next === '/trash/' && renameEdit('  /trash/ \n', 'basuda').ok)
check('empty is refused', !renameEdit('   ', 'x').ok)
check('unchanged is refused', !renameEdit('/b/', '/b/').ok)
check('over 255 characters is refused', !renameEdit('a'.repeat(ROOM_NAME_MAX + 1), 'x').ok && renameEdit('a'.repeat(ROOM_NAME_MAX), 'x').ok)
const sent: unknown[][] = []
await writeRoomName(async (...a) => { sent.push(a) }, '!r:x', '/d/')
check('one m.room.name state event, empty state key, {name}',
  JSON.stringify(sent) === JSON.stringify([['!r:x', 'm.room.name', { name: '/d/' }, '']]), sent)

console.log('== failures say what to do')
check('403', /may not rename/.test(describeRenameError({ httpStatus: 403 })))
check('rate limit', /Wait a moment/.test(describeRenameError({ errcode: 'M_LIMIT_EXCEEDED' })))
check('anything else names the reason', /\(boom\)/.test(describeRenameError(new Error('boom'))))

console.log('== the menu asks the SDK and writes through roomName.ts')
const menu = readFileSync(new URL('../src/ui/RoomContextMenu.tsx', import.meta.url), 'utf8')
check('permission is maySendStateEvent for m.room.name', /maySendStateEvent\('m\.room\.name', me\)/.test(menu))
check('the write goes through writeRoomName with a bound sendStateEvent (G-bf03)',
  /writeRoomName\(client\.sendStateEvent\.bind\(client\)/.test(menu))
check('below the level, the refusal is shown, not a dead button', /mayName \? \([\s\S]*?\) : \([\s\S]*?\{nameRefusal\}/.test(menu))

console.log(failures ? `\n${failures} FAILED` : '\nroomName: all ok')
if (failures) process.exit(1)
