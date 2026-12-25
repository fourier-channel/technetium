// Why a send failed, in the user's terms.
//
// Matrix errcodes are precise and useless to a person. The three that actually
// happen get their own sentence; everything else says what is known without
// pretending to know more, because "something went wrong" and a raw
// M_UNKNOWN are equally unactionable.
//
// Pure, so the harness can check every branch (O-tp9).

// The server bounds how much one account may upload in a window (Synapse's
// per-user media limits). It answers 403 with this errcode, so it must be
// tested before the 403 branch, or a person who uploaded a lot is told they
// lack permission. One sentence, used by every upload surface (D-tc01).
export const UPLOAD_LIMIT_SENTENCE =
  'You have uploaded a lot in a short time, so the server is holding new uploads for now. Try again later.'

// A stage wrapper (BackgroundStageError, AttachmentStageError) keeps the
// server's answer as its cause, so one level of cause is looked through.
export function isUploadLimit(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const e = err as { errcode?: unknown; cause?: unknown }
  if (e.errcode === 'M_USER_LIMIT_EXCEEDED') return true
  const c = e.cause
  return typeof c === 'object' && c !== null && (c as { errcode?: unknown }).errcode === 'M_USER_LIMIT_EXCEEDED'
}

export function describeSendFailure(err: unknown): string {
  const e = err as { errcode?: unknown; httpStatus?: unknown; message?: unknown } | null
  const code = typeof e?.errcode === 'string' ? e.errcode : ''
  const status = typeof e?.httpStatus === 'number' ? e.httpStatus : 0

  if (code === 'M_LIMIT_EXCEEDED') {
    return 'Sending too fast -- the server asked us to wait. Try again in a moment.'
  }
  if (isUploadLimit(err)) return UPLOAD_LIMIT_SENTENCE
  if (code === 'M_TOO_LARGE' || status === 413) {
    return 'That file is larger than this server accepts.'
  }
  if (code === 'M_FORBIDDEN' || status === 403) {
    return 'You do not have permission to post here.'
  }
  // An encrypted room that has no encryptor cannot send at all, and the SDK
  // says so in prose rather than an errcode.
  if (typeof e?.message === 'string' && /unconfigured room|encrypt/i.test(e.message)) {
    return 'This room is encrypted and encryption is not ready in this session yet. Reload and try again.'
  }
  if (status === 0 && !code) {
    return 'Could not reach the server. Your message has been kept.'
  }
  return `The server refused it${code ? ` (${code})` : ''}. Your message has been kept.`
}
