import { useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { accountDataEcho } from '../client/accountDataEcho'
import { TICKER_ECHO } from './tickerEcho'

// Whether the user keeps the ticker open: account data, written through
// echoSync (tc.110). What it stores, how it reads, and what a failure means are
// in tickerEcho.ts, which is pure and checked; what keeping it changes is
// tickerShow.ts.

declare module 'matrix-js-sdk' {
  interface AccountDataEvents {
    'net.41chan.tc.ticker': { kept: boolean }
  }
}

const noSubscribe = () => () => {}
const notKept = () => TICKER_ECHO.empty
const noop = () => {}

export function useTickerKept(client: MatrixClient | null): [boolean, (v: boolean) => void] {
  const echo = client ? accountDataEcho(client, TICKER_ECHO) : null
  const kept = useSyncExternalStore(
    echo ? echo.subscribe : noSubscribe,
    echo ? echo.sync.snapshot : notKept,
    echo ? echo.sync.snapshot : notKept,
  )
  const setKept = echo ? (v: boolean) => echo.sync.update(() => v) : noop
  return [kept, setKept]
}
