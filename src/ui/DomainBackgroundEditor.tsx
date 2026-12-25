import { blobUrl } from '../client/blobUrl'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import { describeBackgroundError, useDomainBackground } from '../client/useDomainBackground'
import { uploadAndPostBackground, type BackgroundAttempt } from '../client/backgroundPost'
import {
  IDENTITY_TRANSFORM,
  nudge,
  scaleBy,
  transformToStyle,
  type Transform,
} from './uitransform/transform'
import { TransformEditor } from './uitransform/TransformEditor'

// ---------------------------------------------------------------------------
// Background edit mode: the whole domain becomes an image drop-box. Pick/drop
// an image, then move it (drag), scale it (wheel), nudge it (arrows) in real
// time -- it sits BEHIND the grid (z0) while a transparent capture layer (z60)
// takes the input. Bottom-right: Cancel / Set Background. Press T for the
// transform sub-mode (portable TransformEditor: marching-ants selection, resize
// handles, mirror/aspect/undo strip). Cancel/Apply there return to interact
// mode; move/scale/nudge keep working throughout.
// ---------------------------------------------------------------------------

const NUDGE_STEP = 0.01 // normalized per arrow press
const WHEEL_FACTOR = 1.08 // per wheel notch

export function DomainBackgroundEditor({
  client,
  room,
  onExit,
}: {
  client: MatrixClient
  room: Room
  onExit: () => void
}) {
  const { setBackground, canSet } = useDomainBackground(client, room)
  const [imgUrl, setImgUrl] = useState<string | null>(null)
  const fileRef = useRef<File | null>(null)
  // What the last failed Save already put on the server, for a resume.
  const attemptRef = useRef<BackgroundAttempt | null>(null)
  const [transform, setTransform] = useState<Transform>(IDENTITY_TRANSFORM)
  const [mode, setMode] = useState<'interact' | 'transform'>('interact')
  const [naturalAspect, setNaturalAspect] = useState(1)
  const [busy, setBusy] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const captureRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Latest transform for window key handlers that close over stale state.
  const tRef = useRef(transform)
  useEffect(() => {
    tRef.current = transform
  }, [transform])

  const getRect = useCallback(() => captureRef.current?.getBoundingClientRect() ?? null, [])

  const loadFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) return
    fileRef.current = file
    setImgUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return blobUrl(file, file.type)
    })
    setTransform(IDENTITY_TRANSFORM)
    setMode('interact')
  }, [])

  // Revoke the object URL on unmount.
  useEffect(() => {
    return () => {
      if (imgUrl) URL.revokeObjectURL(imgUrl)
    }
  }, [imgUrl])

  // Keyboard: arrows nudge, T toggles the transform sub-mode, Escape backs out
  // (transform -> interact, then interact -> exit).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mode === 'transform') setMode('interact')
        else onExit()
        return
      }
      if (!imgUrl) return
      if (e.key === 't' || e.key === 'T') {
        setMode((m) => (m === 'transform' ? 'interact' : 'transform'))
        e.preventDefault()
        return
      }
      let dx = 0
      let dy = 0
      if (e.key === 'ArrowLeft') dx = -NUDGE_STEP
      else if (e.key === 'ArrowRight') dx = NUDGE_STEP
      else if (e.key === 'ArrowUp') dy = -NUDGE_STEP
      else if (e.key === 'ArrowDown') dy = NUDGE_STEP
      else return
      e.preventDefault()
      setTransform((t) => nudge(t, dx, dy))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [imgUrl, mode, onExit])

  const onWheel = (e: React.WheelEvent) => {
    if (!imgUrl) return
    e.preventDefault()
    setTransform((t) => scaleBy(t, e.deltaY < 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR))
  }

  // Drag-to-move via window listeners (no pointer-capture, so control clicks
  // are never swallowed -- cf. G-bf01).
  const onPointerDown = (e: React.PointerEvent) => {
    if (!imgUrl || e.button !== 0) return
    const el = captureRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const start = { x: e.clientX, y: e.clientY, t: tRef.current }
    const onMove = (me: PointerEvent) => {
      const dx = (me.clientX - start.x) / rect.width
      const dy = (me.clientY - start.y) / rect.height
      setTransform({ ...start.t, tx: clamp01(start.t.tx + dx), ty: clamp01(start.t.ty + dy) })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const commit = async () => {
    const file = fileRef.current
    if (!file || busy) return
    // Checked BEFORE the upload: without this the user waits for a file to
    // upload and only then discovers they were never allowed to save it.
    if (!canSet) {
      setError(
        'You do not have permission to set the background for this domain.',
      )
      return
    }
    setBusy(true)
    setError(null)
    try {
      // POST it, then reference it. The gate authorizes media that has a
      // message behind it, so posting is what makes the background fetchable
      // by everyone in the room -- see client/backgroundPost.ts.
      // A retry after a failure resumes from whatever already landed.
      const post = await uploadAndPostBackground(client, room.roomId, file, 'domain', attemptRef)
      await setBackground(post.mxc, tRef.current, post.eventId)
      onExit()
    } catch (err) {
      // The write used to swallow its own failure and this closed the editor
      // regardless, so a failed save looked exactly like a successful one --
      // and the background then appeared for nobody, including the setter.
      setError(describeBackgroundError(err))
      setBusy(false) // leave the editor open so the user can retry
    }
  }

  return (
    <>
      {/* Image preview, behind the grid (z0). */}
      {imgUrl && (
        <img
          src={imgUrl}
          alt=""
          draggable={false}
          onLoad={(e) => {
            const el = e.currentTarget
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              setNaturalAspect(el.naturalWidth / el.naturalHeight)
            }
          }}
          style={{ ...transformToStyle(transform), zIndex: 0, pointerEvents: 'none', userSelect: 'none' }}
        />
      )}

      {/* Transparent capture + controls layer, above everything (z60). */}
      <div
        ref={captureRef}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          const f = e.dataTransfer.files?.[0]
          if (f) loadFile(f)
        }}
        onClick={() => {
          if (!imgUrl) fileInputRef.current?.click()
        }}
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 60,
          cursor: imgUrl ? 'grab' : 'copy',
          background: dragOver ? 'rgba(51,144,255,0.12)' : 'transparent',
          outline: dragOver ? '2px dashed var(--cpd-color-bg-accent-rest, #3390ff)' : 'none',
          outlineOffset: -8,
          fontFamily: 'var(--tc-ui-font, inherit)',
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) loadFile(f)
            e.target.value = ''
          }}
        />

        {!imgUrl && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              pointerEvents: 'none',
              textAlign: 'center',
              color: 'var(--cpd-color-text-secondary)',
            }}
          >
            <div>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Drop an image here</div>
              <div style={{ fontSize: 12 }}>or click to choose a background</div>
            </div>
          </div>
        )}

        {imgUrl && (
          <div
            style={{
              position: 'absolute',
              top: 10,
              left: '50%',
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              fontSize: 11,
              color: 'var(--cpd-color-text-secondary)',
              background: 'rgba(0,0,0,0.35)',
              padding: '3px 10px',
              borderRadius: 999,
            }}
          >
            {mode === 'transform'
              ? 'Drag handles to resize · buttons below · Esc to leave transform' // ascii-ok: display glyph or label
              : 'Drag to move · scroll to scale · arrows to nudge · T to transform'}{/* ascii-ok: display glyph or label */}
          </div>
        )}

        {/* Bottom-right: Cancel / Set Background (interact mode only -- the
            transform sub-mode has its own Cancel/Apply strip). */}
        {mode === 'interact' && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              right: 12,
              bottom: 12,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: 8,
            }}
          >
            {/* A save that fails must SAY so. This used to close silently on
                failure, which looked identical to success. */}
            {error && (
              <div
                role="alert"
                style={{
                  maxWidth: 320,
                  fontSize: 12,
                  padding: '6px 10px',
                  borderRadius: 8,
                  background: 'var(--cpd-color-bg-canvas-default)',
                  border: '1px solid var(--cpd-color-text-critical-primary, #ff6b6b)',
                  color: 'var(--cpd-color-text-critical-primary, #ff6b6b)',
                }}
              >
                {error}
              </div>
            )}
            {!canSet && !error && (
              <div
                style={{
                  maxWidth: 320,
                  fontSize: 12,
                  padding: '6px 10px',
                  borderRadius: 8,
                  background: 'var(--cpd-color-bg-canvas-default)',
                  border: '1px solid rgba(128,128,128,0.35)',
                  color: 'var(--cpd-color-text-secondary)',
                }}
              >
                You do not have permission to set this domain's background.
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <FloatBtn onClick={onExit} disabled={busy}>
                Cancel
              </FloatBtn>
              <FloatBtn onClick={commit} disabled={!imgUrl || busy || !canSet} accent>
                {busy ? 'Setting...' : 'Set Background'}
              </FloatBtn>
            </div>
          </div>
        )}
      </div>

      {/* Transform sub-mode chrome (portable), over the capture layer. */}
      {imgUrl && mode === 'transform' && (
        <TransformEditor
          transform={transform}
          onChange={setTransform}
          naturalAspect={naturalAspect}
          getRect={getRect}
          onCancel={() => setMode('interact')}
          onApply={() => setMode('interact')}
        />
      )}
    </>
  )
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}

function FloatBtn({
  children,
  onClick,
  disabled,
  accent,
}: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  accent?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        fontSize: 12,
        fontWeight: 600,
        padding: '6px 12px',
        borderRadius: 8,
        border: '1px solid rgba(128,128,128,0.4)',
        background: accent ? 'var(--cpd-color-bg-accent-rest, #3390ff)' : 'var(--cpd-color-bg-canvas-default)',
        color: accent ? '#fff' : 'var(--cpd-color-text-primary)',
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? 'default' : 'pointer',
        boxShadow: '0 4px 14px rgba(0,0,0,0.4)',
      }}
    >
      {children}
    </button>
  )
}
