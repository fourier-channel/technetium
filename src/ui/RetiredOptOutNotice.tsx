import { useState } from 'react'
import { LayoutResetNotice } from './LayoutResetNotice'
import {
  RETIRED_OPT_OUT_NOTICE, acknowledgeRetiredOptOut, hadOptedOut, retiredOptOutStore,
} from '../client/e2eeOptIn'

// The one-time notice for a browser that had turned encryption off before the
// switch retired (e2eeOptIn.ts). Read once at mount; OK forgets the old
// opt-out, so it is never said again. The same fixed overlay as the layout
// reset's, so it pushes nothing aside (no-forced-reflow-law).
export function RetiredOptOutNotice() {
  const [show, setShow] = useState(() => hadOptedOut(retiredOptOutStore))
  if (!show) return null
  return (
    <LayoutResetNotice
      text={RETIRED_OPT_OUT_NOTICE}
      onDismiss={() => { acknowledgeRetiredOptOut(retiredOptOutStore); setShow(false) }}
    />
  )
}
