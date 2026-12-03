// Resetting another person's Matrix password, as a server administrator, on
// MAS's GraphQL API (Developer, 2026-12-03).
//
// What MAS 1.27.1 does, read from its source at that tag before this was
// written (crates/handlers/src/graphql):
//   - setPassword(userId, newPassword) from a token whose session carries
//     `urn:mas:admin` skips the current-password check and the
//     password-change-allowed check, adds the new password and answers
//     ALLOWED. Anyone else must name their own id and give the current one.
//   - It ADDS a password; it does not end any session. So ending them is a
//     separate, explicit choice: endCompatSession, endOauth2Session and
//     endBrowserSession each allow the owner or an admin.
//   - userByUsername answers nothing to a requester who is neither the owner
//     nor an admin, so the lookup itself needs the step-up.
//
// The token is the step-up's (adminStepUp.ts), held in memory for the one
// action and revoked by the caller when it is done.
import { gql, type GqlResult, type TokenSource } from './masSessions'

export function fixedToken(token: string): TokenSource {
  return { get: () => token, refresh: async () => {} }
}

// "@name:server", "name:server" or "name" -> "name". MAS keys accounts by the
// localpart; the server part is this server's and is checked by the caller.
export function usernameFrom(input: string): string {
  let s = input.trim()
  if (s.startsWith('@')) s = s.slice(1)
  const colon = s.indexOf(':')
  if (colon >= 0) s = s.slice(0, colon)
  return s
}

// Whether an input names an account on ANOTHER server, which cannot be reset
// here at all. Null when it names this one or none.
export function otherServer(input: string, ownServer: string): string | null {
  const s = input.trim().replace(/^@/, '')
  const colon = s.indexOf(':')
  if (colon < 0) return null
  const server = s.slice(colon + 1)
  return server && server !== ownServer ? server : null
}

// A password shown once and typed or pasted by a person: no characters that
// read alike (0/O, 1/l/I). 20 characters from 55 is about 115 bits.
export const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const PASSWORD_LENGTH = 20

export function generatePassword(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const a = PASSWORD_ALPHABET
  // Rejection sampling: a byte at or above the largest multiple of the
  // alphabet's size is drawn again, so every character is equally likely.
  const limit = 256 - (256 % a.length)
  let out = ''
  while (out.length < PASSWORD_LENGTH) {
    for (const b of random(PASSWORD_LENGTH * 2)) {
      if (b >= limit) continue
      out += a[b % a.length]
      if (out.length === PASSWORD_LENGTH) break
    }
  }
  return out
}

export type SetPasswordStatus =
  | 'ALLOWED'
  | 'NOT_FOUND'
  | 'NO_CURRENT_PASSWORD'
  | 'WRONG_PASSWORD'
  | 'INVALID_NEW_PASSWORD'
  | 'NOT_ALLOWED'
  | 'PASSWORD_CHANGES_DISABLED'
  | 'NO_SUCH_RECOVERY_TICKET'
  | 'RECOVERY_TICKET_ALREADY_USED'
  | 'EXPIRED_RECOVERY_TICKET'

// Every answer in plain words, each naming what to do next.
export function resetMessage(status: string, who: string): { ok: boolean; text: string } {
  switch (status) {
    case 'ALLOWED':
      return { ok: true, text: `Done. ${who} can sign in with the new password.` }
    case 'NOT_FOUND':
      return { ok: false, text: `The sign-in service has no account ${who}. Check the name: it is the part between @ and the colon.` }
    case 'INVALID_NEW_PASSWORD':
      return { ok: false, text: 'The sign-in service says that password is empty or too easy to guess. Choose a longer one, or generate one.' }
    case 'PASSWORD_CHANGES_DISABLED':
      return { ok: false, text: 'Passwords are turned off on the sign-in service, so none can be set from here. That is the sign-in service\'s setting; whoever runs it can turn them on.' }
    case 'NO_CURRENT_PASSWORD':
    case 'WRONG_PASSWORD':
    case 'NOT_ALLOWED':
      return { ok: false, text: 'The sign-in service treated this as an ordinary change, not an administrator\'s, so nothing was changed. Press the button again and sign in with your administrator account in the window that opens.' }
    default:
      return { ok: false, text: `The sign-in service answered ${status || 'nothing'}, which this panel does not expect, and nothing further was done. Look the account up on the sign-in service before trying again.` }
  }
}

export const NO_ANSWER_TEXT =
  'The sign-in service did not answer clearly, so the new password may or may not be set. Run the reset again: it sets the password either way.'

export type LookupResult = { id: string; username: string } | 'not-found' | 'failed'

const LOOKUP = 'query($username: String!) { userByUsername(username: $username) { id username } }'

export async function lookupUser(issuer: string, token: string, username: string): Promise<LookupResult> {
  const r = await gql<{ userByUsername: { id: string; username: string } | null }>(issuer, fixedToken(token), LOOKUP, { username })
  if (r === 'unauthorized' || r === 'failed') return 'failed'
  return r.data.userByUsername ?? 'not-found'
}

const SET = 'mutation($input: SetPasswordInput!) { setPassword(input: $input) { status } }'

export async function setPassword(issuer: string, token: string, userId: string, newPassword: string): Promise<string | 'failed'> {
  const r = await gql<{ setPassword: { status: string } }>(issuer, fixedToken(token), SET, { input: { userId, newPassword } })
  if (r === 'unauthorized' || r === 'failed') return 'failed'
  return r.data.setPassword.status
}

// -- signing them out everywhere --

export type SessionKind = 'compat' | 'oauth2' | 'browser'

const FIELD: Record<SessionKind, string> = {
  compat: 'compatSessions',
  oauth2: 'oauth2Sessions',
  browser: 'browserSessions',
}

const END: Record<SessionKind, { mutation: string; input: string }> = {
  compat: { mutation: 'endCompatSession', input: 'compatSessionId' },
  oauth2: { mutation: 'endOauth2Session', input: 'oauth2SessionId' },
  browser: { mutation: 'endBrowserSession', input: 'browserSessionId' },
}

export function listQuery(kind: SessionKind): string {
  return `query($id: ID!, $after: String) { user(id: $id) { ${FIELD[kind]}(state: ACTIVE, first: 100, after: $after) { ` +
    'edges { node { id } } pageInfo { hasNextPage endCursor } } } }'
}

export function endMutation(kind: SessionKind): string {
  const e = END[kind]
  return `mutation($id: ID!) { ${e.mutation}(input: { ${e.input}: $id }) { status } }`
}

interface Page { edges: { node: { id: string } }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }

async function activeSessions(issuer: string, token: string, userId: string, kind: SessionKind): Promise<string[] | null> {
  const out: string[] = []
  let after: string | null = null
  for (let guard = 0; guard < 50; guard++) {
    const r: GqlResult<{ user: Record<string, Page | undefined> | null }> =
      await gql(issuer, fixedToken(token), listQuery(kind), { id: userId, after })
    if (r === 'unauthorized' || r === 'failed' || !r.data.user) return null
    const page: Page | undefined = r.data.user[FIELD[kind]]
    if (!page) return null
    for (const e of page.edges) out.push(e.node.id)
    if (!page.pageInfo.hasNextPage || !page.pageInfo.endCursor) return out
    after = page.pageInfo.endCursor
  }
  return out
}

export interface SignOutEverywhere { ended: number; failed: number; unlisted: SessionKind[] }

// Every active session the person has, of all three kinds, ended one by one.
// `progress` is told n of N as it goes.
export async function endAllSessions(
  issuer: string,
  token: string,
  userId: string,
  progress: (done: number, total: number) => void,
): Promise<SignOutEverywhere> {
  const kinds: SessionKind[] = ['oauth2', 'compat', 'browser']
  const todo: { kind: SessionKind; id: string }[] = []
  const unlisted: SessionKind[] = []
  for (const kind of kinds) {
    const ids = await activeSessions(issuer, token, userId, kind)
    if (ids === null) unlisted.push(kind)
    else for (const id of ids) todo.push({ kind, id })
  }
  let ended = 0
  let failed = 0
  progress(0, todo.length)
  for (const { kind, id } of todo) {
    const r = await gql<Record<string, { status: string }>>(issuer, fixedToken(token), endMutation(kind), { id })
    // NOT_FOUND here is a session that ended on its own between the list and
    // now: it is gone either way.
    const status = r === 'unauthorized' || r === 'failed' ? null : r.data[END[kind].mutation]?.status
    if (status === 'ENDED' || status === 'NOT_FOUND') ended++
    else failed++
    progress(ended + failed, todo.length)
  }
  return { ended, failed, unlisted }
}

export function signOutMessage(r: SignOutEverywhere): { ok: boolean; text: string } {
  if (r.failed === 0 && r.unlisted.length === 0) {
    return { ok: true, text: r.ended === 0 ? 'They had no active sessions to end.' : `Signed them out of ${r.ended} session${r.ended === 1 ? '' : 's'}.` }
  }
  const parts: string[] = []
  if (r.ended > 0) parts.push(`${r.ended} ended`)
  if (r.failed > 0) parts.push(`${r.failed} would not end`)
  if (r.unlisted.length > 0) parts.push(`the ${r.unlisted.join(' and ')} sessions could not be listed`)
  return {
    ok: false,
    text: `Signing them out was not complete: ${parts.join(', ')}. Run the reset again with the box ticked and the same password typed in.`,
  }
}
