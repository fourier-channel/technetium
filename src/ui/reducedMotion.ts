import { useEffect, useState } from 'react'

// The one reading of prefers-reduced-motion (and the dock's Animations off) in script: a non-reactive check for
// imperative code (flip, pop, drags) and a hook that re-renders on change (any
// component that animates from script). CSS honours the same preference in its
// own @media blocks; checks/reducedMotionAudit.check.ts proves that every
// infinite animation is answered by one or the other.

function query(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia('(prefers-reduced-motion: reduce)')
}

// The dock's Animations toggle (formant dock.js, board #1661) marks the root
// data-fourier-animations="off": then nothing moves, as under reduced motion.
function animationsOff(): boolean {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-fourier-animations') === 'off'
}

export function prefersReducedMotion(): boolean {
  return (query()?.matches ?? false) || animationsOff()
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(prefersReducedMotion)
  useEffect(() => {
    const m = query()
    const on = () => setReduced(prefersReducedMotion())
    m?.addEventListener('change', on)
    const mark = typeof MutationObserver === 'function' ? new MutationObserver(on) : null
    mark?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fourier-animations'] })
    return () => { m?.removeEventListener('change', on); mark?.disconnect() }
  }, [])
  return reduced
}
