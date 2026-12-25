import type { MatrixClient, MatrixEvent } from 'matrix-js-sdk'

// ---------------------------------------------------------------------------
// W5.1 -- message search.
//
// Server-side /search is the real thing: it reaches the whole history, not the
// slice this client happens to have loaded. But it is optional -- a homeserver
// can decline it, and some do -- so the capability is probed once and cached,
// and the fallback is an honest CLIENT-SIDE filter over loaded events.
//
// The fallback is labelled as partial everywhere it surfaces. A search that
// quietly only covers the last 60 messages is worse than no search: it answers
// "not found" with total confidence about a room it has barely read.
//
// Encrypted rooms are the same case from the other side. The server holds
// only ciphertext for them, so its /search never returns a word said there:
// a search in an encrypted DM answered "No matches" for anything, with that
// same confidence (E2EE_EVERYWHERE research, 2026-11-29). So every encrypted
// room in scope is searched HERE, over the messages this browser has already
// decrypted -- nothing leaves the browser -- and the outcome says, in words,
// that those rooms were searched only that far (encryptedNote).
// ---------------------------------------------------------------------------

export type SearchScope = 'room' | 'all'

export interface SearchHit {
  eventId: string
  roomId: string
  sender: string
  ts: number
  body: string
}

export interface SearchOutcome {
  hits: SearchHit[]
  // 'server' = whole history. 'local' = only what this client has loaded.
  source: 'server' | 'local'
  // Set when the server declined, so the UI can say why it is showing less.
  degradedReason?: string
  // Set when encrypted rooms were in scope: they were searched over loaded
  // messages only, whatever the server could do for the rest.
  encryptedNote?: string
}

// Cached per client instance. `undefined` = not yet probed.
const serverSearchSupported = new WeakMap<MatrixClient, boolean>()

function hitFromEvent(ev: MatrixEvent): SearchHit | null {
  const content = ev.getContent()
  const body = typeof content.body === 'string' ? content.body : ''
  const eventId = ev.getId()
  const roomId = ev.getRoomId()
  if (!eventId || !roomId || !body) return null
  return { eventId, roomId, sender: ev.getSender() ?? '', ts: ev.getTs(), body }
}

// Search the loaded timelines. Bounded and honest: this is what the client can
// see, never a claim about the room.
export function searchLoaded(
  client: MatrixClient,
  term: string,
  scope: SearchScope,
  roomId: string | null,
  limit = 50,
  onlyRooms?: ReadonlySet<string>,
): SearchHit[] {
  const q = term.trim().toLowerCase()
  if (!q) return []
  const rooms =
    scope === 'room'
      ? [roomId ? client.getRoom(roomId) : null].filter(Boolean)
      : client.getRooms().filter((r) => r.getMyMembership() === 'join')

  const hits: SearchHit[] = []
  for (const room of rooms) {
    if (!room) continue
    if (onlyRooms && !onlyRooms.has(room.roomId)) continue
    for (const ev of room.getLiveTimeline().getEvents()) {
      if (ev.getType() !== 'm.room.message' || ev.isRedacted()) continue
      const hit = hitFromEvent(ev)
      if (hit && hit.body.toLowerCase().includes(q)) hits.push(hit)
    }
  }
  // Newest first -- a search for something recent should not make you scroll.
  hits.sort((a, b) => b.ts - a.ts)
  return hits.slice(0, limit)
}

// The joined rooms in scope whose messages the server cannot read. A room
// whose state is not loaded is not claimed either way.
export function encryptedRoomsInScope(client: MatrixClient, scope: SearchScope, roomId: string | null): Set<string> {
  const rooms = scope === 'room'
    ? [roomId ? client.getRoom(roomId) : null]
    : client.getRooms().filter((r) => r.getMyMembership() === 'join')
  const out = new Set<string>()
  for (const r of rooms) if (r && r.hasEncryptionStateEvent()) out.add(r.roomId)
  return out
}

// What the panel says when encrypted rooms were in scope.
export function encryptedNote(count: number, scope: SearchScope): string | undefined {
  if (count <= 0) return undefined
  if (scope === 'room') {
    return 'This conversation is encrypted, so the server cannot search it. Showing matches from messages loaded here only -- not a complete search.'
  }
  const readable = ' The search words were sent to the server for the readable rooms.'
  return count === 1
    ? '1 encrypted conversation cannot be searched on the server; its matches come from messages loaded here only.' + readable
    : `${count} encrypted conversations cannot be searched on the server; their matches come from messages loaded here only.` + readable
}

export async function search(
  client: MatrixClient,
  term: string,
  scope: SearchScope,
  roomId: string | null,
): Promise<SearchOutcome> {
  const query = term.trim()
  if (!query) return { hits: [], source: 'local' }

  // A search inside one conversation never sends its words to the server
  // unless that conversation is known here and readable by the server. An
  // encrypted DM is searched in the messages loaded here, and so is a room
  // whose state has not loaded: the words a person types into an encrypted
  // conversation's search box stay on this device.
  if (scope === 'room') {
    const room = roomId ? client.getRoom(roomId) : null
    if (!room || room.hasEncryptionStateEvent()) {
      return {
        hits: room ? searchLoaded(client, query, scope, roomId) : [],
        source: 'local',
        encryptedNote: room ? encryptedNote(1, scope) : undefined,
      }
    }
  }

  // Probed once per client: asking on every keystroke would turn a server that
  // does not support search into a stream of failing requests.
  if (serverSearchSupported.get(client) !== false) {
    try {
      const res = await client.searchMessageText({
        query,
        ...(scope === 'room' && roomId ? { keys: undefined } : {}),
      })
      serverSearchSupported.set(client, true)

      const results = res?.search_categories?.room_events?.results ?? []
      const hits: SearchHit[] = []
      for (const r of results) {
        const raw = r?.result
        if (!raw) continue
        const body = typeof raw.content?.body === 'string' ? raw.content.body : ''
        if (!raw.event_id || !raw.room_id || !body) continue
        // Room scope is filtered here: searchMessageText has no room filter,
        // and asking the server for everything then narrowing is still a whole-
        // history search, which is the point.
        if (scope === 'room' && roomId && raw.room_id !== roomId) continue
        hits.push({
          eventId: raw.event_id,
          roomId: raw.room_id,
          sender: raw.sender ?? '',
          ts: raw.origin_server_ts ?? 0,
          body,
        })
      }
      const encrypted = encryptedRoomsInScope(client, scope, roomId)
      if (encrypted.size > 0) {
        const seen = new Set(hits.map((h) => h.eventId))
        for (const h of searchLoaded(client, query, scope, roomId, 50, encrypted)) if (!seen.has(h.eventId)) hits.push(h)
      }
      hits.sort((a, b) => b.ts - a.ts)
      return { hits, source: 'server', encryptedNote: encryptedNote(encrypted.size, scope) }
    } catch (err) {
      const e = err as { httpStatus?: number; errcode?: string; message?: string }
      // Only a capability failure disables it permanently. A rate limit or a
      // network blip must not convince us the server cannot search.
      const capabilityFailure =
        e?.httpStatus === 404 ||
        e?.httpStatus === 501 ||
        e?.errcode === 'M_UNRECOGNIZED' ||
        e?.errcode === 'M_UNKNOWN'
      if (capabilityFailure) serverSearchSupported.set(client, false)

      return {
        hits: searchLoaded(client, query, scope, roomId),
        source: 'local',
        degradedReason: capabilityFailure
          ? 'This server does not support message search.'
          : (e?.message ?? 'Search failed on the server.'),
      }
    }
  }

  return {
    hits: searchLoaded(client, query, scope, roomId),
    source: 'local',
    degradedReason: 'This server does not support message search.',
  }
}
