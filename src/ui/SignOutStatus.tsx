import { useClient } from '../client/clientContextValue'
import { SIGN_OUT_RUNNING, SIGN_OUT_TEXTS } from '../client/signOut'

// ---------------------------------------------------------------------------
// The server-side half of a sign-out, said on the signed-out screen: that it
// is running, then that it finished -- or what did not happen and how to
// finish it by hand (client/signOut.ts).
//
// Where it stands is door.css's (board posts 3794 and 3815): out of flow
// beside the column, or over the top of it where Fourier's area holds no
// control, and in flow at the top of the column on a window too short for
// either. Its box is as tall as the longest thing it can say from its first
// frame -- every text stacked in one cell, the one being said shown, Dismiss
// held in its place while it runs -- so running turning to done moves nothing
// in any of the three (memory no-forced-reflow-law). Only a failure list,
// which it cannot know ahead, may make it taller. It stays until dismissed or
// until the next sign-in: a failure that faded on a timer would be a failure
// nobody read; a Dismiss that moves the column is the person's own ask.
// ---------------------------------------------------------------------------

export function SignOutStatus() {
  const { signOut, dismissSignOut } = useClient()
  if (!signOut) return null
  const failures = signOut.phase === 'done' ? signOut.failures : []
  const tone = signOut.phase === 'running' ? 'active' : failures.length > 0 ? 'warn' : 'ok'
  return (
    <div className="tc-signout-status" role="status" aria-live="polite" data-tone={tone}>
      {failures.length === 0 ? (
        <div className="tc-signout-say">
          <p>{signOut.phase === 'running' ? SIGN_OUT_RUNNING : signOut.done}</p>
          {SIGN_OUT_TEXTS.map((t) => (
            <p key={t} className="tc-signout-sizer" aria-hidden="true">{t}</p>
          ))}
        </div>
      ) : (
        <>
          <p>You are signed out of Technetium. Not everything else confirmed it:</p>
          <ul>
            {failures.map((f) => (
              <li key={f.step}>
                {f.text}
                {f.href && (
                  <>
                    {' '}
                    <a href={f.href} target="_blank" rel="noopener noreferrer">Open it</a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        className="tc-pill"
        onClick={dismissSignOut}
        disabled={signOut.phase !== 'done'}
        data-held={signOut.phase !== 'done' || undefined}
      >
        Dismiss
      </button>
    </div>
  )
}
