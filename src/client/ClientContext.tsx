import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import * as sdk from 'matrix-js-sdk'
import type { MatrixClient } from 'matrix-js-sdk'
import { saveSession, loadSession, clearSession } from './session'
import { buildClient, deleteSyncStore, startAndWaitForSync } from './buildClient'
import { watchRoomEncryptionConfig } from './roomEncryptionConfig'
import { watchAutoJoinSpaces } from './autoJoinSpacesWatch'
import { createTokenRefreshFunction, type TrackedTokenRefresh } from './tokenRefresher'
import { watchTokenLife } from './earlyRefreshWatch'
import { signInExpiry } from './earlyRefresh'
import { ClientContext, type ClientContextValue, type ClientStatus } from './clientContextValue'
import { planSessionEnd, type SessionEndReason } from './sessionEnd'
import { resumeFailureOutcome, serverUnreachable, startResumeWaiter, type ResumeAttemptResult, type ResumeWaiter, type ServerWaitState } from './resumeWait'
import { clearAccountKeys } from './localKeys'
import { executePurge } from './browserPurge'
import { clearOidcState, signOutDoneText, signOutFailures, signOutServerSide, type SignOutFailure, type SignOutProgress } from './signOut'
import { clientTokenSource } from './masSessions'
import { booruCsrfToken, resetBooruCsrf } from './booruCsrf'
import { resetViewerBooruLevel } from './booruBur'
import { renewOnReturn, resetBooruRecovery, resetBooruSession } from './booruSession'
import { resetSessionCaches } from './sessionCaches'
import { BOORU_ORIGIN } from './booruUrl'
import { DEVICE_LOCK_CHANNEL, acquireDeviceLock, deviceLockName, type LockManagerLike } from './deviceLock'
import { compareDevice, ForeignTokensError } from './sessionIdentity'
import { generateLoginUrl } from './oidcAuthorize'
import { originOf, type CallbackResult } from './framedSignIn'
import { detail, reportIgnored } from './report'
import type { ExitChoice } from './zero'
import { reloadIntoZero, zeroPageGuards } from './zeroBoot'
import { zeroStore } from './zeroState'
import {
  initCrypto,
  applyDeviceIsolation,
  observeCryptoIdentity,
  applySilentIdentityAction,
  connectKeyBackup,
} from './crypto'
import type { KeyBackupFacts } from './keyBackup'
import { signedDevicesEnabled } from './signedDevices'
import { runKeyRescue } from './keyRescueRun'
import { CRYPTO_LOAD_IDLE, type CryptoLoadState } from './cryptoProgress'
import {
  decideIdentityAction,
  isSilentAction,
  type CryptoIdentityFacts,
  type IdentityAction,
} from './cryptoIdentity'

// MAS redirect target + statically-registered public client id (see mas/config.yaml
// on the remote server). REDIRECT_URI must match the browser's origin and the
// redirect_uri registered for this client in MAS.
const REDIRECT_URI = window.location.origin + '/'
const CLIENT_ID =
  (import.meta.env.VITE_MAS_CLIENT_ID as string | undefined) ?? '00000000000000000000DEVWEB'
const DEFAULT_HOMESERVER =
  (import.meta.env.VITE_HOMESERVER as string | undefined) ?? 'https://41chan.net'





// Hoisted out of the component on purpose. Writing to `window` inside
// ClientProvider is a react-hooks/immutability error under the React Compiler
// (G-tc01): a variable defined outside the component may not be modified from
// within it. The write is identical; only its scope moved.
function exposeForDevConsole(c: MatrixClient) {
  if (import.meta.env.DEV) (window as unknown as { mxClient?: unknown }).mxClient = c
}

// Module-level guard: React StrictMode double-invokes effects in dev, and both
// the OIDC code exchange (single-use code) and resume (avoid two clients) must
// run at most once. Survives a StrictMode remount where component state would not.
let bootstrapStarted = false

export function ClientProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState<MatrixClient | null>(null)
  const [status, setStatus] = useState<ClientStatus>('starting')
  const [error, setError] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [cryptoLoad, setCryptoLoad] = useState<CryptoLoadState>(CRYPTO_LOAD_IDLE)
  const [identityAction, setIdentityAction] = useState<IdentityAction | null>(null)
  const [identityFacts, setIdentityFacts] = useState<CryptoIdentityFacts | null>(null)
  const [keyBackup, setKeyBackup] = useState<KeyBackupFacts | null>(null)
  // True once this document has completed a sign-in (completeLogin), false
  // after a resume or a reload. Deliberately not remembered: the after-sign-in
  // recovery card (arrivalRecovery.ts) is offered right after a sign-in and
  // never on a reload, so nothing about it may outlive the page.
  const [freshSignIn, setFreshSignIn] = useState(false)
  // The server-side half of the last sign-out, for the signed-out screen:
  // running, then what did not happen. Null when there is nothing to say.
  const [signOut, setSignOut] = useState<SignOutProgress | null>(null)

  // The live client, reachable from paths that cannot see the `client` STATE.
  // resumeSession's catch is the one that matters: setClient(c) has been called
  // by then, but a state setter is not visible to the closure that called it,
  // so the catch could only ever see null -- which is exactly why a failed
  // resume used to leave a started client syncing forever against a dead token.
  const clientRef = useRef<MatrixClient | null>(null)
  // This tab's hold on the device (deviceLock.ts): one tab per device, so two
  // encryption engines never write one store. Null when not held -- before a
  // start, after a logout, after another tab took it, or in a browser without
  // Web Locks.
  const lockRef = useRef<{ release: () => void } | null>(null)
  // Waiting for a server that did not answer a resume (resumeWait.ts): the
  // retry schedule, and what the waiting screen shows. Null when not waiting.
  const waiterRef = useRef<ResumeWaiter | null>(null)
  const [serverWait, setServerWait] = useState<ServerWaitState | null>(null)

  // Another tab said "Use it here" and the browser gave it the lock. Stop
  // everything that uses the device NOW, synchronously -- deviceLock announces
  // the stop the moment this returns, and the other tab starts its engine on
  // that word. The session record and caches stay: this is a pause, not a
  // sign-out, and this tab can take the device back the same way.
  const onDeviceLost = () => {
    clientRef.current?.stopClient()
    clientRef.current = null
    lockRef.current = null
    setClient(null)
    setStatus('device_taken')
  }

  // Shared: build the persistent-store client, sync, and publish it to context.
  const startSyncedClient = async (params: {
    homeserverUrl: string
    accessToken: string
    userId: string
    deviceId?: string
    refreshToken?: string
    tokenRefreshFunction?: TrackedTokenRefresh
    // When the access token above dies, as the server said; the early refresh
    // (earlyRefresh.ts) is timed from it.
    accessTokenExpiresAt?: number
    // Resume only: ask the server whose token this is before trusting the
    // stored device id. A fresh login just did whoami and needs no second ask.
    confirmDevice?: boolean
    // "Use it here": take the device from the tab that has it.
    steal?: boolean
    // A retry while waiting for the server: the waiting screen stays up until
    // the server has answered, rather than flashing the start-up screen on
    // every try (resumeWait.ts).
    holdStatus?: boolean
  }) => {
    // The device first, before anything opens its stores: whichever tab holds
    // the lock is the only one that starts a client, encryption or not -- a
    // tab without an engine would still take this device's room keys off the
    // to-device channel and drop them (deviceLock.ts).
    lockRef.current?.release()
    lockRef.current = null
    const got = await acquireDeviceLock({
      locks: (typeof navigator !== 'undefined' ? (navigator as { locks?: LockManagerLike }).locks : undefined),
      name: deviceLockName(params.userId, params.deviceId ?? ''),
      steal: !!params.steal,
      onLost: onDeviceLost,
      openChannel: () => (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DEVICE_LOCK_CHANNEL)),
    })
    if (got.kind === 'busy') {
      setStatus('device_busy')
      return
    }
    if (got.kind === 'unsupported') {
      // Run unguarded rather than not at all, and say so with the remedy.
      console.warn(`[device-lock] not held (${got.why}): a second tab of this browser could run alongside this one. Use one tab, or a current browser.`)
    }
    const myLock = got.kind === 'held' ? { release: got.release } : null
    lockRef.current = myLock
    // Lost while starting? Then this start is over: the other tab has the device.
    const stillOurs = () => lockRef.current === myLock

    if (!params.holdStatus) setStatus('syncing')
    const c = await buildClient(params)
    // Recorded BEFORE anything that can throw, so every failure path can stop it.
    clientRef.current = c
    exposeForDevConsole(c)
    if (!stillOurs()) { c.stopClient(); clientRef.current = null; return }
    // Renew the token before it dies, so the booru session minted from it is
    // renewed too (media-gate amber, part a). Armed before the first request,
    // so a refresh that request causes re-arms it; ends once `c` is no longer
    // this tab's client.
    if (params.tokenRefreshFunction) {
      watchTokenLife(c, params.tokenRefreshFunction, params.accessTokenExpiresAt, () => clientRef.current === c && stillOurs())
    }

    // The stored record is shared across tabs and was, until 2026-09-10,
    // writable by a tab on an older login. Crypto below is keyed to the device
    // id we believe we are; bringing it up on another device's token means
    // room keys sent to us land in a queue nothing polls. One request settles
    // it. An expired token is refreshed by the SDK on the way, as for any call.
    if (params.confirmDevice && params.deviceId) {
      const who = await c.whoami()
      if (compareDevice(params.deviceId, who.device_id) === 'mismatch') {
        throw new ForeignTokensError(params.deviceId, who.device_id ?? '')
      }
    }
    // The server answered: from here a retry looks like any start.
    if (params.holdStatus) setStatus('syncing')

    // Crypto comes up BETWEEN createClient and startClient -- the SDK requires
    // that order, and it is also the only window with no sync traffic for the
    // progress wrapper to sit in front of. A failure here is reported and
    // stepped past: an unencrypted client is still a working client, and E10
    // says we then tell the truth about it rather than showing a dead shield.
    const up = await initCrypto(c, setCryptoLoad)
    // Identity work only once the engine is actually up. Reading the account
    // through a half-initialised client is how a fresh device concludes that
    // no identity exists (E2).
    if (up) {
      applyDeviceIsolation(c, signedDevicesEnabled())
      await settleIdentity(c)
      // Connect to an EXISTING backup. Strictly non-destructive: this cannot
      // create or replace a version, and replacing one destroys the keys in
      // the old one (G-e1).
      setKeyBackup(await connectKeyBackup(c))
      // Configure crypto for rooms we join into already-encrypted -- the SDK
      // only does this for encryption events it sees as fresh, which an
      // accepted invite is not. See roomEncryptionConfig.ts.
      watchRoomEncryptionConfig(c)
    }

    if (!stillOurs()) { c.stopClient(); clientRef.current = null; return }
    // Every member is in the same sub-spaces (tc.84); listens for the first
    // sync, so it goes on before the client starts.
    watchAutoJoinSpaces(c)
    setClient(c)
    await startAndWaitForSync(c)
    if (!stillOurs()) return
    setStatus('ready')
    // Keys this account's ended sign-ins left in this browser are looked for
    // once the client is up, and handed to the backup (#4874). It never
    // rejects: a failure becomes an outcome the settings page states.
    if (up) void runKeyRescue(c)
  }

  // Read the account's encryption identity, decide, and take ONLY the actions
  // that are safe to take without asking (E2).
  //
  // Nothing destructive can happen here: the decision comes from the pure
  // decideIdentityAction, and applySilentIdentityAction refuses anything that
  // is not silent. A decision that needs the user is published as state and
  // waited on -- never acted upon.
  const settleIdentity = async (c: MatrixClient) => {
    const facts = await observeCryptoIdentity(c)
    setIdentityFacts(facts)
    // Null means we could not read the account, which must not be treated as
    // "nothing to do" -- leaving the action null keeps every downstream surface
    // in its honest unknown state (E10).
    if (!facts) return
    const action = decideIdentityAction(facts)
    setIdentityAction(action)
    if (!isSilentAction(action)) return
    await applySilentIdentityAction(c, action)
    // Re-read rather than assume the action worked: bootstrapping can fail
    // server-side, and a client that believes it succeeded shows a shield it
    // has not earned.
    const after = await observeCryptoIdentity(c)
    if (!after) return
    setIdentityFacts(after)
    setIdentityAction(decideIdentityAction(after))
  }

  // Path 1: exchange the MAS authorization code, persist the session, sync.
  async function completeLogin(code: string, state: string) {
    try {
      // Before the request, as the SDK's refresher does: a token's life is
      // counted from when it was asked for, so it errs early, never late.
      const requestedAt = Date.now()
      const result = await sdk.completeAuthorizationCodeGrant(code, state)
      const accessToken = result.tokenResponse.access_token
      const homeserverUrl = result.homeserverUrl

      // Clear ?code&state so a refresh doesn't re-run the (now spent) exchange.
      window.history.replaceState({}, '', REDIRECT_URI)

      const whoamiClient = sdk.createClient({ baseUrl: homeserverUrl, accessToken })
      const whoami = await whoamiClient.whoami()
      const myUserId = whoami.user_id
      const myDeviceId = whoami.device_id ?? ''

      const oidc = {
        issuer: result.oidcClientSettings.issuer,
        clientId: result.oidcClientSettings.clientId,
        redirectUri: REDIRECT_URI,
        idTokenClaims: result.idTokenClaims,
      }
      const issuedAt = requestedAt
      const accessTokenExpiresAt = signInExpiry(result.tokenResponse, issuedAt)
      saveSession({
        homeserverUrl,
        accessToken,
        refreshToken: result.tokenResponse.refresh_token,
        userId: myUserId,
        deviceId: myDeviceId,
        oidc,
        accessTokenExpiresAt,
        refreshTokenIssuedAt: result.tokenResponse.refresh_token ? issuedAt : undefined,
      })

      setUserId(myUserId)
      setFreshSignIn(true)
      await startSyncedClient({
        homeserverUrl,
        accessToken,
        userId: myUserId,
        deviceId: myDeviceId || undefined,
        refreshToken: result.tokenResponse.refresh_token,
        accessTokenExpiresAt,
        tokenRefreshFunction: createTokenRefreshFunction({
          issuer: oidc.issuer,
          clientId: oidc.clientId,
          redirectUri: oidc.redirectUri,
          deviceId: myDeviceId,
          idTokenClaims: oidc.idTokenClaims,
        }),
      })
    } catch (err: unknown) {
      console.error('Login failed:', err)
      setError(detail(err))
      setStatus('error')
    }
  }

  // The server did not answer a resume: stop everything that talks to it and
  // keep everything else -- the stored sign-in, the device, the sync cache
  // (ruling, post 5054). The device lock is given back, so another tab may try
  // in the meantime; each try here takes it afresh, so two tabs never both
  // resume. Nothing syncs while waiting.
  const pauseForServer = (err: unknown) => {
    clientRef.current?.stopClient()
    clientRef.current = null
    setClient(null)
    lockRef.current?.release()
    lockRef.current = null
    const unreachable = serverUnreachable(err)
    const said = detail(err)
    setServerWait((w) => ({ unreachable, detail: said, attempts: w?.attempts ?? 0, trying: false, nextAt: w?.nextAt ?? null }))
    setStatus('unreachable')
  }

  // Waiting is over, whichever way it ended.
  const stopWaiting = () => {
    waiterRef.current?.stop()
    waiterRef.current = null
    setServerWait(null)
  }

  // Path 2: rebuild the client from the stored session -- no MAS visit.
  // One try: 'done' whatever became of it (resumed, ended, another tab has the
  // device), 'wait' when the server did not answer and the session is kept.
  // `steal` is "Use it here" on the busy screen: the record is read afresh,
  // because the tab that had the device may have refreshed the tokens since.
  async function resumeOnce(steal: boolean): Promise<ResumeAttemptResult> {
    const s = loadSession()
    if (!s) { stopWaiting(); setStatus('awaiting_login'); return 'done' }
    try {
      setUserId(s.userId)
      await startSyncedClient({
        homeserverUrl: s.homeserverUrl,
        accessToken: s.accessToken,
        userId: s.userId,
        deviceId: s.deviceId || undefined,
        refreshToken: s.refreshToken,
        accessTokenExpiresAt: s.accessTokenExpiresAt,
        tokenRefreshFunction: createTokenRefreshFunction({
          issuer: s.oidc.issuer,
          clientId: s.oidc.clientId,
          redirectUri: s.oidc.redirectUri,
          deviceId: s.deviceId,
          idTokenClaims: s.oidc.idTokenClaims,
        }),
        confirmDevice: true,
        steal,
        holdStatus: waiterRef.current !== null,
      })
      stopWaiting()
      return 'done'
    } catch (err: unknown) {
      console.error('Resume failed:', err)
      // Ended while the try ran -- the SDK's SessionLoggedOut, or Log out on
      // the waiting screen: that end stands, and nothing waits.
      if (!loadSession()) return 'done'
      if (err instanceof ForeignTokensError) {
        // Not a dead token: a live one belonging to another tab's login. Say
        // so, because "sign in again" with no reason looks like the bug it is
        // the cure for, and the other tab must be closed or it recurs.
        stopWaiting()
        void endSession('foreign_tokens')
        setError(err.message)
        setStatus('error')
        return 'done'
      }
      // A refusal (the session was ended elsewhere while no tab was open) ends
      // as a revoke, cache and all, on the first try or any retry. Anything
      // else keeps the session and waits for the server.
      if (resumeFailureOutcome(err) === 'revoked') {
        void endSession('revoked')
        return 'done'
      }
      pauseForServer(err)
      return 'wait'
    }
  }

  // A resume, and the waiting that follows one the server did not answer:
  // a growing wait capped at a minute, once more the moment the browser is
  // back online, and at once on Try again (resumeWait.ts).
  async function resumeSession(steal = false) {
    const r = await resumeOnce(steal)
    if (r !== 'wait' || waiterRef.current || !loadSession()) return
    waiterRef.current = startResumeWaiter({
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (h) => window.clearTimeout(h as number),
      onOnline: (fn) => {
        window.addEventListener('online', fn)
        return () => window.removeEventListener('online', fn)
      },
      attempt: () => resumeOnce(false),
      onSchedule: (ms) => {
        const nextAt = Date.now() + ms
        setServerWait((w) => (w ? { ...w, trying: false, attempts: w.attempts + 1, nextAt } : w))
      },
      onTrying: () => setServerWait((w) => (w ? { ...w, trying: true, nextAt: null } : w)),
      onError: (err) => reportIgnored('resume: a retry threw', err),
    })
  }

  // Begin a fresh login: discover homeserver, build the MAS auth URL, redirect.
  // Boot decision, placed AFTER completeLogin/resumeSession: the React
  // Compiler reads a reference to a value declared later in the component
  // body as use-before-declare, hoisted function or not. Effects run after
  // the whole body regardless, so this position is what the runtime always
  // did -- it is now also what the compiler can see.

  // Bootstrap on mount: finish an in-progress login, resume a stored session,
  // or fall through to awaiting_login.
  useEffect(() => {
    if (bootstrapStarted) return
    bootstrapStarted = true

    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const state = params.get('state')

    // Deferred one microtask: `setStatus` here would be a synchronous setState
    // in an effect body (G-tc01), and completeLogin/resumeSession are consts
    // declared below this effect, which the compiler reads as use-before-declare
    // even though the body has finished evaluating by the time an effect runs.
    queueMicrotask(() => {
      if (code && state) {
        void completeLogin(code, state)
      } else if (loadSession()) {
        void resumeSession()
      } else {
        setStatus('awaiting_login')
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Discover the homeserver and build the MAS authorization URL. Shared by
  // the full-page flow and the sign-in panel (canon TC_LANDING.md section 2),
  // so the two cannot ask MAS for different things. Throws; callers report.
  const buildLoginUrl = async (intent?: 'create'): Promise<{ url: string; masOrigin: string | null }> => {
    const homeserver = DEFAULT_HOMESERVER
    const discovery = await sdk.AutoDiscovery.findClientConfig(homeserver)
    const hsResult = discovery['m.homeserver']
    if (hsResult.state !== 'SUCCESS') {
      throw new Error(`Discovery failed: ${hsResult.state} ${hsResult.error ?? ''}`)
    }
    const baseUrl = hsResult.base_url
    if (!baseUrl) throw new Error('Discovery returned no base URL')

    const tmpClient = sdk.createClient({ baseUrl })
    const authMetadata = await tmpClient.getAuthMetadata()

    const nonce = crypto.randomUUID().replace(/-/g, '')
    // Not the SDK's generator: it cannot be asked for the MAS GraphQL
    // scope that session management needs. See oidcAuthorize.ts.
    const url = await generateLoginUrl({
      metadata: authMetadata,
      redirectUri: REDIRECT_URI,
      clientId: CLIENT_ID,
      homeserverUrl: baseUrl,
      nonce,
      prompt: intent,
    })
    // The origin the panel frames, read from what MAS published, never a
    // literal: it is the only origin whose page names are believed.
    return { url, masOrigin: originOf(authMetadata.authorization_endpoint) }
  }

  const login = async (intent?: 'create') => {
    setSignOut(null)
    try {
      const { url } = await buildLoginUrl(intent)
      window.location.href = url
    } catch (err: unknown) {
      console.error('Login start failed:', err)
      setError(detail(err))
      setStatus('error')
    }
  }

  // The sign-in panel: the same URL, handed to the panel's frame instead of
  // the address bar. Throws, so the panel says what went wrong beside itself.
  const prepareFramedLogin = async (intent?: 'create') => {
    setSignOut(null)
    return buildLoginUrl(intent)
  }

  // The panel's frame came back through the callback (main.tsx hands it up).
  // A code finishes exactly as the full-page flow does; an error from MAS is
  // the same error screen the full-page flow would reach.
  const finishFramedLogin = (cb: CallbackResult) => {
    if (cb.kind === 'code') {
      void completeLogin(cb.code, cb.state)
      return
    }
    setError(`The sign-in did not finish: ${cb.error}`)
    setStatus('error')
  }

  // The single teardown. What differs between reasons is decided by
  // planSessionEnd and nothing else, so the callers cannot drift apart again.
  // Dropping the sync cache keeps a shared machine from showing the room list
  // after someone walks away; the crypto store is never touched.
  //
  // LOCAL FIRST, AND WHOLE, before anything goes over the network: the session
  // is forgotten here whatever the servers then say. The server-side half
  // (client/signOut.ts) runs after, from credentials read BEFORE the record is
  // cleared, and reports on the signed-out screen; the promise it returns
  // resolves to what did not happen, so purge can wait for it before reloading.
  function endSession(reason: SessionEndReason): Promise<SignOutFailure[]> {
    // A session that ends is not waited on any more, whatever ended it.
    stopWaiting()
    const plan = planSessionEnd(reason)
    const c = clientRef.current
    const stored = loadSession()
    // The client's tokens before the record's: a refresh the record refused
    // to take (a foreign device's record) leaves the client holding newer ones.
    // Read when each server-side step starts, not now: ending this browser's
    // session at MAS may refresh the token on a 401, and the refresh token
    // MAS hands back then is the one to revoke. The record is read here,
    // before the record is cleared below; a refresh after that persists nothing
    // (persistTokens finds no record), so it cannot bring the session back.
    const creds = () => ({
      accessToken: c?.getAccessToken() ?? stored?.accessToken ?? null,
      refreshToken: c?.getRefreshToken() ?? stored?.refreshToken ?? null,
      issuer: stored?.oidc.issuer ?? null,
      clientId: stored?.oidc.clientId ?? null,
    })
    if (plan.stopClient) c?.stopClient()
    // The device is free for the next tab or the next sign-in.
    lockRef.current?.release()
    lockRef.current = null
    if (plan.deleteSyncStore) {
      // Read from the client, not from `userId` state: a handler subscribed at
      // mount closes over the value as it was then.
      const uid = c?.getUserId() ?? userId
      if (uid) deleteSyncStore(uid)
    }
    if (plan.clearStoredSession) clearSession()
    if (plan.clearAccountLocalKeys) {
      try {
        const left = clearAccountKeys(window.localStorage).failed
        if (left.length) reportIgnored('sign-out: local storage', new Error(`${left.length} account entries could not be removed`))
      } catch (err) {
        reportIgnored('sign-out: local storage', err)
      }
    }
    if (plan.clearOidcState) {
      try {
        if (clearOidcState(window.sessionStorage).failed) reportIgnored('sign-out: session storage', new Error('an mx_oidc_ entry could not be removed'))
      } catch (err) {
        reportIgnored('sign-out: session storage', err)
      }
    }
    clientRef.current = null
    setClient(null)
    setUserId(null)
    setFreshSignIn(false)
    // Every module-level cache of the account's view (pictures, tags, what the
    // booru withheld), for every reason: the page is not reloaded, and the
    // next account signed in to this document must start from empty.
    try {
      resetSessionCaches()
    } catch (err) {
      reportIgnored('sign-out: module caches', err)
    }
    setStatus('awaiting_login')
    if (!plan.signOutServerSide) return Promise.resolve([])
    setSignOut({ phase: 'running' })
    const renew = c ? clientTokenSource(c).refresh : undefined
    const homeserverUrl = c?.getHomeserverUrl() ?? stored?.homeserverUrl ?? null
    const cacheSaid = (d: string) => console.info('[sign-out] homeserver cache request:', d)
    return signOutServerSide(creds, { fetch, csrfToken: booruCsrfToken, booruOrigin: BOORU_ORIGIN, renew, homeserverUrl, cacheSaid })
      .then((results) => {
        const failures = signOutFailures(results, BOORU_ORIGIN, creds().issuer)
        // Said in the console as well as on the screen (G-tc05): the screen
        // is gone after a reload, the console line is what a report quotes.
        // The browser step's line is said either way: whether ending the
        // browser session also ended the sign-in it started is measured
        // there, and this is where it is read.
        const browser = results.find((r) => r.step === 'browser')
        if (browser?.ok) console.info('[sign-out] browser session:', browser.detail)
        for (const f of failures) console.warn('[sign-out]', f.text)
        return { failures, done: signOutDoneText(results) }
      })
      .catch((err: unknown) => {
        // signOutServerSide catches per step; this is the net under it.
        console.error('[sign-out] the server-side sign-out failed outright', err)
        return { failures: [{ step: 'tokens' as const, text: `The server-side sign-out could not run (${detail(err)}). Log in and out again, or use Purge.`, href: null }], done: '' }
      })
      .then(({ failures, done }) => {
        // Whatever the servers said, the memos are of a session that is gone:
        // the next login exchanges and fetches its booru token afresh.
        resetBooruSession()
        resetBooruRecovery()
        resetBooruCsrf()
        // The viewer's booru level is the signed-out account's; the next one
        // asks for its own (a plain logout does not reload the page).
        resetViewerBooruLevel()
        setSignOut({ phase: 'done', failures, done })
        return failures
      })
  }

  // Stop syncing, drop the session, return to the login screen; then sign out
  // of the booru and revoke the tokens, reporting on that screen.
  const logout = () => { void endSession('logout') }

  // A logout, then the browser purge: everything this client stored, except
  // the encryption keys and the opt-in that uses them (operator rulings
  // 2026-10-03; client/browserPurge.ts says why). Works signed out too: the
  // signed-out screen carries the same rectangle, and there the booru half
  // still has its cookies to end.
  //
  // The server-side sign-out is AWAITED here, unlike a plain logout: the
  // reload below would cancel it mid-flight. Signing out unmounts everything
  // that could report a partial failure, so the report is the error screen's:
  // what could not be done, and how to finish (memory
  // errors-must-carry-their-own-remedy).
  const purge = async (): Promise<void> => {
    const serverFailures = await endSession('purge')
    const { failed } = await executePurge(window)
    if (failed.length === 0 && serverFailures.length === 0) {
      window.location.reload()
      return
    }
    const parts: string[] = []
    if (failed.length > 0) {
      parts.push(`This browser's copy of Technetium is purged, except: ${failed.join(', ')}. ` +
        "Clear this site's data from your browser's own settings to finish.")
    }
    for (const f of serverFailures) parts.push(f.text)
    setError(`You are signed out. ${parts.join(' ')}`)
    setStatus('error')
  }

  // The server has rejected our token and no refresh can save it: signed out
  // elsewhere, session killed server-side, or banned. Without this the SDK
  // simply keeps retrying -- measured 2026-09-07 at ~2800 requests an hour from
  // one tab, every one a 401. Operator ruling the same day: treat it exactly as
  // an explicit logout, cache drop included.
  useEffect(() => {
    if (!client) return
    const onLoggedOut = () => {
      // G-tc01: never a synchronous setState from inside an event that can fire
      // during render-adjacent SDK work.
      queueMicrotask(() => { void endSession('revoked') })
    }
    client.on(sdk.HttpApiEvent.SessionLoggedOut, onLoggedOut)
    return () => { client.off(sdk.HttpApiEvent.SessionLoggedOut, onLoggedOut) }
    // endSession is redefined every render and is not a dependency: the effect
    // must re-subscribe when the CLIENT changes, not when the closure does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client])

  // A token that died while the reader was away is renewed the moment they
  // are back, not when the sync loop next happens to be refused; renewal
  // re-exchanges the booru cookie too (booruSession.ts, renewOnReturn).
  useEffect(() => {
    if (!client) return
    return renewOnReturn(() => client.whoami())
  }, [client])


  // ---------------------------------------------------------------------------
  // Zero mode (zero.ts; TC_ZERO.md). Entering and leaving each end in a
  // reload; the copy into memory runs at boot (zeroBoot.ts), seeded from what
  // is on disk, so nothing starts over.
  const flushAndStop = async (c: MatrixClient | null) => {
    c?.stopClient()
    // The sync store keeps state in memory and saves it periodically; save it
    // now so the copy (in) or the write-back (out) has the latest.
    try { await (c?.store as { save?: (force?: boolean) => Promise<void> } | undefined)?.save?.(true) } catch (err) { reportIgnored('zero: flush the sync store', err) }
    lockRef.current?.release()
    lockRef.current = null
  }

  // Turning Zero on reloads into it (zeroBoot.ts says why): the sync store
  // is saved first so the copy made at boot has the latest.
  const enterZero = async (): Promise<void> => {
    if (zeroStore.get().phase !== 'off') return
    await flushAndStop(clientRef.current)
    reloadIntoZero()
  }

  const leaveZero = async (choice: ExitChoice): Promise<void> => {
    const z = zeroStore.get().session
    if (zeroStore.get().phase !== 'on' || !z) return
    zeroStore.set({ phase: 'leaving', progress: { step: 'Stopping', done: 0, total: 1 } })
    const c = clientRef.current
    await flushAndStop(c)
    zeroPageGuards(false)
    try {
      await z.leave(choice, (step, done, total) => zeroStore.set({ progress: { step, done, total } }))
    } catch (err) {
      console.error('[zero] leaving Zero failed while writing', err)
      delete document.documentElement.dataset.tcZero
      zeroStore.set({ phase: 'off', session: null, progress: null, error: `Leaving Zero could not finish writing to this device (${detail(err)}). Reload; if you are signed out, sign in again.` })
      return
    }
    delete document.documentElement.dataset.tcZero
    if (choice === 'end') {
      // DEVELOPMENTAL (ruling #831 item 2): sign out with the live tokens the
      // stopped client still holds; a sign-out clears the record on disk.
      await endSession('logout')
    }
    zeroStore.set({ progress: { step: 'Reloading', done: 1, total: 1 } })
    window.location.reload()
  }

  const value: ClientContextValue = {
    client,
    status,
    cryptoLoad,
    identityAction,
    identityFacts,
    keyBackup,
    freshSignIn,
    // Re-read the identity and the backup after the user acted on them (the
    // recovery card's Unlock), through the same path start-up uses.
    recheckIdentity: async () => {
      const c = clientRef.current
      if (!c) return
      await settleIdentity(c)
      setKeyBackup(await connectKeyBackup(c))
      // A backup connected just now is the moment the earlier sign-ins'
      // keys have somewhere to go.
      void runKeyRescue(c)
    },
    error,
    userId,
    login,
    prepareFramedLogin,
    finishFramedLogin,
    logout,
    purge,
    signOut,
    dismissSignOut: () => setSignOut(null),
    takeOverDevice: () => { void resumeSession(true) },
    serverWait,
    retryResume: () => { waiterRef.current?.tryNow() },
    enterZero,
    leaveZero,
  }

  return <ClientContext.Provider value={value}>{children}</ClientContext.Provider>
}
