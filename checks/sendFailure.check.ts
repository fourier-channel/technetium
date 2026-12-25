// Checks for what a failed send tells the user.
//
// Until 2026-09-09 it told them nothing: the reason went to console.error and
// the message went back in the composer, which is indistinguishable from one
// they forgot to send. So they press Send again and hit the same wall.
import { describeSendFailure } from '../src/client/sendFailure.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const says = (e: unknown) => describeSendFailure(e)

console.log('== the ones that actually happen')
check('rate limiting says to wait',
  /wait|moment/i.test(says({ errcode: 'M_LIMIT_EXCEEDED' })))
check('too large names the file, not the server',
  /larger|size/i.test(says({ errcode: 'M_TOO_LARGE' })))
check('a 413 counts as too large even without an errcode',
  /larger/i.test(says({ httpStatus: 413 })))
check('forbidden says permission',
  /permission/i.test(says({ errcode: 'M_FORBIDDEN' })))
check('an unready encryptor says to reload, since that is the fix',
  /reload/i.test(says({ message: 'Cannot encrypt event in unconfigured room' })))
check('an unreachable server says the message was kept',
  /kept/i.test(says({})))

console.log('\n== nothing is silent')
for (const e of [null, undefined, {}, { errcode: 'M_UNKNOWN' }, { httpStatus: 500 }, new Error('boom'), 'a string']) {
  const out = says(e)
  check(`${JSON.stringify(e)?.slice(0, 22) ?? String(e)} produces a sentence`,
    typeof out === 'string' && out.trim().length > 15, { out })
}

console.log('\n== it never blames the user for a server fault')
check('an unknown errcode is quoted, not paraphrased into a guess',
  says({ errcode: 'M_WEIRD' }).includes('M_WEIRD'))
check('no raw error object leaks into the sentence',
  !/\[object Object\]|undefined/.test(says({ errcode: 'M_WEIRD' })))

console.log('\n== an upload over the account limit is said plainly, on every upload surface')
{
  // Synapse's per-user media limit answers 403 M_USER_LIMIT_EXCEEDED. Made-up
  // shape matching the MatrixError the SDK builds from that answer.
  const limit = { errcode: 'M_USER_LIMIT_EXCEEDED', httpStatus: 403, data: { error: 'Media upload limit exceeded' }, message: 'MatrixError: [403] Media upload limit exceeded' }
  let mod: { isUploadLimit?: (e: unknown) => boolean; UPLOAD_LIMIT_SENTENCE?: string } = {}
  try { mod = await import('../src/client/sendFailure.ts') } catch { /* named below */ }
  const sentence = mod.UPLOAD_LIMIT_SENTENCE ?? ''
  check('the upload-limit sentence exists and names when to try again', /try again later/i.test(sentence))
  check('a message send over the limit says so, not "permission"',
    says(limit) === sentence && !/permission/i.test(says(limit)), { out: says(limit) })
  check('a plain 403 still says permission', /permission/i.test(says({ errcode: 'M_FORBIDDEN', httpStatus: 403 })))
  check('a 403 with no errcode still says permission', /permission/i.test(says({ httpStatus: 403 })))
  const isLimit = mod.isUploadLimit ?? (() => false)
  check('the rate limit (M_LIMIT_EXCEEDED) is not the upload limit', !isLimit({ errcode: 'M_LIMIT_EXCEEDED', httpStatus: 429 }))
  check('null, a string and a bare 403 are not the upload limit',
    !isLimit(null) && !isLimit('M_USER_LIMIT_EXCEEDED') && !isLimit({ httpStatus: 403 }))
  check('a stage wrapper holding the limit as its cause is the upload limit',
    isLimit(Object.assign(new Error('x stage failed'), { cause: limit })))

  const { AttachmentStageError, describeAttachmentFailure } = await import('../src/client/attachmentUpload.ts')
  const att = describeAttachmentFailure(new AttachmentStageError('upload', limit))
  check('an attachment upload over the limit says so', sentence !== '' && att === sentence, { out: att })

  const { describeProfileError } = await import('../src/client/profile.ts')
  const pic = describeProfileError(limit, 'picture')
  check('a profile picture over the limit says so, and does not send them to an admin',
    sentence !== '' && pic.includes(sentence) && !/admin/i.test(pic), { out: pic })

  // useDomainBackground loads the SDK runtime, so its describer is read, not run.
  const { readFileSync } = await import('node:fs')
  const bg = readFileSync(new URL('../src/client/useDomainBackground.ts', import.meta.url), 'utf8')
  const body = bg.slice(bg.indexOf('export function describeBackgroundError'))
  const limitAt = body.indexOf('if (isUploadLimit(err)) return')
  const stageAt = body.indexOf("e?.name === 'BackgroundStageError'")
  check('a background upload over the limit is caught before the stage pass-through',
    limitAt > 0 && stageAt > 0 && limitAt < stageAt && /UPLOAD_LIMIT_SENTENCE/.test(body.slice(limitAt, stageAt)))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nALL CHECKS PASSED')
