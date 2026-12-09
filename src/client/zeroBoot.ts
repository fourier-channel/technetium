// Zero mode starts at BOOT, before anything opens storage (zero.ts says what
// it does; this says when). Turning Zero on reloads the page with ZERO_HASH;
// main.tsx sees it, runs the copy into memory and the swap, and only then
// renders the app -- so no client, store connection, in-flight request or
// component state from disk mode survives into Zero. An in-page swap was
// tried first and lost on all three (probe, 2026-12-08): a timeline kept the
// old client's room and crashed the tree, and the stopped client's refresh
// raced the new one for a single-use refresh token.
//
// The hash is a fragment, so it never reaches a server, and it is dropped as
// soon as it is read: a later reload is a plain reload, which leaves Zero
// (pagehide writes the session record; ruling #831).
import { enterZero, type Win } from './zero'
import { zeroStore } from './zeroState'
import { zeroEnabled } from './zeroOptIn'

export const ZERO_HASH = '#tc-zero'

const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
const onPageHide = () => { zeroStore.get().session?.leaveNow() }

export function zeroPageGuards(on: boolean): void {
  if (on) {
    window.addEventListener('beforeunload', onUnload)
    window.addEventListener('pagehide', onPageHide)
  } else {
    window.removeEventListener('beforeunload', onUnload)
    window.removeEventListener('pagehide', onPageHide)
  }
}

/** Reload into Zero (the explainer has been read). */
export function reloadIntoZero(): void {
  zeroStore.set({ phase: 'entering', progress: { step: 'Reloading into Zero', done: 0, total: 1 } })
  history.replaceState(history.state, '', location.pathname + location.search + ZERO_HASH)
  location.reload()
}

/** At boot: true when this load was asked to start in Zero AND Zero is
 *  offered here (zeroOptIn.ts). A held build ignores the fragment, so a link
 *  carrying it opens the app on disk, as any other load. */
export function bootWantsZero(): boolean {
  return location.hash === ZERO_HASH && zeroEnabled()
}

/** At boot: copy into memory and swap, showing progress in `host`, then
 *  call `render`. A failure renders the app on disk and says why. */
export async function bootZero(host: HTMLElement, render: () => void): Promise<void> {
  history.replaceState(history.state, '', location.pathname + location.search)
  zeroStore.set({ phase: 'entering', error: null, refusals: [] })
  const line = document.createElement('p')
  line.className = 'tc-zero-boot'
  line.setAttribute('role', 'status')
  line.textContent = 'Zero mode: copying into memory'
  host.replaceChildren(line)
  try {
    const z = await enterZero(
      window as unknown as Win,
      (r, err) => {
        // The stack names the call site that reached past Zero: that is the bug.
        console.error('[zero]', err.message, '\n', err.stack ?? '')
        zeroStore.set({ refusals: [...zeroStore.get().refusals, r] })
      },
      (step, done, total) => {
        line.textContent = `Zero mode: ${step.toLowerCase()}, ${done} of ${total}`
        zeroStore.set({ progress: { step, done, total } })
      },
    )
    zeroStore.set({ phase: 'on', session: z, progress: null })
    document.documentElement.dataset.tcZero = 'on'
    zeroPageGuards(true)
  } catch (err) {
    // The swap is the copy's last step, so a failed copy left everything on
    // disk: start there and say so.
    console.error('[zero] entering Zero failed', err)
    zeroStore.set({
      phase: 'off', progress: null,
      error: `Zero mode could not start (${err instanceof Error ? err.message : String(err)}). Nothing was changed; try again.`,
    })
  }
  render()
}
