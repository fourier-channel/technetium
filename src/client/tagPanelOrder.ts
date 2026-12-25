// The order of the tags in an open tag popup (board post 3841).
//
// THE RULE: a tag that has been drawn does not move again while the popup is
// open. Someone reaching for one tag must not press another because the
// booru's answer landed and re-sorted the list under the pointer (measured on
// a161c6b: 23 to 28 tags moved, up to 400 px).
//
// So the popup draws ONE order, once, and keeps it for as long as it is open.
// A later answer may:
//   - colour a tag in place (its category changed: same name, same slot),
//   - mark a tag gone in place (the booru no longer has it: it stays, inert,
//     until the popup closes),
//   - add tags AFTER the ones shown, at the end of the list.
// Sorting into the creator shelf happens at the next opening.
//
// Keyed by NAME, not tagKey: tagKey carries the category, and a category
// change is exactly the update that must keep its slot.
import type { MediaTag } from './mediaTags'

export interface PanelSlot {
  tag: MediaTag
  // The booru no longer has it. Drawn in place, inert, until the next opening.
  gone: boolean
  // Arrived after the first draw; appended, never inserted.
  added: boolean
}

export interface PanelOrder {
  shelf: PanelSlot[]
  flow: PanelSlot[]
  // Drawn from the booru's own answer (true) or from Matrix's copy because the
  // answer was late (false). Only the second case can be sorted better at the
  // next opening, and the shelf says so.
  live: boolean
}

const slot = (tag: MediaTag): PanelSlot => ({ tag, gone: false, added: false })

export function firstOrder(shelf: readonly MediaTag[], flow: readonly MediaTag[], live: boolean): PanelOrder {
  return { shelf: shelf.map(slot), flow: flow.map(slot), live }
}

function sameTag(a: MediaTag, b: MediaTag): boolean {
  return a.name === b.name && a.category === b.category && a.url === b.url && a.score === b.score &&
    a.provenance === b.provenance && a.lamp === b.lamp
}

/**
 * The order after the tag set changed while the popup is open. `now` is the
 * whole current set; its order matters only for tags new to this opening,
 * which are appended in it. Returns `prev` itself when nothing a reader could
 * see changed, so a caller holding it in state does not loop.
 */
export function nextOrder(prev: PanelOrder, now: readonly MediaTag[]): PanelOrder {
  const byName = new Map(now.map((t) => [t.name, t]))
  const seen = new Set<string>()
  let changed = false
  const carry = (s: PanelSlot): PanelSlot => {
    seen.add(s.tag.name)
    const cur = byName.get(s.tag.name)
    if (!cur) {
      if (s.gone) return s
      changed = true
      return { ...s, gone: true }
    }
    if (!s.gone && sameTag(cur, s.tag)) return s
    changed = true
    return { tag: cur, gone: false, added: s.added }
  }
  const shelf = prev.shelf.map(carry)
  const flow = prev.flow.map(carry)
  for (const t of now) {
    if (seen.has(t.name)) continue
    seen.add(t.name)
    changed = true
    flow.push({ tag: t, gone: false, added: true })
  }
  return changed ? { shelf, flow, live: prev.live } : prev
}

/** Every slot, in drawn order: the shelf, then the rest. */
export function slotsInOrder(o: PanelOrder): PanelSlot[] {
  return [...o.shelf, ...o.flow]
}

// How long an opening waits for the booru's answer before drawing Matrix's
// copy instead. Never both orders in one opening: inside the wait nothing is
// drawn but a reading line, so whichever arrives first is the only order.
//
// What was measured (board post 3841): the route's round trip from the dev
// box, refused for want of a session, is about 105 ms at the median and
// 115 ms at p90 (15 tries). The signed-in read itself could not be timed:
// the probe account reaches no picture. And the line asks the booru the
// moment it comes on screen, so by the time someone presses the opener the
// answer has usually landed and there is no wait at all. 700 ms is six times
// the measured floor, room for a slower network and the tag query, and short
// enough that a slow booru does not leave a blank popup. Revisit it with the
// booru's own timing for the route.
export const LIVE_WAIT_MS = 700
