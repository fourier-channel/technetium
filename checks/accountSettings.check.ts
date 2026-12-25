// Room-list settings and chat backgrounds are the account's own choices: a
// sign-out (logout or revoke) keeps them so the same account gets them back,
// another account in this browser reads none of them, and Purge removes them.
// The value kept from before they were held per account is carried over once,
// to the account signed in at that moment. Sound volume, animations, panel
// width and the DM filter are the device's and stay with the browser.
//
// Played against a stand-in storage with the real modules. Dynamic import, so
// the tree before accountSettings.ts existed fails by name instead of
// crashing the loader.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log('  ok   ' + name)
  } else {
    failures++
    console.log('  FAIL ' + name, extra ?? '')
  }
}

const root = new URL('..', import.meta.url).pathname
const srcDir = join(root, 'src')

async function load<T>(path: string): Promise<T | null> {
  try {
    return (await import(path)) as T
  } catch (err) {
    check(`loads ${path}`, false, (err as Error).message)
    return null
  }
}

type Settings = {
  animationsEnabled: boolean; favorites: string[]; icons: Record<string, string>; renames: Record<string, string>
  roomOrder: Record<string, unknown>; mutes: Record<string, number | null>; soundEnabled: boolean; soundVolume: number
  panelWidth: number | null; panelLocked: boolean; dmFilter: string
}
type Store = {
  loadRoomListSettings(s: unknown, u: string | null, e: (scope: string, err: unknown) => void): Settings
  saveRoomListSettings(s: unknown, u: string | null, v: Settings, e: (scope: string, err: unknown) => void): void
  defaultRoomListSettings(): Settings
  ROOM_LIST_SETTINGS_KEY: string
}
type Acc = {
  readAccountSetting(s: unknown, base: string, u: string): string | null
  writeAccountSetting(s: unknown, base: string, u: string, v: string): void
}
type Keys = { clearAccountKeys(s: unknown): { removed: string[]; failed: string[] } }
type Purge = { executePurge(w: unknown): Promise<{ failed: string[] }> }
type End = { planSessionEnd(r: string): Record<string, unknown> }

function fakeStorage(init: [string, string][] = []) {
  const m = new Map<string, string>(init)
  return {
    m,
    get length() { return m.size },
    key(i: number) { return [...m.keys()][i] ?? null },
    getItem(k: string) { return m.has(k) ? m.get(k)! : null },
    setItem(k: string, v: string) { m.set(k, String(v)) },
    removeItem(k: string) { m.delete(k) },
  }
}

const errors: string[] = []
const onError = (scope: string, err: unknown) => { errors.push(`${scope}: ${(err as Error)?.message ?? err}`) }

const store = await load<Store>('../src/ui/roomListStore.ts')
const acc = await load<Acc>('../src/client/accountSettings.ts')
const keys = await load<Keys>('../src/client/localKeys.ts')
const purge = await load<Purge>('../src/client/browserPurge.ts')
const end = await load<End>('../src/client/sessionEnd.ts')

const BG = 'net.41chan.chat_background'
const A = '@a:example.test'
const B = '@b:example.test'

if (store && acc && keys && purge && end) {
  const mine = (): Settings => ({
    ...store.defaultRoomListSettings(),
    favorites: ['!fav:example.test'],
    icons: { '!fav:example.test': 'star' },
    renames: { '!fav:example.test': 'Mine' },
    mutes: { '!loud:example.test': null },
    soundEnabled: true,
    soundVolume: 40,
    panelWidth: 300,
    dmFilter: 'all',
  })
  const accountOf = (s: Settings) => JSON.stringify([s.favorites, s.icons, s.renames, s.roomOrder, s.mutes])
  const deviceOf = (s: Settings) => JSON.stringify([s.animationsEnabled, s.soundEnabled, s.soundVolume, s.panelWidth, s.panelLocked, s.dmFilter])
  const empty = store.defaultRoomListSettings()

  console.log('\n-- the same account signs out and back in --')
  for (const reason of ['logout', 'revoked']) {
    const st = fakeStorage()
    store.saveRoomListSettings(st, A, mine(), onError)
    acc.writeAccountSetting(st, BG, A, JSON.stringify({ '!fav:example.test': { url: 'https://example.test/a.png', dim: 0.4 } }))
    check(`${reason} clears the account's local keys`, end.planSessionEnd(reason).clearAccountLocalKeys === true)
    keys.clearAccountKeys(st)
    const back = store.loadRoomListSettings(st, A, onError)
    check(`after ${reason}, the same account gets its favourites, icons, renames and mutes back`, accountOf(back) === accountOf(mine()), back)
    check(`after ${reason}, the device's sound, width and filter stay`, deviceOf(back) === deviceOf(mine()), back)
    check(`after ${reason}, the same account gets its chat backgrounds back`, /a\.png/.test(acc.readAccountSetting(st, BG, A) ?? ''))
  }

  console.log('\n-- another account in the same browser --')
  {
    const st = fakeStorage()
    store.saveRoomListSettings(st, A, mine(), onError)
    acc.writeAccountSetting(st, BG, A, JSON.stringify({ '!fav:example.test': { url: 'https://example.test/a.png', dim: 0.4 } }))
    keys.clearAccountKeys(st)
    const other = store.loadRoomListSettings(st, B, onError)
    check('another account reads none of the first one\'s favourites, icons, renames, order or mutes', accountOf(other) === accountOf(empty), other)
    check('another account still has this browser\'s sound, width and filter', deviceOf(other) === deviceOf(mine()), other)
    check('another account reads none of the first one\'s chat backgrounds', acc.readAccountSetting(st, BG, B) === null)
    store.saveRoomListSettings(st, B, { ...other, favorites: ['!b:example.test'] }, onError)
    check('the second account\'s save leaves the first one\'s alone', store.loadRoomListSettings(st, A, onError).favorites.join() === '!fav:example.test')
    check('no account key holds the first account\'s favourite under the second one', !(st.getItem(`${store.ROOM_LIST_SETTINGS_KEY}:${B}`) ?? '').includes('!fav'))
  }

  console.log('\n-- Purge removes them --')
  {
    const st = fakeStorage([[store.ROOM_LIST_SETTINGS_KEY, '{"favorites":["!old:example.test"]}'], [BG, '{}']])
    store.saveRoomListSettings(st, A, mine(), onError)
    acc.writeAccountSetting(st, BG, B, '{}')
    const win = { localStorage: st, sessionStorage: { clear() {} } }
    const r = await purge.executePurge(win)
    check('purge reports nothing it could not do', r.failed.length === 0, r.failed)
    check('purge leaves no settings, device or legacy key behind', st.m.size === 0, [...st.m.keys()])
  }

  console.log('\n-- the value from before is carried over once --')
  {
    const legacy = JSON.stringify({ favorites: ['!old:example.test'], icons: { '!old:example.test': 'moon' }, soundVolume: 70, animationsEnabled: false, panelWidth: 250 })
    const st = fakeStorage([[store.ROOM_LIST_SETTINGS_KEY, legacy], [BG, '{"!old:example.test":{"url":"https://example.test/old.png","dim":0.3}}']])
    const first = store.loadRoomListSettings(st, A, onError)
    check('the account signed in gets the favourites and icons kept before', first.favorites.join() === '!old:example.test' && first.icons['!old:example.test'] === 'moon', first)
    check('and the device fields kept before', first.soundVolume === 70 && first.animationsEnabled === false && first.panelWidth === 250, first)
    check('the unscoped room-list key is gone after the carry-over', st.getItem(store.ROOM_LIST_SETTINGS_KEY) === null)
    check('the account\'s own key holds it', (st.getItem(`${store.ROOM_LIST_SETTINGS_KEY}:${A}`) ?? '').includes('!old'))
    check('the chat backgrounds kept before go to the account signed in', /old\.png/.test(acc.readAccountSetting(st, BG, A) ?? ''))
    check('the unscoped chat-background key is gone after the carry-over', st.getItem(BG) === null)
    store.saveRoomListSettings(st, A, first, onError)
    const second = store.loadRoomListSettings(st, B, onError)
    check('a second account gets none of the carried-over favourites', accountOf(second) === accountOf(empty), second)
    check('a second account gets none of the carried-over chat backgrounds', acc.readAccountSetting(st, BG, B) === null)
    check('the device fields carried over stay with the browser', second.soundVolume === 70 && second.animationsEnabled === false && second.panelWidth === 250, second)
  }

  console.log('\n-- an old tab writes the bare key again after the carry-over --')
  {
    const st = fakeStorage([[`${store.ROOM_LIST_SETTINGS_KEY}:${A}`, JSON.stringify({ favorites: ['!mine:example.test'] })], [`${BG}:${A}`, '{"!mine:example.test":{"url":"https://example.test/mine.png","dim":0.1}}']])
    // The tab on the old build saves A's favourites under the shared key.
    st.setItem(store.ROOM_LIST_SETTINGS_KEY, JSON.stringify({ favorites: ['!stray:example.test'] }))
    st.setItem(BG, '{"!stray:example.test":{"url":"https://example.test/stray.png","dim":0.2}}')
    const again = store.loadRoomListSettings(st, A, onError)
    check('old tab: the account keeps its own copy, not the stray one', again.favorites.join() === '!mine:example.test', again)
    check('old tab: the stray room-list key is removed once the account has its own', st.getItem(store.ROOM_LIST_SETTINGS_KEY) === null)
    check('old tab: the account keeps its own chat background', /mine\.png/.test(acc.readAccountSetting(st, BG, A) ?? ''))
    check('old tab: the stray chat-background key is removed once the account has its own', st.getItem(BG) === null)
    const other = store.loadRoomListSettings(st, B, onError)
    check('old tab: the next other account adopts none of the stray favourites', accountOf(other) === accountOf(empty), other)
    check('old tab: the next other account adopts no stray chat background', acc.readAccountSetting(st, BG, B) === null)
  }

  console.log('\n-- signed out: nothing read, nothing carried over --')
  {
    const legacy = JSON.stringify({ favorites: ['!old:example.test'] })
    const st = fakeStorage([[store.ROOM_LIST_SETTINGS_KEY, legacy]])
    const none = store.loadRoomListSettings(st, null, onError)
    check('no account: no favourites', none.favorites.length === 0, none)
    check('no account: the unscoped key is left for the account that signs in', st.getItem(store.ROOM_LIST_SETTINGS_KEY) === legacy)
  }
  check('no storage errors reported', errors.length === 0, errors)
}

console.log('\n-- the components use the per-account store --')
{
  const prov = readFileSync(join(srcDir, 'ui/RoomListSettingsProvider.tsx'), 'utf8')
  check('the room-list provider loads through loadRoomListSettings with the signed-in account', /loadRoomListSettings\(localStorage, owner,/.test(prov))
  check('the room-list provider saves through saveRoomListSettings with the same account', /saveRoomListSettings\(localStorage, owner,/.test(prov))
  check('the provider takes the account from the client', /useState\(\(\) => client\?\.getUserId\(\) \?\? null\)/.test(prov))
  check('the provider touches localStorage only through the store', !/localStorage\.(?:get|set|remove)Item/.test(prov))
  const bg = readFileSync(join(srcDir, 'ui/chatBackground.ts'), 'utf8')
  check('chat backgrounds use the same key name', bg.includes(`CHAT_BACKGROUND_KEY = '${BG}'`))
  check('chat backgrounds read through readAccountSetting', /readAccountSetting\(localStorage, CHAT_BACKGROUND_KEY, userId\)/.test(bg))
  check('chat backgrounds write through writeAccountSetting', /writeAccountSetting\(localStorage, CHAT_BACKGROUND_KEY, userId,/.test(bg))
  check('chat backgrounds touch localStorage only through those', !/localStorage\.(?:get|set|remove)Item/.test(bg))
  const tl = readFileSync(join(srcDir, 'ui/Timeline.tsx'), 'utf8')
  check('the timeline hands chat backgrounds the signed-in account', /useChatBackground\(client\?\.getUserId\(\) \?\? null\)/.test(tl))
}

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nall passed')
