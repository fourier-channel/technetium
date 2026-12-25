import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnchoredPopup } from './AnchoredPopup'
import { planTagPages } from './tagPages'
import { useProvenance, setProvenanceOn } from './provenancePref'
import { useProvenanceMap } from './useProvenanceMap'
import {
  highlightRuns,
  horizonHref,
  keyChain,
  pickKey,
  provenanceFor,
  type ProvLine,
  type ProvSource,
} from '../client/provenanceMode'
import './provenance.css'

// Provenance mode (tc.154): while it is on, resting the pointer on a keyed
// piece of the interface (data-prov) for the dwell time opens a box listing
// the decisions and fixes that shaped it. client/provenanceMode.ts decides
// what the box says; this renders it.
//
// With the mode off, or on a host that does not offer it, nothing of it runs:
// no listener, no lookup, no DOM (spec sec 3.1). The mode records nothing
// about what anyone hovered (memory no-telemetry-anywhere).

export function ProvenanceLayer() {
  const prov = useProvenance()
  if (!prov.available || !prov.on) return null
  return <ProvenanceActive dwellMs={prov.dwellMs} sheenPreview={prov.sheenPreview} />
}

interface Open {
  chain: string[]
  depth: number
  // Bumped per opening, so the popup remounts against its new anchor.
  n: number
}

// A box closes when the pointer has been over neither its element nor the box
// for this long: long enough to cross the gap between them.
const GRACE_MS = 250

function keyedChain(start: Element | null): HTMLElement[] {
  const els: HTMLElement[] = []
  let at = start?.closest('[data-prov]') ?? null
  while (at) {
    els.push(at as HTMLElement)
    at = at.parentElement?.closest('[data-prov]') ?? null
  }
  // keyChain drops an invalid key; keep the elements in step with the keys.
  return els.filter((e) => keyChain([e.getAttribute('data-prov')]).length === 1)
}

function ProvenanceActive({ dwellMs, sheenPreview }: { dwellMs: number; sheenPreview: boolean }) {
  const [open, setOpen] = useState<Open | null>(null)
  const source = useProvenanceMap()
  const anchorRef = useRef<HTMLElement | null>(null)
  const chainEls = useRef<HTMLElement[]>([])

  useEffect(() => {
    let dwell = 0
    let grace = 0
    let pending: HTMLElement | null = null
    let seq = 0
    // What is open, kept here as well as in state so a key press can work
    // from it without a side effect inside a state updater.
    let cur: Open | null = null
    const show = (next: Open | null) => {
      cur = next
      setOpen(next)
    }
    const close = () => {
      clearTimeout(grace)
      anchorRef.current = null
      chainEls.current = []
      show(null)
    }
    const onOver = (e: PointerEvent) => {
      // Dwell is a pointer's gesture; a touch has no resting place.
      if (e.pointerType === 'touch') return
      const t = e.target instanceof Element ? e.target : null
      if (t?.closest('.tc-prov-box')) {
        clearTimeout(grace)
        return
      }
      if (t?.closest('.tc-prov-badge')) return
      const anchor = anchorRef.current
      if (anchor) {
        clearTimeout(grace)
        if (!t || !anchor.contains(t)) grace = window.setTimeout(close, GRACE_MS)
      }
      const els = keyedChain(t)
      const inner = els[0] ?? null
      if (inner === pending) return
      pending = inner
      clearTimeout(dwell)
      if (!inner) return
      dwell = window.setTimeout(() => {
        if (anchorRef.current === inner) return
        clearTimeout(grace)
        chainEls.current = els
        anchorRef.current = inner
        show({ chain: keyChain(els.map((el) => el.getAttribute('data-prov'))), depth: 0, n: ++seq })
      }, dwellMs)
    }
    const onKey = (e: KeyboardEvent) => {
      if (!anchorRef.current) return
      if (e.key === 'Escape') close()
      // Alt widens to the enclosing keyed piece, one level per press.
      if (e.key === 'Alt' && cur) {
        e.preventDefault()
        const next = pickKey(cur.chain, cur.depth + 1)
        if (!next || next.depth === cur.depth) return
        anchorRef.current = chainEls.current[next.depth] ?? anchorRef.current
        show({ ...cur, depth: next.depth, n: ++seq })
      }
    }
    document.addEventListener('pointerover', onOver)
    document.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(dwell)
      clearTimeout(grace)
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('keydown', onKey)
    }
  }, [dwellMs])

  // The sheen preview marks every keyed piece, to show the look before it is
  // decided which pieces belong to a goal (P5, P6).
  useEffect(() => {
    if (!sheenPreview) return
    const root = document.documentElement
    root.dataset.provSheen = 'preview'
    return () => {
      delete root.dataset.provSheen
    }
  }, [sheenPreview])

  const picked = open ? pickKey(open.chain, open.depth) : null
  return (
    <>
      <button
        type="button"
        className="tc-prov-badge"
        title={source.kind === 'failed'
          ? `Provenance mode is on, but ${source.reason}. Click to turn it off.`
          : 'Provenance mode is on. Click to turn it off.'}
        data-state={source.kind}
        onClick={() => setProvenanceOn(false)}
      >
        Provenance mode{source.kind === 'failed' ? ': no data' : source.kind === 'loading' ? ': reading' : ''}
      </button>
      {open && picked && (
        <AnchoredPopup
          key={open.n}
          anchorRef={anchorRef}
          onClose={() => {
            anchorRef.current = null
            setOpen(null)
          }}
          label={`Provenance of ${picked.key}`}
          className="tc-prov-box"
          takeFocus={false}
          hold
        >
          <ProvenanceBox provKey={picked.key} canWiden={picked.depth < open.chain.length - 1} source={source} />
        </AnchoredPopup>
      )}
    </>
  )
}

// A row met again in the same box (a later decision on the row that asked
// for the element) shows its date and link only: its summary is above.
function Line({ line, seen }: { line: ProvLine; seen: Set<string> }) {
  const first = !seen.has(line.id)
  seen.add(line.id)
  const href = horizonHref(line.id)
  return (
    <li data-pg="i">
      {line.date && <span className="tc-prov-date">{line.date}</span>}
      {line.bug && <span className="tc-prov-bug">{line.bug}</span>}
      {href ? <a href={href} target="_blank" rel="noreferrer">{line.text}</a> : line.text}
      {first && line.summary && <span className="tc-prov-summary">{line.summary}</span>}
    </li>
  )
}

// Exported for the visual harness, which hands it a fixture source; the app
// hands it the one live map (useProvenanceMap).
//
// PLACED ONCE, AT ITS FINAL SIZE (board post 3853, the #3703 standard): the
// popup is held at the size it opened at (AnchoredPopup hold), always the
// same width, and while the roadmap is still being read it reserves the room
// of a usual box (provenance.css), so the answer arriving moves nothing. The
// key above and the foot below never move; what lies between is PAGED, never
// scrolled (the standing rule for panels, board post 3841), cut into pages of
// whole rows by the same rule as the tags popup (tagPages.ts). A heading
// keeps to the row after it, so no page ends on a heading.
export function ProvenanceBox({ provKey, canWiden, source }: { provKey: string; canWiden: boolean; source: ProvSource }) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(0)
  const [pager, setPager] = useState({ page: 0, pages: 1 })
  // The page cut is written to the DOM at commit, before anything can read
  // or paint the box, and again from observers, whose callbacks run after
  // layout and before paint, whenever its size or rows change. The commit
  // pass writes the DOM only; the pager label follows from the observers'
  // first delivery (G-tc01). A frame-start read once caught page-two rows
  // not yet hidden (board post 3708).
  useLayoutEffect(() => {
    const body = bodyRef.current
    const box = pagesRef.current
    if (!body || !box) return
    const apply = () => {
      const items = Array.from(box.querySelectorAll<HTMLElement>('[data-pg]'))
      const boxes = items.map((el, i) => {
        const top = el.offsetTop
        const keep = el.dataset.pg === 'h' ? items[i + 1] : undefined
        const bottom = keep ? keep.offsetTop + keep.offsetHeight : top + el.offsetHeight
        return { top, bottom, tag: false }
      })
      const plan = planTagPages(boxes, body.clientHeight, page)
      if (plan.page !== page) return plan
      box.style.transform = plan.shift ? `translateY(${-plan.shift}px)` : ''
      items.forEach((el, i) => {
        const off = plan.pageOf[i] !== plan.page
        el.inert = off
        if (off) el.setAttribute('data-off', '')
        else el.removeAttribute('data-off')
      })
      return plan
    }
    const layout = () => {
      const plan = apply()
      if (plan.page !== page) { setPage(plan.page); return }
      setPager((cur) => (cur.page === plan.page && cur.pages === plan.pages ? cur : { page: plan.page, pages: plan.pages }))
    }
    apply()
    const ro = new ResizeObserver(layout)
    ro.observe(body)
    ro.observe(box)
    const mo = new MutationObserver(layout)
    mo.observe(box, { childList: true, subtree: true, characterData: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [page])

  return (
    <div className="tc-prov-pop" data-state={source.kind}>
      <p className="tc-prov-key">{provKey}</p>
      <div className="tc-prov-body" ref={bodyRef}>
        <div className="tc-prov-pages" ref={pagesRef}>
          <ProvenanceRows provKey={provKey} source={source} />
        </div>
      </div>
      <div className="tc-prov-foot">
        {canWiden && <p className="tc-prov-hint">Alt: the piece around this one</p>}
        <div className="tc-prov-pager" data-idle={pager.pages < 2 || undefined}>
          <button type="button" disabled={pager.page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
            {'\u2039'}
          </button>
          <span aria-live="polite">{`${pager.page + 1} of ${pager.pages}`}</span>
          <button type="button" disabled={pager.page >= pager.pages - 1} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
            {'\u203a'}
          </button>
        </div>
      </div>
    </div>
  )
}

// What the box says, as rows the pager can cut: each data-pg element is one
// row ("h" a heading, kept with the row after it).
function ProvenanceRows({ provKey, source }: { provKey: string; source: ProvSource }) {
  if (source.kind !== 'ready') {
    return (
      <p className="tc-prov-note" data-state={source.kind} data-pg="i">
        {source.kind === 'loading'
          ? 'Reading the roadmap from horizon...'
          : `Nothing can be shown: ${source.reason}. It is tried again every few minutes; nothing older is shown in its place.`}
      </p>
    )
  }
  const answer = provenanceFor(source.map, provKey)
  const seen = new Set<string>()
  return (
    <>
      {answer.kind === 'recorded' && (
        <>
          {answer.origin && (
            <>
              <p className="tc-prov-head" data-pg="h">Asked for</p>
              <ul className="tc-prov-list"><Line line={answer.origin} seen={seen} /></ul>
            </>
          )}
          {answer.decisions.length > 0 && (
            <>
              <p className="tc-prov-head" data-pg="h">Decided since</p>
              <ul className="tc-prov-list">{answer.decisions.map((l) => <Line key={l.id + (l.date ?? '')} line={l} seen={seen} />)}</ul>
            </>
          )}
          {answer.fixes.length > 0 && (
            <>
              <p className="tc-prov-head" data-pg="h">Fixed</p>
              <ul className="tc-prov-list">{answer.fixes.map((l) => <Line key={l.id + (l.bug ?? '') + (l.date ?? '')} line={l} seen={seen} />)}</ul>
            </>
          )}
        </>
      )}
      {answer.kind === 'inferred' && (
        <>
          <p className="tc-prov-note" data-pg="i">
            No decision was made for this element on its own; it follows from the piece it sits in
            ({answer.from}). This is an inference, not a record.
          </p>
          <p className="tc-prov-inferred" data-pg="i">
            {highlightRuns(answer.description, answer.highlight).map((r, i) => (r.mark ? <mark key={i}>{r.text}</mark> : <span key={i}>{r.text}</span>))}
          </p>
        </>
      )}
      {answer.kind === 'candidates' && (
        <>
          <p className="tc-prov-note" data-pg="i">
            No roadmap row names this element yet. These rows changed the file it is drawn by
            ({answer.files.join(', ')}); this is an inference from the files, not a record.
          </p>
          <ul className="tc-prov-list tc-prov-candidates">{answer.rows.map((l) => <Line key={l.id} line={l} seen={seen} />)}</ul>
        </>
      )}
      {answer.kind === 'none' && (
        <p className="tc-prov-note" data-pg="i">
          {answer.mapEmpty
            ? 'Nothing is recorded for any element yet: no roadmap row names a piece of the interface.'
            : 'Nothing is recorded for this element.'}
        </p>
      )}
    </>
  )
}
