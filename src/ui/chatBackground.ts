import { useCallback, useEffect, useState } from 'react'
import { reportIgnored } from '../client/report'
import type { EncryptedFileInfo } from '../client/encryptedFile'
import { readAccountSetting, writeAccountSetting } from '../client/accountSettings'
// ---------------------------------------------------------------------------
// Per-room chat-window background (local, per-user; v1 localStorage). Each user
// can give a room's chat log a wallpaper -- an uploaded image (mxc, robust via
// the homeserver auth-media path + auto-refresh) or a pasted URL -- with a
// readability dim so message text stays legible. Local, like domain avatar/
// backdrop overrides: it restyles THIS user's view only, never room state.
//
// A portable / shared variant (room account data, or shared room state like the
// domain background) is a deliberate v2; the localStorage key is namespaced to
// make that a move, not a rename.
//
// Held per account (accountSettings.ts): a sign-out keeps them for the same
// account's next sign-in, another account in this browser never reads them,
// and Purge removes them. With no account there is nothing to read or write.
// ---------------------------------------------------------------------------

export const CHAT_BACKGROUND_KEY = 'net.41chan.chat_background'

export interface ChatBg {
  // Exactly one of mxc / url is set. mxc is preferred (auto-refresh + auth path).
  mxc?: string
  // When the room is encrypted, the key for the ciphertext at `mxc` and the
  // picture's type (backgroundPost.ts). Kept only in this browser, like the
  // setting itself; never in account data or room state, where the server
  // would hold the key beside the bytes.
  file?: EncryptedFileInfo
  mimetype?: string
  url?: string
  // Darkening scrim over the image, 0..0.9, so text stays readable. Default 0.45.
  dim: number
}

type Store = Record<string, ChatBg>

function load(userId: string | null): Store {
  if (userId === null) return {}
  try {
    const raw = readAccountSetting(localStorage, CHAT_BACKGROUND_KEY, userId)
    if (!raw) return {}
    const p: unknown = JSON.parse(raw)
    return p && typeof p === 'object' ? (p as Store) : {}
  } catch (err) {
    reportIgnored('chat background: read', err)
    return {}
  }
}

function persist(userId: string | null, s: Store): void {
  if (userId === null) return
  try {
    writeAccountSetting(localStorage, CHAT_BACKGROUND_KEY, userId, JSON.stringify(s))
  } catch (err) {
    reportIgnored('chat background: save', err)
  }
}

export interface ChatBackgroundApi {
  get: (roomId: string) => ChatBg | undefined
  set: (roomId: string, bg: ChatBg) => void
  clear: (roomId: string) => void
}

export function useChatBackground(userId: string | null): ChatBackgroundApi {
  // The account is fixed for this mount: the timeline lives inside the signed-in
  // shell, which unmounts on sign-out.
  const [owner] = useState(userId)
  const [store, setStore] = useState<Store>(() => load(owner))
  useEffect(() => persist(owner, store), [owner, store])

  const set = useCallback(
    (roomId: string, bg: ChatBg) => setStore((s) => ({ ...s, [roomId]: bg })),
    [],
  )
  const clear = useCallback(
    (roomId: string) =>
      setStore((s) => {
        const next = { ...s }
        delete next[roomId]
        return next
      }),
    [],
  )

  return {
    get: (roomId) => store[roomId],
    set,
    clear,
  }
}
