// See provenance-sizes.html. Harness only -- never shipped.
import '../../src/index.css'
import '../../src/formant-tokens.css'
import '../../src/formant-bridge.css'
import '../../src/ui/provenance.css'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ProvenanceBox, ProvenanceLayer } from '../../src/ui/ProvenanceLayer'
import { readHorizonStatus } from '../../src/client/horizonStatus'
import { joinProvenance, liveItems, parseBundle } from '../../src/client/provenanceBundle'
import { PROV_KEY_FILES } from '../../src/client/provKeyFiles'
import bundleJson from '../../src/canon-provenance.json'

const res = document.getElementById('result')!
// ?layer: the REAL ProvenanceLayer over one keyed anchor per bundled key, for
// tools/probe/prov-shift.mjs to hover (the map is read as the app reads it).
if (new URLSearchParams(location.search).has('layer')) {
  const keys = Object.keys(PROV_KEY_FILES)
  createRoot(document.getElementById('root')!).render(
    <div className="ps-anchors">
      {keys.map((k, i) => <div key={k} className="ps-anchor" data-prov={k} data-i={i}>{`anchor ${i}`}</div>)}
      <ProvenanceLayer />
    </div>,
  )
  res.textContent = `anchors ${keys.length}`
} else try {
  const map = joinProvenance(parseBundle(bundleJson), liveItems(await readHorizonStatus()), PROV_KEY_FILES)
  const keys = [...new Set([...Object.keys(map), ...Object.keys(PROV_KEY_FILES)])]
  const root = createRoot(document.getElementById('root')!)
  // Each box as the popup draws it before it is held: capped, paged.
  flushSync(() => root.render(<>{keys.map((k) => (
    <div key={k} className="tc-anchored-pop tc-prov-box" data-key={k} style={{ position: 'relative', animation: 'none' }}>
      <ProvenanceBox provKey={k} canWiden source={{ kind: 'ready', map }} />
    </div>))}</>))
  // Natural height too: the same box with the cap lifted, to choose the
  // reserve from (provenance.css).
  const free = document.createElement('style')
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const boxes = [...document.querySelectorAll<HTMLElement>('[data-key]')]
  const sizes = boxes.map((el) => {
    const body = el.querySelector<HTMLElement>('.tc-prov-body')!
    const rows = [...el.querySelectorAll<HTMLElement>('[data-pg]')]
    const tallest = Math.max(0, ...rows.map((r) => r.offsetHeight))
    // Rows hidden as off-page are set by the layout itself, before React draws the label.
    const pages = el.querySelector('[data-off]') ? 2 : 1
    return { w: el.offsetWidth, h: el.offsetHeight, room: body.clientHeight, tallest, pages }
  })
  free.textContent = '.tc-prov-pop { max-height: none !important }'
  document.head.append(free)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  boxes.forEach((el, i) => { (sizes[i] as Record<string, number>).natural = el.offsetHeight })
  res.textContent = JSON.stringify({ n: sizes.length, sizes })
} catch (e) { res.textContent = 'ERROR ' + String(e) }
