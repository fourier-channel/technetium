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
// A stored session that could not be resumed is no longer ended at all
// (post 5054): it waits for the server (client/resumeWait.ts, checked in
// resumeWait.check.ts). So there is no resume_failed reason, and this check
// proves none came back.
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

check(
  'logout DROPS the sync cache',
  logout.deleteSyncStore === true,
)
// foreign_tokens is the one reason that keeps the cache: the same user, and
// another tab still signed in. It differs from logout in exactly the cache,
// server-side and local-key fields.
{
  const foreign = planSessionEnd('foreign_tokens')
  check(
    'foreign_tokens differs from logout in exactly the cache, server-side and local-key fields',
    foreign.deleteSyncStore === false && foreign.signOutServerSide === false && foreign.clearAccountLocalKeys === false
      && JSON.stringify({
        ...foreign,
        deleteSyncStore: logout.deleteSyncStore,
        signOutServerSide: logout.signOutServerSide,
        clearAccountLocalKeys: logout.clearAccountLocalKeys,
      }) === JSON.stringify(logout),
    { foreign, logout },
  )
}

// Guard the reason list itself: a reason added to the type but not to
// SESSION_END_REASONS would silently escape every loop above.
const covered = new Set<SessionEndReason>(SESSION_END_REASONS)
check(
  'every reason the planner handles is listed in SESSION_END_REASONS',
  covered.has('logout') && covered.has('revoked')
    && covered.has('foreign_tokens') && covered.has('purge') && covered.size === 4,
  [...covered],
)

// A resume that could not run does not end the session; a refused one does.
// The classifier is resumeWait.ts's (checked there); here the old ending is
// proven gone, from the module and from the resume path.
{
  const mod = await import('../src/client/sessionEnd.ts') as Record<string, unknown>
  check('sessionEnd no longer exports resumeFailureReason', !('resumeFailureReason' in mod))
  check('and resume_failed is not a reason', !(SESSION_END_REASONS as readonly string[]).includes('resume_failed'))
  const { readFileSync } = await import('node:fs')
  const ctx = readFileSync(new URL('../src/client/ClientContext.tsx', import.meta.url), 'utf8')
  const at = ctx.indexOf('async function resumeOnce(')
  const resume = at < 0 ? '' : ctx.slice(at, ctx.indexOf('\n  }\n', at))
  check('resumeOnce ends a refusal as revoked',
    /resumeFailureOutcome\(err\) === 'revoked'\) \{\s*void endSession\('revoked'\)/.test(resume))
  check('and nothing anywhere ends a session as resume_failed',
    !/resume_failed/.test(ctx))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nall ok')
