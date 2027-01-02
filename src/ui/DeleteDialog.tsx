import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { MatrixClient, MatrixEvent } from 'matrix-js-sdk'
import { eventPreview } from '../client/eventPreview'
import { encryptedFileOf, encryptedThumbnailOf } from '../client/encryptedFile'
import { parseMxc } from '../client/media'
import { JAILED_TEXT, usePopPhase } from '../client/withheldMedia'
import { confirmWords, galleryIdOf, gallerySet, outcomeWords, progressWords, type GalleryMember } from '../client/galleryDelete'
import { deleteEvents, isGallerySending, watchGallery } from '../client/galleryDeleteRun'
import { AuthedImage } from './AuthedImage'
import { imageMeta } from './mediaSequence'

// ---------------------------------------------------------------------------
// The one Delete dialog, for the sender's own Delete and a moderator's alike.
//
// A plain message: confirm, remove. A gallery: every picture of it is shown
// and picked; a tap keeps one. The set is the target's gallery id FROM THE
// SAME SENDER (client/galleryDelete.ts), read from every timeline this
// browser holds the gallery in. Deleting the whole of it also stops the rest
// of a send still running here and removes pictures of it that land later.
//
// Deliberately a modal rather than an inline "click again to confirm": the
// action bar sits under the pointer, and a second click landing on a button
// that changed meaning is how people delete the wrong message.
// ---------------------------------------------------------------------------

interface Plan {
  roomId: string
  sender: string
  galleryId: string | null
  ids: string[]
  byId: Map<string, MatrixEvent>
  gallery: boolean
  stillSending: boolean
}

function planFor(client: MatrixClient, target: MatrixEvent, cells: readonly (MatrixEvent | null)[] | undefined): Plan {
  const roomId = target.getRoomId() ?? ''
  const sender = target.getSender() ?? ''
  const galleryId = galleryIdOf(target.getContent())
  const byId = new Map<string, MatrixEvent>()
  const members: GalleryMember[] = []
  const take = (e: MatrixEvent | null | undefined) => {
    const id = e?.getId()
    if (!e || !id || byId.has(id)) return
    byId.set(id, e)
    members.push({ eventId: id, sender: e.getSender() ?? '', galleryId: galleryIdOf(e.getContent()), redacted: e.isRedacted() })
  }
  take(target)
  if (galleryId !== null) {
    // What is on screen first, then every timeline this browser holds it in:
    // the thread's, the room's live one, and the one the target sits in.
    for (const e of cells ?? []) take(e)
    for (const e of target.getThread()?.liveTimeline.getEvents() ?? []) take(e)
    const room = client.getRoom(roomId)
    for (const e of room?.getLiveTimeline().getEvents() ?? []) take(e)
    const id = target.getId()
    if (room && id) for (const e of room.getTimelineForEvent(id)?.getEvents() ?? []) take(e)
  }
  const ids = gallerySet({ eventId: target.getId() ?? '', sender, galleryId }, members)
  const stillSending = galleryId !== null && isGallerySending(client, roomId, sender, galleryId)
  return { roomId, sender, galleryId, ids, byId, gallery: galleryId !== null && (ids.length > 1 || stillSending), stillSending }
}

type Phase =
  | { kind: 'confirm' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'failed'; total: number; failed: string[] }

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
  const [plan] = useState(() => planFor(client, target, cells))
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(plan.ids))
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' })
  const running = phase.kind === 'running'

  const chosen = plan.ids.filter((id) => picked.has(id))
  const words = confirmWords({ selected: chosen.length, total: plan.ids.length, gallery: plan.gallery, stillSending: plan.stillSending })

  const run = async (ids: string[], whole: boolean) => {
    if (ids.length === 0) return
    if (whole && plan.galleryId !== null) watchGallery(client, plan.roomId, plan.sender, plan.galleryId, ids)
    setPhase({ kind: 'running', done: 0, total: ids.length })
    const failed = await deleteEvents(client, plan.roomId, ids, (done) => setPhase({ kind: 'running', done, total: ids.length }))
    if (failed.length === 0) onClose()
    else setPhase({ kind: 'failed', total: ids.length, failed })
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

  const title = phase.kind === 'confirm' ? words.title : plan.gallery ? 'Deleting pictures' : 'Deleting message'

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
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 380,
          maxWidth: 'calc(100vw - 32px)',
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
        {phase.kind === 'confirm' && (
          <>
            <div style={{ fontSize: 13, color: 'var(--cpd-color-text-secondary)', marginBottom: 10 }}>{words.body}</div>
            {plan.gallery ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                {plan.ids.map((id) => (
                  <PickTile key={id} ev={plan.byId.get(id) ?? null} picked={picked.has(id)} onToggle={() => toggle(id)} />
                ))}
              </div>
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
              <button
                type="button"
                disabled={words.disabled}
                onClick={() => void run(chosen, chosen.length === plan.ids.length)}
                autoFocus
                style={dangerButton}
              >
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
              <button type="button" onClick={() => void run(phase.failed, false)} autoFocus style={dangerButton}>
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
        width: 72,
        height: 72,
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
