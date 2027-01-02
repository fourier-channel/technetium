// Deleting a gallery.
//
// A gallery is one post on screen and several m.image events on the server,
// tied by the same net.41chan.gallery id. Delete used to redact the one event
// the row was keyed by, so the rest of the pictures stayed up. Holds:
//   - the set is the target's gallery id FROM THE TARGET'S SENDER only, so
//     nobody can fold another person's pictures into a gallery and have a
//     delete (or a moderator's delete) take them;
//   - the timeline groups by the same rule, so what is shown as one gallery
//     is exactly what Delete removes;
//   - the words say how many, and a partial failure says how many are left;
//   - a picture of a deleted gallery that lands afterwards is recognised.
import { readFileSync } from 'node:fs'
import {
  galleryIdOf,
  gallerySet,
  isLateArrival,
  confirmWords,
  progressWords,
  outcomeWords,
  LATE_WATCH_MS,
  galleryCountOf,
  carriesCaption,
  tilePage,
  pagerWords,
  TILES_PER_PAGE,
  TILES_PER_ROW,
  TILE_ROW_PX,
  DIALOG_CHROME_PX,
  tilesPerPageFor,
  dialogWidthFor,
  DIALOG_WIDTH_PX,
  DIALOG_WIDE_PX,
  type GalleryMember,
} from '../src/client/galleryDelete.ts'
const { toItems } = await import('../src/client/useTimeline.ts')

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const A = '@a:x.net'
const B = '@b:x.net'

console.log('\n-- galleryIdOf --')
{
  const g = (extra: Record<string, unknown>) => ({ msgtype: 'm.image', url: 'mxc://x.net/1', body: 'p.png', ...extra })
  check('an m.image with a string id', galleryIdOf(g({ 'net.41chan.gallery': { id: 'b1', index: 0, count: 2 } })) === 'b1')
  check('no field: null', galleryIdOf(g({})) === null)
  check('a number id: null', galleryIdOf(g({ 'net.41chan.gallery': { id: 7 } })) === null)
  check('an empty id: null', galleryIdOf(g({ 'net.41chan.gallery': { id: '' } })) === null)
  check('the field as a string: null', galleryIdOf(g({ 'net.41chan.gallery': 'b1' })) === null)
  check('not an image: null', galleryIdOf({ msgtype: 'm.text', body: 'x', 'net.41chan.gallery': { id: 'b1' } }) === null)
  check('not an object: null', galleryIdOf(null) === null && galleryIdOf('x') === null)
}

console.log('\n-- gallerySet --')
{
  const m = (eventId: string, sender: string, galleryId: string | null, redacted = false): GalleryMember => ({ eventId, sender, galleryId, redacted })
  const target = { eventId: '$1', sender: A, galleryId: 'b1' }
  const set = gallerySet(target, [
    m('$1', A, 'b1'),
    m('$2', A, 'b1'),
    m('$3', B, 'b1'), // another person reusing the id
    m('$4', A, 'b2'), // another gallery of the same sender
    m('$5', A, 'b1', true), // already deleted
    m('~local', A, 'b1'), // a local echo: no server id yet
    m('$2', A, 'b1'), // the same event met twice
    m('$6', A, null),
  ])
  check('same sender and same id, each once, in order', set.join(',') === '$1,$2', set)
  check('another person\'s picture with the same id is never in the set', !set.includes('$3'))
  check('the target is in its own set even when not among the candidates', gallerySet(target, [m('$2', A, 'b1')]).join(',') === '$1,$2')
  check('a target with no gallery id is a set of one', gallerySet({ eventId: '$9', sender: A, galleryId: null }, [m('$1', A, 'b1')]).join(',') === '$9')
  check('a local-echo target is a set of none', gallerySet({ eventId: '~x', sender: A, galleryId: 'b1' }, [m('$1', A, 'b1')]).join(',') === '$1')
  // A forged member: B's picture claiming A's gallery id, offered as the TARGET.
  const forged = gallerySet({ eventId: '$3', sender: B, galleryId: 'b1' }, [m('$1', A, 'b1'), m('$2', A, 'b1'), m('$3', B, 'b1')])
  check('deleting a forged member takes only the forger\'s own', forged.join(',') === '$3', forged)
}

console.log('\n-- isLateArrival --')
{
  const now = 1_000_000
  const w = [{ roomId: '!r', sender: A, galleryId: 'b1', until: now + 1000 }]
  const ev = (o: Partial<{ roomId: string; sender: string; galleryId: string | null; eventId: string }>) => ({ roomId: '!r', sender: A, galleryId: 'b1', eventId: '$7', ...o })
  check('a picture of the deleted set, inside the window', isLateArrival(w, ev({}), now))
  check('another sender with the same id is not', !isLateArrival(w, ev({ sender: B }), now))
  check('another room is not', !isLateArrival(w, ev({ roomId: '!s' }), now))
  check('another gallery is not', !isLateArrival(w, ev({ galleryId: 'b2' }), now))
  check('no gallery id is not', !isLateArrival(w, ev({ galleryId: null }), now))
  check('a local echo is not', !isLateArrival(w, ev({ eventId: '~1' }), now))
  check('after the window it is not', !isLateArrival(w, ev({}), now + 1001))
  check('the window is ten minutes', LATE_WATCH_MS === 10 * 60_000)
}

console.log('\n-- words --')
{
  const one = confirmWords({ selected: 1, total: 1, gallery: false, stillSending: false })
  check('a single message', one.title === 'Delete message?' && one.button === 'Delete', one)
  const all = confirmWords({ selected: 4, total: 4, gallery: true, stillSending: false })
  check('the whole gallery says how many', all.title === 'Delete gallery?' && all.button === 'Delete 4 pictures' && /all 4 pictures/.test(all.body), all)
  const sending = confirmWords({ selected: 4, total: 4, gallery: true, stillSending: true })
  check('a gallery still sending says the rest stop', /stop/i.test(sending.body), sending)
  const some = confirmWords({ selected: 2, total: 4, gallery: true, stillSending: true })
  check('part of a gallery', some.title === 'Delete 2 of 4 pictures?' && some.button === 'Delete 2 pictures' && !/stop/i.test(some.body), some)
  const single = confirmWords({ selected: 1, total: 4, gallery: true, stillSending: false })
  check('one picture of a gallery', single.title === 'Delete this picture?' && single.button === 'Delete 1 picture', single)
  const none = confirmWords({ selected: 0, total: 4, gallery: true, stillSending: false })
  check('nothing picked cannot be confirmed', none.disabled === true, none)
  check('something picked can', all.disabled === false && single.disabled === false)

  check('progress counts up', progressWords(2, 5) === 'Deleting 3 of 5...' && progressWords(5, 5) === 'Deleting 5 of 5...', [progressWords(2, 5), progressWords(5, 5)])
  check('all deleted', outcomeWords({ total: 5, failed: 0 }) === 'Deleted 5 pictures.', outcomeWords({ total: 5, failed: 0 }))
  check('one deleted', outcomeWords({ total: 1, failed: 0 }) === 'Deleted.', outcomeWords({ total: 1, failed: 0 }))
  check('some left', outcomeWords({ total: 5, failed: 2 }) === '3 of 5 deleted. 2 pictures could not be deleted and are still there.', outcomeWords({ total: 5, failed: 2 }))
  check('one left', outcomeWords({ total: 5, failed: 1 }) === '4 of 5 deleted. 1 picture could not be deleted and is still there.', outcomeWords({ total: 5, failed: 1 }))
  check('none deleted', outcomeWords({ total: 3, failed: 3 }) === 'Nothing was deleted. 3 pictures are still there.', outcomeWords({ total: 3, failed: 3 }))
  check('a single message that failed', outcomeWords({ total: 1, failed: 1 }) === 'It could not be deleted and is still there.', outcomeWords({ total: 1, failed: 1 }))
}

console.log('\n-- counts, captions, the rest not here, paging --')
{
  const g = (extra: Record<string, unknown>, gal: Record<string, unknown> = { id: 'b1' }) => ({ msgtype: 'm.image', url: 'mxc://x.net/1', body: 'p.png', 'net.41chan.gallery': gal, ...extra })
  check('galleryCountOf: the sender\'s count', galleryCountOf(g({}, { id: 'b1', count: 7 })) === 7)
  check('galleryCountOf: none, zero, a fraction, a huge number, or no gallery: null',
    [g({}), g({}, { id: 'b1', count: 0 }), g({}, { id: 'b1', count: 2.5 }), g({}, { id: 'b1', count: 100000 }), { msgtype: 'm.image', body: 'x', 'net.41chan.gallery': { count: 3 } }].every((c) => galleryCountOf(c) === null))
  check('carriesCaption: body is the caption, filename the name', carriesCaption(g({ body: 'made-up caption', filename: 'p.png' })))
  check('carriesCaption: not without a filename, nor when they match, nor outside a gallery',
    !carriesCaption(g({})) && !carriesCaption(g({ filename: 'p.png' })) && !carriesCaption({ msgtype: 'm.image', body: 'c', filename: 'p.png' }))

  const lost = confirmWords({ selected: 5, total: 5, gallery: true, stillSending: false, missing: { missing: 2, count: 7 } })
  check('whole, with some not here: never "all"', !/\ball\b/.test(lost.body) && /these 5 pictures/.test(lost.body) && lost.title === 'Delete these pictures?', lost)
  // A whole delete sets the watch, which removes one of them that loads here later.
  check('and says how many are not here, and that they go too if they show up', /2 of the gallery's 7 are not here/.test(lost.body) && /If they show up here in the next 10 minutes, they are removed too\./.test(lost.body) && !/not touched/.test(lost.body), lost.body)
  const one = confirmWords({ selected: 5, total: 5, gallery: true, stillSending: false, missing: { missing: 1, count: 6 } })
  check('one not here: singular', /1 of the gallery's 6 is not here/.test(one.body) && /If it shows up here in the next 10 minutes, it is removed too\./.test(one.body), one.body)
  const partLost = confirmWords({ selected: 2, total: 5, gallery: true, stillSending: false, missing: { missing: 2, count: 7 } })
  check('part of a gallery, some not here: those are not touched (no watch)', /2 of the gallery's 7 are not here/.test(partLost.body) && /They are not touched\./.test(partLost.body) && !/removed too/.test(partLost.body), partLost.body)
  const sending = confirmWords({ selected: 3, total: 3, gallery: true, stillSending: true, missing: { missing: 2, count: 5 } })
  check('still sending: the rest are on their way, not missing', !/not here/.test(sending.body) && /all 3/.test(sending.body), sending.body)
  const none = confirmWords({ selected: 5, total: 5, gallery: true, stillSending: false, missing: { missing: 0, count: 5 } })
  check('nothing missing: all', /all 5 pictures/.test(none.body) && none.title === 'Delete gallery?', none)
  const goes = confirmWords({ selected: 2, total: 4, gallery: true, stillSending: false, caption: 'goes' })
  const stays = confirmWords({ selected: 2, total: 4, gallery: true, stillSending: false, caption: 'stays' })
  const nocap = confirmWords({ selected: 2, total: 4, gallery: true, stillSending: false, caption: 'none' })
  check('the caption goes with the first picture', /caption is on the first picture, so it goes with it/.test(goes.body), goes.body)
  check('or stays with it', /so it stays/.test(stays.body), stays.body)
  check('and is not mentioned when it does not apply', !/caption/.test(nocap.body), nocap.body)

  const ids = Array.from({ length: 20 }, (_, i) => i)
  const p0 = tilePage(ids, 0)
  const p1 = tilePage(ids, 1)
  check('tiles page 12 at a time', TILES_PER_PAGE === 12 && p0.items.length === 12 && p1.items.length === 8 && p0.pages === 2, [p0, p1])
  check('a page past the end is the last page', tilePage(ids, 9).page === 1 && tilePage(ids, -3).page === 0)
  check('an empty set is one empty page', tilePage([], 0).pages === 1 && tilePage([], 0).items.length === 0)
  check('pager words', pagerWords(0, 20) === '1-12 of 20' && pagerWords(1, 20) === '13-20 of 20', [pagerWords(0, 20), pagerWords(1, 20)])

  // A short window (a phone held sideways is about 360 px) shows fewer rows.
  const rowsAt = (h: number) => tilesPerPageFor(h) / TILES_PER_ROW
  check('a tall window: three rows of four', tilesPerPageFor(900) === 12 && tilesPerPageFor(640) === 12, [tilesPerPageFor(900), tilesPerPageFor(640)])
  check('rows fall as the window gets shorter, never below one', rowsAt(DIALOG_CHROME_PX + TILE_ROW_PX * 2) === 2 && rowsAt(DIALOG_CHROME_PX + TILE_ROW_PX) === 1 && rowsAt(200) === 1 && rowsAt(0) === 1, [rowsAt(DIALOG_CHROME_PX + 140), rowsAt(DIALOG_CHROME_PX + 70), rowsAt(200)])
  check('rows never exceed the most, and every height is whole rows', [0, 300, 360, 400, 480, 510, 640, 2000, Infinity].every((h) => { const n = tilesPerPageFor(h); return n % TILES_PER_ROW === 0 && n >= TILES_PER_ROW && n <= TILES_PER_PAGE }))
  check('fewer per page: paging and its words follow', tilePage(ids, 1, 4).items.join(',') === '4,5,6,7' && tilePage(ids, 0, 4).pages === 5 && pagerWords(4, 20, 4) === '17-20 of 20', [tilePage(ids, 1, 4), pagerWords(4, 20, 4)])
  // A short, wide window (a phone held sideways, a short laptop) gets a wider
  // box, so the words wrap onto fewer lines and the buttons stay on screen.
  check('a phone held upright keeps the narrow box', dialogWidthFor(360, 640) === DIALOG_WIDTH_PX && dialogWidthFor(360, 360) === DIALOG_WIDTH_PX, [dialogWidthFor(360, 640), dialogWidthFor(360, 360)])
  check('a phone held sideways gets the wide box', dialogWidthFor(740, 360) === DIALOG_WIDE_PX && DIALOG_WIDE_PX > DIALOG_WIDTH_PX, [dialogWidthFor(740, 360), DIALOG_WIDE_PX])
  check('a tall window keeps the narrow box however wide', dialogWidthFor(1920, 1080) === DIALOG_WIDTH_PX && dialogWidthFor(1920, DIALOG_CHROME_PX + TILE_ROW_PX * 3) === DIALOG_WIDTH_PX, [dialogWidthFor(1920, 1080)])
  check('the wide box only where it fits with its margin', dialogWidthFor(DIALOG_WIDE_PX + 31, 360) === DIALOG_WIDTH_PX && dialogWidthFor(DIALOG_WIDE_PX + 32, 360) === DIALOG_WIDE_PX, [dialogWidthFor(DIALOG_WIDE_PX + 31, 360), dialogWidthFor(DIALOG_WIDE_PX + 32, 360)])
  check('an unknown size (server render) is the narrow box', dialogWidthFor(Infinity, Infinity) === DIALOG_WIDTH_PX && dialogWidthFor(NaN, NaN) === DIALOG_WIDTH_PX)
}

console.log('\n-- the timeline groups by the same rule --')
{
  const base = (id: string, sender: string, ts: number, content: any): any => ({
    getId: () => id,
    getSender: () => sender,
    getTs: () => ts,
    getType: () => 'm.room.message',
    isRedacted: () => false,
    isDecryptionFailure: () => false,
    isBeingDecrypted: () => false,
    isEncrypted: () => false,
    getContent: () => content,
    getOriginalContent: () => content,
  })
  const image = (id: string, sender: string, index: number, count: number, ts: number) =>
    base(id, sender, ts, { msgtype: 'm.image', url: `mxc://x.net/${id.slice(1)}`, body: `${id}.png`, 'net.41chan.gallery': { id: 'b1', index, count, layout: 'grid' } })
  const items = toItems([image('$1', A, 0, 2, 1), image('$2', A, 1, 2, 2), image('$3', B, 0, 2, 3)])
  const gallery = items.find((i) => i.kind === 'gallery')
  const cellIds = (gallery?.cells ?? []).map((c) => c?.getId() ?? null)
  check('the sender\'s two pictures are one gallery', !!gallery && cellIds.join(',') === '$1,$2', cellIds)
  check('another person\'s picture with the same id stands apart', items.some((i) => i.id === '$3' && i.kind !== 'gallery') || items.filter((i) => i.kind === 'gallery').length === 2, items.map((i) => [i.id, i.kind]))
  check('and is never a cell of the first', !cellIds.includes('$3'))
}

console.log('\n-- wiring --')
{
  const verbs = readFileSync(new URL('../src/ui/MessageVerbs.tsx', import.meta.url), 'utf8')
  check('Delete no longer redacts a single event in place', !/client\.redactEvent\(roomId, eventId\)/.test(verbs))
  check('Delete opens the gallery-aware dialog', /DeleteDialog/.test(verbs))
  const dialog = readFileSync(new URL('../src/ui/DeleteDialog.tsx', import.meta.url), 'utf8')
  const run = readFileSync(new URL('../src/client/galleryDeleteRun.ts', import.meta.url), 'utf8')
  check('the dialog reads its set through planFor, which uses gallerySet', /planFor\(/.test(dialog) && /gallerySet\(/.test(run))
  check('and runs through deleteRunner (checked in galleryDeleteRun.check.ts)', /deleteRunner\(/.test(dialog))
  check('the composer sends each picture through the gallery send', /gsend\.send\(/.test(readFileSync(new URL('../src/ui/Composer.tsx', import.meta.url), 'utf8')))
  check('the dialog offers to try again', /Try again/.test(dialog))
  const composer = readFileSync(new URL('../src/ui/Composer.tsx', import.meta.url), 'utf8')
  check('the composer registers each gallery it sends', /beginGallerySend\(/.test(composer))
  check('and stops when it is deleted', /\.cancelled\(\)/.test(composer))
  const timeline = readFileSync(new URL('../src/client/useTimeline.ts', import.meta.url), 'utf8')
  check('the timeline groups by sender too', /getSender\(\) === ev\.getSender\(\)/.test(timeline))
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
