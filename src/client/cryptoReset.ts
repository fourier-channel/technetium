// ---------------------------------------------------------------------------
// E11 -- the destructive reset. The ONE file allowed to name an SDK call that
// can destroy a key (the source guard in cryptoIdentity.check.ts enforces it).
//
// It REFUSES ON ITS OWN. The gate is re-checked here, not just in the dialog,
// because a gate that lives only in the component is a gate that a future
// caller walks around without noticing. Everything in this file is irreversible
// and there is no support path that undoes it -- see G-e1 -- so the check being
// duplicated is the point rather than a smell.
//
// Order matters and is not arbitrary:
//   1. export first, always, even when the caller says they already did
//      -- the cheapest possible insurance against the next two steps;
//   2. cross-signing second, which costs trust and no messages;
//   3. the key backup last, because that is the step that is forever.
// A failure part-way leaves the user better off than the reverse order would.
// ---------------------------------------------------------------------------

import type { MatrixClient } from 'matrix-js-sdk'
import { gateBlockers, type ResetGate, type ResetPlan } from './resetPlan'
import { crossSigningResetUrl, needsApproval } from './uiaReset'
import { MIN_PASSPHRASE, openKeyFile, sealKeyFile } from './keyExportFile'

export type ResetOutcome =
  | { ok: true; exportedBytes: number }
  | { ok: false; reason: 'refused-by-gate'; blockers: string[] }
  | { ok: false; reason: 'no-crypto' }
  | { ok: false; reason: 'failed'; step: 'cross-signing' | 'key-backup'; detail: string }
  // The user did not approve the reset in their account settings. Not a
  // failure -- a step they declined or did not finish.
  | { ok: false; reason: 'not-approved' }

// Room keys as JSON, IN MEMORY: performReset's own insurance step and the
// input to exportRoomKeyFile below. Never hand this to a download -- the file
// the user keeps is the sealed one. Kept separate from the reset so the export
// can be taken -- and re-taken -- without committing to anything.
export async function exportRoomKeys(client: MatrixClient): Promise<string | null> {
  const crypto = client.getCrypto()
  if (!crypto) return null
  try {
    return await crypto.exportRoomKeysAsJson()
  } catch (err) {
    console.error('[reset] key export failed', err)
    return null
  }
}

// The export as the FILE the user saves: sealed under their passphrase
// (keyExportFile.ts says why and how). This is the only form that may leave
// the browser; the clear JSON above stays in memory.
export async function exportRoomKeyFile(client: MatrixClient, passphrase: string): Promise<string | null> {
  if (passphrase.length < MIN_PASSPHRASE) return null
  const json = await exportRoomKeys(client)
  if (json === null) return null
  try {
    return await sealKeyFile(json, passphrase)
  } catch (err) {
    console.error('[reset] sealing the key export failed', err)
    return null
  }
}

export type ImportOutcome =
  | { ok: true }
  | { ok: false; reason: 'needs-passphrase' | 'wrong-passphrase' | 'not-a-key-file' | 'no-crypto' | 'failed' }

// Restore an export taken before a reset. The other half of D-e2: an export
// nobody can import is a placebo. Takes either form: a sealed file with its
// passphrase, or a clear JSON export an earlier version saved.
export async function importRoomKeys(client: MatrixClient, text: string, passphrase?: string): Promise<ImportOutcome> {
  const crypto = client.getCrypto()
  if (!crypto) return { ok: false, reason: 'no-crypto' }
  const read = await openKeyFile(text, passphrase)
  if (!read.ok) return read
  try {
    await crypto.importRoomKeysAsJson(read.json)
    return { ok: true }
  } catch (err) {
    console.error('[reset] key import failed', err)
    return { ok: false, reason: 'failed' }
  }
}

// How the caller asks the user to approve the reset in MAS. Given the URL, it
// must return true only once the user says they have approved it. Returning
// false is a decline and stops everything, having destroyed nothing.
export type ApproveFn = (url: string) => Promise<boolean>

export async function performReset(
  client: MatrixClient,
  gate: ResetGate,
  plan: ResetPlan,
  userId: string,
  approve: ApproveFn,
): Promise<ResetOutcome> {
  const blockers = gateBlockers(gate, userId, plan)
  if (blockers.length > 0) return { ok: false, reason: 'refused-by-gate', blockers }
  const crypto = client.getCrypto()
  if (!crypto) return { ok: false, reason: 'no-crypto' }

  // Step 1. Always, regardless of what the caller believes they saved.
  const exported = (await exportRoomKeys(client)) ?? ''

  // Step 2. Replace the cross-signing identity. This is the call the source
  // guard exists for. It costs device trust and no messages (G-e2).
  //
  // The upload that replaces an identity needs the user's approval in MAS
  // (MSC3861: the homeserver has no password to re-ask for). The SDK hands us
  // the request to drive: first attempt unauthenticated, and if the server
  // answers with an OAuth stage, send the user there and retry once they say
  // they are done.
  let declined = false
  try {
    await crypto.bootstrapCrossSigning({
      setupNewCrossSigning: true,
      authUploadDeviceSigningKeys: async (makeRequest) => {
        try {
          return await makeRequest(null)
        } catch (err) {
          if (!needsApproval(err)) throw err
          const url = crossSigningResetUrl((err as { data?: unknown }).data)
          if (!url) throw err
          if (!(await approve(url))) { declined = true; throw err }
          // Retry with the session the server offered. Nothing is destroyed
          // until this succeeds.
          return await makeRequest({ type: 'org.matrix.cross_signing_reset' } as never)
        }
      },
    })
  } catch (err) {
    if (declined) return { ok: false, reason: 'not-approved' }
    return { ok: false, reason: 'failed', step: 'cross-signing', detail: String(err) }
  }

  // Step 3. Last, because it is the irreversible one. resetKeyBackup REPLACES
  // the version, and replacing deletes the keys in the old one -- Synapse's
  // docstring claims otherwise and is wrong (G-e1).
  if (plan.destroysKeyBackup) {
    try {
      await crypto.resetKeyBackup()
    } catch (err) {
      // The identity is already replaced. Say which step failed rather than
      // reporting a clean failure over a half-done reset.
      return { ok: false, reason: 'failed', step: 'key-backup', detail: String(err) }
    }
  }
  return { ok: true, exportedBytes: exported.length }
}
