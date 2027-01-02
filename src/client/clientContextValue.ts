import type { CallbackResult } from './framedSignIn'
import type { ExitChoice } from './zero'
import { createContext, useContext } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import type { CryptoIdentityFacts, IdentityAction } from './cryptoIdentity'
import type { KeyBackupFacts } from './keyBackup'
import type { CryptoLoadState } from './cryptoProgress'
import type { SignOutProgress } from './signOut'
import type { ServerWaitState } from './resumeWait'

// The client context, its value type, and the hook that reads it.
//
// Split out of ClientContext.tsx so that file exports ONLY its component:
// react-refresh cannot hot-reload a module that mixes components with other
// exports, so every edit to the provider was forcing a full page reload.
// Lifecycle of the client, so the UI can render the right thing per phase.
export type ClientStatus =
  | 'starting' // bootstrap in progress (deciding which path)
  | 'awaiting_login' // no session -- show the login UI
  | 'syncing' // client built, initial sync running
  | 'ready' // synced and usable
  | 'error'
  // Another tab of this browser is using this device (deviceLock.ts): this tab
  // started nothing ('device_busy'), or stopped when that tab took over
  // ('device_taken'). Either way the session is kept, and "Use it here" takes
  // the device back.
  | 'device_busy'
  | 'device_taken'
  // A stored session could not be resumed because the server did not answer
  // (resumeWait.ts): the session, device and sync cache are kept, nothing
  // syncs, and it tries again by itself.
  | 'unreachable'

export interface ClientContextValue {
  client: MatrixClient | null
  status: ClientStatus
  error: string | null
  userId: string | null
  // How the crypto engine's arrival is going, so the shell can show it (D-e6).
  // Stays 'idle' for everyone while the flag is off.
  cryptoLoad: CryptoLoadState
  // What this account's encryption identity needs, if anything. Null until
  // crypto is up, or when we could not read it -- which is NOT the same as
  // "nothing needed", and callers must not collapse the two.
  identityAction: IdentityAction | null
  // The facts behind that decision, for surfaces that need more than the verb
  // (whether history is readable, whether a backup exists).
  identityFacts: CryptoIdentityFacts | null
  // Whether this account's conversations would survive losing this device
  // (E8). Null means we could not find out -- which callers must NOT render as
  // "no backup", since that tells a protected user they are at risk.
  keyBackup: KeyBackupFacts | null
  // True once this page completed a sign-in; false after a resume or reload.
  // Held in memory only, so the after-sign-in recovery card never returns on
  // a reload (arrivalRecovery.ts).
  freshSignIn: boolean
  // Re-read the identity and backup facts after the user changed them.
  recheckIdentity: () => Promise<void>
  // 'create' opens MAS on its register page (OIDC prompt=create) rather than
  // its login page; MAS links between the two either way.
  login: (intent?: 'create') => Promise<void>
  /** The sign-in panel's URL and the MAS origin it frames (TC_LANDING.md). */
  prepareFramedLogin: (intent?: 'create') => Promise<{ url: string; masOrigin: string | null }>
  /** The panel's frame returned through the callback. */
  finishFramedLogin: (cb: CallbackResult) => void
  logout: () => void
  // Log out, then delete everything else this client stored in the browser
  // except the encryption keys (client/browserPurge.ts), then reload. If any
  // of it could not be deleted, the error screen says what and how to finish.
  purge: () => Promise<void>
  // The server-side half of the last sign-out (client/signOut.ts): booru,
  // picture gate, token revocation. Running, then what did not happen, for the
  // signed-out screen to say. Null when there is nothing to say.
  signOut: SignOutProgress | null
  dismissSignOut: () => void
  // "Use it here": take this device from the tab that has it.
  takeOverDevice: () => void
  // While 'unreachable': how the waiting goes, and Try again now. Null and a
  // no-op otherwise.
  serverWait: ServerWaitState | null
  retryResume: () => void
  // Zero mode (zero.ts): copy into memory and rebuild the client on it; and
  // leave it, writing per the choice, then reload onto disk.
  enterZero: () => Promise<void>
  leaveZero: (choice: ExitChoice) => Promise<void>
}

export const ClientContext = createContext<ClientContextValue | null>(null)

// Hook every component uses to reach the live client + lifecycle state.
export function useClient(): ClientContextValue {
  const ctx = useContext(ClientContext)
  if (!ctx) throw new Error('useClient must be used within <ClientProvider>')
  return ctx
}
