// Types for src/formant-dock.js, formant's dock and its registry (fourier-formant
// dock.js, hydrated byte for byte; formant's own tests check it). Only what Tc
// reads is declared here.

export type Corner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'
export type DockButton = 'blocklist' | 'purge' | 'refresh' | 'zero'

export interface DockRun {
  needs: string[]
  optional?: boolean
  state?: string
}
export interface DockSurface {
  buttons: DockButton[]
  hideWhenFramed?: boolean
  run: Record<string, DockRun>
}

export const CORNERS: readonly Corner[]
export const CORNER_KEY: string
export const MAX_BUTTONS: number
export const QUESTION: string
export const SURFACES: Readonly<Record<string, DockSurface>>
export function asCorner(v: unknown): Corner | null
export function forSurface(id: unknown): DockSurface | Error
export function plan(spec: DockSurface, provided: Set<string>): Array<{ name: DockButton; missing: string[] }>

/** The element: lend it what only Tc can do, by name. */
export interface FourierDockElement extends HTMLElement {
  provide(map: Record<string, (...args: unknown[]) => unknown>): void
}
export function defineDock(registry?: CustomElementRegistry): void

// The element in TSX: <fourier-dock surface="tc" ref={...} />.
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'fourier-dock': { surface: string; ref?: import('react').Ref<FourierDockElement> }
    }
  }
}
