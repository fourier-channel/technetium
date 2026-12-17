// See door-react.html. Harness only -- never shipped.
import '../../src/index.css'
import '../../src/formant-tokens.css'
import '../../src/formant-bridge.css'
import '@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ClientContext } from '../../src/client/clientContextValue'
import { CRYPTO_LOAD_IDLE } from '../../src/client/cryptoProgress'
import type { CallbackResult } from '../../src/client/framedSignIn'
import { DoorBackdrop, DoorHost } from '../../src/onboarding/Door'
import { showDoorPreview } from '../../src/ui/doorPreview'
;(window as unknown as { showDoorPreview: () => void }).showDoorPreview = showDoorPreview

// The opt-in, so the door is on whatever the dev default says.
localStorage.setItem('net.41chan.door_opt_in', '1')

const q = new URLSearchParams(location.search)
const masOrigin = `http://localhost:${location.port}`
const stub = new URL(`${masOrigin}/tools/visual/door-mas.html`)
stub.searchParams.set('parent', location.origin)
for (const k of ['page', 'silent', 'return']) { const v = q.get(k); if (v) stub.searchParams.set(k, v) }

const log = { finished: null as CallbackResult | null, login: 0 }
;(window as unknown as { doorLog: typeof log }).doorLog = log
const bridge = { setStatus: (s: string) => { void s } }
;(window as unknown as { setStatus: (s: string) => void }).setStatus = (s) => bridge.setStatus(s)

export function Harness() {
  const [status, setStatus] = useState('awaiting_login')
  useEffect(() => { bridge.setStatus = setStatus }, [])
  const value = {
    status,
    client: status === 'ready' ? ({} as never) : null,
    cryptoLoad: CRYPTO_LOAD_IDLE,
    prepareFramedLogin: async () => ({ url: stub.href, masOrigin }),
    finishFramedLogin: (cb: CallbackResult) => { log.finished = cb },
    login: async () => { log.login++ },
  } as never
  return (
    <ClientContext.Provider value={value}>
      {status === 'awaiting_login' ? <DoorBackdrop /> : <div style={{ position: 'fixed', inset: 0, background: '#203040' }} />}
      <DoorHost />
    </ClientContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<Harness />)
document.getElementById('result')!.textContent = 'mounted'
