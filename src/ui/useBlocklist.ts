import { useEffect, useState, useSyncExternalStore } from 'react'
import { RoomEvent, type MatrixClient } from 'matrix-js-sdk'
import { blockedMedia, currentBlocks, onBlocked, onBlocklistChanged, type Block } from '../client/booruBlocklist'
import { hiddenInRoom } from '../client/hiddenInRoom'

// The blocklist as the dock and its panel read it (ui/BlocklistControl.tsx,
// ui/SiteReset.tsx): the list, live, and how many pictures it hides in the
// room in view. Hooks only, apart from the panel's file (react-refresh).

export function useBlocks(): readonly Block[] {
  return useSyncExternalStore(onBlocklistChanged, currentBlocks)
}

export function useHiddenInRoom(client: MatrixClient | null, roomId: string | null): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const recount = () => setCount(hiddenInRoom(client, roomId, blockedMedia()))
    recount()
    const stop = onBlocked(recount)
    if (!client || !roomId) return stop
    const onTimeline = (_ev: unknown, room: { roomId?: string } | undefined) => {
      if (room?.roomId === roomId) recount()
    }
    client.on(RoomEvent.Timeline, onTimeline)
    return () => {
      stop()
      client.off(RoomEvent.Timeline, onTimeline)
    }
  }, [client, roomId])
  return count
}
