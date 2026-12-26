import { useClient } from '../client/clientContextValue'
import { restoreFromRecoveryKey } from '../client/recovery'
import { CryptoArrival } from './CryptoArrival'

// Mounted once, beside <App/>, because the crypto load straddles App's render
// branches: it runs before `setClient`, so App is still showing the pre-client
// BootScreen while it happens, and it must remain visible when App swaps to the
// shell. Hosting it here means one mount point and no duplicate overlay.
//
// Renders nothing at all unless there is something to say (shouldShowCryptoBox,
// recoveryOffer). Everything it decides is in CryptoArrival; this only hands it
// the live context and the real recovery path.
export function CryptoArrivalHost() {
  return <CryptoArrival ctx={useClient()} restore={restoreFromRecoveryKey} />
}
