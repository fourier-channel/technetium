import { useEffect, useRef, useState } from 'react'
import { EmojiPicker } from '../ui/EmojiPicker'
import { FLOATING_STYLE } from '../ui/pickerBox'
import { WAVEBOARD_TAB_LABEL, waveboardTabs, type WaveboardSurface, type WaveboardTab } from './waveboard'

// Waveboard's panel: one floating box with a tab strip, hosting the pickers that
// already exist (design section 2). It reimplements none of them (D-tc01):
// the Emoji tab IS ui/EmojiPicker.tsx, embedded. The host gives the surface,
// the pick callback and a close callback; Waveboard never moves other elements
// (no-forced-reflow law): it floats over the composer like the picker did.
//
// The Clips tab says plainly that it is not built yet (ledger D9): an
// opted-in tester sees where it will be, never an empty box.
export function WaveboardPanel({
  surface,
  onEmoji,
  onClose,
}: {
  surface: WaveboardSurface
  onEmoji: (emoji: string) => void
  onClose: () => void
}) {
  const tabs = waveboardTabs()
  const [tab, setTab] = useState<WaveboardTab>(tabs[0])
  const ref = useRef<HTMLDivElement>(null)

  // The outside click and Escape are the panel's, not the embedded picker's:
  // a click on a tab is inside the panel and must not close it.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div
      ref={ref}
      className="tc-emoji-picker tc-waveboard"
      data-waveboard-surface={surface}
      onClick={(e) => e.stopPropagation()}
      style={FLOATING_STYLE}
    >
      <div role="tablist" aria-label="Waveboard" style={{ display: 'flex', gap: 2, padding: '6px 6px 0' }}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === tab}
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              padding: '5px 8px',
              border: 'none',
              borderRadius: '8px 8px 0 0',
              cursor: 'pointer',
              font: 'inherit',
              fontSize: 13,
              color: 'inherit',
              background: t === tab ? 'rgba(128,128,128,0.22)' : 'transparent',
            }}
          >
            {WAVEBOARD_TAB_LABEL[t]}
          </button>
        ))}
      </div>
      {tab === 'emoji' && <EmojiPicker embedded onPick={onEmoji} onClose={onClose} />}
      {tab === 'clips' && (
        <div role="tabpanel" style={{ padding: 16, fontSize: 13, lineHeight: 1.45 }}>
          Clips are not built yet. This tab will clip sound and video from a YouTube link or a file you drop here,
          and post the clip into this chat.
        </div>
      )}
    </div>
  )
}
