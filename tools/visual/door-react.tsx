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

// While door.mjs steps a paused motion frame by frame, the door's own timers
// must not end it: a timer that comes due while window.__hold is set waits
// until it is cleared. Harness only.
const realSetTimeout = window.setTimeout.bind(window)
;(window as unknown as { __hold: boolean }).__hold = false
window.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) =>
  realSetTimeout(function run() {
    if ((window as unknown as { __hold: boolean }).__hold) realSetTimeout(run, 20)
    else fn(...args)
  }, ms)) as unknown as typeof window.setTimeout

// The opt-in, so the door is on whatever the dev default says.
localStorage.setItem('net.41chan.door_opt_in', '1')

const q = new URLSearchParams(location.search)
const masOrigin = `http://localhost:${location.port}`
const stub = new URL(`${masOrigin}/tools/visual/door-mas.html`)
stub.searchParams.set('parent', location.origin)
for (const k of ['page', 'silent', 'return', 'step']) { const v = q.get(k); if (v) stub.searchParams.set(k, v) }

const log = { finished: null as CallbackResult | null, login: 0 }
;(window as unknown as { doorLog: typeof log }).doorLog = log
const bridge = { setStatus: (s: string) => { void s }, setCrypto: (p: string) => { void p } }
;(window as unknown as { setStatus: (s: string) => void }).setStatus = (s) => bridge.setStatus(s)
;(window as unknown as { setCrypto: (p: string) => void }).setCrypto = (p) => bridge.setCrypto(p)

export function Harness() {
  const [status, setStatus] = useState('awaiting_login')
  const [cryptoPhase, setCryptoPhase] = useState('idle')
  useEffect(() => { bridge.setStatus = setStatus; bridge.setCrypto = setCryptoPhase }, [])
  const value = {
    status,
    client: status === 'ready' ? ({} as never) : null,
    cryptoLoad: cryptoPhase === 'idle' ? CRYPTO_LOAD_IDLE : { ...CRYPTO_LOAD_IDLE, phase: cryptoPhase, received: Math.round(CRYPTO_LOAD_IDLE.total / 3) },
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
