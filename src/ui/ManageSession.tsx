import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useClient } from '../client/clientContextValue'
import { BOORU_ORIGIN } from '../client/booruUrl'
import { parseSession, storedSessionRaw, subscribeSession } from '../client/session'
import {
  accessTokenLine,
  booruLines,
  readBooruStatus,
  refreshTokenLine,
  type BooruRead,
  type LifeLine,
} from '../client/tokenLife'
import { AnchoredPopup } from './AnchoredPopup'
import { EncryptionOptions } from './EncryptionOptions'
import { MANAGE_PAGES, openingPage, type ManagePage } from './manageSessionPages'
import { useNowEverySecond } from './useNow'

// ---------------------------------------------------------------------------
// Manage session: a button under your name card in the room list, and the
// dropdown it opens (operator, 2026-10-05: "Build it into Technetium via a
// 'manage session' button under the user avatar in the room list. Move the
// E2EE options to that dropdown.").
//
// It holds two things. FIRST the life of every token this sign-in holds,
// counting down live -- the access token, the refresh token, and what the
// booru says of this browser's cookies there (client/tokenLife.ts says what
// each sentence claims and what it does not know). THEN encryption, moved
// here whole from Settings (EncryptionOptions.tsx).
//
// A DROPDOWN IN THE HOUSE SENSE: AnchoredPopup, portalled over the page and
// unfurling from the button, so opening it pushes nothing in the room list out
// of place (memory no-forced-reflow-law) and no panel's overflow clips it.
// The button keeps its place whether it is open or shut.
//
// PLACED ONCE, AT ITS FINAL SIZE (board posts 3691 and 3703). Its box is a
// fixed height from the first frame (index.css, .tc-manage-session-body), so
// nothing that finishes reading after it opens can resize it and slide it up
// the screen. Done sits in its head and Log out in its foot, so neither moves;
// the booru rows hold the room of their usual answer while they read
// (tokenLife.booruLines). Before this, Log out moved 66 px and then 339 px in
// its first 0.43 s on screen, and a click aimed at it landed on what slid
// under it.
//
// THREE PAGES, NOT ONE SCROLL (board posts 3709-3711, the Developer's "Build
// it"; memory panels-never-scroll-prefer-paging): this sign-in, devices and
// sessions, encryption, as tabs under the title in the Options tab style.
// One fixed height for all three, so switching pages moves nothing; Done and
// Log out are in the same place on every page. All three stay MOUNTED and
// only the shown one is visible, so a half-typed key or a verification in
// progress survives a look at another page. A device list longer than its
// room pages itself with Previous and Next (EncryptionOptions).
//
// What is remembered: open or shut, nothing -- a per-visit gesture, like any
// popup here, since a panel that reopened itself on every load would sit over
// the room list nobody asked to cover. The page, while it is open; it opens
// on "this sign-in" each time, except that someone who left part-way through
// verifying a device or a recovery key comes back to that page
// (manageSessionPages.openingPage).
// ---------------------------------------------------------------------------

export function ManageSession() {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={button}
        type="button"
        className="tc-pill tc-manage-session-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="How long each of your tokens has left, and encryption"
      >
        Manage session
      </button>
      {open && (
        <AnchoredPopup anchorRef={button} onClose={() => setOpen(false)} label="Manage session" className="tc-manage-session">
          <ManageSessionBody onClose={() => setOpen(false)} />
        </AnchoredPopup>
      )}
    </>
  )
}

function ManageSessionBody({ onClose }: { onClose: () => void }) {
  const { logout } = useClient()
  const [page, setPage] = useState<ManagePage>(openingPage)
  return (
    <div className="tc-manage-session-body">
      <div className="tc-manage-session-head">
        <strong>Manage session</strong>
        <button type="button" className="tc-pill" onClick={onClose}>Done</button>
      </div>
      {/* The Options tabs' pattern (SettingsDialog): each tab a button in the
          Tab order, Enter or Space to choose, aria-selected for a screen
          reader; each page names the tab that labels it. */}
      <div className="tc-settings-tabs tc-manage-session-tabs" role="tablist" aria-label="Manage session pages">
        {MANAGE_PAGES.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            id={`tc-manage-tab-${p.id}`}
            aria-controls={`tc-manage-page-${p.id}`}
            aria-selected={page === p.id}
            onClick={() => setPage(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div
        className="tc-manage-session-page"
        id="tc-manage-page-session"
        role="tabpanel"
        aria-labelledby="tc-manage-tab-session"
        hidden={page !== 'session'}
      >
        <TokenLives />
      </div>
      <EncryptionOptions page={page} />
      {/* Log out lives here (Developer 2026-12-13, board post 1374): it is the
          end of this session, so it sits with the session's other facts, in
          the same place on every page. */}
      <div className="tc-manage-session-foot">
        <button type="button" className="tc-pill" onClick={logout}>Log out</button>
      </div>
    </div>
  )
}

// The countdowns, on their own: this re-renders every second while the
// dropdown is open, and the encryption section beside it must not re-render
// with it.
function TokenLives() {
  const { client } = useClient()
  const now = useNowEverySecond()
  // The record, live: a refresh rewrites it while this is open, and the
  // countdown must follow the token actually held, not the one at open.
  const raw = useSyncExternalStore(subscribeSession, storedSessionRaw, storedSessionRaw)
  const session = parseSession(raw)
  const [booru, setBooru] = useState<BooruRead | null>(null)
  const [asked, setAsked] = useState(0)

  // Read on open and on "Read again"; never on a timer. The pass's countdown
  // runs on our clock from the one reading (tokenLife.booruLines).
  useEffect(() => {
    let cancelled = false
    // G-tc01: no synchronous setState in an effect body.
    queueMicrotask(() => {
      if (cancelled) return
      setBooru({ state: 'reading' })
      void readBooruStatus(fetch, BOORU_ORIGIN, Date.now).then((r) => {
        if (cancelled) return
        setBooru(r)
      })
    })
    return () => { cancelled = true }
  }, [asked])

  const lines: LifeLine[] = session
    ? [
        accessTokenLine(session.accessTokenExpiresAt, now),
        refreshTokenLine(!!session.refreshToken, session.refreshTokenIssuedAt, now),
        ...booruLines(booru, now, BOORU_ORIGIN),
      ]
    : [{ label: 'This sign-in', tone: 'bad', text: 'No session is stored in this browser any more. Log out and sign in again.' }]

  return (
    <div className="tc-token-lives">
      {/* No heading: the selected tab above already names this page, and the
          tabpanel is labelled by it (board post 3711). */}
      <p className="tc-settings-note">
        {client?.getUserId() ?? session?.userId ?? 'Unknown account'}, device{' '}
        <code>{client?.getDeviceId() ?? session?.deviceId ?? 'unknown'}</code>.
      </p>
      <dl className="tc-token-life">
        {lines.map((l) => (
          <div key={l.label} className="tc-token-life-row" data-tone={l.tone} data-booru={l.label.startsWith('Booru') || undefined}>
            <dt>{l.label}</dt>
            <dd>
              {l.text}
              {l.link && <> <a href={l.link.href} target="_blank" rel="noopener noreferrer">{l.link.text}</a></>}
            </dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        className="tc-pill"
        disabled={booru?.state === 'reading'}
        onClick={() => setAsked((n) => n + 1)}
      >
        {booru?.state === 'reading' ? 'Reading...' : "Read the booru's session again"}
      </button>
    </div>
  )
}
