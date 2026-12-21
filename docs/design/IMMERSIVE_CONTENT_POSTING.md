# Waveboard -- design

> The package AND its panel are **Waveboard** (the Developer, 2026-12-06,
> post 335: "waveboard is the package name and the panel as well"; it
> replaces the brief "Deck" of post 313). It was introduced as "Immersive
> Content Posting" (ICP), the grouping it still names. The file keeps its
> first name so links to it hold.

> Status: every point ruled (section 12); building since 2026-12-06 (the
> Developer's go, post #315), tracked in `docs/plan/WAVEBOARD_PLAN.md`.
> Commissioned by the coordinator, forum post #273. Canon's design docs live in fourier-basis `docs/design/`; this file
> was asked for in technetium and moves to canon (and is hydrated back) once
> ruled.

## 1. What it is

Waveboard is the Technetium package for everything a person posts that is not typed
text: custom emoji made on the fly, stickers, interactions, drawn faces, GIFs,
and a new **clip tab**, Clips. Today these
are separate rows and separate pickers. Waveboard groups them behind one panel with
one host contract, so any surface can carry it.

The clip panel, in the Developer's words: slide the panel open in a chat, type
a YouTube video and the time to clip, the clip is processed, uploaded and
played for the chat. Sound, video or both. A file (mp4, mp3, wav and the like)
can be dropped on the panel instead. A clip can be kept as a personal favourite
and submitted for community approval. Approved clips form a **stock library**
anyone can browse by date or by votes; past a vote threshold a submission is
approved automatically, and anyone can ask for approval directly.

## 2. A drop-in, not a view

Waveboard is one module set (`src/waveboard/`) with one host contract. A surface
hosts it by rendering the panel and handing it four things:

| the host gives | what Waveboard does with it |
|---|---|
| the room (or DM) it posts into | posts there, through the room's own send path |
| where the panel opens from | a layout panel (`ui/space.ts`, `useReveal.ts`) on the room view, an `AnchoredPopup` on the composer, the dock's own slot for a DM |
| what the surface allows | e.g. a DM forbids stock submission (DM media is out of the catalogue by ruling) |
| a close callback | the host owns its layout; Waveboard never moves other elements (no-forced-reflow law) |

The surfaces it lands on first: the room composer, the DM dock, the thread
panel. The existing pieces move under it unchanged and keep their own
modules: `client/emojiPacks.ts` (emoji and sticker packs),
`client/interactionCatalog.ts` + `useChatInteractions.ts` (interactions),
`client/faces.ts` (faces, with a drawn face as an mxc where one exists). Waveboard is the tabbed shell and the clip
pipeline; it reimplements none of them (D-tc01).

## 3. One copy: how a post points at the one object

Today's rule (`docs/SITE_DESIGN.md`): an image is one stripped object in R2,
keyed by md5; the MXC URI is the link between Matrix and the booru; the
original the homeserver received is discarded. Waveboard follows it exactly.

**Making a clip rides the upload path that exists.** The engine cuts and
encodes the clip and hands the bytes to the person's client, which sends it
as an ordinary attachment (`m.video` or `m.audio`). From there it is any other
upload: the tunnel strips it by its allowlist (`identityStrip` on the client
first, canon `canon-image-metadata.js`), keys it by md5, puts it in R2,
tags it, makes the booru post and discards the homeserver's copy. No new
ingest route (memory reuse-existing-routes). A dropped mp4/mp3/wav takes the
same path without the engine.

**Posting it again never re-uploads.** A favourite or a stock item is posted
as a new `m.video`/`m.audio` event whose `url` is the SAME MXC URI. Matrix
allows an event to reference existing media; no new mxc, no new R2 object.
The md5 key means even a re-upload by someone else collapses to the one
object (a second sighting, not a second file).

**Who may play it** (amended 2026-12-06 on the gate's reading, post #323,
and the coordinator's ruling, post #325). The media gate (fourier-auth)
already carries what a repost needs; no gate change:
- a reference counts only when its SENDER is the uploader, or has been
  joined to a room the uploader posted it in (the forward rule, F-G3). "Any
  room holding a live event that references its mxc", read literally,
  reopens a closed leak: anyone could paste a learned mxc into a room of
  their own;
- a stock item (an approved booru post) opens through the booru's door for
  readers outside the rooms (chanbooru: an approved stock post counts as
  open outside rooms, up to the reader's rank);
- the case left refused fails CLOSED: a non-stock clip found on a public
  gallery, favourited, and reposted into an unrelated room stops playing
  when the gallery grant ends. To make it last, the reposter submits it to
  stock.
A clip post's booru `source` stays its mxc; anything else would make the
booru door release the file outside the rooms. The YouTube reference and
time range go in a field of their own, never in `source`. An encrypted
repost by someone other than the uploader is HELD for the Developer's
ruling; nothing is built for it until then.
Jail and flag tags refuse at every door, as now. A deleted message stops
vouching, as now.

## 4. Reuse first: the booru already carries a stock library

chanbooru (Danbooru fork, d1671adf6) already has every piece the library
needs. What fits and what does not:

| need | booru today | fits? |
|---|---|---|
| a stock item | a post, with its one R2 object | yes |
| browse by date / by votes | `order:id` / `order:score` searches | yes |
| a vote | `post_votes`: +1/-1, one per user per post | yes, with the counting rule in section 5 |
| a personal favourite | `favorites` (and `favorite_groups` for sets) | yes |
| approval | `post_approvals` (approver role) + the pending queue | yes, plus an automatic approver |
| ask for approval directly | `post_appeals` / the pending queue | yes |
| takedown | `post_flags`, jail tags, deletion | yes |
| tags, tagger, jail | the tunnel's tagger + jail rules on every post | yes for video; see audio |
| video | `mp4`, `webm` | yes |
| audio (mp3, wav, ogg) | NOT accepted: `FILE_TYPES` is images, mp4, webm, zip | **no** -- open point e |
| "a stock item" vs any post | nothing marks it | **no** -- needs one tag (proposed `stock`) or a pool |

So the proposal adds no store: a stock item is a booru post carrying the
`stock` tag (or in a `stock` pool -- desk-chanbooru's call which), and the
library is a booru search the panel reads. Favourites are booru favourites,
so they are the same everywhere the person signs in. Audio needs either a
booru file type for audio (a chanbooru change: player, thumbnail as a drawn
waveform, tagger input) or audio carried as a webm/mp4 with a still frame.
The first is honest; the second is a workaround. Open point e.

## 5. Moderation

**How votes are counted.** A raw +1 count invites sockpuppets and
brigading. Proposed:
- only **eligible** accounts count: Voice+ in at least one content room
  (the same live power test the BUR flow uses, BUR_PLAN), an account older
  than the submission, and not jailed;
- the threshold counts **distinct eligible voters**, net of -1s;
- votes cast within a short burst from accounts that joined in the same
  window are held for a moderator rather than counted (a brigade signature,
  computed from data the booru already has: account and vote times);
- auto-approval is the booru's own approval, written by a named system
  approver, so it is visible and reversible like any approval.
Who may vote and the number are open point c.

**Approved items pass the same rules as every post.** Approval changes only
whether an item is listed in the library. Tags come from the tagger like any
upload; a jail tag refuses it at every door whatever its votes. Video is
tagged on sampled frames; **whether today's tagger samples video frames is
desk-chanbooru's / fourier-spectrum's to confirm** -- if it tags only the
first frame, a clip can hide content after it, and video stays out of
auto-approval until frames are sampled. Audio has no tagger at all; until one
exists, a moderator screens voted-up audio for rule violations only, and it
passes on its votes (screening, not curation: section 11a).

**Takedown, as a mechanism.** A rights holder's or a member's report is a
`post_flag` with a reason. A moderator's decision jails or deletes the post;
the gate refuses it within its cache window (about three minutes); every
event referencing the mxc goes dead at once, because there is only the one
object. Where a clip came from (the YouTube video id and time range) is
its clip reference -- `net.41chan.clip` on the Matrix event, the booru's
`post_clip_references` row -- never the post's `source`, which stays the
mxc (post #325); a takedown finds every clip of one work by reading those
rows (chanbooru f6b2b2bc8, post #424; a metatag is possible later). Whether a given clip is allowed is the Developer's call, not the
mechanism's.

## 6. Privacy

Favourites and votes are the person's data (INDEX-privacy).
- **Erase:** an erase removes the person's votes and favourites, never the
  content (memory delete-my-data-is-not-delete-my-content). A stock item the
  person submitted stays; the erase removes their name from it where the
  booru shows uploader. Desk-chanbooru confirms the erase covers
  `post_votes`, `favorites` and `favorite_groups`.
- **Backup scrub:** each of those tables, and any new column, gets a scrub
  entry before the dump (memory backups-30-days-scrubbed-first).
- **IPs:** 7 days at most in every store, logs included. The clip engine
  logs no IP or user agent at all; it receives a request from the gate's
  session, not from the browser's address.
- **What leaves:** the engine fetches YouTube from OUR server, so the
  viewer's address never reaches YouTube. The chosen video is public
  anyway. No egress notice is needed for the clip panel.
- **No media at rest on disk:** the engine works in memory / tmpfs and hands
  the bytes back; nothing it makes rests on a serving disk (memory
  no-media-at-rest-on-disk).

## 7. Cost

R2 egress and ingress are free. Storage is $0.015/GB-month; Class A
operations (writes) $4.50/million; Class B (reads) $0.36/million; the free
tier covers 10 GB, 1M Class A and 10M Class B per month. Cloudflare's cache
sits in front, so most plays are not R2 reads.

| scenario | clips / month | average size | storage after 12 months | storage cost then | ops cost |
|---|---|---|---|---|---|
| launch | 1,000 | 2 MB (10 s video) | 24 GB | ~$0.21/month (above the free 10 GB) | inside the free tier |
| busy | 10,000 | 3 MB | 360 GB | ~$5.25/month | ~$0.05/month |
| heavy | 50,000 | 5 MB | 3 TB | ~$45/month | ~$0.30/month |

Audio-only clips are about 20x smaller (10 s of Opus is ~100 KB). The real
cost is not R2: it is the engine's CPU (an ffmpeg encode per clip) and the
download from YouTube, on hetzner, whose traffic allowance is not the limit.
The clip limits (open point d) are the cost control.

## 8. The GIF provider

The KLIPY row (EGRESS_CONSENT_PLAN, `gif.klipy`, C7) was never built: no
adapter is in the tree. A stock library replaces it outright: GIFs become
stock items (gif, mp4 or webm booru posts) served from our own R2 through
our own gate. Proposed: **retire the KLIPY row and C7**, keep the egress
consent work for the other surfaces (link previews, C6). No third party
sees what anyone searches for.

## 9. The engine

The engine is today's soundbench (desk-soundbench), moving to 41chan. Its
move plan, by desk-soundbench, is `ICP-clip-engine-plan.md` (handed over
2026-12-06 on vesper, `~/soundbench-handoff/`). What this design takes from it:

- **YouTube refuses 41chan (probe, 2026-12-06, on the Developer's yes).**
  yt-dlp 2026.12.06 with yt-dlp-ejs 0.9.0, run as nobody from /dev/shm,
  metadata only, on one public video, exited 1: "Sign in to confirm you're
  not a bot." No stream URL came back and no media byte was fetched;
  nothing was left installed. So fetching YouTube from 41chan's own address
  is OUT as designed. Dropped files (mp4/mp3/wav) are unaffected. How a
  YouTube clip is fetched is open point k, and each option changes who can
  read what:
  - (a) a dedicated Google account's cookie on the box: that account risks
    a ban, and a credential sits on 41chan (held through fourier-secrets);
  - (b) a PO-token provider: the same datacenter address, not proven to
    pass;
  - (c) fetch from a residential address (devwin, on the offsite hydra
    worker's pattern) with 41chan doing the cut: depends on devwin being up,
    and YouTube sees the Developer's home address;
  - (d) untested and cheap: the same probe over 41chan's IPv6 address, or
    with another player client. One more probe, on his yes.
  - (e) the person's own client fetches from YouTube, from their own
    address (the Developer's question, post 288). 41chan never contacts
    YouTube. What decides it:
    - **Not from a browser tab** (Technetium, on Firefox). Measured
      2026-12-06 from vesper with `Origin: https://tc.41chan.net`: the
      player API's CORS preflight (`youtubei/v1/player`) answered 403, and
      the watch page answered 200. Neither sent an
      `Access-Control-Allow-Origin` header, so a page on our origin cannot
      read either. The stream URLs (googlevideo) also need YouTube's player
      JavaScript deciphered and a PO token. That is yt-dlp's work, as its
      own documentation describes, and it does not run in a page.
      googlevideo was not probed: no stream URL can be had without that
      work.
    - **Where it can work:** a client not bound by CORS. That means a
      browser extension with host permission for youtube.com and
      googlevideo.com (an extension's own requests are exempt from CORS
      once host permission is granted), or the desktop shell. It fetches
      only the clip's byte range (audio only, or a low video format), then
      uploads it through the normal file-drop path.
    - **Who can read what:** YouTube sees the person's own address, and
      their Google account if they are signed in. We hold no credential.
      Under no-telemetry and the egress-consent rule (the GIF provider's
      precedent), the person gets a clear notice before their client
      contacts YouTube: a new entry in the egress register
      (`client/egressConsent.ts`), and the C3 prompt before the first
      fetch.
    - **Cost:** an extension or shell build for each surface that wants
      it, and upkeep whenever YouTube changes, the same churn yt-dlp lives
      with. Surfaces without one keep file drop only.
    - **Refined: a split (the Developer, post 290).** Technetium tells
      41chan what it wants; 41chan does the computing (signature and
      n-parameter decipher with yt-dlp / yt-dlp-ejs, URL building) and
      returns instructions; the client fetches from its own address.
      Checked against yt-dlp 2026.12.06's source and its PO Token Guide
      (read 2026-12-06), not memory:
      - **The client still needs an extension or the shell.** The player
        response that holds the stream data must come from the client:
        41chan's own request for it is the one YouTube refused (P0), and a
        tab cannot read it (the CORS measurement above).
      - **Stream URLs follow the address that asked.** NOT confirmed from
        yt-dlp: its source never reads an `ip=` parameter in googlevideo
        URLs, and the guide does not state it. What yt-dlp does show is
        the address mattering. The innertube context carries the
        requester's address as YouTube saw it (`client.remoteHost`), and
        yt-dlp keys every cached web PO token by that address, the source
        address and the proxy (`pot/_builtin/webpo_cachespec.py`). So a
        URL or token made from 41chan's request is not expected to serve
        the person. The split keeps the player request on the client
        anyway, so the design does not depend on this point.
      - **What the split buys:** a thin client that fetches only the
        player response and the final byte range. The part that breaks
        whenever YouTube changes (decipher, n-parameter) lives on 41chan
        and updates with a server deploy, never an extension release.
      - **PO tokens.** The guide: most web GVS and Player tokens are bound
        to the video id, others to the session (visitor id, or the
        account's session id when signed in), and a missing one means 403
        or a blocked address or account. Because yt-dlp scopes a token to
        the address that minted it, the token is minted on the client
        (the extension or shell runs YouTube's attestation), not on 41chan.
        A client type the guide lists as needing no GVS token is the
        alternative, at its own cost (the tv client's formats come
        DRM-protected unless signed-in cookies are passed).
      - **What crosses to 41chan.** The player JS is a static script and
        carries nothing about the person (41chan may well fetch it itself;
        untested). The player response does carry the person: its context
        holds their address as YouTube saw it (`remoteHost`), their
        visitor data, and their user agent. When they are signed in, the
        response is made for their account (cookies travel as request
        headers, not in the body). So the client sends 41chan only the
        stream fields the decipher needs, with the context stripped. Any
        of it that does cross is the person's data under INDEX-privacy:
        plaintext only in memory, for as long as the request takes, never
        logged, and the 7-day IP rule at most.
    - **The shape of (e): server-planned, client-executed (the Developer,
      post 292).** In his words, the server's question is "how would you
      request this data, if you were me", even across several hops. The
      client fetches its proof-of-play (PO) token and sends it back, so the
      server can compute the exact request the client should send. Checked
      against yt-dlp 2026.12.06's source:
      - **yt-dlp runs on 41chan unmodified, except its transport.** Its
        networking layer takes pluggable request handlers
        (`yt_dlp/networking/common.py`). A subclass of `RequestHandler`
        (the class name must end in `RH`) implements `_send(request)` and
        returns a `Response`. It is registered with `register_rh` and
        preferred with `register_preference`. `_SUPPORTED_URL_SCHEMES`
        limits it to `https`. Our handler sends each request over one
        connection to the person's client, which performs it from its own
        address and returns status, headers and body. yt-dlp's own logic
        plans every hop, so the YouTube churn stays on the server.
      - **The PO token is one of those hops.** yt-dlp's PO-token provider
        interface (`extractor/youtube/pot/provider.py`) is a
        `PoTokenProvider` subclass, registered with `register_provider`,
        implementing `_real_request_pot(request)` and returning a
        `PoTokenResponse`. The request carries the context (gvs, player,
        subs), the video id and the visitor data. Our provider asks the
        client to mint the token (YouTube's attestation runs there) and
        returns what comes back. yt-dlp also takes a token by hand
        (`--extractor-args youtube:po_token=CLIENT.CONTEXT+TOKEN`), but
        the provider is the per-request path.
      - **41chan never fetches from YouTube.** The last hop is the client
        fetching the planned byte ranges from googlevideo itself. It then
        POSTs those bytes to the engine's cut route (the same path as a
        dropped file); the engine cuts on a tmpfs and returns the clip in
        the response. So the slice's bytes DO reach 41chan, in memory and
        on tmpfs, for that one request only, and never over the relay
        socket, which carries small control frames (settled with
        soundbench, protocol v1, its `docs/RELAY.md`, 2026-12-06).
      - **Still an extension or the shell:** a tab cannot read the
        responses.
      - **The JS challenge solver** (yt-dlp-ejs, run by a local JS
        runtime such as deno) runs on 41chan. yt-dlp can fetch its solver
        script at run time (`--remote-components ejs:github` or
        `ejs:npm`). Ours is vendored and pinned instead, so nothing is
        pulled from outside on a request.

      **Hard requirement: the client is never a general proxy for the
      server.** A compromised 41chan must not be able to aim every
      person's client at anything from their home address (the inverse of
      G-b3fc83). So the extension or shell itself enforces, whatever 41chan
      asks:
      - **Hosts:** a fixed allowlist: `www.youtube.com`, `youtube.com`,
        `m.youtube.com`, `consent.youtube.com` (YouTube's consent
        redirect) and `*.googlevideo.com` (the stream hosts, which come
        from responses and are named nowhere in yt-dlp's source). Not
        listed: `music.youtube.com` (only the music clients use it; we pin
        a non-music client), `i.ytimg.com` (thumbnails, not needed), and
        the hosts YouTube's attestation calls, which the client contacts
        itself when minting and never on 41chan's behalf.
      - **Methods:** GET and POST only (the innertube API is POST).
      - **Redirects:** never followed off the list. A 3xx is returned to
        41chan as a response; an off-list target is refused.
      - **Addresses:** no private, loopback, link-local or LAN address,
        checked after DNS resolution.
      - **HTTPS only,** no custom ports.
      - **Cookies:** no YouTube cookies sent unless the person opts in.
      - **Nothing else:** no request headers from 41chan beyond a fixed
        set.
      41chan's handler checks the same list (defence in depth), but the
      client's check is the one that counts.
      Responses crossing to 41chan are the person's data: memory only,
      never logged.

**Row k, RULED (the Developer, 2026-12-06, post 294): option (e),
server-planned and client-executed, carried by a browser extension, with
the allowlist above.** In his words: "the actual network connection is
always youtube - user - server - user - youtube. The user asks the server
for the language, the server supplies it." And: "testers are people I know
personally and will trust a mechanically-untrusted extension from me. then
once it's robust I can submit for certification with whoever."

- **Distribution, two stages.** Testers get a build directly from the
  Developer; store listing and certification come once it is robust.
- **Firefox first** (memory operator-uses-tc-on-firefox). From Mozilla's
  own Extension Workshop (read 2026-12-06):
  - "Extensions and themes need to be signed by Mozilla before they can be
    installed in release and beta versions of Firefox."
  - Signing offers "self-distribution (unlisted)" through `web-ext sign`
    or the AMO API, with no public listing. "All add-ons undergo automated
    validation before they are signed," and "all add-ons, including
    self-distributed ones, are subject to be manually reviewed at any time
    after submission."
  - Unsigned builds install only in Developer Edition, Nightly and ESR,
    after toggling `xpinstall.signatures.required`.
  - A temporary add-on (about:debugging) "stays installed until you remove
    it or restart Firefox."
  - **RULED (the Developer, 2026-12-06, post 296): testers use unlisted
    AMO signing.** The unlisted, Mozilla-signed build It installs in
    release Firefox and survives a restart, and it needs no change to
    their browser's security settings. Temporary add-ons are for
    development only.
- **Chrome's equivalent:** chrome://extensions, the Developer mode toggle,
  "Load unpacked" with the extension's folder (Chrome's own hello-world
  tutorial). A Chrome Web Store listing comes with certification later.
- **Where the code lives (proposal):** in technetium, under `extension/`,
  beside the client it serves and under the same `npm run gate`. If the
  Developer prefers a repo of its own, that is a move, not a redesign.
- **The allowlist is one module, tested.** A pure `decide(request)`
  module (`extension/allowlist.js`) answers allow or refuse-with-reason,
  with the DNS lookup passed in. The extension calls it before every relayed
  request. A check (`checks/clipRelayAllowlist.check.ts`) proves refusal of:
  - an off-list host, and lookalikes (`youtube.com.example.net`,
    `notgooglevideo.com`);
  - `music.youtube.com`;
  - http, and a custom port;
  - any method but GET and POST;
  - a redirect to an off-list host;
  - an IP literal, and a name that resolves to a private, loopback,
    link-local or LAN address;
  - a Cookie header without the person's opt-in.
  It also proves a googlevideo subdomain and the innertube POST are
  allowed. A sabotage run (widening the list) must fail the check.
  41chan's own copy of the list (the relay handler's defence in depth) is
  compared against this module by the same check (D-tc01).
- **The engine never writes to R2.** It streams the clip back to the client
  that asked; the client posts it as an ordinary attachment (section 3). In
  an encrypted room the client encrypts it first, so R2 holds only
  ciphertext. A server-side upload would put plaintext from an encrypted room
  into R2, so there is none.
- **Aimed requests (G-b3fc83).** The client parses the YouTube URL and sends
  a video id, never a URL. The engine runs yt-dlp for YouTube only, refuses
  playlists and talks to nothing else.
- **The gate.** Requests go through fourier-auth `/verify` (a new
  `gate=clip` answer from the existing gate), where the per-account limits
  live, so no surface can skip them.
- **Its limits.** Clips up to 60 s, video up to 720p, output under
  Synapse's 50 MiB upload cap. These are the engine's ceilings; open point d
  is the policy inside them.
- **The open route question (open point f).** Neither of the tunnel's
  ingress routes (Matrix events, the drop directory) can return bytes to the
  client that asked. A Matrix request in an encrypted room would be
  encrypted and answered by a bot rather than the user. So the clip request
  needs a request/response HTTP path on the existing gated host, served by
  the tunnel. That is a new path, so it is the Developer's ruling (memory
  reuse-existing-routes).
- **The stock library and other people's work (open point g).** A person
  posting a short clip into a room is their act. A library we host and offer
  to everyone is 41chan redistributing it, which meets the rule for what we
  ship (memory ui-sounds-are-ours-not-stock), and YouTube's terms restrict
  downloading. The patch format already records a licence (unknown,
  own-recording, cc0). Whether the library admits only own-recording and
  cc0 items is ruled before the library is built.

## 9a. Local post-processing (WAVEBOARD_POSTPROCESS)

Taken from fourier-soundbench `715eae4`, `docs/WAVEBOARD_POSTPROCESS.md`,
which is CANON for everything here: the stages and their models, the
licenses (read at source 2026-12-06), where models go, the measured cost on
the RTX 3090 (section 7 there, measured 2026-12-21) and the tests. This
section keeps only what bears on the client and the extension. Status:
spec; nothing built.

Optional stages that clean and remaster a clip's sound, and upscale and
sharpen its picture. They run on the person's own machine, on their GPU,
with models they downloaded themselves. A stage appears only when its model
is present and its hash verifies. The pipeline never runs on 41chan and
never downloads anything.

It is post-processing. The clip engine, the relay and the cut are untouched:
the input is a finished clip (or a dropped file) and the output is a new
file the person then posts as usual.

It runs in fourier-soundbench's local app (Flask on 127.0.0.1), as a new
`postprocess/` module with its own routes. It runs as a job queue of one:
one stage at a time, one model in VRAM at a time.

Waveboard reaches it through the extension, using native messaging plus a
loopback endpoint:

1. The page asks the Waveboard extension (the messaging it already has).
2. The extension's native-messaging host, a small launcher installed with
   the local app, starts the app if needed. It returns the app's loopback
   port and a token minted for this browser session.
3. The extension sends the clip and the stage choices to
   `http://127.0.0.1:<port>/api/post/...` with that token, and hands the
   result back to the page.

Why both channels:

- **Native messaging alone** caps a message from the host at 1 MB in
  Firefox. Clips are larger, so bytes cannot ride it.
- **Loopback alone** would let any website probe the endpoint. Browsers also
  increasingly gate a public page's requests to local addresses (local
  network access prompts). The extension's own request, made under its host
  permission for `http://127.0.0.1/*`, is the path that is not gated.
- **Native messaging is the trust step.** Only an extension listed in the
  host manifest's `allowed_extensions` can start the host and get the
  token. The loopback endpoint refuses every request without that token.

Firefox's local-network gating changes between releases, so the build
verifies this path on Tc's Firefox before relying on it.

On the extension side, agreed with desk-technetium on 2026-12-06:

- `nativeMessaging` and `http://127.0.0.1/*` are `optional_permissions`.
  The extension requests them only when the person turns local
  post-processing on, so a person without the local app never grants them.
- The loopback POST lives in its own extension module, which no relay frame
  can reach. technetium adds a check proving a relay `req` never reaches
  loopback; `allowlist.js` already refuses http and non-public addresses.
- Loopback stays out of `relay_allowlist.json` and out of the equality gate
  (D-tc01) with the engine's copy. The relay allowlist is YouTube only.


Stages, in order, each optional and offered only when its model is present
and verified (full table and licenses in the canon file):

- **Audio:** separate, denoise / enhance, restore lossy, extend bandwidth,
  loudness (ffmpeg `loudnorm`, no model, always available).
- **Video:** upscale, sharpen (ffmpeg `cas`, no model, always available),
  face restore (optional), interpolate (optional).

**Preview.** A frame, or 1 to 2 s, runs through exactly the path of the full
run, so what the person approves is what they get; each stage's measured
cost is shown before the full run.

**Measured (fourier-soundbench `27d2327`, section 7 there; board #2929).**
Every stage's model fits a 24 GB card alone, except SeedVR2-3B: it runs out
of memory at 720p in, 2x out, even with the DiT on the CPU. On a 24 GB card
the picker does not offer SeedVR2-3B as an upscale choice. Real-ESRGAN
x4plus is the costly one (about 108 s for a 2 s preview), which is why the
cost shows before the run.

**What this means for technetium.** A new extension module for the loopback
POST, behind the two optional permissions above, a version bump and an
unlisted re-sign (D7). The check proving a relay `req` never reaches
loopback lands with that module.

## 10. Content terms

**The Developer's stated position (2026-12-06, forum post 277).** Submitters
are told their content may be republished on other sites. They agree nothing
illegal is posted. Uploads become the project's, as with other media. Much
of the library will be copyrighted material he considers fair use (satire,
freely published content). The submitter claims only their portrayal, and
the project inherits that. No privacy or retained ownership is promised for
submitted content.

**His ruling on the shape (2026-12-06, post 278):** "Terms should be
adjusted to fit the law, and specific where the law requires us to be
specific." So the terms keep his intent wherever the law allows, and say:

**A licence, not a transfer (point h, ruled).** A copyright transfer needs
a writing signed by the owner (17 U.S.C. 204(a)); a click-through is not
relied on for that. The submitter instead grants a non-exclusive,
worldwide, royalty-free, perpetual, irrevocable, sublicensable and
transferable licence to host, store, reproduce, adapt (cut, transcode,
caption), publicly perform and display, distribute and republish the
submission, including through the stock API and on other sites. That is
everything "becomes the project's" was for, short of ownership. A signed
transfer, if one is actually obtained, replaces it.
- The licence reaches only what the submitter holds: their own portrayal,
  selection and edit. For the underlying work, the project relies on fair
  use (17 U.S.C. 107), not on the licence.
- Republishing on other sites is disclosed in the terms, before submission.
- The submitter warrants they have the rights, or a good-faith fair-use
  basis, and that nothing they post is illegal.
- No privacy is promised for submitted content: it is public once
  approved. Who submitted it, their votes and their favourites stay the
  person's data (section 6): erased on request, scrubbed from backups, IPs
  7 days at most.

**DMCA safe harbour, written out (point i, ruled).** 17 U.S.C. 512(c)
protects a host of user-submitted material only if all of this is in
place:
- **Designated agent.** Register an agent with the U.S. Copyright Office's
  online DMCA Designated Agent Directory (a fee per designation), renew the
  registration every three years or it lapses, and publish the same agent's
  name, address, phone and email on the site.
- **Notice.** A notice counts when it has, in writing: a physical or
  electronic signature of a person authorised to act for the owner; the
  copyrighted work claimed infringed; the material claimed infringing, with
  enough to locate it (the post or message link); the complainant's contact
  details; a statement of good-faith belief that the use is not authorised
  by the owner, its agent or the law; and a statement that the notice is
  accurate and, under penalty of perjury, that the complainant is
  authorised (512(c)(3)(A)).
- **Takedown.** On a valid notice: disable access expeditiously (the flag
  path in section 5: jail or delete the one object, every referencing
  message goes dead within the gate's cache window), and promptly tell the
  submitter.
- **Counter-notice.** The submitter may answer, in writing: a signature;
  the material removed and where it was; a statement under penalty of
  perjury of good-faith belief that it was removed by mistake or
  misidentification; and their name, address and phone, consent to the
  jurisdiction of the federal district court for their address (or, outside
  the U.S., any district where the service may be found), and agreement to
  accept service from the complainant (512(g)(3)). The project sends a copy
  to the complainant, says the material returns in 10 business days, and
  restores it no sooner than 10 and no later than 14 business days after
  the counter-notice, unless the complainant first reports filing a court
  action (512(g)(2)).
- **Repeat infringers.** Adopt, reasonably implement and tell users about a
  policy that terminates repeat infringers' accounts in appropriate
  circumstances (512(i)(1)(A)). Proposed: an upheld notice is a strike; one
  withdrawn or reversed by an unanswered counter-notice is not; three strikes
  in twelve months ends the account's submitting and voting rights, and
  moderators may end sooner for flagrant cases. Strikes are kept as long as
  they count, then erased.
- **Misrepresentation** in a notice or counter-notice is actionable
  (512(f)); the terms say so.

**For counsel (point j).** Two things the mechanics cannot settle:
- Approval by moderators or by votes may matter to whether an item is
  "stored at the direction of a user" (Mavrix v. LiveJournal, 9th Cir.
  2017, on moderator-screened posts). The vote design should be reviewed
  with that in mind.
- 512(c) also requires no actual or red-flag knowledge of infringement,
  and no direct financial benefit where the project has the right and
  ability to control it. A library knowingly built on copyrighted clips,
  offered through a paid API, is exactly where that is tested.
- **Screening, not curation.** Staff never pick which content goes up:
  approval is by the vote threshold for every item. Where staff look at an
  item before it is listed (audio, until a tagger reads audio), they screen
  for rule violations only (jail, illegal, takedown), never for quality or
  fit, and a screened item passes on its votes. This keeps staff out of the
  selecting role the Mavrix line turns on; counsel confirms it.
Counsel reviews the terms before the API service launches.

## 11. Later: the stock API (not built now)

A separate, standalone service: API access to the stock index and its files
that other sites can use (the Giphy shape). Not built now; the design keeps
it open:
- **The index is the booru's.** A stock search is a booru search
  (`tags=stock`, ordered by date or score). An API service is a new reader
  of that index, not a copy of it.
- **The files are the one R2 object.** R2 keys are content md5s, stable
  forever, so an API needs no migration and no second copy. Its reads go
  through the gate as a new answer (an API-key `gate=` value, in
  fourier-auth), so jail and takedown reach API consumers exactly as they
  reach the site.
- **What each item carries for consumers:** its licence basis
  (own-recording, cc0, or fair use claimed), so a consumer can filter, and
  only tags in the public bucket (the tag sidecar rule; never `tag_string`).
- **Cost:** egress stays free; API traffic adds R2 Class B reads only where
  Cloudflare's cache misses.

## 11a. Rulings written on the decisions page (the Developer, 2026-12-06)

Read back from the page's saved rulings and recorded here as written:
- **b, names:** the panel is the **waveboard** ("no other practical use in
  any field of mathematics or science beyond the study of the physical
  object"). Terms: **slice** is the verb; **slice begin** and **slice end**
  are the endpoints of the data; the **window** is the marked slicing
  space.
- **Favourites are "resonance"** (written in row c): one word for the
  whole concept. An easily selectable and deselectable icon on the media
  thumbnails themselves, waveform-based: an inactive circle with a simple
  wave; clicking fills the icon orange and the wave becomes visibly excited
  as it resonates.
- **d, limits are settings, capped by size, not length.** The options are
  setting states on the panel. The panel shows the estimated file size at
  the current settings and refuses outright anything too large to upload.
  Lowering quality to increase length is valid up to a threshold. Far past
  that threshold, a second threshold makes it valid again, as a deliberate
  low-quality rendering.
- **Where his text covers only part of a row, the proposal stands for the
  rest** (the Developer, post 296): row c's vote threshold is accepted as
  proposed (10 distinct eligible voters net; Voice+, older than the
  submission, not jailed; bursts held). Row d's rate limit stands (10 clips
  per person per hour). Row b's package name is NOT settled: the proposal
  offered three names, not one, so it stays open.
- **Every row now has a save on record** (read back 2026-12-06 06:49Z,
  after the blank-save fix). **Accepted as proposed (saved blank):** a
  (optional caption), f (a request/response HTTP path behind `gate=clip`),
  g (fair-use material admitted, licence basis recorded per item), j
  (counsel before the API), P0, P1, P2, P3, P5, P6, P7, P8 and P9. The
  page as first published did not record a blank Save (it showed "Saved"
  and wrote nothing); these rows were saved again after the fix.
- **e, ANSWERED: "Audio for MVP."** Audio ships with video, not after it.
  That changes section 4 and section 5:
  - the booru needs an audio file type (it accepts none today), a player
    and a drawn-waveform thumbnail: chanbooru's work, for desk-chanbooru;
  - no tagger reads audio yet. Approval stays by the vote threshold, as for
    every item. Until an audio tagger exists, a moderator SCREENS voted-up
    audio for rule violations only (jail, illegal, takedown) and never
    judges quality or fit; a screened item passes on its votes (screening,
    not curation: see section 10, counsel). Posting audio into a room is not
    held back by this;
  - the gate, R2 and the one-copy path are unchanged.
- **P4, frame sampling is part of the MVP.** The tagger samples video
  frames before video ships, so video is not held out of auto-approval for
  lack of it. Owner: the tagger is `fourier-spectrum` (stateless, bytes in,
  tags out); its caller is `fourier-tunnel`, which sends it the stripped
  bytes. Whether frames are cut by the caller or inside spectrum is those
  two desks' call.
- **b's names, RULED 2026-12-06 (post 335): the package and its panel are
  both "Waveboard".** It replaces "Deck" (post 313), ruled on a
  misunderstanding. "Immersive Content Posting" stays the grouping it was
  introduced as; the clip tab is Clips.

## 12. Open points for the Developer

Status 2026-12-06: every row below is closed (section 11a); the package
and panel are Waveboard. The table keeps the proposals as they were put. Building
waits on the Developer's word.

| # | question | proposal |
|---|---|---|
| a | Text alongside a clip | optional caption (the event body); empty is allowed |
| b | Names | package: "Stage", "Deck" or "Immersive Content Posting"; panel: "waveboard" (yours), "reel" or "clip deck" |
| c | Vote threshold, who may vote | 10 distinct eligible voters net; eligible = Voice+ in a content room, older than the submission, not jailed |
| d | Clip limits | video 15 s at 720p 30 fps, audio 30 s; 8 MB cap; 10 clips per person per hour (the engine's ceilings are 60 s, 720p, under 50 MiB) |
| e | Video and audio at launch, or one first | video first (the booru, gate and tagger carry it today); audio when the booru has an audio type and a moderator queue for it |
| f | The clip request's route | a request/response HTTP path on the existing gated host, served by the tunnel, behind `gate=clip`; no existing route returns bytes to the asker |
| g | What the stock library may hold | the Developer's stated position (section 10) admits copyrighted material he considers fair use; the earlier proposal (own-recording and cc0 only) is withdrawn unless he prefers it |
| h | Licence or ownership transfer | RULED 2026-12-06: a broad licence (section 10), not a transfer, unless a signed transfer is obtained |
| i | DMCA safe-harbour mechanics | RULED 2026-12-06: agent, notice, counter-notice and repeat-infringer policy written out (section 10) |
| j | Counsel review | before the stock API launches; the two questions in section 10 |
| k | YouTube source route | RULED 2026-12-06: (e) via a browser extension, testers first, store certification later (section 9). Was: (d) first: one more probe over IPv6 or another player client, on your yes; if that fails, choose among (a) account cookie, (b) PO-token provider, (c) residential fetch via devwin, (e) the person's own client through an extension or the desktop shell, never a browser tab, refined as server-planned, client-executed: yt-dlp on 41chan with its transport relayed through the client, which enforces a fixed host allowlist (section 9) |
