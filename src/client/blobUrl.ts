// The ONE place a blob: URL is made.
//
// A blob URL lives in Technetium's own origin. Whatever type the Blob carries
// is the type the browser uses when that URL is opened as a page -- "Open
// image in new tab", a drag to the tab bar, a middle click on a download
// link. A blob typed image/svg+xml or text/html opened that way is a document
// in OUR origin, and its script runs with our storage. The type of anything
// that came from another person (an event's info.mimetype, a server's
// Content-Type) is therefore never trusted here: it is checked against a
// closed list of formats a browser only ever DRAWS or PLAYS, and anything
// else, svg, html and xml included, becomes application/octet-stream, which
// a browser saves and never runs.
//
// Nothing else in src/ may call URL.createObjectURL; checks/blobUrl.check.ts
// reads the tree and fails the gate if anything does.

export const INERT_TYPE = 'application/octet-stream'

// Picture, sound and video formats: decoded by the browser's media stack,
// never parsed as a document. image/svg+xml is deliberately absent -- an SVG
// is an XML document that can carry script.
const INERT_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/webm',
  'audio/flac',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
])

/** The type a blob may carry: the claimed one when it is on the closed list,
 *  otherwise application/octet-stream. Parameters (";codecs=...") and case are
 *  dropped before the comparison, so "IMAGE/SVG+XML; x=1" is still refused. */
export function inertType(claimed: string | null | undefined): string {
  const base = (claimed ?? '').split(';')[0].trim().toLowerCase()
  return INERT_TYPES.has(base) ? base : INERT_TYPE
}

/** Make a blob URL for bytes whose type someone else may have chosen. The
 *  bytes are re-wrapped in a Blob of the inert type, so a Blob that arrived
 *  typed image/svg+xml leaves typed application/octet-stream. The caller
 *  revokes it with URL.revokeObjectURL. */
export function blobUrl(data: Blob | ArrayBuffer | ArrayBufferView, claimedType: string | null | undefined): string {
  const blob = new Blob([data as BlobPart], { type: inertType(claimedType) })
  return URL.createObjectURL(blob)
}

/** The file extension that matches an inert type, for a saved file that has
 *  none of its own. */
export function extensionOf(type: string): string | undefined {
  const base = inertType(type)
  if (base === INERT_TYPE) return undefined
  const sub = base.split('/')[1]
  return sub === 'jpeg' ? 'jpg' : sub === 'quicktime' ? 'mov' : sub === 'mpeg' ? 'mp3' : sub
}
