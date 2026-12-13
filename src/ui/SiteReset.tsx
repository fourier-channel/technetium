import { useContext, useEffect, useRef, useState } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import '../formant-dock.js'
import type { FourierDockElement } from '../formant-dock'
import { useClient } from '../client/clientContextValue'
import { useInterfacePrefs } from '../client/interfaceStore'
import { BlocklistPanel } from './BlocklistControl'
import { useBlocks, useHiddenInRoom } from './useBlocklist'
import type { AnchorRect } from './popupPlacement'
import { dockReserve } from './dockReserve'
import { ZeroControl, type ZeroApi } from './ZeroButton'
import { isZeroOn, useZero, zeroAskLeave } from '../client/zeroState'
import { RoomListSettingsContext } from './roomListSettings'
import { playChime, primeChime } from '../client/notificationChime'
import { zeroEnabled } from '../client/zeroOptIn'

// Zero mode is HELD (client/zeroOptIn.ts): the dock's 0 is lent only where
// it is offered. Read once at load, before Zero could swap the storage globals.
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
//   dock.labels.load/save   the labels checkbox, the same way (board #1647)
//   dock.anchor         the dock's home under Manage session and Options
//                       ([data-dock-home], App.tsx): the default position
//   dock.sound.*, dock.animations.*   the room list's sound and animations,
//                       which follow the account (RoomListSettingsProvider);
//                       turning sound on plays the chime once, in the press
//   tc.zero.toggle / tc.zero.on   Zero's 0, where Zero is offered
//
// Hard refresh is formant's own generic run: the page and every same-origin
// file it loaded, past the cache, then a reload -- what Tc did before.
//
// MOUNTED ON EVERY SCREEN, signed in or out (PIP2 claims sweep, 2026-10-04):
// the shell, the landing and the error screen each render this component, one
// at a time, so the dock is always there and never twice. In the shell it
// sits outside every panel, so a phone showing one panel still has it.
// ---------------------------------------------------------------------------

export function SiteReset({ client = null, roomId = null }: { client?: MatrixClient | null; roomId?: string | null }) {
  const { purge } = useClient()
  const dock = useRef<FourierDockElement | null>(null)
  const blocks = useBlocks()
  const hidden = useHiddenInRoom(client, roomId)
  const { prefs, update } = useInterfacePrefs(client)
  const [at, setAt] = useState<AnchorRect | null>(null)
  // Absent on the landing and the error screen: the dock keeps these in this
  // browser there.
  const rl = useContext(RoomListSettingsContext)
  const zero = useZero()
  const zeroApi = useRef<ZeroApi | null>(null)
  const zeroLent = ZERO_OFFERED && (!!client || zero.phase !== 'off')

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
            'dock.corner.save': (c: unknown) => update((p) => ({ ...p, dockCorner: (c ?? null) as typeof p.dockCorner })),
            'dock.labels.load': () => prefs.dockLabels,
            'dock.labels.save': (on: unknown) => update((p) => ({ ...p, dockLabels: on === true })),
          }
        : {}),
      ...(client && rl
        ? {
            'dock.sound.load': () => ({ on: rl.soundEnabled, volume: rl.soundVolume }),
            'dock.sound.save': (v: unknown) => {
              const next = v as { on: boolean; volume: number }
              // This press is the gesture a browser wants before a tab may
              // sound; turning sound on previews the chime at its volume.
              if (next.on && !rl.soundEnabled) void primeChime().then((ok) => { if (ok) void playChime('unread', next.volume) })
              rl.setSound(next.on, next.volume)
            },
            'dock.animations.load': () => rl.animationsEnabled,
            'dock.animations.save': (on: unknown) => rl.setAnimationsEnabled(on === true),
          }
        : {}),
      'dock.anchor': () => document.querySelector<HTMLElement>('[data-dock-home]'),
      ...(zeroLent
        ? {
            'tc.zero.toggle': (anchor: unknown) => {
              const r = anchor as DOMRect | undefined
              zeroApi.current?.press(r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null)
            },
            'tc.zero.on': () => zero.phase === 'on' || zero.phase === 'leaving',
          }
        : {}),
    })
  }, [client, hidden, prefs.dockCorner, prefs.dockLabels, purge, update, rl, zero.phase, zeroLent])

  // Room for the dock: every column of the shell it spans gives up a strip at
  // its edge (ui/dockReserve.ts decides; board #1503). Measured here, where
  // the dock is, and re-measured whenever the dock moves or resizes, the
  // window does, or a column changes; writes only what changed. DOM, not
  // React state: the columns' own renders never see it (G-tc01).
  useEffect(() => {
    const d = dock.current
    const row = document.querySelector<HTMLElement>('[data-dock-row]')
    if (!d || !row) return
    const columns = () => [...row.children].filter((c): c is HTMLElement =>
      c instanceof HTMLElement && !/^(absolute|fixed)$/.test(getComputedStyle(c).position))
    let frame = 0
    const apply = () => {
      frame = 0
      const cols = columns()
      const r = d.getBoundingClientRect()
      // At home the dock stands over its own slot, which keeps its height:
      // no column gives anything up.
      const home = d.getAttribute('corner') === 'anchor'
      const res = !home && r.width > 0 && r.height > 0
        ? dockReserve(r, row.getBoundingClientRect(), cols.map((c) => c.getBoundingClientRect()))
        : null
      cols.forEach((c, i) => {
        const edge = res && res.spans[i] ? res.edge : null
        const px = res && edge ? `${res.px}px` : ''
        if ((c.dataset.dockReserve ?? null) !== edge) {
          if (edge) c.dataset.dockReserve = edge
          else delete c.dataset.dockReserve
        }
        if (c.style.getPropertyValue('--tc-dock-reserve') !== px) {
          if (px) c.style.setProperty('--tc-dock-reserve', px)
          else c.style.removeProperty('--tc-dock-reserve')
        }
      })
    }
    const later = () => { if (!frame) frame = requestAnimationFrame(apply) }
    const sizes = new ResizeObserver(later)
    const watch = () => { sizes.disconnect(); sizes.observe(d); sizes.observe(row); columns().forEach((c) => sizes.observe(c)) }
    const kids = new MutationObserver(() => { watch(); later() })
    kids.observe(row, { childList: true })
    const corner = new MutationObserver(later)
    corner.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fourier-dock-corner', 'style'] })
    window.addEventListener('resize', later)
    watch()
    later()
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect(); kids.disconnect(); corner.disconnect()
      window.removeEventListener('resize', later)
      for (const c of columns()) { delete c.dataset.dockReserve; c.style.removeProperty('--tc-dock-reserve') }
    }
  }, [])

  return (
    <>
      <fourier-dock ref={dock} surface="tc" />
      {at && client && (
        <BlocklistPanel anchor={at} blocks={blocks} hidden={hidden} trigger={dock} onClose={() => setAt(null)} />
      )}
      {zeroLent && <ZeroControl apiRef={zeroApi} dockBox={() => dockZeroBox(dock.current)} />}
    </>
  )
}

/** The dock's 0, for a question asked without a press (the guard). */
function dockZeroBox(d: FourierDockElement | null): AnchorRect | null {
  const b = d?.shadowRoot?.querySelector('[data-button="zero"]') ?? d
  const r = b?.getBoundingClientRect()
  return r && r.width > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null
}
