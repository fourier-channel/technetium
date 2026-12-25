// Checks for the session-end policy.
//
// Two things are worth guarding here and neither is arithmetic. The first is
// the operator's 2026-09-07 ruling that a REVOKED session is treated exactly
// like an explicit logout, cache drop included -- asserted as an equality
// between the two plans, so adding a field to one without the other fails.
// The second is that no reason, ever, deletes the crypto store: that is the
// mistake with the worst blast radius available in this file, and it would be
// a one-word edit away.
//
// The third case, resume_failed, keeps the cache on purpose. It is checked as
// a DIFFERENCE from logout so that someone "simplifying" the function into a
// constant has to fail a test to do it.
import {
  planSessionEnd,
  SESSION_END_REASONS,
  type SessionEndReason,
} from '../src/client/sessionEnd.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const logout = planSessionEnd('logout')
const revoked = planSessionEnd('revoked')
const resumeFailed = planSessionEnd('resume_failed')

// The ruling, structurally.
check(
  'revoked is identical to logout (operator ruling 2026-09-07)',
  JSON.stringify(revoked) === JSON.stringify(logout),
  { revoked, logout },
)

// The bug that started this: a session that has ended must not keep syncing.
for (const reason of SESSION_END_REASONS) {
  check(
    `${reason} stops the client`,
    planSessionEnd(reason).stopClient === true,
  )
  check(
    `${reason} clears the stored session`,
    planSessionEnd(reason).clearStoredSession === true,
  )
  check(
    `${reason} never deletes the crypto store`,
    planSessionEnd(reason).deleteCryptoStore === false,
  )
}

// The deliberate exception, asserted as a difference so it cannot be
// flattened away.
check(
  'resume_failed KEEPS the sync cache',
  resumeFailed.deleteSyncStore === false,
)
check(
  'logout DROPS the sync cache',
  logout.deleteSyncStore === true,
)
// And in the server-side sign-out (client/signOut.ts, 2026-10-05): a failed
// resume's tokens are presumed dead and its user is likely coming straight
// back, so nothing is sent on its behalf. And in the account's local-storage
// keys (client/localKeys.ts): the same returning user keeps their background
// and room-list choices. Those three fields and no others.
check(
  'resume_failed differs from logout in exactly the cache, server-side and local-key fields',
  JSON.stringify({
    ...resumeFailed,
    deleteSyncStore: logout.deleteSyncStore,
    signOutServerSide: logout.signOutServerSide,
    clearAccountLocalKeys: logout.clearAccountLocalKeys,
  }) === JSON.stringify(logout),
  { resumeFailed, logout },
)

// Guard the reason list itself: a reason added to the type but not to
// SESSION_END_REASONS would silently escape every loop above.
const covered = new Set<SessionEndReason>(SESSION_END_REASONS)
check(
  'every reason the planner handles is listed in SESSION_END_REASONS',
  covered.has('logout') && covered.has('revoked') && covered.has('resume_failed')
    && covered.has('foreign_tokens') && covered.has('purge') && covered.size === 5,
  [...covered],
)

// A failed resume is told from a refused one. The refusal is the session
// ended elsewhere while no tab was open, and it must end like any revoke;
// only a resume that could not run keeps the cache. Loaded dynamically so a
// tree without the classifier fails here by name.
{
  type Classify = (err: unknown) => SessionEndReason
  let classify: Classify | null = null
  try {
    const mod = await import('../src/client/sessionEnd.ts') as { resumeFailureReason?: Classify }
    classify = typeof mod.resumeFailureReason === 'function' ? mod.resumeFailureReason : null
  } catch { classify = null }
  check('resumeFailureReason exists', classify !== null)
  const c = classify ?? (() => 'resume_failed' as SessionEndReason)
  // Shapes as matrix-js-sdk 41.6.0 throws them; the check may not load the SDK.
  const matrixError = (errcode: string, httpStatus: number) =>
    Object.assign(new Error(errcode), { name: 'M_ERROR', errcode, httpStatus, data: { errcode } })
  class TokenRefreshError extends Error { get name() { return 'TokenRefreshError' } }
  check('a refused refresh (M_UNKNOWN_TOKEN rethrown by the SDK) is a revoke',
    classify !== null && c(matrixError('M_UNKNOWN_TOKEN', 401)) === 'revoked')
  check('and a revoke found on resume drops the cache like a logout',
    classify !== null && planSessionEnd(c(matrixError('M_UNKNOWN_TOKEN', 401))).deleteSyncStore === true)
  check('a refresh that could not run (TokenRefreshError) is a failed resume',
    c(new TokenRefreshError('fetch failed')) === 'resume_failed')
  check('a network failure is a failed resume', c(new TypeError('NetworkError when attempting to fetch resource.')) === 'resume_failed')
  check('a timeout is a failed resume', c(Object.assign(new Error('timed out'), { name: 'AbortError' })) === 'resume_failed')
  check('another server error is a failed resume', c(matrixError('M_UNKNOWN', 500)) === 'resume_failed')
  check('a rate limit is a failed resume', c(matrixError('M_LIMIT_EXCEEDED', 429)) === 'resume_failed')
  check('a 401 without the errcode is not guessed into a revoke', c(Object.assign(new Error('401'), { httpStatus: 401 })) === 'resume_failed')
  check('null, undefined and strings are failed resumes',
    c(null) === 'resume_failed' && c(undefined) === 'resume_failed' && c('M_UNKNOWN_TOKEN') === 'resume_failed')
  check('a failed resume keeps the cache', planSessionEnd(c(new TypeError('x'))).deleteSyncStore === false)

  // The resume path uses it: the catch hands the error to the classifier, and
  // no longer ends every throw as a failed resume.
  const { readFileSync } = await import('node:fs')
  const ctx = readFileSync(new URL('../src/client/ClientContext.tsx', import.meta.url), 'utf8')
  const resume = ctx.slice(ctx.indexOf('async function resumeSession('), ctx.indexOf('async function resumeSession(') + 4000)
  const tail = resume.slice(0, resume.indexOf('\n  }\n'))
  check('resumeSession ends a throw through resumeFailureReason(err)',
    /void endSession\(resumeFailureReason\(err\)\)/.test(tail))
  check('and never ends it as a bare resume_failed',
    !/endSession\('resume_failed'\)/.test(tail))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nall ok')
