import { useEffect, useRef, useState } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import '../formant-dock.js'
import type { FourierDockElement } from '../formant-dock'
import { useClient } from '../client/clientContextValue'
import { useInterfacePrefs } from '../client/interfaceStore'
import { BlocklistPanel } from './BlocklistControl'
import { useBlocks, useHiddenInRoom } from './useBlocklist'
import type { AnchorRect } from './popupPlacement'
import { ZeroButton } from './ZeroButton'
import { isZeroOn, zeroAskLeave } from '../client/zeroState'
import { zeroEnabled } from '../client/zeroOptIn'

// Zero mode is HELD (client/zeroOptIn.ts): the 0 is drawn only where it is
// offered. Read once at load, before Zero could swap the storage globals.
const ZERO_OFFERED = zeroEnabled()

// ---------------------------------------------------------------------------
// Technetium's dock: <fourier-dock surface="tc">, formant's one container in
// one corner of every surface, its buttons and what they run decided by
// formant's registry (src/formant-dock.js; Developer 2026-12-13, boards
// #1382 and #1436). Tc renders it and LENDS it what only Tc can do:
//
//   tc.purge            sign out and delete what Tc stored in this browser
//                       EXCEPT the encryption keys (client/browserPurge.ts
//                       says why); the dock asks the operator's question first,
//                       in place, with Tc's own words (the registry's tc entry)
//   tc.guard            while Zero is on, any press asks how to leave Zero
//                       instead: Zero erases nothing and fetches nothing
//   tc.blocklist.open   the blocklist panel, at the dock (signed in only)
//   tc.blocklist.count  posts hidden in this room, the number on the button
//   dock.corner.load/save   where the person put it, in Interface Options'
//                       account data, so it follows them; signed out, the
//                       dock keeps it in this browser instead (formant says so)
//
// Hard refresh is formant's own generic run: the page and every same-origin
// file it loaded, past the cache, then a reload -- what Tc did before.
//
// MOUNTED ON EVERY SCREEN, signed in or out (PIP2 claims sweep, 2026-10-04):
// the shell, the landing and the error screen each render this component, one
// at a time, so the dock is always there and never twice.
// ---------------------------------------------------------------------------

export function SiteReset({ client = null, roomId = null }: { client?: MatrixClient | null; roomId?: string | null }) {
  const { purge } = useClient()
  const dock = useRef<FourierDockElement | null>(null)
  const blocks = useBlocks()
  const hidden = useHiddenInRoom(client, roomId)
  const { prefs, update } = useInterfacePrefs(client)
  const [at, setAt] = useState<AnchorRect | null>(null)

  // Lent anew whenever what it reads changes; the dock redraws its buttons.
  useEffect(() => {
    const d = dock.current
    if (!d) return
    d.provide({
      'tc.purge': () => purge(),
      'tc.guard': () => {
        if (!isZeroOn()) return false
        zeroAskLeave()
        return true
      },
      ...(client
        ? {
            'tc.blocklist.open': (anchor: unknown) => {
              const r = anchor as DOMRect | undefined
              const rect = r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : { left: 8, top: 8, right: 8, bottom: 8 }
              setAt((open) => (open ? null : rect))
            },
            'tc.blocklist.count': () => hidden,
            'dock.corner.load': () => prefs.dockCorner,
            'dock.corner.save': (c: unknown) => update((p) => ({ ...p, dockCorner: c as typeof p.dockCorner })),
          }
        : {}),
    })
  }, [client, hidden, prefs.dockCorner, purge, update])

  return (
    <>
      <fourier-dock ref={dock} surface="tc" />
      {ZERO_OFFERED && <ZeroButton />}
      {at && client && (
        <BlocklistPanel anchor={at} blocks={blocks} hidden={hidden} trigger={dock} onClose={() => setAt(null)} />
      )}
    </>
  )
}
