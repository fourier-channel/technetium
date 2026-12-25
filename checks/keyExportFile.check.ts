// Checks the room-key export file: what leaves the browser when someone saves
// their keys before a reset.
//
// A saved export outlives every sign-out and purge (Downloads, a synced drive,
// a backup), so it must never be written in the clear. src/client/keyExportFile.ts
// seals it under a passphrase in the standard Matrix key export format. This
// check proves:
//   - interop: Element's own known-answer file opens with its passphrase, and
//     an independent decoder written here on node:crypto opens what we seal;
//   - the seal: no key material in the clear, the HMAC refuses a wrong
//     passphrase and a tampered byte, the IV's bit 63 is clear, the round count
//     is Element's by default, a short passphrase is refused with its remedy;
//   - reading: a clear JSON array (an older export) still imports, anything
//     else is not a key file;
//   - the wiring: cryptoReset hands the UI only the sealed form, import takes
//     both, and the Encryption options page downloads the sealed file behind
//     two matching password fields.
import { createDecipheriv, createHmac, pbkdf2Sync, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const ROOT = new URL('../', import.meta.url).pathname

let mod: typeof import('../src/client/keyExportFile.ts') | null = null
try {
  mod = await import('../src/client/keyExportFile.ts')
} catch (err) {
  check('keyExportFile.ts exists and loads', false, (err as Error).message)
}

// Made-up key material: shaped like the SDK's export, belongs to nobody.
const SESSION_KEY = 'AQAAAABmYWtlLWtleS1tYXRlcmlhbC1mb3ItdGhlLWNoZWNrLW9ubHk'
const JSON_EXPORT = JSON.stringify([{
  algorithm: 'm.megolm.v1.aes-sha2',
  room_id: '!made-up-room:example.test',
  sender_key: 'c2VuZGVyLWtleS1tYWRlLXVw',
  session_id: 'c2Vzc2lvbi1pZC1tYWRlLXVw',
  session_key: SESSION_KEY,
  sender_claimed_keys: {},
  forwarding_curve25519_key_chain: [],
}])
const PASS = 'correct horse battery'
const FAST = 1000 // rounds for the many-seal checks; the default is checked once

// Element's published test vector (matrix-react-sdk MegolmExportEncryption
// tests): passphrase "password", 10 rounds, plaintext "plain".
const ELEMENT_KAT = '-----BEGIN MEGOLM SESSION DATA-----\n'
  + 'AXNhbHRzYWx0c2FsdHNhbHSIiIiIiIiIiIiIiIiIiIiIAAAACmIRUW2OjZ3L2l6j9h0lHlV3M2dx\n'
  + 'cissyYBxjsfsAndErh065A8=\n'
  + '-----END MEGOLM SESSION DATA-----'

// An independent reader of the format, on node:crypto rather than WebCrypto,
// so a seal that only our own opener could read fails here.
function nodeOpen(text: string, passphrase: string): string | null {
  const m = /-----BEGIN MEGOLM SESSION DATA-----\n([\s\S]*?)\n-----END MEGOLM SESSION DATA-----/.exec(text)
  if (!m) return null
  const body = Buffer.from(m[1].replace(/\s+/g, ''), 'base64')
  if (body[0] !== 1) return null
  const salt = body.subarray(1, 17)
  const iv = body.subarray(17, 33)
  const rounds = body.readUInt32BE(33)
  const cipher = body.subarray(37, body.length - 32)
  const tag = body.subarray(body.length - 32)
  const keys = pbkdf2Sync(passphrase, salt, rounds, 64, 'sha512')
  const want = createHmac('sha256', keys.subarray(32, 64)).update(body.subarray(0, body.length - 32)).digest()
  if (!timingSafeEqual(want, tag)) return null
  const d = createDecipheriv('aes-256-ctr', keys.subarray(0, 32), iv)
  return Buffer.concat([d.update(cipher), d.final()]).toString('utf8')
}

function bodyOf(text: string): Buffer {
  const m = /-----BEGIN MEGOLM SESSION DATA-----\n([\s\S]*?)\n-----END MEGOLM SESSION DATA-----/.exec(text)
  return Buffer.from((m?.[1] ?? '').replace(/\s+/g, ''), 'base64')
}

if (mod) {
  const { sealKeyFile, openKeyFile, isSealed, HEADER, TRAILER, KDF_ROUNDS, MIN_PASSPHRASE } = mod

  console.log('\n-- interop --')
  const kat = await openKeyFile(ELEMENT_KAT, 'password')
  check("Element's known-answer file opens with its passphrase", kat.ok && kat.json === 'plain', kat)
  const katWrong = await openKeyFile(ELEMENT_KAT, 'passwork')
  check("Element's file refuses a wrong passphrase", !katWrong.ok && katWrong.reason === 'wrong-passphrase', katWrong)
  check('the node:crypto reader agrees on the known-answer file', nodeOpen(ELEMENT_KAT, 'password') === 'plain')

  const sealed = await sealKeyFile(JSON_EXPORT, PASS, FAST)
  check('an independent node:crypto reader opens what we seal', nodeOpen(sealed, PASS) === JSON_EXPORT)
  const back = await openKeyFile(sealed, PASS)
  check('seal then open gives back the export exactly', back.ok && back.json === JSON_EXPORT)

  console.log('\n-- the seal --')
  check('the file starts with the format header', sealed.startsWith(HEADER + '\n') && isSealed(sealed))
  check('the file ends with the format trailer', sealed.trimEnd().endsWith(TRAILER))
  const inner = sealed.trim().split('\n').slice(1, -1)
  check('base64 lines are at most 96 characters', inner.length > 0 && inner.every((l) => l.length <= 96 && /^[A-Za-z0-9+/=]+$/.test(l)))
  check('no key material is readable in the file', !sealed.includes(SESSION_KEY) && !sealed.includes('session_key') && !sealed.includes('made-up-room'))
  const raw = bodyOf(sealed)
  check('no key material is in the decoded body either', !raw.includes(Buffer.from(SESSION_KEY)) && !raw.includes(Buffer.from('session_key')))
  check('the body is version 1 and carries its round count', raw[0] === 1 && raw.readUInt32BE(33) === FAST)

  const dflt = await sealKeyFile('[]', PASS)
  check('the default round count is 500000, as Element uses', KDF_ROUNDS === 500000 && bodyOf(dflt).readUInt32BE(33) === 500000)

  let ivBitClear = true
  let saltsDiffer = true
  const salts = new Set<string>()
  for (let i = 0; i < 64; i++) {
    const b = bodyOf(await sealKeyFile('[]', PASS, 1))
    if ((b[17 + 8] & 0x80) !== 0) ivBitClear = false
    const s = b.subarray(1, 17).toString('hex')
    if (salts.has(s)) saltsDiffer = false
    salts.add(s)
  }
  check("the IV's bit 63 is clear in every one of 64 seals", ivBitClear)
  check('every seal has a fresh salt', saltsDiffer && salts.size === 64)

  const nope = await openKeyFile(sealed)
  check('a sealed file without a passphrase asks for one', !nope.ok && nope.reason === 'needs-passphrase', nope)
  const wrong = await openKeyFile(sealed, PASS + 'x')
  check('a wrong passphrase is refused', !wrong.ok && wrong.reason === 'wrong-passphrase', wrong)

  // Flip one ciphertext byte and re-encode: the HMAC must catch it.
  const t = Buffer.from(raw)
  t[40] ^= 0x01
  const tampered = `${HEADER}\n${t.toString('base64')}\n${TRAILER}\n`
  const tam = await openKeyFile(tampered, PASS)
  check('a tampered byte is refused, not decrypted', !tam.ok && tam.reason === 'wrong-passphrase', tam)

  let shortMsg = ''
  try { await sealKeyFile(JSON_EXPORT, 'x'.repeat(MIN_PASSPHRASE - 1), FAST) } catch (err) { shortMsg = (err as Error).message }
  check('a short passphrase is refused with its remedy', MIN_PASSPHRASE === 8 && /at least 8 characters; choose a longer one/.test(shortMsg), shortMsg)

  console.log('\n-- reading --')
  const clear = await openKeyFile(JSON_EXPORT)
  check('a clear JSON array (an older export) still reads', clear.ok && clear.json === JSON_EXPORT)
  for (const [label, text] of [['a JSON object', '{"a":1}'], ['garbage', 'not json at all'], ['an empty file', '']] as const) {
    const r = await openKeyFile(text)
    check(`${label} is not a key file`, !r.ok && r.reason === 'not-a-key-file', r)
  }
  const noTrailer = await openKeyFile(`${HEADER}\nAAAA\n`, PASS)
  check('a header with no trailer is not a key file', !noTrailer.ok && noTrailer.reason === 'not-a-key-file', noTrailer)
  const shortBody = await openKeyFile(`${HEADER}\nAQID\n${TRAILER}`, PASS)
  check('a body too short to hold the format is not a key file', !shortBody.ok && shortBody.reason === 'not-a-key-file', shortBody)
  const v2 = Buffer.from(raw); v2[0] = 2
  const badVer = await openKeyFile(`${HEADER}\n${v2.toString('base64')}\n${TRAILER}`, PASS)
  check('an unknown version is not a key file', !badVer.ok && badVer.reason === 'not-a-key-file', badVer)
}

console.log('\n-- the reset module --')
let reset: typeof import('../src/client/cryptoReset.ts') | null = null
try {
  reset = await import('../src/client/cryptoReset.ts')
} catch (err) {
  check('cryptoReset.ts loads', false, (err as Error).message)
}
if (reset && mod) {
  const imported: string[] = []
  const fake = {
    getCrypto: () => ({
      exportRoomKeysAsJson: async () => JSON_EXPORT,
      importRoomKeysAsJson: async (j: string) => { imported.push(j) },
    }),
  } as unknown as Parameters<typeof reset.exportRoomKeys>[0]
  const noCrypto = { getCrypto: () => undefined } as unknown as Parameters<typeof reset.exportRoomKeys>[0]

  const exportFile = (reset as Record<string, unknown>).exportRoomKeyFile as
    ((c: unknown, p: string) => Promise<string | null>) | undefined
  check('cryptoReset exports exportRoomKeyFile', typeof exportFile === 'function')
  if (exportFile) {
    const file = await exportFile(fake, PASS)
    check('exportRoomKeyFile returns a sealed file', typeof file === 'string' && mod.isSealed(file))
    check('the sealed file carries no key in the clear', typeof file === 'string' && !file.includes(SESSION_KEY))
    check('the sealed file opens to the export', typeof file === 'string' && nodeOpen(file, PASS) === JSON_EXPORT)
    check('a short passphrase gives no file', (await exportFile(fake, 'short')) === null)
    check('no crypto gives no file', (await exportFile(noCrypto, PASS)) === null)

    const imp = reset.importRoomKeys as unknown as (c: unknown, t: string, p?: string) => Promise<unknown>
    const r1 = await imp(fake, file ?? '', PASS) as { ok: boolean }
    check('import takes the sealed file with its passphrase', r1?.ok === true && imported.at(-1) === JSON_EXPORT, r1)
    const r2 = await imp(fake, file ?? '', 'wrong passphrase') as { ok: boolean; reason?: string }
    check('import refuses a wrong passphrase by name', r2?.ok === false && r2.reason === 'wrong-passphrase', r2)
    const r3 = await imp(fake, file ?? '') as { ok: boolean; reason?: string }
    check('import of a sealed file without a passphrase asks for one', r3?.ok === false && r3.reason === 'needs-passphrase', r3)
    const before = imported.length
    const r4 = await imp(fake, JSON_EXPORT) as { ok: boolean }
    check('import still takes a clear JSON export', r4?.ok === true && imported.length === before + 1)
    const r5 = await imp(fake, 'garbage') as { ok: boolean; reason?: string }
    check('import of garbage is not a key file', r5?.ok === false && r5.reason === 'not-a-key-file', r5)
  }
}

console.log('\n-- the Encryption options page --')
const ui = readFileSync(`${ROOT}src/ui/EncryptionOptions.tsx`, 'utf8')
const doExport = /const doExport = async \(\) => \{([\s\S]*?)\n {8}\}/.exec(ui)?.[1] ?? ''
check('doExport is found', doExport.length > 0)
check('doExport seals through exportRoomKeyFile', /exportRoomKeyFile\(client, exportPass\)/.test(doExport))
check('doExport never downloads the clear export', !/exportRoomKeys\(/.test(doExport) && !/\.json[`'"]/.test(doExport) && !/application\/json/.test(doExport))
check('the page does not import the clear exporter', !/\bexportRoomKeys\b/.test(ui))
check('doExport refuses without a confirmed passphrase', /if \(!passOk\) return/.test(doExport))
check('passOk needs the minimum length and a match',
  /const passOk = exportPass\.length >= MIN_PASSPHRASE && exportPass === exportPass2/.test(ui))
const pwInputs = ui.match(/type="password"\s+autoComplete="new-password"/g) ?? []
check('two password fields take the passphrase', pwInputs.length === 2, pwInputs.length)
check('the save button waits for the passphrase', /disabled=\{resetBusy \|\| !passOk\} onClick=\{\(\) => \{ void doExport\(\) \}\}/.test(ui))

// A damaged round count is refused before any work is spent on it. The count
// is read from the file ahead of the HMAC, so without a ceiling a count of four
// billion holds the tab for hours. Each case races a two-second timer: a run
// that starts deriving loses the race and fails by name.
{
  const m = mod as Record<string, unknown> | null
  const MAX = m?.MAX_KDF_ROUNDS as number | undefined
  check('the ceiling is ten million rounds', MAX === 10_000_000, MAX)
  const reasonText = m?.keyFileRefusalText as ((r: string) => string) | undefined
  const said = reasonText ? reasonText('too-many-rounds') : ''
  check('a too-many-rounds refusal has a plain sentence', /damaged/.test(said) && /not opened/.test(said), said)
  if (mod) {
    const sealed = await mod.sealKeyFile('[]', 'correct horse battery', 1000)
    const recount = (n: number): string => {
      const b64 = sealed.slice(sealed.indexOf(mod!.HEADER) + mod!.HEADER.length, sealed.indexOf(mod!.TRAILER)).replace(/\s+/g, '')
      const body = Buffer.from(b64, 'base64')
      body.writeUInt32BE(n, 33)
      return `${mod!.HEADER}\n${body.toString('base64')}\n${mod!.TRAILER}\n`
    }
    const race = async (text: string) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<'timeout'>(res => { timer = setTimeout(() => res('timeout'), 2000) })
      const out = await Promise.race([mod!.openKeyFile(text, 'correct horse battery').catch((e: unknown) => ({ ok: false as const, threw: String(e) })), timeout])
      clearTimeout(timer)
      return out
    }
    for (const n of [0xffffffff, 10_000_001, 20_000_000]) {
      const out = await race(recount(n))
      check(`a file asking ${n} rounds is refused at once`, out !== 'timeout' && !out.ok && 'reason' in out && out.reason === 'too-many-rounds', out)
    }
    const fine = await race(recount(1000))
    check('the same file at its own count still opens', fine !== 'timeout' && fine.ok, fine)
  }
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
