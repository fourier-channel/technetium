// The wait for the client's first sync, which is what ends the boot sweep: the
// shell shows it while status is 'syncing', and status leaves 'syncing' only
// when this wait settles (ClientContext.tsx).
//
// It listens for EVERY sync state until one decides, then stops listening. It
// used to take only the FIRST state (`client.once`), and under sliding sync a
// first request that fails is reported as RECONNECTING before anything else.
// That state decided nothing, the listener was spent, and the PREPARED that
// followed the retry was heard by nobody: the client synced, status stayed
// 'syncing', and the loading sweep ran forever over a working app.
//
// Pure (no SDK import), so the check suite drives it with a fake emitter
// (checks/firstSync.check.ts).

export type FirstSyncVerdict = 'ready' | 'failed' | 'wait'

// PREPARED is the first sync done. ERROR is the SDK giving up on it (sliding
// sync says so only after repeated failures, or on a dead token). Anything
// else -- RECONNECTING, SYNCING, CATCHUP -- is still on the way.
export function firstSyncVerdict(state: string): FirstSyncVerdict {
  if (state === 'PREPARED') return 'ready'
  if (state === 'ERROR') return 'failed'
  return 'wait'
}

// `listen` adds a sync-state listener and returns its removal. The listener is
// removed the moment the wait settles, either way.
export function waitForFirstSync(listen: (onState: (state: string) => void) => () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    let stop: (() => void) | null = null
    const onState = (state: string) => {
      if (settled) return
      const v = firstSyncVerdict(state)
      if (v === 'wait') return
      settled = true
      stop?.()
      if (v === 'ready') resolve()
      else {
        // Named, so a resume that ends here is read as the server not
        // answering (resumeWait.ts serverUnreachable), not as a local fault.
        const err = new Error('Sync failed')
        err.name = 'FirstSyncFailed'
        reject(err)
      }
    }
    stop = listen(onState)
    // A listener that heard its answer while being added removes itself now.
    if (settled) stop()
  })
}
