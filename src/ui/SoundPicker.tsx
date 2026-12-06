import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { primeChime } from '../client/notificationChime'
import { playAction, setPreviewManifest } from '../client/formantSounds'
import { reportIgnored } from '../client/report'
import { SOUND_SLOTS, type SoundSlot } from '../client/soundSlots'
import { licenceRefusal, manifestText, provenanceRefusal, SOUND_RE, withAssignment, withSound } from '../formant-sounds.js'
import shipped from '../formant-sounds.json'
import * as engine from '../vendor/soundbench/engine.js'
import { useRoomListSettings } from './roomListSettings'

// The sound picker's panel (Developer, 2026-12-05; opened by
// ui/SoundPickerHost.tsx, dev and preview hosts only). For one slot and one of
// its formant actions: load fourier-soundbench patch files, cycle and
// audition them, mark two as A and B and flip between them, pin favourites,
// and copy out the whole new sounds.json for fourier-formant.
//
// The patch under the cursor is added to the delivered manifest under a sound
// name and assigned to the action, through formant's own withSound and
// withAssignment (so formant's refusals -- the engine's schema, audio licence,
// a missing provenance.method -- are the picker's). While the panel is open
// that manifest IS the page's (client/formantSounds.ts setPreviewManifest):
// the element's real interaction plays it, through its own gate. Closing the
// panel gives the page back the delivered manifest.
//
// Copy-out is formant's manifestText of that manifest: the whole file, to go
// over fourier-formant's canon sounds.json, never over src/formant-sounds.json
// (a hydrated copy).
//
// Pins are kept per browser (localStorage), deliberately not in account data:
// the picker exists only on a dev or preview host, so a setting that followed
// the account would follow it to production, where it means nothing.

const PINS_KEY = 'net.41chan.sound_picker_pins'

interface Seed { license: string }
interface Entry {
  id: string
  from: string
  patch: Record<string, unknown> | null
  errors: string[]
  name: string
  method: string | null
  seeds: Seed[]
  audio: string | null
}

const str = (v: unknown, dflt: string): string => (typeof v === 'string' ? v : dflt)

function entryOf(from: string, text: string): Entry {
  let json: unknown = null
  let errors: string[]
  try {
    json = JSON.parse(text)
    errors = engine.validatePatch(json)
  } catch (err) {
    errors = [`not JSON: ${err instanceof Error ? err.message : String(err)}`]
  }
  const patch = errors.length === 0 ? (json as Record<string, unknown>) : null
  const pv = (patch?.provenance ?? {}) as Record<string, unknown>
  const seeds = (Array.isArray(pv.seeds) ? pv.seeds : []).map((s: Record<string, unknown>) => ({ license: str(s.license, 'unknown') }))
  return {
    id: text, from, patch, errors,
    name: str(patch?.name, from),
    method: typeof pv.method === 'string' ? pv.method : null,
    seeds,
    audio: typeof pv.audio === 'string' ? pv.audio : null,
  }
}

// A sound name formant admits, from the patch's own name.
function soundNameFor(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '')
  return SOUND_RE.test(s) ? s.slice(0, 40) : 'sound_001'
}

function loadPins(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch (err) {
    reportIgnored('sound picker: read pins', err)
    return []
  }
}

function savePins(pins: string[]): boolean {
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(pins))
    return true
  } catch (err) {
    reportIgnored('sound picker: save pins', err)
    return false
  }
}

const btn: CSSProperties = { fontSize: 11, height: 22, padding: '0 8px' }

export default function SoundPicker({ slot, onClose }: { slot: SoundSlot; onClose: () => void }) {
  const { soundVolume } = useRoomListSettings()
  const info = SOUND_SLOTS[slot]
  const [action, setAction] = useState(info.actions[0])
  const [pins, setPins] = useState<string[]>(loadPins)
  const [loaded, setLoaded] = useState<Entry[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [ab, setAb] = useState<{ a: string | null; b: string | null }>({ a: null, b: null })
  const [names, setNames] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState('')

  // Pinned first, then this session's files; one entry per distinct text.
  const entries = useMemo(() => {
    const seen = new Set<string>()
    const out: Entry[] = []
    for (const e of [...pins.map((t) => entryOf('pinned', t)), ...loaded]) {
      if (seen.has(e.id)) continue
      seen.add(e.id)
      out.push(e)
    }
    return out
  }, [pins, loaded])
  const playable = entries.filter((e) => e.patch)
  const current = entries.find((e) => e.id === cursor) ?? null
  const soundName = current ? (names[current.id] ?? soundNameFor(current.name)) : ''

  // The delivered manifest with the cursor's patch assigned to the action,
  // through formant's own writers; or why formant refuses it.
  const built = useMemo((): { manifest: unknown; refusal: string | null } => {
    if (!current?.patch) return { manifest: null, refusal: null }
    try {
      return { manifest: withAssignment(withSound(shipped, soundName, current.patch, engine), action, soundName, engine), refusal: null }
    } catch (err) {
      return { manifest: null, refusal: err instanceof Error ? err.message : String(err) }
    }
  }, [current, soundName, action])

  // While the panel is open, that manifest is the page's.
  useEffect(() => {
    setPreviewManifest(built.manifest)
    return () => setPreviewManifest(null)
  }, [built.manifest])

  const audition = () => {
    void primeChime().then((ok) => {
      if (!ok) setNote('The browser has not allowed sound in this tab yet.')
      else if (!(soundVolume > 0)) setNote('The volume slider is at 0.')
      else {
        setNote('')
        void playAction(action, soundVolume, 0).reason.then((r) => {
          if (r !== 'sound') setNote(`"${action}" played nothing (${r}).`)
        })
      }
    })
  }
  // A new cursor takes effect on the next render; audition after it.
  useEffect(() => {
    if (!cursor || !built.manifest) return
    const t = setTimeout(audition, 0)
    return () => clearTimeout(t)
    // Audition on a change of patch only, not of volume or note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, built.manifest])

  const step = (by: number) => {
    if (playable.length === 0) return
    const i = playable.findIndex((e) => e.id === cursor)
    setCursor(playable[(i + by + playable.length) % playable.length].id)
  }
  const flip = () => {
    const to = cursor === ab.a ? ab.b : ab.a
    if (to && entries.some((x) => x.id === to)) setCursor(to)
  }
  const togglePin = (e: Entry) => {
    const next = pins.includes(e.id) ? pins.filter((t) => t !== e.id) : [...pins, e.id]
    if (savePins(next)) setPins(next)
    else setNote('This browser refused to keep the pin.')
  }
  const copyOut = () => {
    if (!built.manifest) return
    const text = manifestText(built.manifest)
    setCopied(text)
    navigator.clipboard.writeText(text).then(
      () => setNote('Copied: the whole sounds.json. It goes over fourier-formant\'s sounds.json (canon), then hydrate.'),
      (err: unknown) => {
        reportIgnored('sound picker: copy', err)
        setNote('The clipboard refused; select the text below and copy it.')
      },
    )
  }
  const onFiles = (files: FileList | null) => {
    if (!files) return
    void Promise.all([...files].map((f) => f.text().then((t) => entryOf(f.name, t)))).then((got) => {
      setLoaded((prev) => [...prev, ...got])
      const first = got.find((g) => g.patch)
      if (first) setCursor(first.id)
    })
  }

  return (
    <div
      role="dialog"
      aria-label="Sound picker"
      style={{
        position: 'fixed', right: 16, bottom: 16, zIndex: 2000, width: 380, maxHeight: '70dvh', overflowY: 'auto',
        background: 'var(--cpd-color-bg-canvas-default)', color: 'var(--cpd-color-text-primary)',
        border: '1px solid var(--cpd-color-border-interactive-secondary)', borderRadius: 8, padding: 10,
        boxShadow: '0 6px 24px rgba(0,0,0,0.35)', fontSize: 12, fontFamily: 'var(--tc-ui-font)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <strong style={{ flex: 1 }}>Sound: {info.label}</strong>
        <button type="button" className="tc-pill" style={btn} onClick={onClose} title="Close; the page plays the delivered sounds again">Close</button>
      </div>
      <div style={{ color: 'var(--cpd-color-text-secondary)', margin: '2px 0 6px' }}>Plays {info.plays}. While this is open, the patch marked here plays there.</div>
      <label style={{ display: 'block', marginBottom: 6 }}>
        Action{' '}
        <select aria-label="Action" value={action} onChange={(e) => setAction(e.target.value)}>
          {info.actions.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </label>
      <label style={{ display: 'block', marginBottom: 8 }}>
        Load patches{' '}
        <input type="file" accept=".json,application/json" multiple aria-label="Load patch files" onChange={(e) => onFiles(e.target.files)} />
      </label>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
        <button type="button" className="tc-pill" style={btn} onClick={() => step(-1)} disabled={playable.length === 0}>Prev</button>
        <button type="button" className="tc-pill" style={btn} onClick={() => step(1)} disabled={playable.length === 0}>Next</button>
        <button type="button" className="tc-pill" style={btn} onClick={audition} disabled={!built.manifest}>Play</button>
        <button type="button" className="tc-pill" style={btn} onClick={flip} disabled={!ab.a || !ab.b} title="Switch between the patches marked A and B">A/B</button>
        <button type="button" className="tc-pill" style={btn} onClick={() => setCursor(null)} disabled={!cursor} title="Play the delivered sounds while the panel stays open">None</button>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Patches">
        {entries.map((e) => (
          <li
            key={e.id}
            aria-current={e.id === cursor}
            style={{ padding: '4px 6px', borderRadius: 4, marginBottom: 2, background: e.id === cursor ? 'var(--cpd-color-bg-subtle-secondary)' : undefined }}
          >
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <button
                type="button"
                style={{ all: 'unset', flex: 1, cursor: e.patch ? 'pointer' : 'default', fontWeight: e.id === cursor ? 600 : 400 }}
                onClick={() => e.patch && setCursor(e.id)}
              >
                {e.name}
                {ab.a === e.id && ' [A]'}
                {ab.b === e.id && ' [B]'}
              </button>
              {e.patch && (
                <>
                  <button type="button" className="tc-pill" style={btn} onClick={() => setAb((x) => ({ ...x, a: e.id }))}>A</button>
                  <button type="button" className="tc-pill" style={btn} onClick={() => setAb((x) => ({ ...x, b: e.id }))}>B</button>
                </>
              )}
              <button type="button" className={pins.includes(e.id) ? 'tc-pill tc-pill-on' : 'tc-pill'} style={btn} onClick={() => togglePin(e)} aria-pressed={pins.includes(e.id)}>Pin</button>
            </div>
            <div style={{ color: 'var(--cpd-color-text-secondary)', fontSize: 11 }}>
              {e.patch
                ? <>Licence: {e.seeds.length ? e.seeds.map((s) => s.license).join(', ') : 'no seeds'}{e.audio !== null && <> | carries audio: {e.audio}</>} | {e.method ?? 'no method'} | {e.from}{(licenceRefusal(e.patch) ?? provenanceRefusal(e.patch)) && <> | cannot ship: {licenceRefusal(e.patch) ?? provenanceRefusal(e.patch)}</>}</>
                : <>Refused: {e.errors.slice(0, 3).join('; ')}</>}
            </div>
          </li>
        ))}
      </ul>
      {current?.patch && (
        <div style={{ marginTop: 8 }}>
          <label style={{ display: 'block', marginBottom: 4 }}>
            Sound name{' '}
            <input aria-label="Sound name" value={soundName} onChange={(ev) => setNames((n) => ({ ...n, [current.id]: ev.target.value }))} style={{ width: 140 }} />
            {' '}as {action}
          </label>
          <button type="button" className="tc-pill" style={btn} onClick={copyOut} disabled={!built.manifest} title={built.refusal ?? 'Copy out the whole new sounds.json for fourier-formant'}>Copy out</button>
          {built.refusal && <div role="alert" style={{ color: 'var(--cpd-color-text-critical-primary)', marginTop: 4 }}>formant refuses it: {built.refusal}</div>}
        </div>
      )}
      {note && <div role="status" style={{ marginTop: 6 }}>{note}</div>}
      {copied && <textarea readOnly aria-label="Copied sounds.json" value={copied} style={{ width: '100%', height: 140, marginTop: 6, fontFamily: 'monospace', fontSize: 10 }} />}
    </div>
  )
}
