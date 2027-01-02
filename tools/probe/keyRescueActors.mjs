// The Node-side people of the key-rescue proof (key-rescue-live.mjs): made-up
// accounts on a throwaway homeserver, driven through matrix-js-sdk with the
// same Rust crypto engine the client runs, its store held in memory only.
//
// They do what the browser under test cannot be asked to do without a second
// screen: set an account up (cross-signing, secret storage, a key backup),
// make the encrypted room, send into it, and read the backup back from the
// server to count what is in it. Nothing here touches the browser's stores.

import * as sdk from 'matrix-js-sdk'
import { logger } from 'matrix-js-sdk/lib/logger.js'

logger.setLevel('error')
// The SDK's sync loop logs through loggers made before the level above takes
// hold; the probe prints through say() only, so console chatter is dropped.
for (const k of ['log', 'info', 'debug']) console[k] = () => {}
export const say = (s) => process.stdout.write(s + '\n')

export async function api(base, method, path, token, body) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  let json = {}
  try { json = text ? JSON.parse(text) : {} } catch { json = { raw: text } }
  return { status: r.status, json }
}

/** Register a made-up account (the throwaway server allows open sign-up). */
export async function register(base, name, password) {
  const r = await api(base, 'POST', '/_matrix/client/v3/register', null, {
    username: name, password, auth: { type: 'm.login.dummy' }, inhibit_login: true,
  })
  if (r.status !== 200) throw new Error(`register ${name}: ${r.status} ${r.json.errcode ?? ''}`)
  return r.json.user_id
}

/** A password sign-in, standing in for the account service's sign-in. */
export async function login(base, userId, password, deviceId) {
  const r = await api(base, 'POST', '/_matrix/client/v3/login', null, {
    type: 'm.login.password', identifier: { type: 'm.id.user', user: userId }, password,
    device_id: deviceId, initial_device_display_name: `probe ${deviceId}`,
  })
  if (r.status !== 200) throw new Error(`login ${userId}/${deviceId}: ${r.status} ${r.json.errcode ?? ''}`)
  return { accessToken: r.json.access_token, deviceId: r.json.device_id, userId: r.json.user_id }
}

/** End a sign-in the way the server ends one: the token and the device go. */
export async function logout(base, accessToken) {
  const r = await api(base, 'POST', '/_matrix/client/v3/logout', accessToken, {})
  if (r.status !== 200) throw new Error(`logout: ${r.status}`)
}

/** A signed-in device with a running Rust crypto engine, store in memory. */
export async function startActor(base, session, password) {
  let ssKey = null
  const client = sdk.createClient({
    baseUrl: base,
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    cryptoCallbacks: {
      getSecretStorageKey: async ({ keys }) => (ssKey ? [Object.keys(keys)[0], ssKey] : null),
      cacheSecretStorageKey: () => {},
    },
  })
  await client.initRustCrypto({ useIndexedDB: false })
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${session.deviceId}: first sync did not arrive in 60 s`)), 60000)
    client.on(sdk.ClientEvent.Sync, (state) => { if (state === 'PREPARED') { clearTimeout(t); resolve() } })
  })
  await client.startClient({ initialSyncLimit: 0, lazyLoadMembers: true })
  await ready
  const crypto = client.getCrypto()
  const auth = async (makeRequest) => {
    await makeRequest({ type: 'm.login.password', identifier: { type: 'm.id.user', user: session.userId }, password })
  }
  return {
    client,
    crypto,
    /** Cross-signing, secret storage and a new key backup, as a client sets
     *  an account up. Returns the recovery key a person would write down. */
    async setUpAccount() {
      await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: auth })
      const key = await crypto.createRecoveryKeyFromPassphrase()
      ssKey = key.privateKey
      await crypto.bootstrapSecretStorage({
        createSecretStorageKey: async () => key,
        setupNewSecretStorage: true,
        setupNewKeyBackup: true,
      })
      await crypto.checkKeyBackupAndEnable()
      let version = null
      for (let i = 0; i < 40 && !version; i++) {
        version = await crypto.getActiveSessionBackupVersion()
        if (!version) await new Promise((r) => setTimeout(r, 250))
      }
      if (!version) throw new Error(`${session.deviceId}: no active backup after setup`)
      return { recoveryKey: key.encodedPrivateKey, backupVersion: version }
    },
    async stop() { client.stopClient(); await new Promise((r) => setTimeout(r, 200)) },
  }
}

/** Wait until `userId` has at least `n` devices with keys, as `client` sees them. */
export async function waitForDevices(actor, userId, n, ms = 30000) {
  const end = Date.now() + ms
  for (;;) {
    const map = await actor.crypto.getUserDeviceInfo([userId], true)
    const count = map.get(userId)?.size ?? 0
    if (count >= n) return count
    if (Date.now() > end) throw new Error(`${userId} shows ${count} devices with keys, wanted ${n}`)
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** Wait until `actor` has the keys of one named device of `userId`: a count
 *  would pass on a device already signed out that the list still holds. */
export async function waitForDevice(actor, userId, deviceId, ms = 30000) {
  const end = Date.now() + ms
  for (;;) {
    const map = await actor.crypto.getUserDeviceInfo([userId], true)
    const devs = map.get(userId)
    if (devs?.has(deviceId)) return devs.size
    if (Date.now() > end) throw new Error(`${userId} device ${deviceId} never showed its keys`)
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** The first message index of each room key the server's backup holds for
 *  `roomId` (session id -> index). The index is metadata the server sees in
 *  the clear, so an earlier copy replacing a later one shows here without
 *  decrypting anything. */
export async function backupIndexes(base, accessToken, version, roomId, only = null) {
  const r = await api(base, 'GET', `/_matrix/client/v3/room_keys/keys/${encodeURIComponent(roomId)}?version=${encodeURIComponent(version)}`, accessToken)
  if (r.status === 404) return {}
  if (r.status !== 200) throw new Error(`backup read: ${r.status}`)
  const out = {}
  for (const [sid, v] of Object.entries(r.json.sessions ?? {})) if (!only || only.has(sid)) out[sid] = v.first_message_index
  return out
}

/**
 * The megolm session ids `senderId` encrypted with in `roomId`, read from the
 * room's recent events. The backup also holds the reader's OWN outbound
 * sessions (the client prepares one when a room opens), which say nothing
 * about the sender's keys.
 */
export async function senderSessions(base, accessToken, roomId, senderId) {
  const r = await api(base, 'GET', `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`, accessToken)
  if (r.status !== 200) throw new Error(`messages read: ${r.status}`)
  const out = new Set()
  for (const e of r.json.chunk ?? []) if (e.type === 'm.room.encrypted' && e.sender === senderId && e.content?.session_id) out.add(e.content.session_id)
  return out
}

/** How many room keys for `roomId` the server's backup holds for this account. */
export async function backupCount(base, accessToken, version, roomId) {
  const r = await api(base, 'GET', `/_matrix/client/v3/room_keys/keys/${encodeURIComponent(roomId)}?version=${encodeURIComponent(version)}`, accessToken)
  if (r.status === 404) return 0
  if (r.status !== 200) throw new Error(`backup read: ${r.status}`)
  return Object.keys(r.json.sessions ?? {}).length
}
