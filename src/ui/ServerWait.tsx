import { useClient } from '../client/clientContextValue'
import { serverWaitCopy } from '../client/resumeWait'
import { Pip2Link } from './Pip2Link'
import { useNowEverySecond } from './useNow'

// ---------------------------------------------------------------------------
// The screen a tab shows while a stored session waits for a server that did
// not answer its resume (client/resumeWait.ts; ruling, post 5054). The session
// is kept -- sign-in, device, sync cache -- and Technetium tries again by
// itself; this says so, says when, and offers the two things a person can
// do: try now, or log out.
//
// NO PURGE HERE: the session is being kept on purpose, and a purge from a
// screen whose whole point is "nothing was lost" would contradict it. Log out
// first, and the signed-out screen carries it.
// ---------------------------------------------------------------------------

export function ServerWait() {
  const { serverWait, retryResume, logout } = useClient()
  const now = useNowEverySecond()
  const copy = serverWaitCopy(serverWait?.unreachable ?? true, serverWait?.detail ?? '')
  const trying = serverWait?.trying ?? false
  const nextAt = serverWait?.nextAt ?? null
  const secs = nextAt === null ? null : Math.max(0, Math.ceil((nextAt - now) / 1000))
  const when = trying || secs === null
    ? 'Trying again now...'
    : secs <= 1 ? 'Trying again in a moment.' : `Trying again in ${secs} seconds.`
  return (
    <div className="tc-device-elsewhere" role="alertdialog" aria-labelledby="tc-server-wait-title">
      <div className="tc-device-elsewhere-box">
        <h1 id="tc-server-wait-title">{copy.title}</h1>
        <p>{copy.body}</p>
        <p aria-live="polite">{when}</p>
        <button type="button" className="tc-pill" disabled={trying} onClick={() => retryResume()}>
          Try again
        </button>
        {' '}
        <button type="button" className="tc-pill" onClick={() => logout()}>
          Log out
        </button>
        <p className="tc-device-elsewhere-pip"><Pip2Link /></p>
      </div>
    </div>
  )
}
