// ---------------------------------------------------------------------------
// The sign-in inside a panel: what crosses between the panel's frame and the
// page that holds it, and what is refused (canon docs/design/TC_LANDING.md
// section 2; board #2258, #2269).
//
// Two kinds of message reach the landing page, and both are filtered here and
// nowhere else:
//
//   1. MAS's page name. The MAS templates post {source: '41chan-mas', page}
//      to their parent when framed (desk-synapse-deploy, #2269). Accepted only
//      from the MAS origin -- read from the discovered issuer, never a literal
//      -- only from the panel's own frame, and only as one of five names. It
//      steers which line Fourier says beside the panel and proves the frame
//      really shows MAS. Nothing from a form ever rides on it.
//
//   2. The authorization result. MAS redirects the frame to Tc's existing
//      callback, the site root with ?code&state (or ?error&state). That page
//      is SAME-ORIGIN with the landing, so before it mounts any app it posts
//      what it got to its parent and stops (main.tsx). The landing accepts it
//      only from its own origin and its own panel frame, then finishes the
//      sign-in exactly as the full-page flow does. The OIDC state lives in
//      sessionStorage, which a same-origin frame in the same tab shares with
//      its parent, so the SDK finds the state the landing wrote.
//
// Pure: no window, no DOM (O-tp9), so checks/framedSignIn.check.ts proves
// every refusal in node.
// ---------------------------------------------------------------------------

export const MAS_MESSAGE_SOURCE = '41chan-mas'
// The five names MAS sends (#2303): 'other' is every MAS page that is none of
// the four, such as recovery or logged out, so a working page never reads as
// a frame that cannot show MAS.
export const MAS_PAGES = ['login', 'register', 'consent', 'error', 'other'] as const
export type MasPage = (typeof MAS_PAGES)[number]

export const CALLBACK_MESSAGE_SOURCE = 'tc-callback'

/** How long the panel waits for MAS's first page name before it says the
 *  sign-in cannot be shown here. A blocked frame fires no error a page can
 *  trust, so the absence of MAS's own word is the only honest signal. */
export const FRAME_SHOW_TIMEOUT_MS = 8000

export type CallbackResult =
  | { kind: 'code'; code: string; state: string }
  | { kind: 'error'; state: string; error: string }

/** What a message event looks like to these filters. */
export interface FrameMessage {
  origin: string
  source: unknown
  data: unknown
}

/** The origin of a URL, or null when it is not an absolute http(s) URL. */
export function originOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return u.origin
  } catch {
    return null
  }
}

function plainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isMasPage(v: unknown): v is MasPage {
  return typeof v === 'string' && (MAS_PAGES as readonly string[]).includes(v)
}

/**
 * MAS's page name, or null. Every condition is required:
 * the MAS origin, the panel's own frame, the agreed source tag, a known page.
 */
export function masPageFrom(ev: FrameMessage, panel: unknown, masOrigin: string | null): MasPage | null {
  if (!masOrigin || ev.origin !== masOrigin) return null
  if (panel == null || ev.source !== panel) return null
  if (!plainObject(ev.data)) return null
  if (ev.data.source !== MAS_MESSAGE_SOURCE) return null
  return isMasPage(ev.data.page) ? ev.data.page : null
}

/** MAS's finer step, when its message carries one beside the page name: the
 *  page's template key (pages/<step>.html). Only its shape is checked here;
 *  ui/door.ts fourierKeyFor admits it only when it names one of Fourier's own
 *  lines. Call only on a message masPageFrom accepted. */
export function masStepFrom(data: unknown): string | null {
  if (!plainObject(data)) return null
  const s = data.step
  return typeof s === 'string' && /^[a-z0-9_]+(\/[a-z0-9_]+)*$/.test(s) && s.length <= 64 ? s : null
}

/** Read ?code&state or ?error&state the way the full-page flow does. */
export function readCallback(search: string): CallbackResult | null {
  const p = new URLSearchParams(search)
  const state = p.get('state')
  if (!state) return null
  const code = p.get('code')
  if (code) return { kind: 'code', code, state }
  const error = p.get('error')
  if (error) return { kind: 'error', state, error }
  return null
}

/**
 * Whether THIS page is the framed callback that must hand its result to the
 * landing instead of starting an app. Framed, the parent on our own origin
 * (a cross-origin parent throws on read and is never handed anything), and a
 * callback in the address. `parentOrigin` is null when it could not be read.
 */
export function callbackToHand(
  search: string,
  ownOrigin: string,
  framed: boolean,
  parentOrigin: string | null,
): CallbackResult | null {
  if (!framed) return null
  if (!parentOrigin || parentOrigin !== ownOrigin) return null
  return readCallback(search)
}

/** The message the framed callback posts, and the shape the landing accepts. */
export function callbackMessage(cb: CallbackResult): Record<string, string> {
  return cb.kind === 'code'
    ? { source: CALLBACK_MESSAGE_SOURCE, kind: 'code', code: cb.code, state: cb.state }
    : { source: CALLBACK_MESSAGE_SOURCE, kind: 'error', state: cb.state, error: cb.error }
}

/** The landing's filter for the callback hand-off. */
export function callbackFrom(ev: FrameMessage, panel: unknown, ownOrigin: string): CallbackResult | null {
  if (ev.origin !== ownOrigin) return null
  if (panel == null || ev.source !== panel) return null
  const d = ev.data
  if (!plainObject(d) || d.source !== CALLBACK_MESSAGE_SOURCE) return null
  if (typeof d.state !== 'string' || !d.state) return null
  if (d.kind === 'code' && typeof d.code === 'string' && d.code) return { kind: 'code', code: d.code, state: d.state }
  if (d.kind === 'error' && typeof d.error === 'string' && d.error) return { kind: 'error', state: d.state, error: d.error }
  return null
}
