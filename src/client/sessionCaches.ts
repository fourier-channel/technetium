// ---------------------------------------------------------------------------
// What a module remembers across a session end.
//
// A plain logout does not reload the page, so every module-level Map or Set
// outlives the account that filled it. The next account signed in through the
// same document (the framed door panel does exactly that) would be served the
// first account's decoded pictures, its tags, what the booru withheld from it.
//
// Every module-level Map, Set or factory-made store in src is declared here,
// with its fate: 'session' is emptied by resetSessionCaches when a session
// ends, for every reason; 'kept' survives, and says why that is safe. The
// check (checks/sessionCaches.check.ts) walks src and fails on any store not
// declared, so a new cache has to choose.
//
// A listener registry (a name ending in "listeners" or "Listeners", or
// "subs") is kept by rule: it holds the mounted components' subscriptions,
// never the account's data, and a reset that dropped it would deafen them.
// ---------------------------------------------------------------------------

import { resetBlocked } from './booruBlocklist'
import { resetDmNotices } from './dmNotice'
import { resetMediaCache } from './media'
import { resetMediaTags } from './useMediaTags'
import { resetPreviews } from './urlPreview'
import { resetWithheld } from './withheldMedia'

export interface CacheDeclaration {
  /** Path under src/. */
  file: string
  name: string
  fate: 'session' | 'kept'
  why: string
}

const BY_CLIENT = 'a WeakMap keyed by the MatrixClient: the next session has a new client, and the old entry goes with the old client'

export const CACHE_DECLARATIONS: readonly CacheDeclaration[] = [
  // Emptied when a session ends.
  { file: 'client/media.ts', name: 'blobs', fate: 'session', why: 'decoded pictures fetched with the account token' },
  { file: 'client/media.ts', name: 'inFlight', fate: 'session', why: 'downloads begun under the account; an epoch keeps a late one out of the cache' },
  { file: 'client/useMediaTags.ts', name: 'sets', fate: 'session', why: 'tags as the viewer was allowed to see them' },
  { file: 'client/useMediaTags.ts', name: 'dirty', fate: 'session', why: 'pending notifications; flushed by the reset' },
  { file: 'client/useMediaTags.ts', name: 'reportedUnseen', fate: 'session', why: 'rules of the account blocklist already reported' },
  { file: 'client/useMediaTags.ts', name: 'mxcOf', fate: 'session', why: 'pictures the account was shown' },
  { file: 'client/useMediaTags.ts', name: 'asks', fate: 'session', why: 'what the account asked the homeserver and how it was answered' },
  { file: 'client/useMediaTags.ts', name: 'booruReads', fate: 'session', why: 'which posts the account read from the booru, and when' },
  { file: 'client/withheldMedia.ts', name: 'phases', fate: 'session', why: 'what the booru withheld from or jailed for this reader' },
  { file: 'client/withheldMedia.ts', name: 'gone', fate: 'session', why: 'the same, for pictures whose pop finished' },
  { file: 'client/withheldMedia.ts', name: 'rechecks', fate: 'session', why: 'the schedule of asking again about those pictures' },
  { file: 'client/urlPreview.ts', name: 'cache', fate: 'session', why: 'previews the server answered the account' },
  { file: 'client/booruBlocklist.ts', name: 'blocked', fate: 'session', why: 'pictures the account blocklist hid' },
  { file: 'client/dmNotice.ts', name: 'notices', fate: 'session', why: 'the account decisions about encrypting its own DMs' },
  { file: 'client/hiddenMedia.ts', name: 'union', fate: 'session', why: 'derived from gone and blocked by identity; rebuilt from the emptied sets on the next read' },

  // Kept, each with its reason.
  { file: 'client/accountDataEcho.ts', name: 'echoes', fate: 'kept', why: BY_CLIENT },
  { file: 'client/useBackupKeyLookup.ts', name: 'stores', fate: 'kept', why: BY_CLIENT },
  { file: 'client/useBackupKeyLookup.ts', name: 'versions', fate: 'kept', why: BY_CLIENT },
  { file: 'client/keyRescueRun.ts', name: 'slots', fate: 'kept', why: BY_CLIENT },
  { file: 'client/galleryDeleteRun.ts', name: 'sends', fate: 'kept', why: BY_CLIENT },
  { file: 'client/galleryDeleteRun.ts', name: 'watchers', fate: 'kept', why: BY_CLIENT },
  { file: 'client/fileVersions.ts', name: 'stores', fate: 'kept', why: BY_CLIENT },
  { file: 'client/pinnedFold.ts', name: 'stores', fate: 'kept', why: BY_CLIENT },
  { file: 'client/threadPinState.ts', name: 'registries', fate: 'kept', why: BY_CLIENT },
  { file: 'client/search.ts', name: 'serverSearchSupported', fate: 'kept', why: BY_CLIENT },
  { file: 'client/urlPreview.ts', name: 'previewSupported', fate: 'kept', why: BY_CLIENT },
  { file: 'client/onScreenMedia.ts', name: 'onScreen', fate: 'kept', why: 'counts of mounted rows registering what is on screen; each row removes its own on unmount' },
  { file: 'client/report.ts', name: 'reported', fate: 'kept', why: 'console report scopes already said once; names of code paths, no account data' },
  { file: 'client/zeroState.ts', name: 'askLeave', fate: 'kept', why: 'callbacks of mounted components' },
  { file: 'ui/drench.ts', name: 'wet', fate: 'kept', why: 'an effect on screen that dries in seconds by its own timer' },
  { file: 'ui/drench.ts', name: 'timers', fate: 'kept', why: 'the timers that dry it' },
  { file: 'ui/userLineSize.ts', name: 'cache', fate: 'kept', why: 'text measurements keyed by layout inputs, the same for any account' },
  { file: 'ui/Timeline.tsx', name: 'speakerByRun', fate: 'kept', why: 'event id to event id, for drawing; answers only for events the next timeline itself shows' },
  { file: 'ui/Timeline.tsx', name: 'linePlays', fate: 'kept', why: 'a WeakMap keyed by rendered objects; goes when they do' },
  { file: 'waveboard/extensionBridge.ts', name: 'waiting', fate: 'kept', why: 'replies awaited from the browser extension, by request number; each settles once' },
  { file: 'qq/folderStore.ts', name: 'chosen', fate: 'kept', why: 'folders this browser handed over for the visit; a device grant, not the account' },
  { file: 'qq/QuickQueuePanel.tsx', name: 'arrangedFor', fate: 'kept', why: 'a WeakMap keyed by saved-folder objects; goes when they do' },
]

/** A listener registry is kept by rule (see the header). */
export function isListenerRegistry(name: string): boolean {
  return /(^l|L)isteners$/.test(name) || name === 'subs'
}

/**
 * Empty every 'session' store. Called by endSession for every reason, as the
 * client is dropped: a failed resume, a revoke, a logout and a purge all end
 * the account's view, and the next session builds its own.
 */
export function resetSessionCaches(): void {
  resetMediaCache()
  resetMediaTags()
  resetWithheld()
  resetPreviews()
  resetBlocked()
  resetDmNotices()
}
