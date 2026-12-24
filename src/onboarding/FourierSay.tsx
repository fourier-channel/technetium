import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../ui/reducedMotion'
import { FIRST_BUBBLE_MS, bubbleWait } from './fourierRun'
import { reportIgnored } from '../client/report'
import './fourierSay.css'

// ---------------------------------------------------------------------------
// Fourier speaks a run of bubbles, once, when the landing opens -- the same run
// the MAS sign-in pages play (synapse-deploy mas/templates/components/
// fourier.html), and the same shape as a run of messages in the timeline (L12):
// her avatar hangs in the gutter from the bubble she is saying and slides down
// to the next, and the bubbles she has left lose their arrow.
//
// Every bubble holds its space from the first frame and only fades in, so the
// doors below never move while she talks (no-forced-reflow-law), and a screen
// reader reads the whole run at once. Under reduced motion she has simply said
// it all. Only the last line reserves the avatar's height, since that is where
// she ends.
// ---------------------------------------------------------------------------

// Her portrait is the ONE hosted copy the MAS sign-in pages also show
// (every-image-exists-once), so she has the same face on both sides of the
// sign-in. Tc's CSP restricts frames only, so img-src admits it. Should it
// fail to load she keeps her monogram, as the MAS page does with no portrait,
// and the failure is reported (G-tc05).
const FOURIER_PORTRAIT = 'https://41chan.net/fourier-chan/avatar.png'

export function FourierSay({ lines }: { lines: readonly string[] }) {
  // Read once: the run plays once, so a preference changed mid-run need not
  // restart it.
  const [still] = useState(prefersReducedMotion)
  const [said, setSaid] = useState(() => (still ? lines.length : 0))
  const speaker = Math.max(0, said - 1)
  const avRef = useRef<HTMLSpanElement>(null)
  const lastTop = useRef<number | null>(null)
  const [portraitFailed, setPortraitFailed] = useState(false)
  const sayRef = useRef<HTMLElement>(null)
  // The first line that is drawn, as the layout effect below last found it.
  // Her run starts there (board post 3794): a line too tall for the area is
  // never drawn, and saying it anyway left the panel empty while she "spoke"
  // the lines nobody could see.
  const firstDrawn = useRef(0)

  // Whole bubbles only (board post 3712): the lines sit at the bottom of the
  // area that holds them, and a line whose top would pass above that area's
  // top is not drawn at all rather than drawn cut. Every line is laid out from
  // the first frame (pending ones hold their space), and a cut line keeps its
  // space (visibility, not display), so which lines are drawn depends on the
  // area's height and the words alone, never on how far she has got, and
  // nothing visible moves when the set changes. Written to the DOM, not to
  // state: it is layout, and a state change here would re-render for nothing.
  useLayoutEffect(() => {
    const say = sayRef.current
    const area = say?.parentElement
    if (!say || !area) return
    const fit = () => {
      // Heights, not positions: a pending line is drawn 6px low by a
      // transform, and the set must not change as it rises into place. A
      // rect's height is fractional and a translate leaves it alone;
      // offsetHeight rounds, and three rounded lines summed to more than the
      // area holding all three, so her first line went undrawn with room for it.
      const pad = parseFloat(getComputedStyle(area).paddingTop) || 0
      const gap = parseFloat(getComputedStyle(say).rowGap) || 0
      const top = area.getBoundingClientRect().top + pad - 0.5
      const lines = Array.from(say.children) as HTMLElement[]
      let edge = say.getBoundingClientRect().bottom
      let shown = 0
      for (let i = lines.length - 1; i >= 0; i--) {
        edge -= lines[i].getBoundingClientRect().height
        const cut = edge < top
        if (cut) lines[i].setAttribute('data-fc-cut', '')
        else lines[i].removeAttribute('data-fc-cut')
        if (!cut) shown += 1
        edge -= gap
      }
      firstDrawn.current = lines.length - shown
      if (shown === 0) say.setAttribute('data-fc-empty', '')
      else say.removeAttribute('data-fc-empty')
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(area)
    ro.observe(say)
    return () => ro.disconnect()
  }, [lines])

  useEffect(() => {
    if (said >= lines.length) return
    const wait = said === 0 ? FIRST_BUBBLE_MS : bubbleWait(lines[said - 1])
    // Her first bubble is the first one drawn: the lines above it are cut,
    // so she has said them at once and nobody waits through them. Read when
    // the timer fires, so it is the layout as it stands then.
    const t = window.setTimeout(
      () => setSaid((n) => (n === 0 ? Math.min(lines.length, firstDrawn.current + 1) : n + 1)),
      wait,
    )
    return () => window.clearTimeout(t)
  }, [said, lines])

  // The avatar moved to the line she is now saying: slide it from where it was.
  useLayoutEffect(() => {
    const el = avRef.current
    if (!el || said === 0) return
    const top = el.getBoundingClientRect().top
    const was = lastTop.current
    lastTop.current = top
    if (was === null || still || was === top) return
    el.animate([{ transform: `translateY(${was - top}px)` }, { transform: 'translateY(0)' }], {
      duration: 280,
      easing: 'cubic-bezier(.2,.8,.2,1)',
    })
  }, [speaker, said, still])

  return (
    <aside ref={sayRef} className="fc-say" aria-label="Fourier">
      {lines.map((text, i) => (
        <div
          key={i}
          className="fc-line"
          data-speaks={i === speaker && said > 0 ? '' : undefined}
          data-fc-pending={i >= said ? '' : undefined}
        >
          {i === speaker && (
            <span ref={avRef} className="fc-av" aria-hidden data-fc-pending={said === 0 ? '' : undefined}>
              {portraitFailed ? (
                <span className="fc-mono">{'\u223F'}</span>
              ) : (
                <img
                  className="fc-portrait"
                  src={FOURIER_PORTRAIT}
                  alt=""
                  decoding="async"
                  onError={() => {
                    reportIgnored('fourier portrait', new Error('portrait did not load'))
                    setPortraitFailed(true)
                  }}
                />
              )}
            </span>
          )}
          <p className="fc-bubble">{text}</p>
        </div>
      ))}
    </aside>
  )
}
