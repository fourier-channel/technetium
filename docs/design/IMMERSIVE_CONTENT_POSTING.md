# Immersive Content Posting (ICP) -- design

> Status: DESIGN ONLY, 2026-12-06. Nothing here is built until the Developer
> rules on the open points (section 10). Commissioned by the coordinator, forum
> post #273. Canon's design docs live in fourier-basis `docs/design/`; this file
> was asked for in technetium and moves to canon (and is hydrated back) once
> ruled.

## 1. What it is

ICP is the Technetium package for everything a person posts that is not typed
text: custom emoji made on the fly, stickers, interactions, drawn faces, GIFs,
and a new **clip panel** (working name "waveboard", open point b). Today these
are separate rows and separate pickers. ICP groups them behind one panel with
one host contract, so any surface can carry it.

The clip panel, in the Developer's words: slide the panel open in a chat, type
a YouTube video and the time to clip, the clip is processed, uploaded and
played for the chat. Sound, video or both. A file (mp4, mp3, wav and the like)
can be dropped on the panel instead. A clip can be kept as a personal favourite
and submitted for community approval. Approved clips form a **stock library**
anyone can browse by date or by votes; past a vote threshold a submission is
approved automatically, and anyone can ask for approval directly.

## 2. A drop-in, not a view

ICP is one module set (`src/icp/`, proposed) with one host contract. A surface
hosts it by rendering the panel and handing it four things:

| the host gives | what ICP does with it |
|---|---|
| the room (or DM) it posts into | posts there, through the room's own send path |
| where the panel opens from | a layout panel (`ui/space.ts`, `useReveal.ts`) on the room view, an `AnchoredPopup` on the composer, the dock's own slot for a DM |
| what the surface allows | e.g. a DM forbids stock submission (DM media is out of the catalogue by ruling) |
| a close callback | the host owns its layout; ICP never moves other elements (no-forced-reflow law) |

The surfaces it lands on first: the room composer, the DM dock, the thread
panel. The existing pieces move under it unchanged and keep their own
modules: `client/emojiPacks.ts` (emoji and sticker packs),
`client/interactionCatalog.ts` + `useChatInteractions.ts` (interactions),
`client/faces.ts` (faces, with a drawn face as an mxc where one exists). ICP is the tabbed shell and the clip
pipeline; it reimplements none of them (D-tc01).

## 3. One copy: how a post points at the one object

Today's rule (`docs/SITE_DESIGN.md`): an image is one stripped object in R2,
keyed by md5; the MXC URI is the link between Matrix and the booru; the
original the homeserver received is discarded. ICP follows it exactly.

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

**Who may play it.** The media gate (fourier-auth) answers today from
Synapse's database: which room the media was posted in, and whether the
viewer is joined. Two changes are needed, both in fourier-auth (desk
fourier-auth's to build):
- a referencing event counts: the viewer may play the object if they are
  joined to ANY room holding a live event that references its mxc, not only
  the room of the first upload;
- a stock item (an approved booru post) is readable wherever its booru post
  is readable, by the gate's existing rule for booru media, so the library
  can be browsed outside any room.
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
auto-approval until frames are sampled. Audio has no tagger at all; audio
items would need a moderator's approval (no auto-approval) until one exists.

**Takedown, as a mechanism.** A rights holder's or a member's report is a
`post_flag` with a reason. A moderator's decision jails or deletes the post;
the gate refuses it within its cache window (about three minutes); every
event referencing the mxc goes dead at once, because there is only the one
object. The clip's source (the YouTube URL and time range) is kept on the
post's `source` field, so a takedown can find every clip of one work by
search. Whether a given clip is allowed is the Developer's call, not the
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

- **Feasibility is not yet proven.** The YouTube probe from 41chan waits on
  one command the Developer allows. If YouTube refuses a datacenter address,
  the levers (a PO-token provider, an account cookie that risks a Google
  account, or fetching from a residential box such as devwin) each change who
  can read what, so they are the Developer's call. Dropped files
  (mp4/mp3/wav) need no YouTube and can be built either way.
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

## 10. Open points for the Developer

| # | question | proposal |
|---|---|---|
| a | Text alongside a clip | optional caption (the event body); empty is allowed |
| b | Names | package: "Stage", "Deck" or "Immersive Content Posting"; panel: "waveboard" (yours), "reel" or "clip deck" |
| c | Vote threshold, who may vote | 10 distinct eligible voters net; eligible = Voice+ in a content room, older than the submission, not jailed |
| d | Clip limits | video 15 s at 720p 30 fps, audio 30 s; 8 MB cap; 10 clips per person per hour (the engine's ceilings are 60 s, 720p, under 50 MiB) |
| e | Video and audio at launch, or one first | video first (the booru, gate and tagger carry it today); audio when the booru has an audio type and a moderator queue for it |
| f | The clip request's route | a request/response HTTP path on the existing gated host, served by the tunnel, behind `gate=clip`; no existing route returns bytes to the asker |
| g | What the stock library may hold | only own-recording and cc0 items in the library; any clip may still be posted into a room as the person's own act |
