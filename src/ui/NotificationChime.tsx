import { useEffect, useRef } from 'react'
import { ClientEvent, type MatrixClient } from 'matrix-js-sdk'
import { countWhileHidden, onCountsAnswer } from '../client/useRoomNotifications'
import { roomsLookedAt } from '../client/notificationChimeDecision'
import { playChime, primeChime } from '../client/notificationChime'
import { NO_CHIME_MEMORY, chimeStep, soundGate, watchSoundGate } from '../client/soundGate'
import { reportAlways } from '../client/report'
import { useRoomListSettings } from './roomListSettings'

// The notification sound (tc.91). Draws nothing. It is a component rather than
// a hook in App because the sound settings live in a provider App renders, and
// it is mounted there rather than in the room list because the room list is a
// panel that can be put away and a chime must not go with it.
//
// It also holds the page's sound gate (client/soundGate.ts): no sound of any
// kind until the sync is live and settled, so a page load or a reconnect says
// nothing about what it catches up on.
export function NotificationChime({
  client,
  selectedRoomId,
  dockRoomId,
  dockOpen,
}: {
  client: MatrixClient | null
  selectedRoomId: string | null
  dockRoomId: string | null
  dockOpen: boolean
}) {
  const { soundEnabled, soundVolume, isMutedNow } = useRoomListSettings()
  // Read when an answer arrives, not during render (G-tc01).
  const now = useRef({ soundEnabled, soundVolume, isMutedNow, selectedRoomId, dockRoomId, dockOpen })
  useEffect(() => {
    now.current = { soundEnabled, soundVolume, isMutedNow, selectedRoomId, dockRoomId, dockOpen }
  }, [soundEnabled, soundVolume, isMutedNow, selectedRoomId, dockRoomId, dockOpen])

  useEffect(() => {
    if (!client) return
    return watchSoundGate(client, ClientEvent.Sync)
  }, [client])

  // Every answer moves the baseline, silent or not: a rise that was silent
  // (muted, on screen, sound off, still settling) is spent and never sounds
  // later. A new client starts from no baseline.
  useEffect(() => {
    if (!client) return
    let mem = NO_CHIME_MEMORY
    return onCountsAnswer((answer, askedAt) => {
      const n = now.current
      const step = chimeStep(mem, answer, askedAt, soundGate(), Date.now(), {
        isMutedNow: n.isMutedNow,
        lookingAt: roomsLookedAt(document.visibilityState === 'visible', n.selectedRoomId, n.dockRoomId, n.dockOpen),
      })
      mem = step.mem
      if (step.kind && n.soundEnabled) playChime(step.kind, n.soundVolume).catch((err) => reportAlways('notification chime', err))
    })
  }, [client])

  // Counts are not asked for in a hidden tab unless something would be done
  // with the answer. With sound on, a message arriving there is worth asking.
  useEffect(() => {
    countWhileHidden(soundEnabled)
    return () => countWhileHidden(false)
  }, [soundEnabled])

  // The first click or key press after a load is what lets this tab make a
  // sound at all. Listens until one counts, then stops.
  useEffect(() => {
    if (!soundEnabled) return
    const stop = () => {
      window.removeEventListener('click', onGesture)
      window.removeEventListener('keydown', onGesture)
    }
    const onGesture = () => {
      primeChime()
        .then((ok) => {
          if (ok) stop()
        })
        .catch((err) => reportAlways('notification chime', err))
    }
    window.addEventListener('click', onGesture)
    window.addEventListener('keydown', onGesture)
    return stop
  }, [soundEnabled])

  return null
}
