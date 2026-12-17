// Server settings -> Reset a password (Developer, 2026-12-03): the admin
// step-up (src/client/adminStepUp.ts) and the MAS GraphQL calls it makes
// (src/client/masAdmin.ts). Proves the pure parts over their input space, that
// the normal sign-in never asks for the admin scope (serverAdmin.ts says why),
// and that the panel ends the step-up on every path.
import { readFileSync } from 'node:fs'
import {
  MAS_ADMIN_SCOPE,
  STEP_UP_STATE_PREFIX,
  base64url,
  hasAdminScope,
  readStepUpCallback,
  stepUpMessage,
  stepUpScope,
  stepUpUrl,
  type StepUpFailure,
} from '../src/client/adminStepUp.ts'
import {
  PASSWORD_ALPHABET,
  PASSWORD_LENGTH,
  endMutation,
  generatePassword,
  listQuery,
  otherServer,
  resetMessage,
  signOutMessage,
  usernameFrom,
  type SessionKind,
  type SetPasswordStatus,
} from '../src/client/masAdmin.ts'
import { MAS_GRAPHQL_SCOPE, loginScope } from '../src/client/oidcAuthorize.ts'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const src = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')

console.log('\n-- the step-up asks for admin; the login never does --')
{
  const s = stepUpScope().split(' ')
  check('step-up scope carries admin, graphql and openid',
    s.includes(MAS_ADMIN_SCOPE) && s.includes(MAS_GRAPHQL_SCOPE) && s.includes('openid'))
  check('step-up scope asks for no device (it is not a Matrix session)', !s.some((x) => x.includes(':device:')))
  check('the login scope does not carry the admin scope', !loginScope().split(' ').includes(MAS_ADMIN_SCOPE))
  check('the admin scope is urn:mas:admin', MAS_ADMIN_SCOPE === 'urn:mas:admin')
  check('hasAdminScope: both admin and graphql', hasAdminScope(`openid ${MAS_GRAPHQL_SCOPE} ${MAS_ADMIN_SCOPE}`))
  check('hasAdminScope: admin alone is not enough', !hasAdminScope(`openid ${MAS_ADMIN_SCOPE}`))
  check('hasAdminScope: graphql alone is not enough', !hasAdminScope(`openid ${MAS_GRAPHQL_SCOPE}`))
  check('hasAdminScope: empty, null, undefined', !hasAdminScope('') && !hasAdminScope(null) && !hasAdminScope(undefined))
  check('hasAdminScope: a prefix is not the scope', !hasAdminScope(`${MAS_GRAPHQL_SCOPE} urn:mas:admins`))
}

console.log('\n-- the authorization URL --')
{
  const u = new URL(stepUpUrl({
    authorizationEndpoint: 'https://auth.example/authorize?x=1',
    clientId: 'CLIENT',
    redirectUri: 'https://tc.example/',
    state: STEP_UP_STATE_PREFIX + 'abc',
    challenge: 'CHAL',
  }))
  const p = u.searchParams
  check('keeps the endpoint and its own query', u.origin + u.pathname === 'https://auth.example/authorize' && p.get('x') === '1')
  check('code flow, answered in the query', p.get('response_type') === 'code' && p.get('response_mode') === 'query')
  check('client, redirect and state as given',
    p.get('client_id') === 'CLIENT' && p.get('redirect_uri') === 'https://tc.example/' && p.get('state') === STEP_UP_STATE_PREFIX + 'abc')
  check('PKCE S256 with the challenge', p.get('code_challenge') === 'CHAL' && p.get('code_challenge_method') === 'S256')
  check('scope is the step-up scope', p.get('scope') === stepUpScope())
  check('no prompt=none (an admin must see the sign-in)', !p.has('prompt'))
}

console.log('\n-- the pop-up\'s landing --')
{
  const st = STEP_UP_STATE_PREFIX + 'xyz'
  const a = readStepUpCallback(`?state=${encodeURIComponent(st)}&code=C1`)
  check('a step-up code is read', a?.kind === 'code' && a.state === st && a.code === 'C1')
  const b = readStepUpCallback(`?state=${encodeURIComponent(st)}&error=access_denied`)
  check('a step-up error is read', b?.kind === 'error' && b.error === 'access_denied')
  const c = readStepUpCallback(`?state=${encodeURIComponent(st)}`)
  check('a step-up with neither is an error, not a code', c?.kind === 'error')
  check('the login\'s own callback is not a step-up', readStepUpCallback('?state=mx_oidc_abc&code=C1') === null)
  check('an ordinary load is not a step-up', readStepUpCallback('') === null && readStepUpCallback('?room=x') === null)
  check('the prefix must lead the state', readStepUpCallback(`?state=x${STEP_UP_STATE_PREFIX}&code=C`) === null)
  const login = src('client/ClientContext.tsx')
  check('the login\'s state never starts with the step-up prefix', !login.includes(STEP_UP_STATE_PREFIX))
}

console.log('\n-- main.tsx starts no app in the pop-up --')
{
  const main = src('main.tsx')
  check('main.tsx asks handleStepUpCallback before rendering',
    // First in the condition; the sign-in panel's framed callback follows it
    // (client/framedSignIn.ts, checks/door.check.ts).
    /if \(!handleStepUpCallback\(\)( && !handFramedCallback\(\))?\)/.test(main) && main.indexOf('handleStepUpCallback()') < main.indexOf('.render('))
  const su = src('client/adminStepUp.ts')
  check('the callback strips the code from the address bar', /history\.replaceState\(/.test(su))
  check('the step-up writes nothing to storage', !/localStorage|sessionStorage|indexedDB/.test(su.replace(/\/\/.*$/gm, '')))
  check('the code exchange sends no cookies', /credentials: 'omit'/.test(su))
  check('a token without admin is revoked, not kept', /if \(!hasAdminScope\([\s\S]{0,200}revokeStepUp\(/.test(su))
}

console.log('\n-- base64url --')
{
  check('empty', base64url(new Uint8Array([])) === '')
  check('no padding, url alphabet', base64url(new Uint8Array([0xfb, 0xff, 0xbf])) === '-_-_')
  check('one byte', base64url(new Uint8Array([0])) === 'AA')
}

console.log('\n-- a generated password --')
{
  check('alphabet has no lookalikes', !/[01lIoO]/.test(PASSWORD_ALPHABET))
  check('alphabet has no repeats', new Set(PASSWORD_ALPHABET).size === PASSWORD_ALPHABET.length)
  const real = generatePassword()
  check('length is PASSWORD_LENGTH', real.length === PASSWORD_LENGTH, real.length)
  check('every character from the alphabet', [...real].every((ch) => PASSWORD_ALPHABET.includes(ch)))
  check('two draws differ', generatePassword() !== generatePassword())
  // Every byte value fed in turn: each one below the largest multiple of the
  // alphabet's size maps to a character, and each character is reached by the
  // same number of bytes, so none is favoured.
  const n = PASSWORD_ALPHABET.length
  const limit = 256 - (256 % n)
  const counts = new Map<string, number>()
  for (let b = 0; b < limit; b++) {
    const ch = generatePassword((k) => new Uint8Array(k).fill(b))[0]
    counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  const vals = [...counts.values()]
  check('every character reachable', counts.size === n, counts.size)
  check('no character favoured (rejection sampling)', vals.every((v) => v === limit / n), [Math.min(...vals), Math.max(...vals)])
  const high = () => new Uint8Array(PASSWORD_LENGTH * 2).fill(limit)
  let calls = 0
  const thenLow = (k: number) => (calls++ === 0 ? high() : new Uint8Array(k).fill(1))
  const p = generatePassword(thenLow)
  check('bytes at the limit are drawn again, not used', calls >= 2 && p === PASSWORD_ALPHABET[1].repeat(PASSWORD_LENGTH))
}

console.log('\n-- whose account --')
{
  check('@name:server -> name', usernameFrom('@tcprobe:41chan.net') === 'tcprobe')
  check('name:server -> name', usernameFrom('tcprobe:41chan.net') === 'tcprobe')
  check('name -> name', usernameFrom(' tcprobe ') === 'tcprobe')
  check('another server is named', otherServer('@a:matrix.org', '41chan.net') === 'matrix.org')
  check('this server is not another', otherServer('@a:41chan.net', '41chan.net') === null)
  check('no server part is not another', otherServer('a', '41chan.net') === null)
  const ui = src('ui/PasswordReset.tsx')
  check('the panel refuses another server before asking MAS', /otherServer\(/.test(ui))
}

console.log('\n-- every answer in words that name a fix --')
{
  const ALL: SetPasswordStatus[] = [
    'ALLOWED', 'NOT_FOUND', 'NO_CURRENT_PASSWORD', 'WRONG_PASSWORD', 'INVALID_NEW_PASSWORD', 'NOT_ALLOWED',
    'PASSWORD_CHANGES_DISABLED', 'NO_SUCH_RECOVERY_TICKET', 'RECOVERY_TICKET_ALREADY_USED', 'EXPIRED_RECOVERY_TICKET',
  ]
  for (const s of ALL) {
    const m = resetMessage(s, '@x:41chan.net')
    check(`${s}: ok only for ALLOWED, words present`, m.ok === (s === 'ALLOWED') && m.text.length > 20, m)
  }
  check('an unexpected answer is not ok', !resetMessage('SOMETHING_NEW', 'x').ok && resetMessage('', 'x').text.includes('nothing'))
  const FAILS: StepUpFailure[] = ['blocked', 'closed', 'timeout', 'denied', 'no-admin', 'exchange', 'metadata']
  for (const f of FAILS) check(`step-up ${f}: words present`, stepUpMessage(f).length > 30)
  check('closed names the admin-not-allowed case', /not marked as an administrator/.test(stepUpMessage('closed')))
}

console.log('\n-- signing them out everywhere --')
{
  const KINDS: SessionKind[] = ['compat', 'oauth2', 'browser']
  const field: Record<SessionKind, string> = { compat: 'compatSessions', oauth2: 'oauth2Sessions', browser: 'browserSessions' }
  const mut: Record<SessionKind, [string, string]> = {
    compat: ['endCompatSession', 'compatSessionId'],
    oauth2: ['endOauth2Session', 'oauth2SessionId'],
    browser: ['endBrowserSession', 'browserSessionId'],
  }
  for (const k of KINDS) {
    const q = listQuery(k)
    check(`${k}: lists ${field[k]}, active only, paged`,
      q.includes(`${field[k]}(state: ACTIVE, first: 100, after: $after)`) && q.includes('hasNextPage endCursor'))
    const m = endMutation(k)
    check(`${k}: ends with ${mut[k][0]}(${mut[k][1]})`, m.includes(`${mut[k][0]}(input: { ${mut[k][1]}: $id })`) && m.includes('status'))
  }
  check('nothing to end is ok', signOutMessage({ ended: 0, failed: 0, unlisted: [] }).ok)
  check('all ended is ok and counted', signOutMessage({ ended: 3, failed: 0, unlisted: [] }).text.includes('3 sessions'))
  check('one ended is singular', signOutMessage({ ended: 1, failed: 0, unlisted: [] }).text.includes('1 session.'))
  const part = signOutMessage({ ended: 2, failed: 1, unlisted: ['browser'] })
  check('a failure is not ok and says what was left', !part.ok && part.text.includes('1 would not end') && part.text.includes('browser'))
  check('unlisted alone is not ok', !signOutMessage({ ended: 0, failed: 0, unlisted: ['compat'] }).ok)
}

console.log('\n-- the panel --')
{
  const ui = src('ui/PasswordReset.tsx')
  check('signing out is unticked by default', /const \[signOut, setSignOut\] = useState\(false\)/.test(ui))
  check('the box reads in plain words', ui.includes('Also sign this person out of every device'))
  check('the step-up is revoked in a finally', /finally \{[\s\S]{0,200}revokeStepUp\(/.test(ui))
  check('the panel keeps nothing in storage', !/localStorage|sessionStorage|setAccountData/.test(ui))
  check('generated is the default', /useState<'generate' \| 'type'>\('generate'\)/.test(ui))
  const perms = src('ui/ServerPermissions.tsx')
  check('Server settings offers it as its own view', /PasswordReset/.test(perms) && /'reset'/.test(perms))
}

console.log(failures === 0 ? '\nmasAdmin: all ok' : `\nmasAdmin: ${failures} FAILED`)
if (failures) process.exit(1)
