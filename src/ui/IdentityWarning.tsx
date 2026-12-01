import { useState } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { acceptanceFor, firstProblem, identityWarningCopy, type ContactProblem } from '../client/signedDevices'
import { reportIgnored } from '../client/report'

// The blocking warning that stands where the composer was, while someone in
// this conversation has an identity this person has not accepted (N10). One
// person at a time, the strongest case first (signedDevices.firstProblem).
// Accepting pins the new identity; the warning comes down when the SDK says
// so (UserTrustStatusChanged), not when the button is pressed, so a failed
// accept leaves it up and says why.
export function IdentityWarning({ client, problems }: { client: MatrixClient; problems: ContactProblem[] }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const p = firstProblem(problems)
  if (!p) return null
  const copy = identityWarningCopy(p, problems.length - 1)

  const accept = async () => {
    const crypto = client.getCrypto()
    if (!crypto) { setFailed('Encryption is not running on this device, so nothing could be accepted.'); return }
    setBusy(true)
    setFailed(null)
    try {
      if (acceptanceFor(p.problem) === 'withdraw') await crypto.withdrawVerificationRequirement(p.userId)
      else await crypto.pinCurrentUserIdentity(p.userId)
    } catch (err) {
      reportIgnored('identity: accept', err)
      setFailed('That did not go through, so nothing changed. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tc-composer tc-composer-readonly tc-identity-warning" role="alert">
      <p className="tc-identity-warning-text">{copy.text}</p>
      <button className="tc-pill" type="button" disabled={busy} onClick={() => void accept()}>
        {busy ? 'Accepting...' : copy.button}
      </button>
      {failed && <p className="tc-settings-note tc-tone-warn">{failed}</p>}
    </div>
  )
}
