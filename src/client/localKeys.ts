// Every name this client writes into the browser's local storage, and what
// signing out does with it. One list, so the answer to "what is left in this
// browser after I sign out?" is read here instead of reconstructed from
// twenty modules.
//
// Three fates:
//   'account' -- derived from the signed-in account and handed to whoever
//     uses this browser next unless removed: the stored session, sync filter
//     ids, the shape of the server as this person sees it. Removed when the
//     session ENDS (logout, revoke, purge). Not removed on a failed resume or
//     on foreign tokens (sessionEnd.ts): the same person is coming straight
//     back, or another tab is still signed in as them.
//   'settings' -- choices the person made for their own account (favourites,
//     icons, mutes, wallpapers) that the server cannot give back. Kept on
//     logout and revoke, so signing back in as the same account restores
//     them; held under a key carrying the user id (accountSettings.ts), so the
//     next account in this browser never reads them. Purge removes them.
//   'device' -- a preference about this browser (an opt-in, a panel height, a
//     sound volume) that carries nothing about the account. Kept, as the
//     device's settings survive a sign-out on any client. Purge removes these
//     too.
//
// checks/localKeys.check.ts scans src for every key the code hands to
// localStorage and fails on one that is not declared here, so a new key cannot
// arrive without someone deciding its fate.

export type LocalKeyFate = 'account' | 'settings' | 'device'

export interface LocalKeyDecl {
  // The exact key, or with `prefix` every key that starts with it.
  key: string
  prefix?: boolean
  fate: LocalKeyFate
  // Who writes it and what it holds, for the reader deciding a new key.
  what: string
}

export const LOCAL_KEYS: readonly LocalKeyDecl[] = [
  // --- account ---
  { key: 'matrix-client:session', fate: 'account', what: 'session.ts: the stored session and its tokens (also cleared by clearSession)' },
  { key: 'mxjssdk_memory_filter_', prefix: true, fate: 'account', what: 'matrix-js-sdk store handed localStorage by buildClient.ts: sync filter ids, keyed by user id' },
  { key: 'net.41chan.server_shape', fate: 'account', what: 'serverShape.ts: room ids, names, membership and nesting, painted stale at boot' },
  // Positions are also room events the server sends back on the next sign-in;
  // the local copy only seeds the first paint, so nothing is lost by removing it.
  { key: 'net.41chan.spatial_local', fate: 'account', what: 'useDomainPositions.ts: the user\'s own position per domain room' },
  // Keyed by this sign-in's device, which a sign-out ends: removing it costs
  // at most one more look, and freshKeys imports nothing twice.
  { key: 'tc-key-rescue-done::', prefix: true, fate: 'account', what: 'keyRescueRun.ts: earlier sign-ins in this browser already read for room keys, per user and device' },
  // --- settings (one key per account: <base>:<user id>) ---
  { key: 'net.41chan.chat_background:', prefix: true, fate: 'settings', what: 'chatBackground.ts: per-room wallpapers, keyed by room id' },
  { key: 'net.41chan.chat_background', fate: 'settings', what: 'chatBackground.ts: the unscoped copy from before, carried over once to the account signed in' },
  { key: 'net.41chan.room_list_settings:', prefix: true, fate: 'settings', what: 'roomListStore.ts: favourite, icon, rename, order and mute per room id' },
  { key: 'net.41chan.room_list_settings', fate: 'settings', what: 'roomListStore.ts: the unscoped copy from before, carried over once to the account signed in' },
  // --- device ---
  { key: 'net.41chan.room_list_device', fate: 'device', what: 'roomListStore.ts: room-list animations, sound and volume, panel width and lock, DM filter' },
  { key: 'net.41chan.zero_opt_in', fate: 'device', what: 'zeroOptIn.ts' },
  { key: 'net.41chan.door_opt_in', fate: 'device', what: 'doorMode.ts' },
  { key: 'net.41chan.signed_devices_opt_in', fate: 'device', what: 'signedDevices.ts' },
  { key: 'net.41chan.report_opt_in', fate: 'device', what: 'contentReport.ts' },
  { key: 'net.41chan.replace_picture_opt_in', fate: 'device', what: 'pictureReplace.ts' },
  { key: 'net.41chan.qq_opt_in', fate: 'device', what: 'qqMode.ts' },
  { key: 'net.41chan.waveboard_opt_in', fate: 'device', what: 'waveboard.ts' },
  { key: 'net.41chan.domain_opt_in', fate: 'device', what: 'domainMode.ts' },
  { key: 'net.41chan.e2ee_opt_out', fate: 'device', what: 'e2eeOptIn.ts' },
  { key: 'net.41chan.e2ee_opt_in', fate: 'device', what: 'e2eeOptIn.ts: legacy, removed when found' },
  { key: 'net.41chan.show_system_events', fate: 'device', what: 'systemEventPref.ts' },
  { key: 'net.41chan.link_previews', fate: 'device', what: 'linkPreviewPref.ts' },
  { key: 'net.41chan.media_tag_prefs', fate: 'device', what: 'mediaTagSettings.ts' },
  { key: 'net.41chan.member_list_display', fate: 'device', what: 'memberListDisplay.ts' },
  { key: 'net.41chan.spatial_settings', fate: 'device', what: 'domainSettings.ts' },
  { key: 'net.41chan.avatar_shape', fate: 'device', what: 'avatarShape.ts: legacy, removed when read' },
  { key: 'net.41chan.sound_picker_pins', fate: 'device', what: 'SoundPicker.tsx: pinned sound names' },
  { key: 'net.41chan.provenance_mode', fate: 'device', what: 'provenancePref.ts' },
  { key: 'net.41chan.provenance_dwell_ms', fate: 'device', what: 'provenancePref.ts' },
  { key: 'net.41chan.provenance_sheen_preview', fate: 'device', what: 'provenancePref.ts' },
  { key: 'net.41chan.qq_last_root', fate: 'device', what: 'qq/folderStore.ts: a folder handle id on this device' },
  { key: 'net.41chan.qq_panel_h', fate: 'device', what: 'qq/panelPrefs.ts' },
  { key: 'net.41chan.qq_device', fate: 'device', what: 'qq/scan.ts: this device\'s scan id' },
  // Written by the hydrated formant dock (src/formant-dock.js, formant-sounds.js)
  // when there is no lent save: where the dock sits and how it behaves.
  { key: 'fourier-dock-corner', fate: 'device', what: 'formant-dock.js: the corner the dock sits in' },
  { key: 'fourier-dock-sound', fate: 'device', what: 'formant-dock.js, formant-sounds.js: interface sounds on or off' },
  { key: 'fourier-dock-animations', fate: 'device', what: 'formant-dock.js: dock animations on or off' },
  { key: 'fourier-dock-labels', fate: 'device', what: 'formant-dock.js: dock labels shown or hidden' },
]

// The declaration covering `key`, or null when nothing does.
export function declarationFor(key: string): LocalKeyDecl | null {
  for (const d of LOCAL_KEYS) {
    if (d.prefix ? key.startsWith(d.key) : key === d.key) return d
  }
  return null
}

interface KeyedStorage {
  length: number
  key(i: number): string | null
  removeItem(k: string): void
}

// Remove every 'account' key present in `storage`. Keys are listed first and
// removed after, since removing while walking by index skips entries. What
// could not be removed is returned, never swallowed (G-tc05).
export function clearAccountKeys(storage: KeyedStorage): { removed: string[]; failed: string[] } {
  const found: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (k !== null && declarationFor(k)?.fate === 'account') found.push(k)
  }
  const removed: string[] = []
  const failed: string[] = []
  for (const k of found) {
    try {
      storage.removeItem(k)
      removed.push(k)
    } catch {
      failed.push(k)
    }
  }
  return { removed, failed }
}
