# DECK_PLAN.md -- Deck: the package, the waveboard, the clip relay extension

> Ledger for the Deck build (coordinator post #315, the Developer's go
> 2026-12-06: "Yes, start the build."). The design is technetium
> `docs/design/IMMERSIVE_CONTENT_POSTING.md`, all 21 rows ruled. technetium
> leads and coordinates the pieces other desks build. Written client-clean.

---

## The brief, as given

Build Deck per the design. technetium's own: the Deck package as a drop-in
any surface can host; the waveboard panel (slice, slice begin, slice end, the
window, size-capped settings with a live estimate, resonance favourites); the
browser extension (server-planned, client-executed, the hard allowlist and its
decide() check, unlisted AMO signing for testers). Other desks: soundbench (the
clip engine and the yt-dlp relay transport), fourier-auth (the gate side of
one-copy reposts), chanbooru (the audio file type, player and waveform
thumbnail), fourier-spectrum (frame sampling). Ship in slices that each prove
live; report per finished slice.

| id | ask | state |
| --- | --- | --- |
| D1 | The allowlist as one pure module with its check | DONE technetium (this ledger's first commit): `extension/allowlist.js` decide() / decideRedirect(), `checks/clipRelayAllowlist.check.ts` (control + 3 hand mutants killed). 41chan's copy compared once it exists |
| D2 | Design section 3 amended to the gate's forward rule (post #325 ruling 1) | DONE technetium docs commit |
| D3 | The repost reference shape (#323 points 1-3, 5) | ACCEPTED by the coordinator; live proof once a clip or stand-in m.video can be posted |
| D4 | Field for the YouTube reference and time range, never `source` | OPEN with desk-chanbooru |
| D5 | Relay protocol with soundbench (one connection, request/response frames, PO token hop) | OPEN: to agree on the board |
| D6 | The extension: MV3 shell, relay loop calling decide() before every request, Firefox first, Chrome Load unpacked | not started |
| D7 | Unlisted AMO signing for testers | not started; needs the Developer's AMO credentials (his to hold) |
| D8 | The Deck shell in `src/deck/`: one host contract, tabs over the existing pickers (emoji, stickers, interactions, faces, GIFs) | not started |
| D9 | The waveboard panel: slice / slice begin / slice end / window; size-capped settings with a live estimate | not started; the engine is soundbench's |
| D10 | Resonance favourites; stock browse by date or votes; submit for approval | not started; booru half is chanbooru's |
| D11 | Encrypted reposts by a non-uploader | HELD for the Developer's ruling (post #325 point 4) |
| D12 | The design doc moves to fourier-basis canon (P8) | not started |

## Readings chosen

- **The allowlist refuses headers, not strips them.** 41chan's handler sends
  only the fixed set; a request carrying anything else is a bug or an attack,
  and refusing makes it visible. User-Agent is not in the set: the browser's
  own is sent.
- **Every resolved address must be public.** One private answer among public
  ones refuses, since the connection may land on it. No addresses refuses.
- **CGNAT, benchmarking and protocol blocks count as private** with the RFC
  1918 ranges; a v4-mapped v6 address is judged as its v4.
