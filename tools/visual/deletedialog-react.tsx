// See deletedialog-react.html. Harness only -- never shipped.
import '../../src/index.css'
import '../../src/formant-tokens.css'
import '../../src/formant-bridge.css'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { MatrixClient, MatrixEvent } from 'matrix-js-sdk'
import { DeleteDialog } from '../../src/ui/DeleteDialog'
import { pagerWords, tilesPerPageFor } from '../../src/client/galleryDelete'

const ROOM = '!made-up:example.invalid'
const ME = '@made-up:example.invalid'

function picture(id: string, count: number, caption: boolean) {
  const content: Record<string, unknown> = {
    msgtype: 'm.image',
    body: caption ? 'A made-up caption long enough to wrap once on a phone' : 'made-up.png',
    'net.41chan.gallery': { id: 'g1', index: 0, count },
  }
  if (caption) content.filename = 'made-up.png'
  return {
    getId: () => id,
    getRoomId: () => ROOM,
    getSender: () => ME,
    getContent: () => content,
    getType: () => 'm.room.message',
    getTs: () => 0,
    isRedacted: () => false,
    isEncrypted: () => false,
    getThread: () => null,
  }
}

function client(events: ReturnType<typeof picture>[]) {
  const tl = { getEvents: () => events, getPaginationToken: () => null }
  return {
    on() { return this },
    off() { return this },
    redactEvent: () => Promise.resolve({}),
    getRoom: (id: string) => (id === ROOM ? { roomId: ROOM, getLiveTimeline: () => tl, getTimelineForEvent: () => tl } : null),
    paginateEventTimeline: () => Promise.resolve(false),
  }
}

const tick = () => new Promise((r) => setTimeout(r, 30))

type Case = { name: string; count: number; caption: boolean; keep: number | null; want: RegExp }
const cases: Case[] = [
  { name: 'whole', count: 20, caption: false, keep: null, want: /all 20 pictures/ },
  { name: 'whole, 4 of 24 not here', count: 24, caption: false, keep: null, want: /4 of the gallery's 24 are not here.*they are removed too/ },
  // keep 1: a tile on the first page however few rows the height allows.
  { name: 'one kept, caption goes', count: 20, caption: true, keep: 1, want: /so it goes with it/ },
  // The longest words a part delete can have: some not here, and a caption.
  { name: 'one kept, 4 of 24 not here, caption goes', count: 24, caption: true, keep: 1, want: /4 of the gallery's 24 are not here.*not touched/ },
]

async function run(c: Case) {
  const events = Array.from({ length: 20 }, (_, i) => picture(`$made-up-${i + 1}`, c.count, c.caption && i === 0))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  flushSync(() =>
    root.render(
      <DeleteDialog
        client={client(events) as unknown as MatrixClient}
        target={events[0] as unknown as MatrixEvent}
        onClose={() => {}}
      />,
    ),
  )
  for (let i = 0; i < 50 && !document.querySelector('[data-delete-tiles]'); i++) await tick()
  if (c.keep !== null) {
    document.querySelectorAll<HTMLButtonElement>('[data-delete-tiles] button')[c.keep]?.click()
    await tick()
  }
  const box = document.querySelector<HTMLElement>('[data-delete-dialog]')
  const out: Record<string, unknown> = { name: c.name }
  if (!box) {
    out.error = 'no dialog'
  } else {
    const r = box.getBoundingClientRect()
    out.box = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]
    out.fits = r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
    const scrollers: string[] = []
    for (const el of [box, ...box.querySelectorAll<HTMLElement>('*')]) {
      const oy = getComputedStyle(el).overflowY
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) scrollers.push(el.tagName)
      if (el.scrollHeight > el.clientHeight + 1 && el.scrollWidth > 0 && oy !== 'visible' && oy !== 'hidden' && oy !== 'clip') scrollers.push('x:' + el.tagName)
    }
    out.scrollers = scrollers
    out.tiles = box.querySelectorAll('[data-delete-tiles] button').length
    out.per = tilesPerPageFor(innerHeight)
    out.pagerText = pagerWords(0, 20, out.per as number)
    out.pager = (box.textContent ?? '').includes(out.pagerText as string)
    // Everything in the box but the tile rows: what DIALOG_CHROME_PX must cover.
    const grid = box.querySelector<HTMLElement>('[data-delete-tiles]')
    out.chrome = Math.ceil(r.height - (grid?.getBoundingClientRect().height ?? 0))
    out.words = c.want.test(box.textContent ?? '')
    out.docScrolls = document.documentElement.scrollHeight > innerHeight
  }
  root.unmount()
  host.remove()
  return out
}

const results = []
for (const c of cases) results.push(await run(c))
document.getElementById('result')!.textContent = JSON.stringify({ w: innerWidth, h: innerHeight, results })
