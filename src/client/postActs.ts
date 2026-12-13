// ---------------------------------------------------------------------------
// Resonance and votes on a booru post, from a picture in Technetium (board
// #1339 item 4, plan #1340, T1). Resonance is the booru's favourite, which
// also upvotes (Developer 2026-12-12).
//
// THE SAME RULES AS THE BOORU'S OWN CARD (chanbooru
// app/interfaces/modulation/javascript/post_card_actions_model.js), so a
// picture in a room and the same post on the booru behave as one object:
//   - resonate     POST   /favorites?post_id=N
//   - un-resonate  DELETE /favorites/N
//   - vote         POST   /posts/N/votes?score=1|-1
//   - unvote       DELETE /post_votes/<vote id>   (no vote id: no write)
//   - after every write, re-read the post rather than guess: a favourite also
//     upvotes, and rate limits and locks can refuse;
//   - the score is shown only once you voted, the resonance count only once
//     you resonate.
// A DELETE rides as a form POST with _method (booruWrite.ts says why); the
// booru confirmed it accepts that from Tc's origin on both routes (#1342 A2).
//
// The state the picture draws from arrives on the per-picture read Tc already
// makes, tag_sources.json, as an "acts" block built by the booru card's own
// code (#1342 A1). Its parser lands when the booru posts the exact shape.
//
// Pure: the check suite loads it without a DOM (O-tp9).
// ---------------------------------------------------------------------------

export type Act = 'resonance' | 'vote'
export type VoteDir = 'up' | 'down'

/** What the viewer has done to the post, as the booru last said. */
export interface PostActs {
  /** May this viewer resonate / vote at all. */
  mayResonate: boolean
  mayVote: boolean
  resonating: boolean
  /** The resonance count; only known (and only shown) while resonating. */
  favCount: number | null
  vote: VoteDir | null
  voteId: string | null
  /** The post's score; only known (and only shown) once voted. */
  score: number | null
}

/** One write to the booru: the verb, the path, and nothing else. */
export interface ActWrite {
  method: 'POST' | 'DELETE'
  path: string
}

/**
 * The write a press asks for, or null when it asks for none. `pressed` is the
 * button's state as drawn (resonating, or this direction voted).
 */
export function actWrite(postId: number, act: Act, pressed: boolean, dir?: VoteDir, voteId?: string | null): ActWrite | null {
  if (!Number.isInteger(postId) || postId <= 0) return null
  const id = encodeURIComponent(String(postId))
  if (act === 'resonance') {
    return pressed ? { method: 'DELETE', path: `/favorites/${id}` } : { method: 'POST', path: `/favorites?post_id=${id}` }
  }
  if (dir !== 'up' && dir !== 'down') return null
  if (pressed) return voteId ? { method: 'DELETE', path: `/post_votes/${encodeURIComponent(voteId)}` } : null
  return { method: 'POST', path: `/posts/${id}/votes?score=${dir === 'up' ? 1 : -1}` }
}

/** What the picture shows from a state: the two counts follow the booru's rule. */
export function actsView(a: PostActs): { resonanceCount: number | null; score: number | null; up: boolean; down: boolean } {
  return {
    resonanceCount: a.resonating ? a.favCount : null,
    score: a.vote ? a.score : null,
    up: a.vote === 'up',
    down: a.vote === 'down',
  }
}

/** A refused or failed write, as a sentence that says what to do. */
export function describeActError(act: Act, err: unknown): string {
  const what = act === 'resonance' ? 'Resonance' : 'Your vote'
  const e = err as { status?: unknown; message?: unknown } | null
  if (e?.status === 401 || e?.status === 403) return `${what} was refused: the booru says you may not do that here. Your level may have changed.`
  if (e?.status === 429) return `${what} was refused: too many too quickly. Wait a moment and try again.`
  if (e?.status === 422) return `${what} was refused by the booru (the post may be locked). Nothing changed.`
  const why = typeof e?.message === 'string' && e.message ? e.message : 'no reason given'
  return `${what} did not go through (${why}). Try again.`
}
