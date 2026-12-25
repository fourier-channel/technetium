// Where the room list's settings are kept in this browser, and how. Pure: the
// provider (RoomListSettingsProvider.tsx) hands it localStorage, the check
// hands it a map.
//
// The settings are two kinds that once shared one key:
//   - the account's: favourites, local room names, icons, room order, mutes.
//     Held per account (client/accountSettings.ts): kept on logout and revoke,
//     never read by another account, removed by Purge.
//   - the device's: animations, sound on and its volume, the panel's width and
//     lock, the DM strip's listing mode. They say nothing about the account,
//     so they stay with the browser whoever signs in (localKeys.ts 'device').
//
// The old shared key is read once: the device's fields seed the device key if
// it does not exist yet, and the whole value is carried over to the account
// signed in at that moment, which removes it.

import { readAccountSetting, writeAccountSetting, type SettingsStorage } from '../client/accountSettings'
import type { RoomListSettings } from './roomListSettings'

export const ROOM_LIST_SETTINGS_KEY = 'net.41chan.room_list_settings'
export const ROOM_LIST_DEVICE_KEY = 'net.41chan.room_list_device'

type DeviceFields = Pick<RoomListSettings, 'animationsEnabled' | 'soundEnabled' | 'soundVolume' | 'panelWidth' | 'panelLocked' | 'dmFilter'>
type AccountFields = Pick<RoomListSettings, 'favorites' | 'icons' | 'renames' | 'roomOrder' | 'mutes'>

export function defaultRoomListSettings(): RoomListSettings {
  return {
    animationsEnabled: true,
    favorites: [],
    icons: {},
    renames: {},
    roomOrder: {},
    mutes: {},
    soundEnabled: false,
    soundVolume: 5,
    panelWidth: null,
    panelLocked: false,
    dmFilter: 'recent',
  }
}

function deviceFields(s: RoomListSettings): DeviceFields {
  return {
    animationsEnabled: s.animationsEnabled,
    soundEnabled: s.soundEnabled,
    soundVolume: s.soundVolume,
    panelWidth: s.panelWidth,
    panelLocked: s.panelLocked,
    dmFilter: s.dmFilter,
  }
}

function accountFields(s: RoomListSettings): AccountFields {
  return { favorites: s.favorites, icons: s.icons, renames: s.renames, roomOrder: s.roomOrder, mutes: s.mutes }
}

function parse(raw: string | null): Partial<RoomListSettings> {
  if (!raw) return {}
  const p: unknown = JSON.parse(raw)
  return p && typeof p === 'object' ? (p as Partial<RoomListSettings>) : {}
}

function normalise(d: Partial<RoomListSettings>, a: Partial<RoomListSettings>): RoomListSettings {
  return {
    animationsEnabled: typeof d.animationsEnabled === 'boolean' ? d.animationsEnabled : true,
    favorites: Array.isArray(a.favorites) ? a.favorites.filter((x) => typeof x === 'string') : [],
    icons: a.icons && typeof a.icons === 'object' ? a.icons : {},
    renames: a.renames && typeof a.renames === 'object' ? a.renames : {},
    roomOrder: a.roomOrder && typeof a.roomOrder === 'object' ? a.roomOrder : {},
    mutes: a.mutes && typeof a.mutes === 'object' ? a.mutes : {},
    soundEnabled: d.soundEnabled === true,
    soundVolume: typeof d.soundVolume === 'number' ? Math.max(0, Math.min(100, d.soundVolume)) : 5,
    panelWidth: typeof d.panelWidth === 'number' ? d.panelWidth : null,
    panelLocked: d.panelLocked === true,
    dmFilter: d.dmFilter === 'favorites' || d.dmFilter === 'all' ? d.dmFilter : 'recent',
  }
}

export type StoreError = (scope: string, err: unknown) => void

// The settings for `userId` on this browser. With no user id the account's
// fields are the defaults and nothing is carried over.
export function loadRoomListSettings(storage: SettingsStorage, userId: string | null, onError: StoreError): RoomListSettings {
  let device: Partial<RoomListSettings> = {}
  let account: Partial<RoomListSettings> = {}
  try {
    const own = storage.getItem(ROOM_LIST_DEVICE_KEY)
    device = parse(own !== null ? own : storage.getItem(ROOM_LIST_SETTINGS_KEY))
  } catch (err) {
    onError('room list settings: read device', err)
  }
  if (userId) {
    try {
      account = parse(readAccountSetting(storage, ROOM_LIST_SETTINGS_KEY, userId))
    } catch (err) {
      onError('room list settings: read account', err)
    }
  }
  return normalise(device, account)
}

export function saveRoomListSettings(storage: SettingsStorage, userId: string | null, s: RoomListSettings, onError: StoreError): void {
  try {
    storage.setItem(ROOM_LIST_DEVICE_KEY, JSON.stringify(deviceFields(s)))
  } catch (err) {
    onError('room list settings: save device', err)
  }
  if (!userId) return
  try {
    writeAccountSetting(storage, ROOM_LIST_SETTINGS_KEY, userId, JSON.stringify(accountFields(s)))
  } catch (err) {
    onError('room list settings: save account', err)
  }
}
