import { blobUrl } from '../client/blobUrl'
import { useEffect, useRef, useState } from 'react'
import { useClient } from '../client/clientContextValue'
import { reportIgnored } from '../client/report'
import { observeCryptoIdentity, observeKeyBackup } from '../client/crypto'
import type { CryptoIdentityFacts } from '../client/cryptoIdentity'
import type { KeyBackupFacts } from '../client/keyBackup'
import { runKeyRescue, useKeyRescue } from '../client/keyRescueRun'
import { rescueSentence } from '../client/keyRescue'
import { encryptionSummary, type EncryptionAction } from './encryptionSummary'
import { recoveryPlan } from '../client/recoveryPlan'
import { createRecovery, restoreFromRecoveryKey } from '../client/recovery'
import { RESTORE_TEXT, RESTORE_TONE } from '../client/restoreText'
import { observeRecoveryKeyFacts, changeRecoveryKey } from '../client/recovery'
import { recoveryKeyChangePlan, RECOVERY_KEY_CHANGE_TEXT, type RecoveryKeyChangeFacts } from '../client/recoveryKeyPlan'
import { listSessions, endSessions, clientTokenSource, type ListOutcome } from '../client/masSessions'
import { purgePlan, browserPlan, describeSessions, purgeOffer, purgeConfirmLine } from '../client/sessionPurgePlan'
import { loadSession } from '../client/session'
import { deviceTrust, deviceTrustLabel, observeOwnDevices, type OwnDevice } from '../client/ownDevices'
import { startDeviceVerification, type VerificationHandle, type VerificationView } from '../client/verification'
import { verificationStage } from '../client/verificationStage'
import { gateBlockers, resetCopy, resetPlan } from '../client/resetPlan'
import { exportRoomKeyFile, performReset } from '../client/cryptoReset'
import { MIN_PASSPHRASE } from '../client/keyExportFile'
import { deviceWindow, flowPage, holdPage, nextFirst, prevFirst, rowsThatFit, type ManagePage } from './manageSessionPages'

// ---------------------------------------------------------------------------
// Encryption: this account's identity, recovery key, key backup, devices and
// sessions, the per-browser switch, and the reset of last resort.
//
// MOVED OUT OF SETTINGS into Manage session (operator, 2026-10-05: "Build it
// into Technetium via a 'manage session' button under the user avatar in the
// room list. Move the E2EE options to that dropdown."). Moved, not copied:
// this is the one implementation, and Settings no longer carries any of it.
// The panel's own rules travel with it unchanged -- observe, never act; one
// reading of "this device is verified"; the reset last, closed, and gated.
// ---------------------------------------------------------------------------

// What each action would do, in the user's terms. The panel names what is
// missing even where the control does not exist yet: a list of things you
// cannot do is more use than a page that implies everything is fine, and far
// more use than a button that does nothing when pressed.
const ACTION_TEXT: Record<EncryptionAction, string> = {
  'verify-this-device': 'Verify this device against one you already trust.',
  'set-up-recovery': 'Set up a recovery key, so your keys survive losing every device.',
  'restore-from-key': 'Enter your recovery key to unlock older messages on this device.',
  'connect-backup': 'Connect this session to your existing key backup.',
  'create-backup': 'Create a key backup, using the recovery you already have.',
  'reset-encryption': 'Start over by resetting your encryption. Last resort, and it destroys things -- see the section at the bottom.',
}

// Drawn as two of Manage session's three pages (board posts 3709-3711):
// devices and sessions, and encryption. Both stay mounted while the box is
// open and only the one named by `page` is visible, so a verification or a
// half-typed key survives a look at another page.
export function EncryptionOptions({ page }: { page: ManagePage }) {
  const { client, recheckIdentity } = useClient()
  const rescue = useKeyRescue(client)
  const rescueLine = rescue.outcome ? rescueSentence(rescue.outcome) : null
  const [identity, setIdentity] = useState<CryptoIdentityFacts | null>(null)
  const [backup, setBackup] = useState<KeyBackupFacts | null>(null)
  const [read, setRead] = useState(false)
  const [busy, setBusy] = useState(false)
  // Shown ONCE, and never stored anywhere by us. It lives in component state
  // for exactly as long as the user is looking at it.
  const [newKey, setNewKey] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [typedKey, setTypedKey] = useState('')
  // The reply to whatever was just pressed. TONED: a success in an amber box
  // reads as a warning, which is how "Restored" looked the first time.
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'warn' | 'bad' } | null>(null)
  const [reload, setReload] = useState(0)
  const [devices, setDevices] = useState<OwnDevice[] | null>(null)
  // What a new recovery key would need from this device (recoveryKeyPlan.ts).
  const [keyFacts, setKeyFacts] = useState<RecoveryKeyChangeFacts | null>(null)
  const [rotating, setRotating] = useState(false)
  // This account's sessions as MAS sees them; null until read.
  const [sessions, setSessions] = useState<ListOutcome | null>(null)
  const [purge, setPurge] = useState<'unverified' | 'others' | null>(null)
  const [purgeBusy, setPurgeBusy] = useState(false)
  const [purgeNote, setPurgeNote] = useState<string | null>(null)
  const [verifying, setVerifying] = useState<string | null>(null)
  const [vview, setVview] = useState<VerificationView | null>(null)
  const [vhandle, setVhandle] = useState<VerificationHandle | null>(null)
  // E11. Closed by default and not a button: opening it is itself a step, so
  // nobody arrives at a destructive control by scrolling.
  const [resetOpen, setResetOpen] = useState(false)
  const [exported, setExported] = useState(false)
  const [cannotExport, setCannotExport] = useState(false)
  // The passphrase that seals the saved export (client/keyExportFile.ts).
  // Held only while the takeover is open; never stored.
  const [exportPass, setExportPass] = useState('')
  const [exportPass2, setExportPass2] = useState('')
  const [typedId, setTypedId] = useState('')
  const [resetBusy, setResetBusy] = useState(false)
  const [resetNote, setResetNote] = useState<string | null>(null)
  // MAS owns the approval for replacing an identity (MSC3861), so the reset
  // pauses here while the user goes and does it.
  const [approvalUrl, setApprovalUrl] = useState<string | null>(null)
  const approvalResolve = useRef<((ok: boolean) => void) | null>(null)
  // The device list's own pages (manageSessionPages.deviceWindow): rows shown
  // from `first`, as many as the list's room holds. Until the room has been
  // measured every row is drawn inside it (it clips, it never grows), so the
  // first frame moves nothing either way.
  const [devNote, setDevNote] = useState<string | null>(null)
  const [firstDevice, setFirstDevice] = useState(0)
  const [perPage, setPerPage] = useState(1000)
  const room = useRef<HTMLDivElement>(null)
  const setUpButton = useRef<HTMLButtonElement>(null)
  const rotateButton = useRef<HTMLButtonElement>(null)
  // Cancel hands focus back to the button that opened the confirm, once it is
  // drawn again on the next frame.
  const refocus = (button: { current: HTMLButtonElement | null }) => {
    requestAnimationFrame(() => button.current?.focus())
  }

  // Leaving part-way through something that needs another device or a
  // written-down key brings the box back to this page next time
  // (manageSessionPages.openingPage; memory never-let-the-user-lose-their-place).
  // A module variable, not state: written in an effect, read on the next open.
  const flow = flowPage({
    verifying: verifying !== null, keyShown: newKey !== null, confirming, rotating,
    restoring: typedKey.trim() !== '', resetOpen,
  })
  useEffect(() => { holdPage(flow) }, [flow])

  // How many rows the room holds: its own height over one row's (rows are a
  // fixed height, index.css .tc-device-room .tc-settings-devices li).
  // Re-measured whenever the room changes size -- a verification or a
  // sign-out confirm opening below it, the page shown, the screen turned.
  const roomReady = read && devices !== null
  useEffect(() => {
    const el = room.current
    if (!roomReady || !el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const row = el.querySelector('li')
      if (!row || el.clientHeight === 0) return
      setPerPage(rowsThatFit(el.clientHeight, row.getBoundingClientRect().height))
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [roomReady])

  // OBSERVE, never act. Both calls here are read-only on purpose -- see
  // observeKeyBackup, which exists because the connect path enables the backup
  // as a side effect of asking about it.
  useEffect(() => {
    if (!client) { queueMicrotask(() => setRead(true)); return }
    let cancelled = false
    // queueMicrotask, as everywhere else here: G-tc01 forbids a synchronous
    // setState in an effect body, and the linter counts an await's
    // continuation as one.
    queueMicrotask(() => {
      void (async () => {
        const issuer = loadSession()?.oidc.issuer
        const [i, b, d, k, sess] = await Promise.all([
          observeCryptoIdentity(client), observeKeyBackup(client), observeOwnDevices(client),
          observeRecoveryKeyFacts(client),
          issuer ? listSessions(issuer, clientTokenSource(client)) : Promise.resolve<ListOutcome>('failed'),
        ])
        if (cancelled) return
        setIdentity(i)
        setBackup(b)
        setDevices(d)
        setKeyFacts(k)
        setSessions(sess)
        setRead(true)
      })()
    })
    return () => { cancelled = true }
  }, [client, reload])

  // ONE definition of "this device is verified". The headline and the device
  // row both read crossSigningVerified from the SDK, but at different moments
  // during the same reload, and right after a restore that moment matters --
  // the device's own signature lands asynchronously. Seen live: "This device
  // is verified" printed above a row saying "verified on this device only".
  // The row also drives the Verify button, so it is the reading the user can
  // act on; the headline takes it from there rather than from its own read.
  const thisRow = devices?.find((d) => d.isThisDevice)
  const identityForSummary = identity && thisRow
    ? { ...identity, thisDeviceVerified: thisRow.crossSigningVerified }
    : identity
  const summary = encryptionSummary(identityForSummary, backup)
  const plan = recoveryPlan(identity, backup)

  const doCreate = async () => {
    if (!client) return
    setBusy(true)
    setNote(null)
    const result = await createRecovery(client, plan)
    setBusy(false)
    setConfirming(false)
    if (typeof result === 'string') {
      // A refusal has to say what to do INSTEAD, or the user reads it as the app
      // being broken and goes looking for a worse way round.
      setNote({ tone: result !== 'refused-by-plan' ? 'bad' : 'warn', text:
        result !== 'refused-by-plan'
          ? 'Recovery could not be set up. Nothing was changed that this can see.'
          : plan === 'refuse-would-replace-identity'
            ? 'Refused: this account already has an encryption identity that this device cannot use. Verify this device against one you already trust, or enter your recovery key. If you have neither, use the reset at the bottom of this page.'
            : 'Refused: something already exists that this would have replaced.',
      })
      return
    }
    setNewKey(result.recoveryKey)
  }

  const keyPlan = keyFacts ? recoveryKeyChangePlan(keyFacts) : null

  const doRotate = async () => {
    if (!client || !keyPlan) return
    setBusy(true)
    setNote(null)
    const result = await changeRecoveryKey(client, keyPlan)
    setBusy(false)
    setRotating(false)
    if (typeof result === 'string') {
      setNote({ tone: 'bad', text: result === 'refused-by-plan'
        ? 'Refused: this device cannot carry everything a new key would need.'
        : 'A new recovery key could not be made. Your current one still works.' })
      return
    }
    setNewKey(result.recoveryKey)
  }

  const masIssuer = loadSession()?.oidc.issuer ?? null
  const verifiedIds = new Set((devices ?? []).filter((d) => d.crossSigningVerified).map((d) => d.deviceId))
  const purgeable = Array.isArray(sessions) ? purgePlan(sessions, client?.getDeviceId() ?? null, verifiedIds) : null
  const purgeList = purgeable && purge ? purgeable[purge] : []
  const offer = purgeable && Array.isArray(sessions) ? purgeOffer(sessions.length, purgeable) : null
  const purgeBrowsers = Array.isArray(sessions) ? browserPlan(purgeList, sessions) : { end: [], kept: 0 }

  const doPurge = async () => {
    if (!client || !masIssuer || purgeList.length === 0) return
    setPurgeBusy(true)
    const r = await endSessions(masIssuer, clientTokenSource(client), purgeList, purgeBrowsers.end)
    setPurgeBusy(false)
    setPurge(null)
    const browsers = r.browsersEnded > 0 ? ` and ${r.browsersEnded} browser${r.browsersEnded === 1 ? '' : 's'}` : ''
    const failed = r.failed + r.browsersFailed
    setPurgeNote(failed === 0
      ? `Signed out ${r.ended} session${r.ended === 1 ? '' : 's'}${browsers}.`
      : `Signed out ${r.ended}${browsers}; ${failed} could not be ended.`)
    setReload((n) => n + 1)
  }

  const beginVerify = async (deviceId: string) => {
    if (!client) return
    setDevNote(null)
    setVerifying(deviceId)
    setVview({ phase: null, emoji: [] })
    const handle = await startDeviceVerification(client, deviceId, setVview)
    if (!handle) { setVerifying(null); setDevNote('Verification could not be started.'); return }
    setVhandle(handle)
  }

  const endVerify = (refresh: boolean) => {
    vhandle?.stop()
    setVhandle(null)
    setVerifying(null)
    setVview(null)
    if (refresh) setReload((n) => n + 1)
  }

  const doRestore = async () => {
    if (!client) return
    setBusy(true)
    const outcome = await restoreFromRecoveryKey(client, typedKey)
    setBusy(false)
    setNote({ text: RESTORE_TEXT[outcome], tone: RESTORE_TONE[outcome] })
    if (outcome === 'restored') {
      setTypedKey('')
      setReload((n) => n + 1)
      // The same path as the recovery card's Unlock: re-read the identity and
      // the backup, and start the rescue now that its keys have somewhere to
      // go (found missing by tools/probe/key-rescue-live.mjs).
      recheckIdentity().catch((err) => reportIgnored('encryption options: recheck after unlock', err))
    }
  }
  const win = deviceWindow(devices?.length ?? 0, perPage, firstDevice)
  return (
    <>
    <div
      className="tc-manage-session-page tc-manage-devices"
      data-confirming={purge ? '' : undefined}
      id="tc-manage-page-devices"
      role="tabpanel"
      aria-labelledby="tc-manage-tab-devices"
      hidden={page !== 'devices'}
    >
      {/* Sessions FIRST (board post 3833): it is a block of one known
          height -- a heading, one or two lines, one row of buttons -- drawn
          from the first frame, "reading" included, so it holds its place and
          nothing moves when the answer arrives. The device list follows and
          takes what is left; a short list leaves its empty room at the
          bottom, like the other two pages. Sessions as MAS sees them: the
          device list is only the sessions holding keys, and an account
          collects many more. */}
      <div className="tc-sessions">
        <h3 className="tc-settings-head">Sessions</h3>
        <div className="tc-sessions-say">
          {!read ? (
            <p className="tc-settings-note">Reading this account&apos;s sessions...</p>
          ) : sessions === 'no-scope' ? (
            <p className="tc-settings-note">
              This sign-in is from before session management was added here. Sign out and back in, and this panel can end sessions in bulk.
              {masIssuer && (
                <>
                  {' '}Until then, <a href={`${masIssuer}account/?action=org.matrix.sessions_list`} target="_blank" rel="noopener noreferrer">manage them on the account page</a>.
                </>
              )}
            </p>
          ) : !offer ? (
            <p className="tc-settings-note">This account&apos;s sessions could not be read just now.</p>
          ) : (
            <p className="tc-settings-note">{offer.line}</p>
          )}
        </div>
        {purge ? (
          <div className="tc-settings-confirm">
            <p>{purgeConfirmLine(purgeList.length, purgeBrowsers)}</p>
            <ul className="tc-settings-detail">
              {describeSessions(purgeList).map((line) => <li key={line}>{line}</li>)}
            </ul>
            <button type="button" className="tc-pill" disabled={purgeBusy} onClick={() => { void doPurge() }}>
              {purgeBusy ? 'Signing out...' : 'Sign them out'}
            </button>
            <button type="button" className="tc-pill" disabled={purgeBusy} onClick={() => setPurge(null)}>Cancel</button>
          </div>
        ) : (
          // Always laid out: with nothing to offer (the only session, or not
          // read yet) the row keeps its room with a held, invisible pill, so
          // the device list under it starts at one place in every state.
          <div className="tc-settings-actions tc-sessions-actions">
            {purgeNote && <span className="tc-settings-feedback tc-tone-ok" role="status">{purgeNote}</span>}
            {offer && offer.buttons.length > 0
              ? offer.buttons.map((b) => (
                <button key={b.which} type="button" className="tc-pill" onClick={() => { setPurgeNote(null); setPurge(b.which) }}>
                  {b.label}
                </button>
              ))
              : <button type="button" className="tc-pill tc-hold" disabled tabIndex={-1} aria-hidden="true">Sign out</button>}
          </div>
        )}
      </div>

      {/* The device section steps aside while a sign-out confirm is open
          (the confirm takes the page, as the encryption page's flows do);
          hidden, not unmounted, so the room keeps its measured size. */}
      <h3 className="tc-settings-head tc-devices-part">Your devices</h3>
      {devNote && <p className="tc-settings-note tc-settings-feedback tc-tone-bad tc-devices-part" role="status">{devNote}</p>}
      {!read ? (
        <p className="tc-settings-note tc-devices-part">Reading this account&apos;s devices...</p>
      ) : devices === null ? (
        // null is "we could not find out", which must never be drawn as
        // "you have no devices" -- that reads as nothing to verify against.
        <p className="tc-settings-note tc-devices-part">This account&apos;s devices could not be read just now.</p>
      ) : (
        <>
        <div className="tc-device-room tc-devices-part" ref={room}>
        <ul className="tc-settings-devices">
          {devices.slice(win.first, win.first + win.count).map((d) => (
            <li key={d.deviceId} data-device-id={d.deviceId}>
              {/* The ID is shown ALWAYS, not just as a fallback. Every
                  session of this client picks the same display name, so a
                  real account ends up with a column of identical rows and
                  no way to tell which one you are about to trust --
                  measured on the test account: fourteen devices, one
                  name. A verification you cannot aim is not a
                  verification. */}
              <span className="tc-device-name">
                {d.displayName || 'unnamed device'}
                <span className="tc-device-id"> {d.deviceId}</span>
              </span>
              {d.isThisDevice && <span className="tc-device-here"> this device</span>}
              <span className={`tc-device-trust tc-trust-${deviceTrust(d)}`}>
                {deviceTrustLabel(d)}
              </span>
              {/* This device cannot verify itself, and one already
                  cross-signed has nothing to gain. */}
              {!d.isThisDevice && !d.crossSigningVerified && !verifying && (
                <button type="button" className="tc-pill" onClick={() => { void beginVerify(d.deviceId) }}>Verify</button>
              )}
            </li>
          ))}
        </ul>
        </div>
        {/* Always laid out, hidden when every row fits, so the list's
            room is the same whether it pages or not and nothing below it
            moves when a device is added. */}
        <div className="tc-device-pager tc-devices-part" data-idle={win.label === '' || undefined}>
          <button type="button" className="tc-pill" disabled={!win.hasPrev} onClick={() => setFirstDevice(prevFirst(win, perPage))}>Previous</button>
          <span aria-live="polite">{win.label}</span>
          <button type="button" className="tc-pill" disabled={!win.hasNext} onClick={() => setFirstDevice(nextFirst(win, perPage))}>Next</button>
        </div>
        </>
      )}

      {verifying && vview && (() => {
        const stage = verificationStage(vview.phase, vview.emoji.length > 0)
        return (
          <div className="tc-verify" role="group" aria-label="Device verification" data-phase={vview.phase ?? ''}>
            <strong className={`tc-tone-${stage.verified ? 'ok' : stage.name === 'cancelled' ? 'bad' : 'warn'}`}>
              {stage.headline}
            </strong>
            <p className="tc-settings-note">{stage.instruction}</p>
            {vview.emoji.length > 0 && (
              <ul className="tc-verify-emoji">
                {vview.emoji.map((e, i) => (
                  <li key={`${e.name}-${i}`}><span aria-hidden="true">{e.symbol}</span><span>{e.name}</span></li>
                ))}
              </ul>
            )}
            <div className="tc-verify-actions">
              {stage.canConfirm && (
                <>
                  <button type="button" className="tc-pill" onClick={() => { void vhandle?.confirm() }}>They match</button>
                  {/* A separate call from cancel: this tells the other side the
                      codes differed, which is a security signal rather than
                      "not now". */}
                  <button type="button" className="tc-pill" onClick={() => { void vhandle?.mismatch() }}>They do NOT match</button>
                </>
              )}
              {stage.canCancel && (
                <button type="button" className="tc-pill" onClick={() => { void vhandle?.cancel(); endVerify(false) }}>Stop</button>
              )}
              {stage.terminal && (
                <button type="button" className="tc-pill" onClick={() => endVerify(stage.verified)}>Close</button>
              )}
            </div>
          </div>
        )
      })()}

    </div>
    {/* A recovery key being shown, or the reset opened, takes the whole
        page: each is one thing to read through to the end, and the page
        keeps its fixed height rather than growing to hold them beside the
        rest (board post 3710). */}
    <div
      className="tc-manage-session-page tc-encryption"
      id="tc-manage-page-encryption"
      role="tabpanel"
      aria-labelledby="tc-manage-tab-encryption"
      hidden={page !== 'encryption'}
    >
      {/* A confirm is a flow like the key and the reset: it takes over the
          page while it is open, so the page keeps its fixed height and
          nothing below it moves when it opens (board post 3711). */}
      {!newKey && !resetOpen && !confirming && !rotating && (
        <>
      {/* No "Encryption" heading: the selected tab names the page. */}
      {!read ? (
        <p className="tc-settings-note">Reading this account&apos;s encryption state...</p>
      ) : (
        <>
          <p className={`tc-settings-headline tc-tone-${summary.tone}`}>{summary.headline}</p>
          <ul className="tc-settings-detail">
            {summary.detail.map((line) => <li key={line}>{line}</li>)}
          </ul>
          {/* Feedback from the controls below, rendered HERE and not at the
              bottom of the panel. It used to sit under the device list, so
              pressing "Unlock older messages" flickered the button and put the
              answer below the fold. Reported 2026-09-10 as the button
              "disappearing for a second and returning" -- which is precisely
              what a reply rendered off-screen looks like from the top.
              Always rendered when the panel has been read, so a success note
              survives the action list emptying on the re-observe it triggers. */}
          {note && (
            <p className={`tc-settings-note tc-settings-feedback tc-tone-${note.tone}`} role="status">{note.text}</p>
          )}
          {summary.actions.length > 0 && (
            <>
              <h4 className="tc-settings-subhead">What is left to do</h4>
              <ul className="tc-settings-detail">
                {summary.actions.map((a) => <li key={a}>{ACTION_TEXT[a]}</li>)}
              </ul>
              {/* Only the built ones are offered. The rest stay named but
                  unoffered: a button that does nothing when pressed is worse
                  than an honest list. */}
              {(summary.actions.includes('set-up-recovery') || summary.actions.includes('create-backup')) && (
                <button type="button" className="tc-pill" ref={setUpButton} onClick={() => setConfirming(true)}>Set up recovery</button>
              )}

              {summary.actions.includes('restore-from-key') && (
                <div className="tc-settings-restore">
                  <label htmlFor="tc-recovery-key">Recovery key</label>
                  <input
                    className="tc-input"
                    id="tc-recovery-key"
                    value={typedKey}
                    onChange={(e) => setTypedKey(e.target.value)}
                    placeholder="paste it here"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button type="button" className="tc-pill" disabled={busy || !typedKey.trim()} onClick={() => { void doRestore() }}>
                    {busy ? 'Working...' : 'Unlock older messages'}
                  </button>
                </div>
              )}

              {summary.actions.includes('connect-backup') && (
                <p className="tc-settings-note">
                  Connecting to an existing key backup is not built yet. Verifying a device is --
                  use the Verify button beside it on the devices and sessions page.
                </p>
              )}
            </>
          )}

          {/* Keys this account's ended sign-ins left in this browser.
              Always drawn once the page is read, so the answer arriving does
              not move anything below it. */}
          <div className="tc-settings-rotate">
            <h4 className="tc-settings-subhead">Earlier sign-ins in this browser</h4>
            <p className={`tc-settings-note tc-tone-${rescueLine?.tone ?? 'neutral'}`} role="status">
              {rescue.running
                ? 'Looking in this browser\'s earlier sign-ins for message keys...'
                : rescueLine?.text ?? 'Not looked in yet.'}
            </p>
            <button type="button" className="tc-pill" disabled={!client || rescue.running} onClick={() => { if (client) void runKeyRescue(client, true) }}>
              Look again
            </button>
          </div>

          {/* Replacing the recovery key. Offered only when this device holds
              everything the new storage must carry (recoveryKeyPlan.ts); a
              refusal says what to do first rather than hiding the control. */}
          {keyPlan && keyFacts?.secretStorageReady && (
            <div className="tc-settings-rotate">
              <h4 className="tc-settings-subhead">Recovery key</h4>
              {keyPlan !== 'ok' ? (
                <p className="tc-settings-note">{RECOVERY_KEY_CHANGE_TEXT[keyPlan]}</p>
              ) : (
                <button type="button" className="tc-pill" ref={rotateButton} onClick={() => setRotating(true)}>Make a new recovery key</button>
              )}
            </div>
          )}
        </>
      )}

        </>
      )}
      {confirming && !newKey && (
        <div className="tc-settings-confirm" role="group" aria-labelledby="tc-confirm-setup">
          <h3 className="tc-settings-head" id="tc-confirm-setup">Set up recovery</h3>
          <p>This creates an identity and a key backup on your account, and gives you a recovery key to write down. It will not replace anything you already have.</p>
          <button type="button" className="tc-pill" disabled={busy} onClick={() => { void doCreate() }}>
            {busy ? 'Working...' : 'Yes, set it up'}
          </button>
          {/* autoFocus: the button that opened this is gone, so focus lands
              here rather than on the page body. Cancel, not Yes, so a stray
              Enter changes nothing. */}
          <button type="button" className="tc-pill" autoFocus disabled={busy} onClick={() => { setConfirming(false); refocus(setUpButton) }}>Cancel</button>
        </div>
      )}
      {rotating && !newKey && (
        <div className="tc-settings-confirm" role="group" aria-labelledby="tc-confirm-rotate">
          <h3 className="tc-settings-head" id="tc-confirm-rotate">Make a new recovery key</h3>
          <p>Your current recovery key stops working. Your identity and your key backup stay exactly as they are and move under the new key.</p>
          <button type="button" className="tc-pill" disabled={busy} onClick={() => { void doRotate() }}>
            {busy ? 'Working...' : 'Yes, make a new key'}
          </button>
          <button type="button" className="tc-pill" autoFocus disabled={busy} onClick={() => { setRotating(false); refocus(rotateButton) }}>Cancel</button>
        </div>
      )}
      {newKey && (
        <div className="tc-settings-key" role="alertdialog" aria-label="Your recovery key">
          <strong>Write this down now.</strong>
          <p>
            This is the only time it is shown. If you lose it and lose your devices, those
            conversations cannot be recovered by anyone, including the server.
          </p>
          <code className="tc-settings-keytext">{newKey}</code>
          <button type="button" className="tc-pill" onClick={() => { void navigator.clipboard?.writeText(newKey).catch(() => {}) }}>Copy</button>
          <button
            className="tc-pill"
            type="button"
            onClick={() => { setNewKey(null); setReload((n) => n + 1) }}
          >
            I have written it down
          </button>
        </div>
      )}

      {!newKey && !confirming && !rotating && (
        <>
      {/* E11 -- the destructive reset.
          LAST in the panel, closed by default, and behind two independent
          gates: an export (or an admission you cannot make one) and your own
          Matrix ID typed out. Everything above this exists to keep people from
          needing it. */}
      {read && identity?.accountHasIdentity && (() => {
        const plan = resetPlan(identity)
        const copy = resetCopy(plan)
        const myId = client?.getUserId() ?? ''
        const gate = { exportedOrAcknowledged: exported || cannotExport, typedMatrixId: typedId }
        const blockers = gateBlockers(gate, myId, plan)
        const passOk = exportPass.length >= MIN_PASSPHRASE && exportPass === exportPass2
        const doExport = async () => {
          if (!client) return
          if (!passOk) return
          const sealed = await exportRoomKeyFile(client, exportPass)
          if (!sealed) { setResetNote('The export could not be made. Nothing has been changed.'); return }
          const url = blobUrl(new TextEncoder().encode(sealed), 'text/plain')
          const a = document.createElement('a')
          a.href = url
          a.download = `element-keys-${myId.replace(/[^a-z0-9]/gi, '-')}.txt`
          a.click()
          URL.revokeObjectURL(url)
          setExported(true)
          setResetNote('Export saved, locked with your passphrase. Keep the file and the passphrase somewhere you will still have after this; the file is no use without it.')
        }
        const doReset = async () => {
          if (!client) return
          setResetBusy(true)
          setResetNote(null)
          const approve = (url: string) => new Promise<boolean>((resolve) => {
            approvalResolve.current = resolve
            setApprovalUrl(url)
            // noopener: this is a URL from a server response, and the new tab
            // must not get a handle on this one.
            window.open(url, '_blank', 'noopener')
          })
          const out = await performReset(client, gate, plan, myId, approve)
          setApprovalUrl(null)
          approvalResolve.current = null
          setResetBusy(false)
          if (out.ok) {
            // A reset that ends here leaves the user with a fresh identity and NO
            // recovery -- one lost device from the hole they just climbed out
            // of. The panel reloads into "set up a recovery key"; this says why
            // that is the next thing and not an optional extra.
            setResetNote('Done. Now set up a recovery key on this page -- until you do, losing this device puts you straight back here. Then re-verify your other devices, and import your export if you saved one.')
            setResetOpen(false)
            setTypedId('')
            setExported(false)
            setCannotExport(false)
            setExportPass('')
            setExportPass2('')
            setReload((n) => n + 1)
            return
          }
          // Naming the STEP matters: a failure after cross-signing leaves a
          // different account than a failure before it.
          setResetNote(
            out.reason === 'refused-by-gate' ? out.blockers.join(' ')
              : out.reason === 'no-crypto' ? 'Encryption is not running in this session.'
              // Declined is not failed. Nothing was destroyed and nothing needs
              // apologising for.
              : out.reason === 'not-approved' ? 'Not approved, so nothing was changed. You can start again whenever you want to.'
              : `The reset failed at the ${out.step} step. ${out.detail.slice(0, 120)}`,
          )
        }
        return (
          <div className="tc-reset">
            {/* ONE ROW WHILE CLOSED (board post 3832): the heading and the
                warning belong to the takeover, where they are read. As three
                rows here they ran the worst-state page 35-46 px past a short
                phone's box, and the way back was the part cut off. */}
            {!resetOpen ? (
              <p className="tc-settings-note tc-reset-teaser">
                Locked out of every device, with no recovery key?{' '}
                <button type="button" className="tc-pill" onClick={() => setResetOpen(true)}>Show me the reset</button>
              </p>
            ) : (
              <>
                <h3 className="tc-settings-head">If you have lost everything</h3>
                <p className="tc-settings-note">
                  There is one way back, and it destroys things permanently. Read it before you decide.
                </p>
                <p className="tc-settings-note tc-tone-warn">
                  This cannot be undone by you, by anyone else, or by the server.
                </p>
                <h4 className="tc-settings-subhead">What you lose</h4>
                <ul className="tc-settings-detail">{copy.willLose.map((l) => <li key={l}>{l}</li>)}</ul>
                <h4 className="tc-settings-subhead">What you keep</h4>
                <ul className="tc-settings-detail">{copy.willKeep.map((l) => <li key={l}>{l}</li>)}</ul>

                <h4 className="tc-settings-subhead">1. Save your keys</h4>
                <p className="tc-settings-note">
                  The export is locked with a passphrase you choose, at least {MIN_PASSPHRASE} characters.
                  Any Matrix app that imports keys can open it with that passphrase, and nobody can without it.
                </p>
                <div className="tc-settings-confirm">
                  <input
                    className="tc-input"
                    type="password"
                    autoComplete="new-password"
                    value={exportPass}
                    onChange={(e) => setExportPass(e.target.value)}
                    aria-label="Passphrase for the key export"
                    placeholder="Passphrase"
                  />
                  <input
                    className="tc-input"
                    type="password"
                    autoComplete="new-password"
                    value={exportPass2}
                    onChange={(e) => setExportPass2(e.target.value)}
                    aria-label="The same passphrase again"
                    placeholder="Passphrase again"
                  />
                  <button type="button" className="tc-pill" disabled={resetBusy || !passOk} onClick={() => { void doExport() }}>
                    {exported ? 'Save the export again' : 'Save a key export'}
                  </button>
                  <label>
                    <input
                      type="checkbox"
                      checked={cannotExport}
                      onChange={(e) => setCannotExport(e.target.checked)}
                    />{' '}
                    I cannot make an export
                  </label>
                </div>

                <h4 className="tc-settings-subhead">2. Confirm it is you</h4>
                <p className="tc-settings-note">
                  Type <code className="tc-settings-keytext">{myId}</code> to continue.
                </p>
                <div className="tc-settings-confirm">
                  <input
                    className="tc-input"
                    type="text"
                    value={typedId}
                    onChange={(e) => setTypedId(e.target.value)}
                    placeholder="@you:41chan.net"
                    aria-label="Type your Matrix ID to confirm the reset"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>

                {approvalUrl && (
                  <div className="tc-settings-confirm tc-tone-warn">
                    <p>
                      Your account settings opened in another tab. Approve the reset there,
                      then come back and press Continue. Nothing has been changed yet.
                    </p>
                    <button type="button" className="tc-pill" onClick={() => { approvalResolve.current?.(true) }}>
                      I approved it -- continue
                    </button>
                    <button type="button" className="tc-pill" onClick={() => { approvalResolve.current?.(false) }}>
                      Cancel
                    </button>
                  </div>
                )}
                {blockers.length > 0 && (
                  <ul className="tc-settings-detail tc-tone-warn">
                    {blockers.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                )}
                <div className="tc-settings-confirm">
                  <button
                    type="button"
                    className="tc-pill tc-reset-go"
                    disabled={resetBusy || blockers.length > 0}
                    onClick={() => { void doReset() }}
                  >
                    {resetBusy ? 'Working...' : 'Reset my encryption permanently'}
                  </button>
                  <button type="button" className="tc-pill" disabled={resetBusy} onClick={() => setResetOpen(false)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
            {resetNote && <p className="tc-settings-note">{resetNote}</p>}
          </div>
        )
      })()}
        </>
      )}
    </div>
    </>
  )
}
