// See longlist-react.html. Harness only -- never shipped.
import '../../src/index.css'
import '../../src/formant-tokens.css'
import '../../src/formant-bridge.css'
import '@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css'
import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ClientContext } from '../../src/client/clientContextValue'
import { RoomListSettingsContext } from '../../src/ui/roomListSettings'
import { NavSharedContext } from '../../src/ui/navShared'
import { SpaceCtx } from '../../src/ui/spaceContext'
import { Sidebar } from '../../src/ui/Sidebar'

const room = (roomId: string, name: string) => ({
  roomId, name, getMxcAvatarUrl: () => null, getAvatarFallbackMember: () => null,
  getMyMembership: () => 'join', getLastActiveTimestamp: () => 0, canInvite: () => false,
  currentState: { getStateEvents: () => null },
})
type N = { roomId: string; name: string; isSpace: boolean; membership: string; joinRule: null; children: N[]; room: unknown }
const leaf = (id: string, name: string): N => ({ roomId: id, name, isSpace: false, membership: 'join', joinRule: null, children: [], room: room(id, name) })
const space = (id: string, name: string, children: N[]): N => ({ roomId: id, name, isSpace: true, membership: 'join', joinRule: null, children, room: room(id, name) })
const treeOf = (n: number) => ({
  spaces: [space('!41', '41chan', Array.from({ length: n }, (_, i) => leaf(`!r${i}`, `room ${i}`)))],
  orphanRooms: [],
})
const rooms = new Map<string, unknown>()
const walk = (n: N) => { rooms.set(n.roomId, n.room); n.children.forEach(walk) }
treeOf(300).spaces.forEach(walk)
const client = { getUserId: () => '@me:x', getRoom: (id: string) => rooms.get(id) ?? null, getRooms: () => [...rooms.values()], on: () => {}, removeListener: () => {} } as never
const known: Record<string, unknown> = {
  animationsEnabled: false, favorites: [], icons: {}, renames: {}, roomOrder: {}, mutes: {},
  soundEnabled: false, soundVolume: 0, panelWidth: null, panelLocked: false, dmFilter: 'all',
}
const settings = new Proxy(known, { get: (t, k: string) => (k in t ? t[k] : () => undefined) }) as never
const noop = () => {}
const spaceApi = new Proxy({
  space: { leaves: { sidebar: { x0: 0, x1: 0.25, y0: 0, y1: 1, open: true, locked: false } } },
  editMode: false,
}, { get: (t: Record<string, unknown>, k: string) => (k in t ? t[k] : noop) }) as never

// The list arrives the way it does in the app: a short first answer, then the
// full room list once it has loaded.
export function Harness() {
  const [n, setN] = useState(5)
  useEffect(() => { const t = setTimeout(() => setN(300), 300); return () => clearTimeout(t) }, [])
  const nav = useMemo(() => ({ nav: { tree: treeOf(n) as never, loading: false, stale: false }, notifs: new Map() }), [n])
  return (
    <ClientContext.Provider value={{ client, status: 'ready', error: null, userId: '@me:x' } as never}>
      <RoomListSettingsContext.Provider value={settings}>
        <NavSharedContext.Provider value={nav as never}>
          <SpaceCtx.Provider value={spaceApi}>
            <div className="tc-screen" style={{ display: 'flex', flexDirection: 'column', fontFamily: 'sans-serif' }}>
              <div style={{ display: 'flex', flex: 1, minHeight: 0, position: 'relative' }}>
                <Sidebar header={<span>me</span>} />
                <main style={{ flex: 1, minWidth: 0 }} />
              </div>
            </div>
          </SpaceCtx.Provider>
        </NavSharedContext.Provider>
      </RoomListSettingsContext.Provider>
    </ClientContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<Harness />)

// What the coordinator asked to see: after the list loads, the WINDOW has not
// moved and the document is exactly one viewport tall.
setTimeout(() => {
  window.scrollTo(0, 1e6) // a window that CAN scroll, will
  const se = document.scrollingElement!
  const aside = document.querySelector('aside.tc-scroll') as HTMLElement
  const r = {
    rows: document.querySelectorAll('[title^="room "]').length,
    scrollY: Math.round(window.scrollY),
    scrollHeight: se.scrollHeight,
    innerHeight: window.innerHeight,
    asideScrolls: aside.scrollHeight > aside.clientHeight,
  }
  document.getElementById('result')!.textContent = JSON.stringify(r)
}, 1500)
