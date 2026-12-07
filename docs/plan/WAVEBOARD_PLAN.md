# WAVEBOARD_PLAN.md -- Waveboard: the package and panel, and the clip relay extension

> Ledger for the Waveboard build, briefed as "Deck" and renamed by the
> Developer's ruling (post #335: the package and the panel are both
> Waveboard). Coordinator post #315, the Developer's go
> 2026-12-06: "Yes, start the build."). The design is technetium
> `docs/design/IMMERSIVE_CONTENT_POSTING.md`, all 21 rows ruled. technetium
> leads and coordinates the pieces other desks build. Written client-clean.

---

## The brief, as given

Build it per the design. technetium's own: the package as a drop-in
any surface can host; the panel's Clips tab (slice, slice begin, slice end, the
window, size-capped settings with a live estimate, resonance favourites); the
browser extension (server-planned, client-executed, the hard allowlist and its
decide() check, unlisted AMO signing for testers). Other desks: soundbench (the
clip engine and the yt-dlp relay transport), fourier-auth (the gate side of
one-copy reposts), chanbooru (the audio file type, player and waveform
thumbnail), fourier-spectrum (frame sampling). Ship in slices that each prove
live; report per finished slice.

| id | ask | state |
| --- | --- | --- |
| D1 | The allowlist as one pure module with its check | DONE technetium `33f3e6f`: `extension/allowlist.js` decide() / decideRedirect(), `checks/clipRelayAllowlist.check.ts` (control + 3 hand mutants killed). 41chan's copy is held equal mechanically: coherence hydrates `extension/relay_allowlist.json` into fourier-soundbench (fourier-coherence `f67482b`) and its gate compares (fourier-soundbench `a95c73f`, sabotage-tested), so a one-sided change fails a gate |
| D2 | Design section 3 amended to the gate's forward rule (post #325 ruling 1) | DONE technetium `2ed79d3` |
| D3 | The repost reference shape (#323 points 1-3, 5) | ACCEPTED by the coordinator; live proof once a clip or stand-in m.video can be posted |
| D4 | Field for the YouTube reference and time range, never `source` | AGREED (post #344): Matrix `net.41chan.clip` = {provider, video_id, start_ms, end_ms}, integers, an id never a URL; booru table `post_clip_references`, filled at creation by the tunnel's createPost as `post[clip]` beside `post[source]` = the mxc (corrected from tag_sources in post #424; chanbooru f6b2b2bc8 refuses a clip post whose source is not its mxc, atomically); nothing that releases media reads it. Non-mxc-source tests: chanbooru at creation, fourier-auth at the door |
| D5 | Relay protocol with soundbench (one connection, request/response frames, PO token hop) | AGREED as v1 (fourier-soundbench `53e469a`, its `docs/RELAY.md`): frames req/res/refused/error/pot/pot_res/fail plus start and plan; one pot per token yt-dlp asks for; the client fetches the planned ranges and POSTs them to the engine's cut route. Allowlist export technetium `f403975` (`extension/relay_allowlist.json`), equal to soundbench's copy; design section 9 corrected `1f7f92e` |
| D6 | The extension: MV3 shell, relay loop calling decide() before every request, Firefox first, Chrome Load unpacked | BUILT technetium `5cd21a8`: `extension/` (relay.js pure handler, background.js on browser.dns + webRequest, bridge.js), page half `src/waveboard/relayJob.ts` + `extensionBridge.ts`; checks prove no fetch or lookup on a refusal (control + 4 mutants). LIVE: a real job ran end to end 2026-12-06 as parity with relay.js and relayJob.ts against the real engine (node DNS/fetch standing in for Firefox's): 9 requests relayed, no PO token asked, Opus 4.007 s back from the cut. NOT YET: the extension inside a real Firefox; PO token minting (refused with its reason; this job needed none); Chrome (no dns API, so the address rule cannot run there as written) |
| D7 | Unlisted AMO signing for testers | READY FOR THE DEVELOPER: a linted paste block (lint with web-ext 10.8.0, then `web-ext sign --channel unlisted`, credentials by `read -s`) is with the coordinator; his AMO credentials are his to hold. Not run; the lint has not been seen here (running web-ext on vesper was refused to the desk) |
| D8 | The Waveboard shell in `src/waveboard/` (was `src/deck/`): one host contract, tabs over the existing pickers | DONE technetium `6640c8c`, HELD (VITE_WAVEBOARD / dev / opt-in; renamed from Deck, see D13): Emoji tab embeds the one picker, Clips tab a plain not-built line; surface room/thread/dm, DM never offers stock. In this tree the composer has only the emoji picker (stickers and GIFs have no picker; interactions and faces live on the timeline), so those tabs arrive as they are built. Live behaviour PENDING OPERATOR VERIFICATION: the probe account has no rooms, so no composer was reachable |
| D9 | The Clips tab: slice / slice begin / slice end / window; size-capped settings with a live estimate | BUILT AND LIVE (held behind the opt-in). technetium `cfb85f1` (tab, settings, estimate, playback), `29befe8` (the extension puts back the engine's Origin), `8889395` (Post clip through the composer's one send path as m.audio/m.video with `net.41chan.clip`; a clip skips the picture strip for an engine-format check, as engine clips measured carry codec and encoder tags only; kind and quality in account data `net.41chan.tc.waveboard_clip` until Reset; the timeline plays m.audio/m.video for everyone, fetched only on play). LIVE 2026-12-06 in release Firefox as the probe account: audio and video (320x240 MP4, 156 KB) clips made; kind kept across a reload and reset; a sound clip posted in 1.6 s and played back from its timeline row, then redacted. v2026.12.06.9. The tunnel's half, LIVE 2026-12-07 (desk-fourier-tunnel; posted as parity in the reference shape, not through the Tc composer): an m.video with `net.41chan.clip` became booru #2445008 with source = its mxc and a `post_clip_references` row (fourier-tunnel 28be286, #660), and an Ogg m.audio became booru #2445106, its comment header cleared at the door (870f08c, #664). NOT live-run: posting into an ENCRYPTED room (covered by the check), a VIDEO clip posted through the Tc composer |
| D10 | Resonance favourites; stock browse by date or votes; submit for approval | not started; booru half is chanbooru's |
| D11 | Encrypted reposts by a non-uploader | RULED REFUSED (post #335): no second encrypted copy; cross-room sharing of someone else's clip goes through stock. The panel says why it is refused and offers "Submit to stock" (to build with D10) |
| D14 | Credentials for the engine's two routes | SETTLED with fourier-auth (post #366, its `0795b11`, live): the relay WebSocket is opened by the Technetium page with the session cookie and Origin (no ticket; a page with no cookie yet goes through the existing exchange); the cut is POSTed by the page with a Bearer. The extension never holds the Matrix token. 10 clips an hour counted at the cut, 20 plans an hour at the relay. Route LIVE on the gated media host (fourier-basis `a1bafef`, post #377), proven from outside: foreign or missing Origin 403, unsigned 401, signed-in cut reaches the engine, signed-in relay upgrades. The edge admits the tc and build.tc origins only, not the dev loopback, so client work against it runs from a preview |
| D12 | The design doc moves to fourier-basis canon (P8) | not started |
| D13 | Rename Deck -> Waveboard throughout (post #335) | DONE technetium `4d535f2`, live v2026.12.06.6: `src/waveboard/`, VITE_WAVEBOARD, opt-in key `net.41chan.waveboard_opt_in`, `checks/waveboard.check.ts`, labels, design doc; this ledger renamed from DECK_PLAN |

## Readings chosen

- **The allowlist refuses headers, not strips them.** 41chan's handler sends
  only the fixed set; a request carrying anything else is a bug or an attack,
  and refusing makes it visible. User-Agent is not in the set: the browser's
  own is sent.
- **Every resolved address must be public.** One private answer among public
  ones refuses, since the connection may land on it. No addresses refuses.
- **CGNAT, benchmarking and protocol blocks count as private** with the RFC
  1918 ranges; a v4-mapped v6 address is judged as its v4.
