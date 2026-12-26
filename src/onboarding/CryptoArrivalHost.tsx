import { useState } from 'react'
import { recoveryOffer } from '../client/arrivalRecovery'
import { useClient } from '../client/clientContextValue'
import { restoreFromRecoveryKey } from '../client/recovery'
import { KeysArrival } from './KeysArrival'
import { RecoveryArrival } from './RecoveryArrival'

// Mounted once, beside <App/>, because the crypto load straddles App's render
// branches: it runs before `setClient`, so App is still showing the pre-client
// BootScreen while it happens, and it must remain visible when App swaps to the
// shell. Hosting it here means one mount point and no duplicate overlay.
//
// Renders nothing at all unless there is something to say (shouldShowCryptoBox,
// recoveryOffer).
//
// Dismissal lives HERE, not in the state machine: 'failed' is a fact about
// crypto and stays one, but the user has read it and the client underneath
// works. Found the hard way -- the failed modal had no exit, and the operator
// was trapped behind a veil over a functioning client (2026-09-05).
//
// The recovery card follows the engine's arrival after a fresh sign-in, when
// the account's keys are in secret storage and this device has none. Unlock
// and Not now both close it for the page's life; nothing is remembered.
export function CryptoArrivalHost() {
  const { cryptoLoad, client, userId, identityAction, freshSignIn, recheckIdentity } = useClient()
  const [dismissed, setDismissed] = useState(false)
  const [recoveryClosed, setRecoveryClosed] = useState(false)
  const offer = recoveryOffer({
    freshSignIn,
    cryptoPhase: cryptoLoad.phase,
    identityAction,
    closed: recoveryClosed,
    userId,
  })
  return (
    <>
      {!(dismissed && cryptoLoad.phase === 'failed') && (
        <KeysArrival state={cryptoLoad} onDismiss={() => setDismissed(true)} />
      )}
      {offer.show && client && (
        <RecoveryArrival
          username={offer.username}
          onUnlock={(key) => restoreFromRecoveryKey(client, key)}
          onClose={() => { setRecoveryClosed(true); void recheckIdentity() }}
        />
      )}
    </>
  )
}
