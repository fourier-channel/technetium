// Zero mode's live state for the UI (one store, useSyncExternalStore), and
// its two remembered settings in account data. The mechanism is zero.ts;
// ClientContext runs the enter and leave flows, because they stop and
// rebuild the client.
//
// The settings are server-side on purpose: account data is not this device,
// so remembering them is inside Zero's claim (TC_ZERO.md section 2).
import { useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { accountDataEcho, type AccountDataSpec } from './accountDataEcho'
import type { Refusal, ZeroSession } from './zero'

export type ZeroPhase = 'off' | 'entering' | 'on' | 'leaving'
export type ZeroState = {
  phase: ZeroPhase
  // Realtime progress of the copy in or out.
  progress: { step: string; done: number; total: number } | null
  refusals: Refusal[]
  // The last thing that went wrong, with its remedy; shown by the button.
  error: string | null
  session: ZeroSession | null
}

const OFF: ZeroState = { phase: 'off', progress: null, refusals: [], error: null, session: null }
let state: ZeroState = OFF
const subs = new Set<() => void>()

export const zeroStore = {
  get: (): ZeroState => state,
  set(patch: Partial<ZeroState>) {
    state = { ...state, ...patch }
    for (const f of subs) f()
  },
  reset() { state = OFF; for (const f of subs) f() },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f) } },
}

export const isZeroOn = () => state.phase === 'on' || state.phase === 'leaving'

// "Ask how to leave": Hard refresh in Zero raises it, the Zero button answers.
const askLeave = new Set<() => void>()
export function onZeroAskLeave(f: () => void): () => void { askLeave.add(f); return () => { askLeave.delete(f) } }
export function zeroAskLeave(): void { for (const f of askLeave) f() }

export function useZero(): ZeroState {
  return useSyncExternalStore(zeroStore.subscribe, zeroStore.get, zeroStore.get)
}

// ---------------------------------------------------------------------------
// Settings: `explained` (the one-time explainer has been read) and
// `end_session` (DEVELOPMENTAL, ruling #831 item 2: Discard also ends the
// session, so the user signs in again). It runs the same sign-out as Log out,
// which ends this browser's session at the sign-in server too; until #3242 it
// ended the tokens only, and the next person at this browser was one click
// from being signed in as you.

export type ZeroPrefs = { explained: boolean; endSession: boolean }
export const ZERO_PREFS_DEFAULT: ZeroPrefs = { explained: false, endSession: false }

declare module 'matrix-js-sdk' {
  interface AccountDataEvents {
    'net.41chan.tc.zero': { explained: boolean; end_session: boolean }
  }
}

export const ZERO_PREFS_ECHO: AccountDataSpec<ZeroPrefs> = {
  type: 'net.41chan.tc.zero',
  parse: (content) => (content && typeof content === 'object'
    ? {
        explained: (content as { explained?: unknown }).explained === true,
        endSession: (content as { end_session?: unknown }).end_session === true,
      }
    : null),
  empty: ZERO_PREFS_DEFAULT,
  same: (a, b) => a.explained === b.explained && a.endSession === b.endSession,
  content: (p) => ({ explained: p.explained, end_session: p.endSession }),
  subject: 'Zero mode settings',
  unreadable: 'the saved Zero mode settings are not readable, so Zero uses its defaults; changing one rewrites them',
  failed: 'the Zero mode setting went back to how it was; try again once the connection is back',
}

const noSubscribe = () => () => {}
const dflt = () => ZERO_PREFS_DEFAULT
const noop = () => {}

export function useZeroPrefs(client: MatrixClient | null): [ZeroPrefs, (f: (p: ZeroPrefs) => ZeroPrefs) => void] {
  const echo = client ? accountDataEcho(client, ZERO_PREFS_ECHO) : null
  const prefs = useSyncExternalStore(
    echo ? echo.subscribe : noSubscribe,
    echo ? echo.sync.snapshot : dflt,
    echo ? echo.sync.snapshot : dflt,
  )
  return [prefs, echo ? (f) => echo.sync.update(f) : noop]
}

// ---------------------------------------------------------------------------
// The words (TC_ZERO.md section 5 items 6 and 7; post #830 on "downloaded
// again"). One place, so the button, the explainer and the check read the
// same sentences.

export const ZERO_TITLE = 'Zero mode: Technetium writes nothing to this device.'
export const ZERO_EXPLAINER = [
  'Zero mode is experimental.',
  'While it is on, Technetium writes nothing to this device: no stored data, no saved settings, no cached pictures. ' +
    'What it would have saved is held in memory instead. Settings you change are still saved to your account on the server.',
  // The limits are the browser's and the system's, not settings Technetium
  // could change (Developer, 2026-12-09, #957: "we specify what our physical
  // limitations are"). Every request Technetium makes itself already skips
  // the disk cache; what is left is the browser's own bookkeeping.
  'What it cannot stop is a limit of the browser and the system, not a setting: your browser history and session restore; ' +
    "the browser noting when it last opened its saved copy of Technetium's own files and this site's storage (a time, " +
    "nothing of what you did), and keeping a compiled copy of Technetium's own public code; the site's protection service " +
    "(Cloudflare) renewing the pass it gives this browser; and the system's pagefile, swap and hibernation. " +
    'A private window and full-disk encryption close those.',
  'It costs more memory, because what it would have saved is held in memory, and more bandwidth, because pictures ' +
    'are downloaded again rather than read from the disk cache. Videos, sound clips and the booru panel show "Not Available Yet" while it is on.',
  'Leaving Zero asks whether to discard what happened in it (the default) or keep it. Either way you stay signed in.',
]
export const ZERO_LEAVE_DISCARD =
  "Discard: drop everything from this Zero session. You stay signed in; nothing else is written."
export const ZERO_LEAVE_KEEP =
  'Keep: write this Zero session to this device. Disk writes resume, so do this somewhere safe.'
export const ZERO_LEAVE_ROOM_KEYS =
  'Messages you received in encrypted chats while in Zero can be read again here only if key backup is on.'
export const ZERO_LEAVE_ROOM_KEYS_NO_BACKUP =
  'Key backup is off: messages you received in encrypted chats while in Zero will not be readable here afterwards. Your other devices that received them still can.'
export const ZERO_END_SESSION_LABEL = 'End my session when I leave Zero'
export const ZERO_END_SESSION_NOTE =
  'DEVELOPMENTAL. With this on, Discard also signs this device out, and you will have to sign in again.'
export const ZERO_NOT_AVAILABLE = 'Not Available Yet'
