import type { PotFrame, Relay, ReqFrame } from './relayJob'

// The page's side of the extension's content script (extension/bridge.js):
// window.postMessage both ways, matched by id. The extension announces itself
// with id 0 on load; `detectExtension` also asks, for a page that was
// already open when it was installed.

const PAGE = 'waveboard-page'
const EXT = 'waveboard-ext'

let nextId = 1
const waiting = new Map<number, (reply: Record<string, unknown>) => void>()
let present = false

function onMessage(e: MessageEvent) {
  if (e.source !== window || e.origin !== window.location.origin) return
  const m = e.data as { source?: string, id?: number, reply?: Record<string, unknown> } | null
  if (!m || m.source !== EXT || typeof m.id !== 'number') return
  if (m.reply && m.reply.hello === 1) present = true
  const w = waiting.get(m.id)
  if (w) { waiting.delete(m.id); w(m.reply ?? {}) }
}

let listening = false
function listen() {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('message', onMessage)
}

function ask(op: string, payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
  listen()
  const id = nextId++
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { waiting.delete(id); reject(new Error('The Waveboard extension did not answer.')) }, timeoutMs)
    waiting.set(id, (r) => { clearTimeout(t); resolve(r) })
    window.postMessage({ source: PAGE, id, op, ...payload }, window.location.origin)
  })
}

/** Is the extension installed and answering in this tab? */
export async function detectExtension(timeoutMs = 800): Promise<boolean> {
  listen()
  if (present) return true
  try {
    const r = await ask('hello', {}, timeoutMs)
    return r.hello === 1
  } catch {
    return false
  }
}

export const extensionRelay: Relay = {
  req: (frame: ReqFrame) => ask('req', { frame }, 60_000),
  pot: (frame: PotFrame) => ask('pot', { frame }, 60_000),
  async range(url, start, end) {
    const r = await ask('range', { range: { url, start, end } }, 120_000)
    if (r.error) throw new Error(String(r.error))
    if (!(r.bytes instanceof ArrayBuffer)) throw new Error('The extension sent no bytes.')
    return new Uint8Array(r.bytes)
  },
}
