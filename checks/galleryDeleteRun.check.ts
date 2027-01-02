// Deleting a gallery, run against a fake client: client/galleryDeleteRun.ts
// and the dialog that drives it (ui/DeleteDialog.tsx).
//
// Holds:
//   - the SDK event names the module spells out are the SDK's own;
//   - a failed removal is reported back, never swallowed;
//   - deleting a whole gallery stops its send: a picture whose upload was
//     still running is never sent;
//   - a picture of it that lands afterwards is removed: from another device
//     (timeline), from this browser (local echo, once it has a server id), in
//     an encrypted room (once decrypted); nobody else's picture is touched,
//     and the watch ends when its window does;
//   - a whole delete sets the watch, then reads the set again, so a picture
//     that got its server id while the dialog was open goes too;
//   - deleting part of a gallery sets no watch and stops no send;
//   - Try again removes only what failed, never the whole set again;
//   - a gallery not all loaded is looked for, within a bound, and the words
//     say how many are still not here rather than "all";
//   - the dialog pages its tiles (12 at a time) and runs all of the above.
//
// The mutants at the end are the proof the suite can fail: each breaks one
// of these in a copy of the module, and the suite must then report exactly
// the case that guards it.
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const RUN = new URL('../src/client/galleryDeleteRun.ts', import.meta.url)
const SIBLINGS = ['galleryDelete.ts', 'report.ts']
type Mod = typeof import('../src/client/galleryDeleteRun.ts')

const ROOM = '!r:x.net'
const A = '@a:x.net'
const B = '@b:x.net'

// --- the fake client ---------------------------------------------------------

interface FakeEvent {
  id: string
  getId(): string
  getRoomId(): string
  getSender(): string
  getContent(): Record<string, unknown>
  getType(): string
  getTs(): number
  isRedacted(): boolean
  isEncrypted(): boolean
  getThread(): null
  setId(id: string): void
}

function picture(id: string, o: { sender?: string; gid?: string | null; count?: number; caption?: string } = {}): FakeEvent {
  const gid = o.gid === undefined ? 'g1' : o.gid
  const content: Record<string, unknown> = { msgtype: 'm.image', body: 'made-up.png' }
  if (gid !== null) content['net.41chan.gallery'] = { id: gid, index: 0, ...(o.count ? { count: o.count } : {}) }
  if (o.caption) {
    content.body = o.caption
    content.filename = 'made-up.png'
  }
  const e: FakeEvent = {
    id,
    getId: () => e.id,
    getRoomId: () => ROOM,
    getSender: () => o.sender ?? A,
    getContent: () => content,
    getType: () => 'm.room.message',
    getTs: () => 0,
    isRedacted: () => false,
    isEncrypted: () => false,
    getThread: () => null,
    setId: (x) => { e.id = x },
  }
  return e
}

function text(id: string): FakeEvent {
  const e = picture(id, { gid: null })
  const c = e.getContent()
  c.msgtype = 'm.text'
  c.body = 'made-up words'
  return e
}

class FakeTimeline {
  events: FakeEvent[]
  older: FakeEvent[]
  newer: FakeEvent[]
  pages = 0
  failNext = false
  constructor(events: FakeEvent[], older: FakeEvent[] = [], newer: FakeEvent[] = []) {
    this.events = events
    this.older = older
    this.newer = newer
  }
  getEvents() { return this.events }
  getPaginationToken(dir: string) {
    return (dir === 'b' ? this.older : this.newer).length > 0 ? 'tok' : null
  }
  paginate(backwards: boolean, limit: number): boolean {
    this.pages++
    if (this.failNext) throw new Error('made-up network failure')
    if (backwards) {
      const take = this.older.splice(Math.max(0, this.older.length - limit))
      this.events = [...take, ...this.events]
      return this.older.length > 0
    }
    const take = this.newer.splice(0, limit)
    this.events = [...this.events, ...take]
    return this.newer.length > 0
  }
}

class FakeClient {
  handlers = new Map<string, Set<(ev: FakeEvent) => void>>()
  redacts: string[] = []
  fail = new Set<string>()
  tl: FakeTimeline
  constructor(tl: FakeTimeline) { this.tl = tl }
  on(name: string, fn: (ev: FakeEvent) => void) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set())
    this.handlers.get(name)!.add(fn)
    return this
  }
  off(name: string, fn: (ev: FakeEvent) => void) {
    this.handlers.get(name)?.delete(fn)
    return this
  }
  listening(name: string) { return this.handlers.get(name)?.size ?? 0 }
  emit(name: string, ev: FakeEvent) { for (const f of [...(this.handlers.get(name) ?? [])]) f(ev) }
  redactEvent(roomId: string, id: string): Promise<object> {
    this.redacts.push(id)
    if (roomId !== ROOM) return Promise.reject(new Error('wrong room'))
    return this.fail.has(id) ? Promise.reject(new Error('made-up refusal')) : Promise.resolve({})
  }
  getRoom(id: string) {
    if (id !== ROOM) return null
    const tl = this.tl
    return {
      roomId: ROOM,
      getLiveTimeline: () => tl,
      getTimelineForEvent: (eid: string) => (tl.events.some((e) => e.getId() === eid) ? tl : null),
    }
  }
  async paginateEventTimeline(tl: FakeTimeline, o: { backwards: boolean; limit: number }): Promise<boolean> {
    return tl.paginate(o.backwards, o.limit)
  }
}

// The module is typed against the real SDK; the fakes stand in at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const as = (x: unknown) => x as any

const flush = () => new Promise((r) => setTimeout(r, 0))

// --- the suite, run on the real module and on each mutant --------------------

async function suite(m: Mod, say: (name: string, cond: boolean, extra?: unknown) => void): Promise<void> {
  const gallery = (n: number, count?: number) => Array.from({ length: n }, (_, i) => picture(`$${i + 1}`, { count }))

  {
    const c = new FakeClient(new FakeTimeline([]))
    c.fail.add('$2')
    const seen: number[] = []
    const failed = await m.deleteEvents(as(c), ROOM, ['$1', '$2', '$3'], (d) => seen.push(d))
    say('deleteEvents: returns the ids that failed', failed.join(',') === '$2', failed)
    say('deleteEvents: goes on past a failure, with progress after each', c.redacts.join(',') === '$1,$2,$3' && seen.join(',') === '1,2,3', { r: c.redacts, seen })
  }

  {
    const evs = gallery(3)
    const c = new FakeClient(new FakeTimeline(evs))
    const gs = m.beginGallerySend(as(c), ROOM, A, 'g1')
    const plan = m.planFor(as(c), as(evs[0]), as(evs))
    say('planFor: a gallery still sending says so', plan.stillSending && plan.gallery && plan.ids.length === 3, plan)
    const r = m.deleteRunner(as(c), plan, () => {}, () => {})
    await r.start(plan.ids)
    say('a whole delete stops the send', gs.cancelled())
    let sent = false
    const got = await gs.send(async () => { sent = true; return 'sent' })
    say('and a picture still uploading is then never sent', !sent && got === null, { sent, got })
    gs.end()
  }

  {
    const evs = gallery(3)
    const c = new FakeClient(new FakeTimeline(evs))
    const gs = m.beginGallerySend(as(c), ROOM, A, 'g1')
    let sent = false
    await gs.send(async () => { sent = true })
    say('a gallery nobody deleted sends', sent)
    const r = m.deleteRunner(as(c), m.planFor(as(c), as(evs[0]), as(evs)), () => {}, () => {})
    await r.start(['$1', '$2'])
    say('a partial delete stops no send', !gs.cancelled())
    say('a partial delete sets no watch', c.listening('Room.timeline') === 0 && c.listening('Event.decrypted') === 0, [...c.handlers.keys()])
    gs.end()
  }

  {
    const evs = gallery(3)
    const c = new FakeClient(new FakeTimeline(evs))
    const r = m.deleteRunner(as(c), m.planFor(as(c), as(evs[0]), as(evs)), () => {}, () => {})
    await r.start(['$1', '$2', '$3'])
    const before = c.redacts.length
    c.emit('Room.timeline', as(evs[1]))
    await flush()
    say('a picture the dialog removed is not removed twice', c.redacts.length === before, c.redacts)
    c.emit('Room.timeline', as(picture('$tl')))
    await flush()
    say('a picture from another device that lands after is removed', c.redacts.includes('$tl'), c.redacts)
    c.emit('Room.timeline', as(picture('$other', { sender: B })))
    c.emit('Room.timeline', as(picture('$otherg', { gid: 'g2' })))
    await flush()
    say("nobody else's picture, and no other gallery, is touched", !c.redacts.includes('$other') && !c.redacts.includes('$otherg'), c.redacts)
    c.emit('Event.decrypted', as(picture('$enc')))
    await flush()
    say('in an encrypted room: a picture is removed once it is decrypted', c.redacts.includes('$enc'), c.redacts)
    const echo = picture('~echo')
    c.emit('Room.localEchoUpdated', as(echo))
    await flush()
    say('a local echo (no server id yet) is not sent to be removed', !c.redacts.includes('~echo'), c.redacts)
    echo.setId('$echo')
    c.emit('Room.localEchoUpdated', as(echo))
    await flush()
    say('a picture this browser sent is removed once the server has it', c.redacts.includes('$echo'), c.redacts)
    c.emit('Room.localEchoUpdated', as(echo))
    c.emit('Room.timeline', as(echo))
    await flush()
    say('and only once', c.redacts.filter((x) => x === '$echo').length === 1, c.redacts)
    const realNow = Date.now
    Date.now = () => realNow() + 11 * 60_000
    try {
      c.emit('Room.timeline', as(picture('$tooLate')))
      await flush()
    } finally {
      Date.now = realNow
    }
    say('past its window nothing more is removed, and the watch lets go', !c.redacts.includes('$tooLate') && c.listening('Room.timeline') === 0, c.redacts)
  }

  {
    // The dialog opened on three pictures while the rest still sent. Before
    // Delete is pressed, $4 gets its server id by local echo and $5 lands on
    // the timeline: neither is in the plan, and no watch is set yet.
    const evs = gallery(3)
    const echo = picture('~4')
    const tl = new FakeTimeline([...evs, echo])
    const c = new FakeClient(tl)
    const gs = m.beginGallerySend(as(c), ROOM, A, 'g1')
    const plan = m.planFor(as(c), as(evs[0]), as(evs))
    echo.setId('$4')
    c.emit('Room.localEchoUpdated', as(echo))
    const landed = picture('$5')
    tl.events.push(landed)
    c.emit('Room.timeline', as(landed))
    let done = 0
    const r = m.deleteRunner(as(c), plan, () => {}, () => done++, () => m.planFor(as(c), as(evs[0]), as(evs)).ids)
    await r.start(plan.ids)
    await flush()
    const all = ['$1', '$2', '$3', '$4', '$5']
    say('pictures that landed while the dialog was open are removed too', all.every((id) => c.redacts.includes(id)), c.redacts)
    say('each once, and the run closes', c.redacts.length === 5 && done === 1, { r: c.redacts, done })
    gs.end()
  }

  {
    const evs = gallery(4)
    const c = new FakeClient(new FakeTimeline(evs))
    c.fail.add('$2')
    c.fail.add('$4')
    const phases: string[] = []
    let done = 0
    const r = m.deleteRunner(as(c), m.planFor(as(c), as(evs[0]), as(evs)), (p) => phases.push(p.kind === 'failed' ? `failed:${p.failed.join('+')}` : p.kind), () => done++)
    await r.start(['$1', '$2', '$3', '$4'])
    say('a partial failure ends in failed, naming what is left', phases.at(-1) === 'failed:$2+$4' && done === 0, phases)
    c.fail.clear()
    const before = c.redacts.length
    await r.retry()
    const again = c.redacts.slice(before)
    say('Try again removes only what failed', again.join(',') === '$2,$4', again)
    say('and closes once it has all gone', done === 1, { done, phases })
  }

  {
    // Four loaded of seven; the rest one page back.
    const evs = gallery(7, 7)
    const tl = new FakeTimeline(evs.slice(3), evs.slice(0, 3))
    const c = new FakeClient(tl)
    const first = m.planFor(as(c), as(evs[3]), undefined)
    say('a gallery not all loaded: missing counted, worth looking further', first.missing === 3 && m.needsMore(first), first)
    const plan = await m.loadRest(as(c), as(evs[3]), undefined)
    say('loadRest finds the rest and stops there', plan.ids.length === 7 && plan.missing === 0 && tl.pages === 1, { ids: plan.ids, pages: tl.pages })
  }

  {
    // The rest is further back than the bound allows.
    const evs = gallery(5, 5)
    const filler = Array.from({ length: 500 }, (_, i) => text(`$t${i}`))
    const tl = new FakeTimeline(evs.slice(3), [...evs.slice(0, 3), ...filler])
    const c = new FakeClient(tl)
    const plan = await m.loadRest(as(c), as(evs[3]), undefined)
    say('loadRest stays within its bound', tl.pages <= m.LOAD_PAGES * 2 && tl.pages === m.LOAD_PAGES, tl.pages)
    say('and the plan still says 3 are missing', plan.missing === 3 && plan.ids.length === 2, plan)
  }

  {
    const evs = gallery(3, 3)
    const tl = new FakeTimeline(evs.slice(1), evs.slice(0, 1))
    tl.failNext = true
    const c = new FakeClient(tl)
    const warn = console.warn
    console.warn = () => {}
    let plan: Awaited<ReturnType<Mod['loadRest']>> | null = null
    try {
      plan = await m.loadRest(as(c), as(evs[1]), undefined)
    } catch {
      plan = null
    } finally {
      console.warn = warn
    }
    say('a failed load resolves, with the missing still counted', plan !== null && plan.missing === 1, plan)
  }

  {
    const evs = [picture('$1', { caption: 'made-up caption' }), picture('$2'), picture('$3')]
    const c = new FakeClient(new FakeTimeline(evs))
    const plan = m.planFor(as(c), as(evs[1]), undefined)
    say('the caption is found on the first picture', plan.captionId === '$1', plan.captionId)
  }
}

// --- the SDK's own names --------------------------------------------------------

console.log('\n-- the SDK names are the SDK\'s --')
{
  const m = (await import(RUN.href)) as Mod
  const sdk = (f: string) => readFileSync(new URL(`../node_modules/matrix-js-sdk/lib/models/${f}`, import.meta.url), 'utf8')
  const room = sdk('room.d.ts')
  const event = sdk('event.d.ts')
  const timeline = sdk('event-timeline.d.ts')
  const val = (src: string, name: string) => new RegExp(`\\b${name} = "([^"]+)"`).exec(src)?.[1]
  check('Room.timeline', val(room, 'Timeline') === m.SDK_NAMES.timeline, val(room, 'Timeline'))
  check('Room.localEchoUpdated', val(room, 'LocalEchoUpdated') === m.SDK_NAMES.localEchoUpdated, val(room, 'LocalEchoUpdated'))
  check('Event.decrypted', val(event, 'Decrypted') === m.SDK_NAMES.decrypted, val(event, 'Decrypted'))
  check('Direction.Backward', val(timeline, 'Backward') === m.SDK_NAMES.backward, val(timeline, 'Backward'))
  check('Direction.Forward', val(timeline, 'Forward') === m.SDK_NAMES.forward, val(timeline, 'Forward'))
}

console.log('\n-- the runner, on a fake client --')
const real = (await import(RUN.href)) as Mod
{
  const err = console.error
  console.error = () => {}
  try {
    await suite(real, check)
  } finally {
    console.error = err
  }
}

// --- the dialog ---------------------------------------------------------------

console.log('\n-- the dialog --')
const { JSDOM } = await import('jsdom')
const dom = new JSDOM('<!doctype html><body></body>')
const g = globalThis as Record<string, unknown>
g.window = dom.window
g.document = dom.window.document
g.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { DeleteDialog } = await import('../src/ui/DeleteDialog.tsx')

async function open(c: FakeClient, target: FakeEvent, cells?: FakeEvent[]) {
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  let closed = 0
  await React.act(async () => {
    root.render(React.createElement(DeleteDialog, { client: as(c), target: as(target), cells: as(cells), onClose: () => closed++ }))
  })
  const box = () => dom.window.document.querySelector('[data-delete-dialog]') as HTMLElement | null
  const button = (label: RegExp) => [...(box()?.querySelectorAll('button') ?? [])].find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined
  const click = async (el: HTMLElement | undefined) => {
    await React.act(async () => { el?.click() })
    await React.act(async () => { await flush() })
  }
  const close = async () => { await React.act(async () => { root.unmount() }); host.remove() }
  return { box, button, click, close, closed: () => closed, tiles: () => box()?.querySelectorAll('[data-delete-tiles] > button').length ?? 0 }
}

{
  const err = console.error
  console.error = () => {}
  try {
    const evs = Array.from({ length: 3 }, (_, i) => picture(`$${i + 1}`))
    const c = new FakeClient(new FakeTimeline(evs))
    c.fail.add('$2')
    const d = await open(c, evs[0], evs)
    check('the dialog asks for the whole gallery', /all 3 pictures/.test(d.box()?.textContent ?? ''), d.box()?.textContent)
    await d.click(d.button(/^Delete 3 pictures$/))
    check('its run removes every picture, and says what is left', c.redacts.join(',') === '$1,$2,$3' && /still there/.test(d.box()?.textContent ?? ''), { r: c.redacts, t: d.box()?.textContent })
    c.fail.clear()
    await d.click(d.button(/^Try again$/))
    check("the dialog's Try again removes only what failed, then closes", c.redacts.join(',') === '$1,$2,$3,$2' && d.closed() === 1, { r: c.redacts, closed: d.closed() })
    await d.close()

    const twenty = Array.from({ length: 20 }, (_, i) => picture(`$p${i}`))
    const c2 = new FakeClient(new FakeTimeline(twenty))
    const d2 = await open(c2, twenty[0], twenty)
    check('20 pictures: 12 tiles on the first page', d2.tiles() === 12 && /1-12 of 20/.test(d2.box()?.textContent ?? ''), d2.tiles())
    await d2.click(d2.button(/^Next$/))
    check('and the other 8 on the next', d2.tiles() === 8 && /13-20 of 20/.test(d2.box()?.textContent ?? ''), d2.tiles())
    await d2.close()

    const five = Array.from({ length: 5 }, (_, i) => picture(`$f${i}`, { count: 6 }))
    const tl = new FakeTimeline(five.slice(2), five.slice(0, 2))
    const c3 = new FakeClient(tl)
    const d3 = await open(c3, five[2], five.slice(2))
    await React.act(async () => { await flush() })
    const words = d3.box()?.textContent ?? ''
    check('a gallery not all here: loaded, then "these", with how many are not', tl.pages >= 1 && /these 5 pictures/.test(words) && /1 of the gallery's 6 is not here/.test(words) && !/all 5/.test(words), words)
    await d3.close()

    // Open on three, then two more land before Delete is pressed.
    const shown = Array.from({ length: 3 }, (_, i) => picture(`$o${i}`))
    const echo = picture('~o3')
    const tl4 = new FakeTimeline([...shown, echo])
    const c4 = new FakeClient(tl4)
    const gs4 = real.beginGallerySend(as(c4), ROOM, A, 'g1')
    const d4 = await open(c4, shown[0], shown)
    await React.act(async () => {
      echo.setId('$o3')
      c4.emit('Room.localEchoUpdated', as(echo))
      const late = picture('$o4')
      tl4.events.push(late)
      c4.emit('Room.timeline', as(late))
    })
    await d4.click(d4.button(/^Delete 3 pictures$/))
    check("the dialog's whole delete also takes the two that landed while it was open", ['$o0', '$o1', '$o2', '$o3', '$o4'].every((id) => c4.redacts.includes(id)) && c4.redacts.length === 5 && d4.closed() === 1, { r: c4.redacts, closed: d4.closed() })
    gs4.end()
    await d4.close()
  } finally {
    console.error = err
  }
}

// --- the mutants: each must make the suite fail, on its own case -----------------

console.log('\n-- mutants --')
const MUTANTS: { name: string; from: string; to: string; expect: RegExp }[] = [
  { name: 'failures swallowed in deleteEvents', from: 'failed.push(id)', to: 'void id', expect: /^deleteEvents: returns the ids that failed$/ },
  { name: 'the send not stopped', from: 'send: (fn) => (handle.cancelled ? Promise.resolve(null) : fn()),', to: 'send: (fn) => fn(),', expect: /never sent$/ },
  { name: 'encrypted rooms not watched', from: '    client.on(SDK_NAMES.decrypted, onEvent)\n', to: '', expect: /encrypted room/ },
  { name: 'local echoes not watched', from: '    client.on(SDK_NAMES.localEchoUpdated, onEvent)\n', to: '', expect: /this browser sent is removed/ },
  { name: 'a partial delete sets the watch', from: 'if (whole && plan.galleryId !== null)', to: 'if (plan.galleryId !== null)', expect: /^a partial delete/ },
  { name: 'Try again repeats the whole set', from: 'retry: () => go(failed, false)', to: 'retry: () => go(plan.ids, false)', expect: /^Try again removes only what failed$/ },
  { name: 'the set not read again at Delete', from: 'const again = replan?.() ?? []', to: 'const again: string[] = []', expect: /^pictures that landed while the dialog was open are removed too$/ },
  { name: 'loadRest unbounded', from: 'page < LOAD_PAGES;', to: 'page < 1000;', expect: /bound/ },
]
const src = readFileSync(RUN, 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'tc-gdr-'))
try {
  for (const s of SIBLINGS) copyFileSync(new URL(`../src/client/${s}`, import.meta.url), join(dir, s))
  for (const [i, mu] of MUTANTS.entries()) {
    if (!src.includes(mu.from)) {
      check(`mutant "${mu.name}": its line is still in the module`, false, mu.from)
      continue
    }
    const file = join(dir, `run${i}.ts`)
    writeFileSync(file, src.replace(mu.from, mu.to))
    const mod = (await import(pathToFileURL(file).href)) as Mod
    const failed: string[] = []
    const err = console.error
    console.error = () => {}
    try {
      await suite(mod, (name, cond) => { if (!cond) failed.push(name) })
    } catch (e) {
      failed.push(`threw: ${String(e)}`)
    } finally {
      console.error = err
    }
    check(`mutant "${mu.name}" is caught`, failed.some((n) => mu.expect.test(n)), failed)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
