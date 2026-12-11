import { levelIn, DEFAULT_STATE_LEVEL } from './powerLevels'

// ---------------------------------------------------------------------------
// A room's name for everyone: the m.room.name state event (board #1106).
//
// Not the local rename (ui/roomListSettings.ts renames, "Customize name"),
// which only this browser shows. Where a room's label comes from, in order:
// that local rename, then the name the server gives the room list (the room
// directory's name, which is m.room.name), then the SDK's computed name
// (m.room.name, else the canonical alias, else the members), then the id.
//
// Who may write it is the room's power levels: `events["m.room.name"]`, else
// `state_default`, else 50; a room-version-12 creator always may. The menu
// asks the SDK (maySendStateEvent), which reads the same event, and uses
// these numbers only to SAY why someone may not.
//
// Pure, so the check suite can load it (O-tp9).
// ---------------------------------------------------------------------------

/** The spec's advice: a room name SHOULD NOT exceed 255 code points. */
export const ROOM_NAME_MAX = 255

/** The level needed to send m.room.name, from the power-levels content. */
export function nameLevel(powerLevels: unknown): number {
  const c = powerLevels && typeof powerLevels === 'object' ? (powerLevels as Record<string, unknown>) : {}
  const events = c.events && typeof c.events === 'object' ? (c.events as Record<string, unknown>) : {}
  const own = events['m.room.name']
  if (typeof own === 'number' && Number.isInteger(own)) return own
  const d = c.state_default
  return typeof d === 'number' && Number.isInteger(d) ? d : DEFAULT_STATE_LEVEL
}

/** Why this person may not rename the room for everyone, or null if they may. */
export function renameRefusal(powerLevels: unknown, userId: string, creators: readonly string[] = []): string | null {
  const mine = levelIn(powerLevels, userId, creators)
  const need = nameLevel(powerLevels)
  if (mine >= need) return null
  return `Renaming this room for everyone needs power level ${need} here; yours is ${mine}. A moderator can rename it, or Customize name changes it in this browser only.`
}

/** What Rename would write: trimmed, one line, and whether it can be sent. */
export function renameEdit(draft: string, current: string): { next: string; ok: boolean; why: string | null } {
  const next = draft.replace(/\s+/g, ' ').trim()
  if (!next) return { next, ok: false, why: 'A name cannot be empty.' }
  if ([...next].length > ROOM_NAME_MAX) return { next, ok: false, why: `A name can be at most ${ROOM_NAME_MAX} characters.` }
  if (next === current) return { next, ok: false, why: 'That is the name it has now.' }
  return { next, ok: true, why: null }
}

/** A failed rename, as a sentence that says what to do. */
export function describeRenameError(err: unknown): string {
  const e = err as { httpStatus?: unknown; errcode?: unknown; message?: unknown } | null
  if (e?.httpStatus === 403 || e?.errcode === 'M_FORBIDDEN') {
    return 'The server says you may not rename this room. Your level here may have changed; ask a moderator.'
  }
  if (e?.httpStatus === 429 || e?.errcode === 'M_LIMIT_EXCEEDED') {
    return 'Too many changes too quickly. Wait a moment and Rename again.'
  }
  const why = typeof e?.message === 'string' && e.message ? e.message : 'no reason given'
  return `The room was not renamed (${why}). Try again.`
}

/** The write. `send` is the client's sendStateEvent, bound (G-bf03). */
export type StateSend = (roomId: string, type: string, content: Record<string, unknown>, stateKey: string) => Promise<unknown>

export async function writeRoomName(send: StateSend, roomId: string, name: string): Promise<void> {
  await send(roomId, 'm.room.name', { name }, '')
}
