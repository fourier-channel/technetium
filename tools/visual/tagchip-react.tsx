// See tagchip-react.html. Harness only -- never shipped.
import '../../src/index.css'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { MediaTags } from '../../src/ui/MediaTags'
import { seedBooruRef } from '../../src/client/useMediaTags'

const mxc = 'mxc://booru.41chan.net/harnesschip0001'
seedBooruRef(mxc, 1)
const root = createRoot(document.getElementById('root')!)
flushSync(() =>
  root.render(
    <div className="tc-tcard-cover" style={{ position: 'relative', width: 180, height: 90 }}>
      <MediaTags mxc={mxc} roomId="!harness:x" variant="chip" />
    </div>,
  ),
)
setTimeout(() => {
  const slot = document.querySelector('.mtags-chip-slot')
  const badge = document.querySelector('.mtags-chip')
  const r = slot?.getBoundingClientRect()
  document.getElementById('result')!.textContent = JSON.stringify({
    slot: !!slot,
    empty: slot?.getAttribute('data-empty') ?? null,
    area: r ? r.width * r.height : 0,
    badge: !!badge,
  })
}, 1500)
