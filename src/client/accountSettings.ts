// Settings a person chose in this browser that belong to their account: the
// room list's favourites, local names, icons, order and mutes, and the chat
// backgrounds (client/localKeys.ts fate 'settings').
//
// Kept on logout and on a revoked session, so the same person signing back in
// finds everything where they left it. Held under the account's user id, so
// the next account signed in at this browser never reads the first one's.
// Removed by Purge, which removes every key.
//
// Each setting lives at `<base>:<user id>`. Before this, each lived at the
// bare `<base>`, shared by whoever signed in. That copy is carried over ONCE,
// to the account signed in when it is first read, and then removed, so no
// second account can inherit it. A bare copy found once the account has its
// own (an old tab wrote it) is removed and not read.

export interface SettingsStorage {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}

export function accountSettingKey(base: string, userId: string): string {
  return `${base}:${userId}`
}

// The value this account saved under `base`, or null when it has none. Throws
// what the storage throws; the caller reports it (G-tc05).
export function readAccountSetting(storage: SettingsStorage, base: string, userId: string): string | null {
  const scoped = accountSettingKey(base, userId)
  const own = storage.getItem(scoped)
  if (own !== null) {
    // A tab still on the build before this one writes the bare key again
    // after the carry-over. Left lying there, the next OTHER account to sign
    // in would adopt it; this account already has its own, so it goes.
    if (storage.getItem(base) !== null) storage.removeItem(base)
    return own
  }
  const legacy = storage.getItem(base)
  if (legacy === null) return null
  storage.setItem(scoped, legacy)
  storage.removeItem(base)
  return legacy
}

export function writeAccountSetting(storage: SettingsStorage, base: string, userId: string, value: string): void {
  const scoped = accountSettingKey(base, userId)
  storage.setItem(scoped, value)
}
