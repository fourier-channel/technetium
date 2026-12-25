// Who may say how a picture is tagged.
//
// A tag event (net.41chan.media.tags) is keyed by the picture's mxc, and the
// client keeps ONE store for every room, keyed by media id. So whoever may
// write that event in any room this client has joined would decide the tags,
// the booru post, the blocklist verdict and the visibility of that picture in
// every other room. Only the bridge writes it, so only the bridge is believed:
//
// - the sender is one of the bridge's accounts (BUR_SENDERS, the same list
//   that may point a card at a BUR or a replacement);
// - it is real room state on the wire. A message event whose decrypted payload
//   claims the tag type and a state key is not state, and getStateKey() would
//   answer from that payload, so the wire type and wire state key are read;
// - the clock is the server's. A writer-chosen updated_at may move a set
//   EARLIER (the booru's own edit time), never past the moment the server
//   received the event: mediaTags.ts parseTagContent clamps it.
//
// Pure, types only from the SDK, so the check suite proves it without a DOM.
import type { MatrixEvent } from 'matrix-js-sdk'
import { BUR_SENDERS } from './booruBur'
import { MEDIA_TAGS_EVENT } from './mediaTags'

/** True when this account may write a tag event that this client believes. */
export function tagWriterTrusted(sender: unknown): boolean {
  return typeof sender === 'string' && BUR_SENDERS.includes(sender)
}

type WireView = Pick<MatrixEvent, 'getWireType' | 'getWireStateKey' | 'isState' | 'getSender'>

/** The state key (the picture's mxc) of a tag event to believe, or null. */
export function trustedTagStateKey(ev: WireView): string | null {
  if (ev.getWireType() !== MEDIA_TAGS_EVENT) return null
  if (!ev.isState()) return null
  if (!tagWriterTrusted(ev.getSender())) return null
  const key = ev.getWireStateKey()
  return typeof key === 'string' && key !== '' ? key : null
}

export interface TrustedTagJson {
  stateKey: string
  content: Record<string, unknown>
  /** origin_server_ts: when the server received it. */
  ts: number
}

/**
 * The same rule for an event read as JSON: the state endpoint asked with
 * format=event answers the whole event, sender included. Null for anything
 * else, including a bare content object (no sender to judge).
 */
export function trustedTagJson(raw: unknown): TrustedTagJson | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Record<string, unknown>
  if (e.type !== MEDIA_TAGS_EVENT) return null
  if (!tagWriterTrusted(e.sender)) return null
  if (typeof e.state_key !== 'string' || e.state_key === '') return null
  if (!e.content || typeof e.content !== 'object') return null
  if (typeof e.origin_server_ts !== 'number' || !Number.isFinite(e.origin_server_ts)) return null
  return { stateKey: e.state_key, content: e.content as Record<string, unknown>, ts: e.origin_server_ts }
}
