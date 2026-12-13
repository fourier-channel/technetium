// Resonance and votes from a picture (src/client/postActs.ts, board #1339/#1340
// T1): the same writes as the booru's own card (chanbooru
// post_card_actions_model.js cardWrite), and the same show-only-once rule.
import { actWrite, actsView, describeActError, parseActs, type PostActs } from '../src/client/postActs.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

console.log('== the writes, as the booru card makes them')
check('resonate', same(actWrite(42, 'resonance', false), { method: 'POST', path: '/favorites?post_id=42' }))
check('un-resonate', same(actWrite(42, 'resonance', true), { method: 'DELETE', path: '/favorites/42' }))
check('upvote', same(actWrite(42, 'vote', false, 'up'), { method: 'POST', path: '/posts/42/votes?score=1' }))
check('downvote', same(actWrite(42, 'vote', false, 'down'), { method: 'POST', path: '/posts/42/votes?score=-1' }))
check('unvote by its vote id', same(actWrite(42, 'vote', true, 'up', '7'), { method: 'DELETE', path: '/post_votes/7' }))
check('unvote with no vote id writes nothing', actWrite(42, 'vote', true, 'down', null) === null)
check('a vote with no direction writes nothing', actWrite(42, 'vote', false) === null)
check('no post, no write', actWrite(0, 'resonance', false) === null && actWrite(-1, 'vote', false, 'up') === null && actWrite(1.5, 'resonance', false) === null)

console.log('== what is shown: the score once voted, the count once resonating')
const base: PostActs = { mayResonate: true, mayVote: true, resonating: false, favCount: 9, vote: null, voteId: null, score: 12 }
check('nothing done: no count, no score', same(actsView(base), { resonanceCount: null, score: null, up: false, down: false }))
check('resonating: its count', actsView({ ...base, resonating: true }).resonanceCount === 9)
check('voted down: the score and which way', same(actsView({ ...base, vote: 'down', voteId: '3' }), { resonanceCount: null, score: 12, up: false, down: true }))

console.log('== refusals say what to do')
check('403', /may not do that here/.test(describeActError('vote', { status: 403 })))
check('429', /Wait a moment/.test(describeActError('resonance', { status: 429 })))
check('422', /locked/.test(describeActError('vote', { status: 422 })))
check('anything else names the reason', /\(boom\)/.test(describeActError('resonance', new Error('boom'))))

console.log('== the booru\'s acts block (#1541), foreign input')
const live = { resonating: true, vote: 'up', vote_id: 77, fav_count: 4, score: 10 }
check('the shape as sent', same(parseActs({ acts: live }),
  { mayResonate: true, mayVote: true, resonating: true, favCount: 4, vote: 'up', voteId: '77', score: 10 }))
check('nothing done: nulls as sent', same(parseActs({ acts: { resonating: false, vote: null, vote_id: null, fav_count: null, score: null } }),
  { mayResonate: true, mayVote: true, resonating: false, favCount: null, vote: null, voteId: null, score: null }))
check('absent block: no actions', parseActs({ tags: [] }) === null && parseActs(null) === null && parseActs('x') === null)
check('a hidden count is dropped even if sent', (() => {
  const p = parseActs({ acts: { resonating: false, vote: null, vote_id: null, fav_count: 4, score: 10 } })
  return p !== null && p.favCount === null && p.score === null
})())
check('anything off-shape is no actions', [
  { acts: [] }, { acts: { ...live, resonating: 'yes' } }, { acts: { ...live, vote: 1 } },
  { acts: { ...live, vote: 'sideways' } }, { acts: { ...live, vote_id: '77' } }, { acts: { ...live, vote_id: -1 } },
  { acts: { ...live, vote_id: 1.5 } },
].every((b) => parseActs(b) === null))
check('a vote with no id cannot be taken back: no unvote write', (() => {
  const p = parseActs({ acts: { ...live, vote_id: null } })
  return p !== null && p.voteId === null && actWrite(5, 'vote', true, 'up', p.voteId) === null
})())
check('the parsed id is the unvote path', (() => {
  const p = parseActs({ acts: live })
  return same(actWrite(5, 'vote', true, 'up', p?.voteId), { method: 'DELETE', path: '/post_votes/77' })
})())

console.log(failures ? `\n${failures} FAILED` : '\npostActs: all ok')
if (failures) process.exit(1)
