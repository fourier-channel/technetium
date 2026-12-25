// A direct message holds two people: the invite is not offered once one is
// full, and a refused invite into one says so. Made-up rooms only.
import {
  DM_CAPACITY, DM_FULL_SENTENCE, dmHeadcount, dmIsFull, inviteOffered, describeRoomInviteError,
} from '../src/client/dmInvite'
import { describeInviteError } from '../src/client/userDirectory'
import { CLASS_KEY } from '../src/client/roomClass'
import type { Room } from 'matrix-js-sdk'
import { readFileSync } from 'node:fs'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name + (extra === undefined ? '' : ' -- ' + JSON.stringify(extra))) }
}

const room = (opts: { stamp?: unknown; joined: number; invited: number; canInvite?: boolean }): Room => ({
  roomId: '!made-up:example.test',
  currentState: {
    getStateEvents: (type: string) =>
      type === 'm.room.create'
        ? { getContent: () => (opts.stamp === undefined ? { room_version: '12' } : { [CLASS_KEY]: opts.stamp, room_version: '12' }) }
        : null,
  },
  getJoinedMemberCount: () => opts.joined,
  getInvitedMemberCount: () => opts.invited,
  canInvite: () => opts.canInvite ?? true,
} as unknown as Room)

const me = '@me:example.test'
const forbidden = { errcode: 'M_FORBIDDEN', httpStatus: 403, message: 'You are not invited to this room.' }

{
  check('the capacity is two', DM_CAPACITY === 2)
  check('headcount is joined plus invited', dmHeadcount(room({ stamp: 'dm', joined: 1, invited: 1 })) === 2)
}

{
  // The server's rule, row by row: joined + invited >= 2 in a stamped dm.
  const cases: Array<[string, Parameters<typeof room>[0], boolean]> = [
    ['dm, 1 joined, 0 invited: room for one more', { stamp: 'dm', joined: 1, invited: 0 }, false],
    ['dm, 2 joined: full', { stamp: 'dm', joined: 2, invited: 0 }, true],
    ['dm, 1 joined, 1 invited: full (an invite holds a seat)', { stamp: 'dm', joined: 1, invited: 1 }, true],
    ['dm, 0 joined, 2 invited: full', { stamp: 'dm', joined: 0, invited: 2 }, true],
    ['dm over the limit (admin-made): full', { stamp: 'dm', joined: 3, invited: 0 }, true],
    ['room, 2 joined: not limited', { stamp: 'room', joined: 2, invited: 0 }, false],
    ['room, 40 joined: not limited', { stamp: 'room', joined: 40, invited: 3 }, false],
    ['unstamped, 2 joined: not limited (the server does not limit it)', { joined: 2, invited: 0 }, false],
    ['nonsense stamp, 2 joined: not limited', { stamp: 'DM', joined: 2, invited: 0 }, false],
  ]
  for (const [name, opts, want] of cases) check(name, dmIsFull(room(opts)) === want, { got: dmIsFull(room(opts)) })
  check('no room is not full', dmIsFull(null) === false && dmIsFull(undefined) === false)
}

{
  check('invite offered in a dm with one person', inviteOffered(room({ stamp: 'dm', joined: 1, invited: 0 }), me) === true)
  check('invite NOT offered in a full dm', inviteOffered(room({ stamp: 'dm', joined: 2, invited: 0 }), me) === false)
  check('invite NOT offered in a dm with a pending invite', inviteOffered(room({ stamp: 'dm', joined: 1, invited: 1 }), me) === false)
  check('invite offered in a busy room', inviteOffered(room({ stamp: 'room', joined: 9, invited: 2 }), me) === true)
  check('invite not offered without the power to invite', inviteOffered(room({ stamp: 'room', joined: 2, invited: 0, canInvite: false }), me) === false)
  check('invite not offered with no room or no user', inviteOffered(null, me) === false && inviteOffered(room({ stamp: 'room', joined: 1, invited: 0 }), '') === false)
}

{
  const dm = room({ stamp: 'dm', joined: 2, invited: 0 })
  check('a 403 into a dm reads as the two-person rule', describeRoomInviteError(forbidden, dm) === DM_FULL_SENTENCE)
  check('a bare 403 status into a dm reads the same', describeRoomInviteError({ httpStatus: 403 }, dm) === DM_FULL_SENTENCE)
  check('a 403 into a dm that looks short of two still reads as the rule (stale count)',
    describeRoomInviteError(forbidden, room({ stamp: 'dm', joined: 1, invited: 0 })) === DM_FULL_SENTENCE)
  const r = room({ stamp: 'room', joined: 2, invited: 0 })
  check('a 403 into a room keeps the permission wording', describeRoomInviteError(forbidden, r) === describeInviteError(forbidden))
  check('a 403 into an unstamped room keeps the permission wording',
    describeRoomInviteError(forbidden, room({ joined: 2, invited: 0 })) === describeInviteError(forbidden))
  const limited = { errcode: 'M_LIMIT_EXCEEDED', httpStatus: 429 }
  check('a rate limit in a dm is still a rate limit', describeRoomInviteError(limited, dm) === describeInviteError(limited))
  check('no room falls back to the shared wording', describeRoomInviteError(forbidden, null) === describeInviteError(forbidden))
}

{
  check('the sentence is plain ASCII', /^[\x20-\x7e]+$/.test(DM_FULL_SENTENCE))
  check('the sentence names the rule', DM_FULL_SENTENCE === 'A direct message holds two people.')
  // Only administrators may make a room, and they are exempt from the cap:
  // nobody who reads this could act on advice to make one.
  check('the sentence offers no room-making it cannot back', !/make a room/i.test(DM_FULL_SENTENCE))
}

// Every invite surface asks this module (D-tc01). Read from source because the
// surfaces are components the suite does not render: this proves each one
// routes its offer and its refusal through here, not that a browser draws it.
{
  const src = (f: string) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
  for (const f of ['NavTree.tsx', 'DmList.tsx']) {
    const t = src(f)
    check(`${f}: the menu offers invite through inviteOffered`, /onInvite=\{[\s\S]{0,400}?inviteOffered\(menu\.node\.room/.test(t))
    check(`${f}: no menu offer asks canInvite directly`, !/menu\.node\.room\.canInvite\(/.test(t))
    check(`${f}: a refused invite reads through describeRoomInviteError`, /describeRoomInviteError\(err, inviteNode\.room\)/.test(t))
    check(`${f}: no bare describeInviteError left`, !/describeInviteError\(/.test(t))
  }
  const ml = src('MemberList.tsx')
  check('MemberList: the invite button is hidden in a full dm', /\{room && !dmIsFull\(room\) && \(/.test(ml))
  check('MemberList: a knock is approved only where an invite is offered', /canApprove = !!\(room && client && inviteOffered\(room, myId\)\)/.test(ml))
  check('MemberList: a refused invite from the picker reads the rule', /describeRoomInviteError\(err, room\)\)\s*\n\s*setPicker\(null\)/.test(ml))
  const pa = src('ProfileActions.tsx')
  check('ProfileActions: no invite button in a full dm', /\{room && !alreadyHere && !dmIsFull\(room\) && \(/.test(pa))
  check('ProfileActions: a refused invite reads the rule', /setNotice\('Invite sent\.'\)\s*\n\s*\} catch \(err\) \{\s*\n\s*setNotice\(describeRoomInviteError\(err, room\)\)/.test(pa))
}

if (failures) { console.log(`${failures} FAIL`); process.exit(1) }
