import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { primeChime } from '../client/notificationChime'
import { playPatch } from '../client/patchVoice'
import { reportIgnored } from '../client/report'
import { setSlotOverride, SOUND_SLOTS, type SoundSlot } from '../client/soundSlots'
import { patchAsCode, readPatch, shipRefusal, type PatchRead } from '../client/soundPatch'
import { useRoomListSettings } from './roomListSettings'

// The sound picker's panel (Developer, 2026-12-05; opened by
// ui/SoundPickerHost.tsx, dev and preview hosts only). For one slot: load
// fourier-soundbench patch files, cycle and audition them, mark two as A and
// B and flip between them, pin favourites, and copy the chosen one out as a
// line for client/shippedSounds.ts.
//
// While the panel is open, the patch under the cursor IS the slot's sound: the
// element's real interaction plays it, through its own gate. Closing the panel
// gives the slot back to what ships -- nothing chosen here outlives the panel.
//
// Pins are kept per browser (localStorage), deliberately not in account data:
// the picker exists only on a dev or preview host, so a setting that followed
// the account would follow it to production, where it means nothing.

const PINS_KEY = 'net.41chan.sound_picker_pins'

interface Entry {
  id: string
  from: string
  text: string
  read: PatchRead
}

function entryOf(from: string, text: string): Entry {
  let read: PatchRead
  try {
    read = readPatch(JSON.parse(text))
  } catch (err) {
    read = { ok: false, errors: [`not JSON: ${err instanceof Error ? err.message : String(err)}`] }
  }
  // The text is the identity: one patch, one entry, pinned or loaded.
  return { id: text, from, text, read }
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
  const [pins, setPins] = useState<string[]>(loadPins)
  const [loaded, setLoaded] = useState<Entry[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [ab, setAb] = useState<{ a: string | null; b: string | null }>({ a: null, b: null })
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState('')

  // Pinned first, then this session's files; one entry per distinct text.
  const entries = useMemo(() => {
    const seen = new Set<string>()
    const out: Entry[] = []
    for (const e of [...pins.map((t) => entryOf('pinned', t)), ...loaded]) {
      if (seen.has(e.text)) continue
      seen.add(e.text)
      out.push(e)
    }
    return out
  }, [pins, loaded])
  const playable = entries.filter((e) => e.read.ok)
  const current = entries.find((e) => e.id === cursor) ?? null
  const active = current?.read.ok ? current.read.patch : null

  // The patch under the cursor is the slot's sound while the panel is open.
  useEffect(() => {
    setSlotOverride((s) => (s === slot ? active : null))
    return () => setSlotOverride(null)
  }, [slot, active])

  const audition = (e: Entry | null) => {
    if (!e?.read.ok) return
    const patch = e.read.patch
    void primeChime().then((ok) => {
      if (!ok) setNote('The browser has not allowed sound in this tab yet.')
      else if (!(soundVolume > 0)) setNote('The volume slider is at 0.')
      else {
        setNote('')
        playPatch(patch, soundVolume, 0, 'sound picker')
      }
    })
  }
  const step = (by: number) => {
    if (playable.length === 0) return
    const i = playable.findIndex((e) => e.id === cursor)
    const next = playable[(i + by + playable.length) % playable.length]
    setCursor(next.id)
    audition(next)
  }
  const flip = () => {
    const to = cursor === ab.a ? ab.b : ab.a
    const e = entries.find((x) => x.id === to)
    if (!e) return
    setCursor(e.id)
    audition(e)
  }
  const togglePin = (e: Entry) => {
    const next = pins.includes(e.text) ? pins.filter((t) => t !== e.text) : [...pins, e.text]
    if (savePins(next)) setPins(next)
    else setNote('This browser refused to keep the pin.')
  }
  const copyOut = () => {
    if (!current?.read.ok) return
    const text = patchAsCode(slot, current.read)
    setCopied(text)
    navigator.clipboard.writeText(text).then(
      () => setNote('Copied. Paste it over the slot\'s null line in src/client/shippedSounds.ts.'),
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
      const first = got.find((g) => g.read.ok)
      if (first) setCursor(first.id)
    })
  }

  const refusal = current ? shipRefusal(current.read) : null
  const info = SOUND_SLOTS[slot]
  return (
    <div
      role="dialog"
      aria-label="Sound picker"
      style={{
        position: 'fixed', right: 16, bottom: 16, zIndex: 2000, width: 360, maxHeight: '70dvh', overflowY: 'auto',
        background: 'var(--cpd-color-bg-canvas-default)', color: 'var(--cpd-color-text-primary)',
        border: '1px solid var(--cpd-color-border-interactive-secondary)', borderRadius: 8, padding: 10,
        boxShadow: '0 6px 24px rgba(0,0,0,0.35)', fontSize: 12, fontFamily: 'var(--tc-ui-font)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <strong style={{ flex: 1 }}>Sound: {info.label}</strong>
        <button type="button" className="tc-pill" style={btn} onClick={onClose} title="Close; the slot plays what ships again">Close</button>
      </div>
      <div style={{ color: 'var(--cpd-color-text-secondary)', margin: '2px 0 8px' }}>Plays {info.plays}. While this is open, the patch marked here plays there.</div>
      <label style={{ display: 'block', marginBottom: 8 }}>
        Load patches{' '}
        <input type="file" accept=".json,application/json" multiple aria-label="Load patch files" onChange={(e) => onFiles(e.target.files)} />
      </label>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
        <button type="button" className="tc-pill" style={btn} onClick={() => step(-1)} disabled={playable.length === 0}>Prev</button>
        <button type="button" className="tc-pill" style={btn} onClick={() => step(1)} disabled={playable.length === 0}>Next</button>
        <button type="button" className="tc-pill" style={btn} onClick={() => audition(current)} disabled={!active}>Play</button>
        <button type="button" className="tc-pill" style={btn} onClick={flip} disabled={!ab.a || !ab.b} title="Switch between the patches marked A and B">A/B</button>
        <button type="button" className="tc-pill" style={btn} onClick={() => setCursor(null)} disabled={!cursor} title="Play what ships while the panel stays open">None</button>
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
                style={{ all: 'unset', flex: 1, cursor: e.read.ok ? 'pointer' : 'default', fontWeight: e.id === cursor ? 600 : 400 }}
                onClick={() => {
                  if (!e.read.ok) return
                  setCursor(e.id)
                  audition(e)
                }}
              >
                {e.read.ok ? e.read.info.name : e.from}
                {ab.a === e.id && ' [A]'}
                {ab.b === e.id && ' [B]'}
              </button>
              {e.read.ok && (
                <>
                  <button type="button" className="tc-pill" style={btn} onClick={() => setAb((x) => ({ ...x, a: e.id }))}>A</button>
                  <button type="button" className="tc-pill" style={btn} onClick={() => setAb((x) => ({ ...x, b: e.id }))}>B</button>
                </>
              )}
              <button type="button" className={pins.includes(e.text) ? 'tc-pill tc-pill-on' : 'tc-pill'} style={btn} onClick={() => togglePin(e)} aria-pressed={pins.includes(e.text)}>Pin</button>
            </div>
            <div style={{ color: 'var(--cpd-color-text-secondary)', fontSize: 11 }}>
              {e.read.ok
                ? <>Licence: {e.read.info.seeds.length ? e.read.info.seeds.map((s) => s.license).join(', ') : 'no seeds'}{e.read.info.audio !== null && <> | carries audio: {e.read.info.audio}</>}{e.read.info.method && <> | {e.read.info.method}</>} | {e.from}</>
                : <>Refused: {e.read.errors.slice(0, 3).join('; ')}</>}
            </div>
          </li>
        ))}
      </ul>
      {current?.read.ok && (
        <div style={{ marginTop: 8 }}>
          <button type="button" className="tc-pill" style={btn} onClick={copyOut} disabled={refusal !== null} title={refusal ?? 'Copy this patch out as a line for src/client/shippedSounds.ts'}>Copy out</button>
          {refusal && <div role="alert" style={{ color: 'var(--cpd-color-text-critical-primary)', marginTop: 4 }}>Cannot ship: {refusal}</div>}
        </div>
      )}
      {note && <div role="status" style={{ marginTop: 6 }}>{note}</div>}
      {copied && <textarea readOnly aria-label="Copied patch" value={copied} style={{ width: '100%', height: 120, marginTop: 6, fontFamily: 'monospace', fontSize: 10 }} />}
    </div>
  )
}
