// ---------------------------------------------------------------------------
// The per-browser encryption switch -- RETIRED (E2EE_EVERYWHERE section 11,
// P0, 2026-12-01). Encryption is on in every browser and cannot be turned off.
//
// History, because the stored key outlives the switch. Until 2026-10-05 a
// passphrase (E2EETEST) turned encryption ON for one browser. From then to
// 2026-12-01 encryption was on everywhere and a passphrase (E2EE) turned it
// OFF for one browser. Under E2EE everywhere a browser without crypto reads
// nothing at all, so the off switch is gone: there is no passphrase, no
// control, and nothing reads the stored opt-out to decide anything.
//
// WHAT IS LEFT is a one-time notice. A browser that had turned encryption off
// starts with it on again, and the person is told so once: the stored opt-out
// is read only to decide whether to say it, and is removed when they press OK
// (RetiredOptOutNotice.tsx). A reload before they read it says it again; after
// they read it, never.
//
// FAILS TOWARDS SILENCE. A store that cannot be read shows no notice; nothing
// it answers can turn encryption off, because nothing asks it that any more.
//
// The file keeps its name because the rest of the tree knows the shared
// OptInStore / readFlag shape by it (domainMode, qqMode, contentReport,
// pictureReplace). Pure apart from the injected store (O-tp9).
// ---------------------------------------------------------------------------

// The keys the retired switches wrote. Read once, for the notice, and removed.
export const E2EE_OPT_OUT_KEY = 'net.41chan.e2ee_opt_out'
export const LEGACY_E2EE_OPT_IN_KEY = 'net.41chan.e2ee_opt_in'

// A store rather than a direct localStorage call, so the decision logic can be
// checked in node, where there is no localStorage at all. Shared with the
// held features' opt-ins (domainMode.ts and the rest), which are plain on-flags.
export interface OptInStore {
  read(): string | null
  write(value: string): void
  remove(): void
}

// Is the flag set? Only the exact string '1' counts; anything doubtful,
// including a store that throws, is "not set".
export function readFlag(store: Pick<OptInStore, 'read'>): boolean {
  try {
    return store.read() === '1'
  } catch {
    return false
  }
}

/** Had this browser turned encryption off before the switch retired? Decides
 *  only whether the one-time notice is shown. */
export function hadOptedOut(store: Pick<OptInStore, 'read'>): boolean {
  return readFlag(store)
}

/** The notice was read: forget the old opt-out so it is never said again. A
 *  store that refuses only means it is said once more on the next load. */
export function acknowledgeRetiredOptOut(store: Pick<OptInStore, 'remove'>): void {
  try { store.remove() } catch { /* said again next load; nothing else depends on it */ }
}

export const RETIRED_OPT_OUT_NOTICE =
  'Encryption is now always on. This browser had it turned off; it is back on, and encrypted conversations ' +
  'open here again. The setting that turned it off has been removed.'

export const retiredOptOutStore: Pick<OptInStore, 'read' | 'remove'> = {
  read: () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(E2EE_OPT_OUT_KEY)),
  remove: () => {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(E2EE_OPT_OUT_KEY)
    localStorage.removeItem(LEGACY_E2EE_OPT_IN_KEY)
  },
}
