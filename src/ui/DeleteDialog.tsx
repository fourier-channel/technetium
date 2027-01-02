import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { MatrixClient, MatrixEvent } from 'matrix-js-sdk'
import { eventPreview } from '../client/eventPreview'
import { encryptedFileOf, encryptedThumbnailOf } from '../client/encryptedFile'
import { parseMxc } from '../client/media'
import { JAILED_TEXT, usePopPhase } from '../client/withheldMedia'
import { confirmWords, dialogWidthFor, LOADING_WORDS, outcomeWords, pagerWords, progressWords, tilePage, tilesPerPageFor } from '../client/galleryDelete'
import { deleteRunner, loadRest, needsMore, planFor, type DeletePhase, type DeletePlan, type DeleteRunner } from '../client/galleryDeleteRun'
import { AuthedImage } from './AuthedImage'
import { imageMeta } from './mediaSequence'

// ---------------------------------------------------------------------------
// The one Delete dialog, for the sender's own Delete and a moderator's alike.
//
// A plain message: confirm, remove. A gallery: every picture of it is shown
// and picked; a tap keeps one. The set is the target's gallery id FROM THE
// SAME SENDER, read from every timeline this browser holds the gallery in;
// when the sender's own count says some are not loaded, the dialog first
// loads around the target (bounded) and, if some are still not here, says so
// rather than "all". Deleting the whole of it also stops the rest of a send
// still running here and removes pictures of it that land later. What is
// decided, and the run itself, live in client/galleryDelete.ts and
// client/galleryDeleteRun.ts, both checked; this file only draws them.
//
// A whole delete reads the set again when Delete is pressed: pictures that
// landed while the dialog was open go too (deleteRunner's replan).
//
// Deliberately a modal rather than an inline "click again to confirm": the
// action bar sits under the pointer, and a second click landing on a button
// that changed meaning is how people delete the wrong message.
// ---------------------------------------------------------------------------

export function DeleteDialog({
  client,
  target,
  cells,
  onClose,
}: {
  client: MatrixClient
  target: MatrixEvent
  cells?: (MatrixEvent | null)[]
  onClose: () => void
}) {
  // The cells as the dialog opened: a re-render of the timeline behind it
  // must not start the loading again.
  const [openCells] = useState(cells)
  const [plan, setPlan] = useState<DeletePlan>(() => planFor(client, target, openCells))
  const [mustLoad] = useState(() => needsMore(plan))
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(plan.ids))
  const [phase, setPhase] = useState<DeletePhase>(() => (mustLoad ? { kind: 'loading' } : { kind: 'confirm' }))
  const [page, setPage] = useState(0)
  const runner = useRef<DeleteRunner | null>(null)
  const running = phase.kind === 'running'

  useEffect(() => {
    if (!mustLoad) return
    let live = true
    // loadRest never rejects; the state lands after the await (G-tc01).
    void loadRest(client, target, openCells).then((p) => {
      if (!live) return
      setPlan(p)
      setPicked(new Set(p.ids))
      setPhase({ kind: 'confirm' })
    })
    return () => {
      live = false
    }
  }, [mustLoad, client, target, openCells])

  const chosen = plan.ids.filter((id) => picked.has(id))
  const whole = chosen.length === plan.ids.length
  const caption = plan.captionId === null || whole ? 'none' : picked.has(plan.captionId) ? 'goes' : 'stays'
  const words = confirmWords({
    selected: chosen.length,
    total: plan.ids.length,
    gallery: plan.gallery,
    stillSending: plan.stillSending,
    missing: plan.count !== null ? { missing: plan.missing, count: plan.count } : undefined,
    caption,
  })
  const windowHeight = useWindowHeight()
  const perPage = tilesPerPageFor(windowHeight)
  const boxWidth = dialogWidthFor(useWindowWidth(), windowHeight)
  const tiles = tilePage(plan.ids, page, perPage)

  const start = () => {
    const r = deleteRunner(client, plan, setPhase, onClose, () => planFor(client, target, openCells).ids)
    runner.current = r
    void r.start(chosen)
  }

  const toggle = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const close = () => {
    if (!running) onClose()
  }

  const title =
    phase.kind === 'loading'
      ? 'Delete pictures?'
      : phase.kind === 'confirm'
        ? words.title
        : plan.gallery
          ? 'Deleting pictures'
          : 'Deleting message'

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2000,
        display: 'grid',
        placeItems: 'center',
        background: 'rgba(0,0,0,0.5)',
      }}
    >
      <div
        data-delete-dialog=""
        onClick={(e) => e.stopPropagation()}
        style={{
          width: boxWidth,
          maxWidth: 'calc(100vw - 32px)',
          boxSizing: 'border-box',
          padding: 18,
          borderRadius: 12,
          fontFamily: 'var(--tc-ui-font, inherit)',
          color: 'var(--cpd-color-text-primary)',
          background: 'var(--cpd-color-bg-canvas-default)',
          border: '1px solid rgba(128,128,128,0.35)',
          boxShadow: '0 16px 44px rgba(0,0,0,0.55)',
        }}
      >
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>{title}</div>
        {phase.kind === 'loading' && (
          <>
            <div role="status" aria-live="polite" style={{ fontSize: 13, color: 'var(--cpd-color-text-secondary)', marginBottom: 14 }}>
              {LOADING_WORDS}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" onClick={onClose} style={{ fontSize: 13, padding: '5px 12px' }}>
                Cancel
              </button>
            </div>
          </>
        )}
        {phase.kind === 'confirm' && (
          <>
            <div style={{ fontSize: 13, color: 'var(--cpd-color-text-secondary)', marginBottom: 10 }}>{words.body}</div>
            {plan.gallery ? (
              <>
                <div data-delete-tiles="" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: tiles.pages > 1 ? 8 : 14 }}>
                  {tiles.items.map((id) => (
                    <PickTile key={id} ev={plan.byId.get(id) ?? null} picked={picked.has(id)} onToggle={() => toggle(id)} />
                  ))}
                </div>
                {tiles.pages > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 14, fontSize: 12 }}>
                    <button type="button" disabled={tiles.page === 0} onClick={() => setPage(tiles.page - 1)} style={{ fontSize: 12, padding: '3px 10px' }}>
                      Previous
                    </button>
                    <span style={{ color: 'var(--cpd-color-text-secondary)' }}>{pagerWords(tiles.page, plan.ids.length, perPage)}</span>
                    <button
                      type="button"
                      disabled={tiles.page >= tiles.pages - 1}
                      onClick={() => setPage(tiles.page + 1)}
                      style={{ fontSize: 12, padding: '3px 10px' }}
                    >
                      Next
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div
                style={{
                  fontSize: 12,
                  padding: '6px 10px',
                  marginBottom: 14,
                  borderRadius: 6,
                  borderLeft: '3px solid rgba(128,128,128,0.5)',
                  background: 'var(--cpd-color-bg-subtle-secondary)',
                  color: 'var(--cpd-color-text-secondary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {eventPreview(target, 90)}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={onClose} style={{ fontSize: 13, padding: '5px 12px' }}>
                Cancel
              </button>
              <button type="button" disabled={words.disabled} onClick={start} autoFocus style={dangerButton}>
                {words.button}
              </button>
            </div>
          </>
        )}
        {phase.kind === 'running' && (
          <div role="status" aria-live="polite" style={{ fontSize: 13, color: 'var(--cpd-color-text-secondary)' }}>
            {progressWords(phase.done, phase.total)}
          </div>
        )}
        {phase.kind === 'failed' && (
          <>
            <div role="alert" style={{ fontSize: 13, color: 'var(--cpd-color-text-secondary)', marginBottom: 14 }}>
              {outcomeWords({ total: phase.total, failed: phase.failed.length })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={onClose} style={{ fontSize: 13, padding: '5px 12px' }}>
                Close
              </button>
              {/* Only what is still there; the watch, if any, is already set. */}
              <button type="button" onClick={() => void runner.current?.retry()} autoFocus style={dangerButton}>
                Try again
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

// The window's size, so a short window shows fewer rows of tiles and a short,
// wide one a wider box.
function subscribeResize(fn: () => void): () => void {
  window.addEventListener('resize', fn)
  return () => window.removeEventListener('resize', fn)
}
function useWindowHeight(): number {
  return useSyncExternalStore(
    subscribeResize,
    () => window.innerHeight,
    () => Infinity,
  )
}
function useWindowWidth(): number {
  return useSyncExternalStore(
    subscribeResize,
    () => window.innerWidth,
    () => Infinity,
  )
}

const dangerButton = {
  fontSize: 13,
  padding: '5px 12px',
  fontWeight: 600,
  color: 'var(--cpd-color-text-critical-primary, #ff6b6b)',
} as const

// One picture of the gallery. Picked (to delete) it shows whole under a red
// edge; kept it is dimmed. A jailed picture shows its cell's words and is
// never mounted.
function PickTile({ ev, picked, onToggle }: { ev: MatrixEvent | null; picked: boolean; onToggle: () => void }) {
  const c = ev?.getContent()
  const encFile = c ? encryptedFileOf(c) : null
  const thumb = encFile ? encryptedThumbnailOf(c) : null
  const mxc = encFile ? ((thumb ? thumb.file.url : encFile.url) ?? '') : c && typeof c.url === 'string' ? c.url : ''
  const phase = usePopPhase(encFile ? undefined : parseMxc(mxc)?.mediaId)
  const jailed = phase === 'jailed'
  const showImg = !!ev && !!parseMxc(mxc) && !jailed
  return (
    <button
      type="button"
      aria-pressed={picked}
      aria-label={picked ? 'Picked to delete. Tap to keep.' : 'Kept. Tap to delete.'}
      onClick={onToggle}
      style={{
        position: 'relative',
        width: 64,
        height: 64,
        padding: 0,
        borderRadius: 6,
        overflow: 'hidden',
        cursor: 'pointer',
        background: 'var(--cpd-color-bg-subtle-secondary)',
        border: picked ? '2px solid var(--cpd-color-text-critical-primary, #ff6b6b)' : '2px solid transparent',
        opacity: picked ? 1 : 0.4,
      }}
    >
      {jailed ? (
        <div className="tc-jailed-cell" style={{ fontSize: 9 }}>
          {JAILED_TEXT}
        </div>
      ) : (
        showImg && (
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <AuthedImage
              mxc={mxc}
              file={encFile ? (thumb ? thumb.file : encFile) : undefined}
              mimetype={thumb ? thumb.mimetype : (imageMeta(ev!).mimetype ?? undefined)}
              width={180}
              roomId={ev?.getRoomId()}
              alt={typeof c?.body === 'string' ? c.body : undefined}
              fill
              transparentLoading
            />
          </div>
        )
      )}
    </button>
  )
}
