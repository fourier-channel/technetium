// Which people in an encrypted conversation have an identity this person has
// not accepted (N10, signedDevices.ts). Gathering only: every decision is in
// signedDevices.ts, which the check suite proves.
//
// Read live: an identity change arrives as CryptoEvent.UserTrustStatusChanged
// while the conversation is open, and so does the answer once it is accepted
// (from here or from another tab), which takes the warning down again.
import { useEffect, useState } from 'react'
import { RoomStateEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import { CryptoEvent } from 'matrix-js-sdk/lib/crypto-api/CryptoEvent'
import { identityProblem, type ContactProblem } from './signedDevices'
import { reportIgnored } from './report'

export function useIdentityProblems(client: MatrixClient | null, room: Room, enabled: boolean): ContactProblem[] {
  const [problems, setProblems] = useState<ContactProblem[]>([])

  useEffect(() => {
    if (!client || !enabled) return
    let cancelled = false
    let seq = 0
    const refresh = async () => {
      const mine = ++seq
      const crypto = client.getCrypto()
      const me = client.getUserId()
      // Content rooms are unencrypted by design; nothing to accept there.
      if (!crypto || !room.hasEncryptionStateEvent()) {
        if (!cancelled && mine === seq) setProblems([])
        return
      }
      const people = [...room.getMembersWithMembership('join'), ...room.getMembersWithMembership('invite')]
        .filter((m) => m.userId !== me)
      const found: ContactProblem[] = []
      for (const m of people) {
        try {
          const s = await crypto.getUserVerificationStatus(m.userId)
          const problem = identityProblem({
            known: s.known,
            needsUserApproval: s.needsUserApproval,
            verified: s.isCrossSigningVerified(),
            wasVerified: s.wasCrossSigningVerified(),
          })
          if (problem !== 'none') found.push({ userId: m.userId, name: m.name || m.userId, problem })
        } catch (err) {
          // Not knowing is reported, and shows no warning: the SDK itself
          // refuses to encrypt to a verified identity that changed, so a
          // missed read here cannot send to new keys unseen (G-tc05).
          reportIgnored('identity: read status', err)
        }
      }
      if (!cancelled && mine === seq) setProblems(found)
    }
    const kick = () => { void refresh() }
    // Off the effect body (G-tc01).
    queueMicrotask(kick)
    client.on(CryptoEvent.UserTrustStatusChanged, kick)
    client.on(RoomStateEvent.Members, kick)
    client.on(RoomStateEvent.Events, kick)
    return () => {
      cancelled = true
      client.off(CryptoEvent.UserTrustStatusChanged, kick)
      client.off(RoomStateEvent.Members, kick)
      client.off(RoomStateEvent.Events, kick)
    }
  }, [client, room, enabled])

  return enabled ? problems : []
}
