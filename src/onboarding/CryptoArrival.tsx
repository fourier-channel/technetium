import { useState } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { recoveryOffer } from '../client/arrivalRecovery'
import type { ClientContextValue } from '../client/clientContextValue'
import type { RestoreOutcome } from '../client/recovery'
import { reportIgnored } from '../client/report'
import { KeysArrival } from './KeysArrival'
import { RecoveryArrival } from './RecoveryArrival'

// What CryptoArrivalHost draws, with the context and the recovery path passed
// in, so the check suite can mount it against a stubbed context without
// loading the SDK (CryptoArrivalHost is the one line that wires the real ones).
//
// Dismissal lives HERE, not in the state machine: 'failed' is a fact about
// crypto and stays one, but the user has read it and the client underneath
// works. Found the hard way -- the failed modal had no exit, and the operator
// was trapped behind a veil over a functioning client (2026-09-05).
//
// The recovery card follows the engine's arrival after a fresh sign-in, when
// the account's keys are in secret storage and this device has none. Unlock
// and Not now both close it for the page's life; nothing is remembered.

export type ArrivalContext = Pick<
  ClientContextValue,
  'cryptoLoad' | 'client' | 'userId' | 'identityAction' | 'freshSignIn' | 'recheckIdentity'
>

export interface CryptoArrivalProps {
  ctx: ArrivalContext
  restore: (client: MatrixClient, key: string) => Promise<RestoreOutcome>
}

export function CryptoArrival({ ctx, restore }: CryptoArrivalProps) {
  const { cryptoLoad, client, userId, identityAction, freshSignIn, recheckIdentity } = ctx
  const [dismissed, setDismissed] = useState(false)
  const [recoveryClosed, setRecoveryClosed] = useState(false)
  const offer = recoveryOffer({
    freshSignIn,
    cryptoPhase: cryptoLoad.phase,
    identityAction,
    closed: recoveryClosed,
    userId,
  })
  const closeRecovery = () => {
    setRecoveryClosed(true)
    // The re-read carries no key; a failure leaves the identity as it was
    // last read, which the shell already shows.
    recheckIdentity().catch((err: unknown) => reportIgnored('recovery card: re-read identity', err))
  }
  return (
    <>
      {!(dismissed && cryptoLoad.phase === 'failed') && (
        <KeysArrival state={cryptoLoad} onDismiss={() => setDismissed(true)} />
      )}
      {offer.show && client && (
        <RecoveryArrival
          username={offer.username}
          onUnlock={(key) => restore(client, key)}
          onClose={closeRecovery}
        />
      )}
    </>
  )
}
