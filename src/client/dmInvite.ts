// A direct message holds two people. The server refuses a third (a room
// whose create event carries net.41chan.class "dm" admits at most two,
// joined plus invited, and answers a third invite with a bare M_FORBIDDEN).
// This module is the client's half: it does not OFFER the invite once a
// direct message is full, and when the server refuses one anyway it says
// why, instead of the generic "no permission".
//
// One module for every invite surface (D-tc01): the room list, the DM list,
// the member list and the profile actions all ask here.
//
// Only the server's stamp counts. A room that merely appears in m.direct is
// not limited by the server, so it is not limited here either: refusing an
// invite the server would accept is a wrong answer too.

import type { Room } from 'matrix-js-sdk'
import { stampedClass } from './roomClass'
import { describeInviteError } from './userDirectory'

export const DM_CAPACITY = 2

// Wording pending the glossary entry for "direct message".
//
// It stops at the rule. The server lets only its administrators make a room
// (room_creation_policy), and administrators are also exempt from this cap,
// so the one person this sentence ever reaches could not follow a "make a
// room" from it. Telling them to would be advice that fails on the next step.
export const DM_FULL_SENTENCE = 'A direct message holds two people.'

export function dmHeadcount(room: Room): number {
  return room.getJoinedMemberCount() + room.getInvitedMemberCount()
}

// True when the server would refuse one more invite into this room.
export function dmIsFull(room: Room | null | undefined): boolean {
  if (!room) return false
  return stampedClass(room) === 'dm' && dmHeadcount(room) >= DM_CAPACITY
}

// Whether an invite is offered at all: the room allows the inviter to invite,
// and it is not a full direct message.
export function inviteOffered(room: Room | null | undefined, userId: string): boolean {
  if (!room || !userId) return false
  return room.canInvite(userId) && !dmIsFull(room)
}

// The sentence for a failed invite. A 403 into a stamped direct message is
// the two-person rule (the server does not say so; a stale count on this
// side is how the invite was offered at all), so it reads as that rule.
// Everything else is the shared invite wording.
export function describeRoomInviteError(err: unknown, room: Room | null | undefined): string {
  const e = err as { errcode?: string; httpStatus?: number } | null
  const forbidden = e?.httpStatus === 403 || e?.errcode === 'M_FORBIDDEN'
  if (forbidden && room && stampedClass(room) === 'dm') return DM_FULL_SENTENCE
  return describeInviteError(err)
}
