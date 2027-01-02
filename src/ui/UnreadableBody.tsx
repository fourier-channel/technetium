import type { MatrixClient, MatrixEvent } from 'matrix-js-sdk'
import { explainUnreadable } from '../client/decryptionState'
import { useBackupKeyLookup } from '../client/useBackupKeyLookup'

// Not "Encrypted" -- WHY it is unreadable, and whether the user can do
// anything about it (D-tp16). An unreadable message and a lost message look
// identical from where the reader sits, so the difference between "verify
// this device" and "this can never be recovered" has to be on the row.
// Whether anything could have decrypted this: with the engine absent the row
// says so, not a failure that never happened (E10). And "Restoring" only
// while the backup lookup is really running (#4874).
export function UnreadableBody({ client, event }: { client: MatrixClient | null; event: MatrixEvent }) {
  const backup = useBackupKeyLookup(client, event)
  const why = explainUnreadable(event.decryptionFailureReason, !!client?.getCrypto(), backup)
  return (
    <span
      style={{
        fontStyle: 'italic',
        opacity: why.outlook === 'pending' ? 0.55 : 0.75,
        color:
          why.outlook === 'actionable'
            ? 'var(--cpd-color-text-critical-primary, #d6483b)'
            : undefined,
      }}
    >
      {why.outlook === 'pending' ? '🔓' : '🔒'} {why.text}{/* ascii-ok: display glyph or label */}
    </span>
  )
}
