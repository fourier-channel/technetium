import { useLayoutEffect, useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { accountDataEcho } from '../client/accountDataEcho'
import { TAG_BORDER_ATTR, TAG_PILL_ECHO } from './tagPillEcho'

// The tag border setting (tagPillEcho.ts), live from account data, and the one
// place it reaches the page: `data-tc-tag-border="on"` on the document root,
// which mediatags.css reads. One attribute rather than a prop through every
// tag list, so every pill on every surface changes together.

declare module 'matrix-js-sdk' {
  interface AccountDataEvents {
    'net.41chan.tc.tag_pills': { border: boolean }
  }
}

const noSubscribe = () => () => {}
const off = () => TAG_PILL_ECHO.empty
const noop = () => {}

export function useTagPillBorder(client: MatrixClient | null): [boolean, (v: boolean) => void] {
  const echo = client ? accountDataEcho(client, TAG_PILL_ECHO) : null
  const border = useSyncExternalStore(
    echo ? echo.subscribe : noSubscribe,
    echo ? echo.sync.snapshot : off,
    echo ? echo.sync.snapshot : off,
  )
  return [border, echo ? (v: boolean) => echo.sync.update(() => v) : noop]
}

export function TagPillBorderVar({ client }: { client: MatrixClient }) {
  const [border] = useTagPillBorder(client)
  useLayoutEffect(() => {
    const data = document.documentElement.dataset
    if (border) data[TAG_BORDER_ATTR] = 'on'
    else delete data[TAG_BORDER_ATTR]
    return () => { delete data[TAG_BORDER_ATTR] }
  }, [border])
  return null
}
