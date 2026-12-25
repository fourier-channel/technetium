// The Tags popup harness component (board post 3708); mounted by
// tagsHarnessMain.tsx, which says what it is for.
import { useEffect, useState } from 'react'
import type { MediaTag, TagCategory } from '../client/mediaTags'
import { TagBubble, TagChip, type TagMeta } from '../ui/MediaTags'

const q = new URLSearchParams(location.search)
const view = q.get('view') === 'chip' ? 'chip' : 'bubble'
const at = q.get('at') === 'top' ? 'top' : 'bottom'

const t = (name: string, category: TagCategory = 'general'): MediaTag => ({ name, category })
const n2 = (i: number) => String(i).padStart(2, '0')
// What Matrix carries: a flat list, every tag general.
const MATRIX: MediaTag[] = Array.from({ length: 24 }, (_, i) => t(`made_up_tag_${n2(i + 1)}`))
// What the booru answers: six recategorised, one gone, two new.
const LIVE: MediaTag[] = [
  t('made_up_tag_01', 'artist'), t('made_up_tag_02', 'artist'),
  t('made_up_tag_03', 'character'), t('made_up_tag_04', 'character'), t('made_up_tag_05', 'character'),
  t('made_up_tag_06', 'copyright'),
  ...MATRIX.slice(6, 23),
  t('made_up_tag_25'), t('made_up_tag_26'),
]
const MATRIX_META: TagMeta = { postId: 4242 }
const LIVE_META: TagMeta = { postId: 4242, rating: 's', updatedBy: '@someone:example.invalid', live: true }

export function TagsHarness() {
  const [live, setLive] = useState(false)
  const [hidden, setHidden] = useState(false)
  // The first press on the opener starts the made-up read.
  useEffect(() => {
    let timer = 0
    const onPress = (e: MouseEvent) => {
      if (timer || !(e.target instanceof Element) || !e.target.closest('.mtags-expose, .mtags-chip')) return
      timer = window.setTimeout(() => setLive(true), 1200)
    }
    document.addEventListener('click', onPress, true)
    return () => { document.removeEventListener('click', onPress, true); clearTimeout(timer) }
  }, [])
  const tags = live ? LIVE : MATRIX
  const meta = live ? LIVE_META : MATRIX_META
  const picture = { width: 320, height: 200, borderRadius: 8, background: 'var(--cpd-color-bg-subtle-secondary, #333)' }
  return (
    <div data-harness="ready" style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', justifyContent: at === 'top' ? 'flex-start' : 'flex-end', padding: '16px', paddingTop: at === 'top' ? '30vh' : 16 }}>
      {view === 'bubble' ? (
        <div style={{ width: 'min(320px, 100%)', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <div style={picture} />
          <TagBubble tags={tags} mediaId="harness-made-up-1" meta={meta} hidden={hidden} onHide={() => setHidden(true)} onShow={() => setHidden(false)} />
        </div>
      ) : (
        <div style={{ position: 'relative', width: 120, height: 52 }}>
          <div style={{ ...picture, width: 120, height: 52 }} />
          <div style={{ position: 'absolute', right: 4, bottom: 4 }}>
            <TagChip tags={tags} mediaId="harness-made-up-1" meta={meta} />
          </div>
        </div>
      )}
    </div>
  )
}
