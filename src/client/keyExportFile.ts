// ---------------------------------------------------------------------------
// The room-key export FILE: what leaves the browser when someone saves their
// keys before a reset, and what is read back when they import it.
//
// A saved export sits in a Downloads folder, a synced drive or a backup, where
// no sign-out or purge reaches it. So it is never written in the clear: it is
// sealed under a passphrase the person chooses, in the standard Matrix key
// export format ("MEGOLM SESSION DATA", the one Element writes and imports), so
// the file also works in any other Matrix client.
//
// The format, version 1:
//   PBKDF2-SHA-512(passphrase, salt, iterations) -> 64 bytes:
//     the first 32 are the AES-256-CTR key, the last 32 the HMAC-SHA-256 key.
//   body = 0x01 | salt(16) | iv(16) | iterations(u32, big-endian)
//          | AES-CTR(json) | HMAC-SHA-256(everything before it)
//   The IV's bit 63 is clear, so the 64-bit counter half never wraps.
//   The file is the body in base64, 96 characters to a line, between
//   -----BEGIN MEGOLM SESSION DATA----- and -----END MEGOLM SESSION DATA-----.
//
// Reading accepts both forms: a sealed file (which needs the passphrase) and
// the clear JSON array older exports wrote, so a file someone already saved
// still imports. Pure: WebCrypto only, no DOM, no SDK, so the check suite
// proves it under Node.
// ---------------------------------------------------------------------------

export const HEADER = '-----BEGIN MEGOLM SESSION DATA-----'
export const TRAILER = '-----END MEGOLM SESSION DATA-----'
// The count Element uses. A file sealed with fewer is still read: the count
// travels in the file.
export const KDF_ROUNDS = 500000
// The most a file may ask for. The count is read from the file before any
// check can tell a damaged file from a good one, and each round is real work:
// a damaged count of four billion would hold the tab for hours. Twenty times
// Element's count still opens in seconds.
export const MAX_KDF_ROUNDS = 10_000_000
// Shorter than this is refused at sealing; the file outlives the session.
export const MIN_PASSPHRASE = 8
const LINE = 96

export type KeyFileRead =
  | { ok: true; json: string }
  | { ok: false; reason: KeyFileRefusal }

export type KeyFileRefusal = 'needs-passphrase' | 'wrong-passphrase' | 'not-a-key-file' | 'too-many-rounds'

// What a person is told for each refusal.
export function keyFileRefusalText(reason: KeyFileRefusal): string {
  switch (reason) {
    case 'needs-passphrase': return 'This export is locked. Enter the passphrase it was saved with.'
    case 'wrong-passphrase': return 'That passphrase does not open this export. Check it and try again.'
    case 'not-a-key-file': return 'This file is not a room-key export.'
    case 'too-many-rounds': return 'This export asks for far more work to open than any key export needs, so it is damaged or was not made by a Matrix app. It was not opened. Use another copy of the export.'
  }
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('This browser has no WebCrypto, so the export cannot be sealed. Use a current browser over https.')
  return s
}

async function deriveKeys(passphrase: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<{ aes: CryptoKey; mac: CryptoKey }> {
  const s = subtle()
  const base = await s.importKey('raw', new TextEncoder().encode(passphrase), { name: 'PBKDF2' }, false, ['deriveBits'])
  const bits = new Uint8Array(await s.deriveBits({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-512' }, base, 512))
  const aes = await s.importKey('raw', bits.slice(0, 32), { name: 'AES-CTR' }, false, ['encrypt', 'decrypt'])
  const mac = await s.importKey('raw', bits.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  return { aes, mac }
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(text.replace(/\s+/g, ''))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

// Seal an export (the SDK's JSON) under a passphrase. Refuses a short one
// rather than writing a file that a guess opens.
export async function sealKeyFile(json: string, passphrase: string, rounds = KDF_ROUNDS): Promise<string> {
  if (passphrase.length < MIN_PASSPHRASE) {
    throw new Error(`The passphrase must be at least ${MIN_PASSPHRASE} characters; choose a longer one.`)
  }
  const s = subtle()
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(16))
  iv[8] &= 0x7f
  const { aes, mac } = await deriveKeys(passphrase, salt, rounds)
  const cipher = new Uint8Array(await s.encrypt({ name: 'AES-CTR', counter: iv, length: 64 }, aes, new TextEncoder().encode(json)))
  const body = new Uint8Array(1 + 16 + 16 + 4 + cipher.length + 32)
  body[0] = 1
  body.set(salt, 1)
  body.set(iv, 17)
  new DataView(body.buffer).setUint32(33, rounds, false)
  body.set(cipher, 37)
  const tag = new Uint8Array(await s.sign('HMAC', mac, body.subarray(0, 37 + cipher.length)))
  body.set(tag, 37 + cipher.length)
  const b64 = toBase64(body)
  const lines: string[] = []
  for (let i = 0; i < b64.length; i += LINE) lines.push(b64.slice(i, i + LINE))
  return `${HEADER}\n${lines.join('\n')}\n${TRAILER}\n`
}

export function isSealed(text: string): boolean {
  return text.trimStart().startsWith(HEADER)
}

// Read either form back to the SDK's JSON. A sealed file is opened only when
// its HMAC checks out under the passphrase given; a clear file must be a JSON
// array, which is what the SDK writes and what it imports.
export async function openKeyFile(text: string, passphrase?: string): Promise<KeyFileRead> {
  if (!isSealed(text)) {
    try {
      return Array.isArray(JSON.parse(text)) ? { ok: true, json: text } : { ok: false, reason: 'not-a-key-file' }
    } catch {
      return { ok: false, reason: 'not-a-key-file' }
    }
  }
  if (!passphrase) return { ok: false, reason: 'needs-passphrase' }
  const start = text.indexOf(HEADER) + HEADER.length
  const end = text.indexOf(TRAILER, start)
  if (end < 0) return { ok: false, reason: 'not-a-key-file' }
  const body = fromBase64(text.slice(start, end))
  if (!body || body.length < 1 + 16 + 16 + 4 + 32 || body[0] !== 1) return { ok: false, reason: 'not-a-key-file' }
  const salt = body.slice(1, 17)
  const iv = body.slice(17, 33)
  const rounds = new DataView(body.buffer, body.byteOffset).getUint32(33, false)
  if (rounds < 1) return { ok: false, reason: 'not-a-key-file' }
  if (rounds > MAX_KDF_ROUNDS) return { ok: false, reason: 'too-many-rounds' }
  const cipher = body.slice(37, body.length - 32)
  const tag = body.slice(body.length - 32)
  const s = subtle()
  const { aes, mac } = await deriveKeys(passphrase, salt, rounds)
  if (!(await s.verify('HMAC', mac, tag, body.subarray(0, body.length - 32)))) return { ok: false, reason: 'wrong-passphrase' }
  const plain = await s.decrypt({ name: 'AES-CTR', counter: iv, length: 64 }, aes, cipher)
  return { ok: true, json: new TextDecoder().decode(plain) }
}
