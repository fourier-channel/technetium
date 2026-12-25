<!-- coherence:hydrated -- canon is fourier-basis/docs/repos/technetium/devlog-technetium-01.md
     Edit canon and run `coherence hydrate`, never this delivered copy.
     An edit here is drift: hydration will refuse to overwrite it and the
     doc axis reports it edited-in-place until someone promotes or discards it. -->
# matrix-client -- Dev Log 01

**Project:** 41chan / custom Matrix client
**Location:** `/home/saber/matrix-client` (vesper, user `saber`)
**Stack:** Vite + React 19 + TypeScript + matrix-js-sdk 41.6.0
**Dev server:** `http://127.0.0.1:5173/` (bound to 127.0.0.1 to match MAS redirect URI)
**Editor:** VS Code Remote SSH into vesper

---

## Foundation (done before Phase 1)

OIDC-native login working end to end against MAS:
- `.well-known` delegation discovery -> `getAuthMetadata()` -> static public client
  `00000000000000000000DEVWEB` (registered in `/opt/synapse/mas/config.yaml` on the
  remote server; backup at `/root/mas-config.yaml.bak-2026-06-17-0300`).
- PKCE authorization-code flow -> redirect to MAS -> `completeAuthorizationCodeGrant`
  -> access token -> `whoami` -> one-shot sync -> room list.
- Gotchas resolved: delegation 404 (password grant gone under MSC3861), dynamic
  registration rejected by MAS policy (http/loopback) -> static client instead,
  `web` vs `native` application_type, `$userId` filter bug (pass `userId` to
  `createClient`), React StrictMode double-exchange (module-level guard),
  127.0.0.1 vs localhost redirect mismatch, dev server must be running on return.

State at Phase 1 start: single `App.tsx`, one-shot sync, in-memory only -- a
refresh logs the user out.

---

## Phase 1 -- The spine (IN PROGRESS)

Goal: turn the one-shot login into a persistent, IndexedDB-backed,
continuously-syncing session that survives a page refresh.

Verified SDK surfaces (41.6.0):
- `IndexedDBStore` (top-level export) -- opts `{ indexedDB, localStorage, dbName }`.
- `createClient` opts -- `store`, `deviceId`, `refreshToken`, `tokenRefreshFunction`.
- `OidcTokenRefresher(issuer, clientId, redirectUri, deviceId, idTokenClaims)`
  with overridable `persistTokens` -- for token-expiry refresh.

Steps:
- [x] Step 1 -- session store module; save credentials on login (additive, no behavior change).
- [x] Step 2 -- single `buildClient` path with IndexedDBStore.
- [x] Step 3 -- resume on load (rebuild from stored session, skip MAS, continuous sync).
- [x] Step 4 -- token refresh via OidcTokenRefresher.

### Step 1 -- session persistence module
(status: in progress)

`src/client/session.ts` -- `StoredSession` interface + `saveSession`/`loadSession`/
`clearSession` over one localStorage key (`matrix-client:session`). `App.tsx`
callback now calls `saveSession` right after `whoami`, capturing homeserverUrl,
access + refresh tokens, userId, deviceId, and the OIDC block (issuer, clientId,
redirectUri, idTokenClaims).

Verified: after login, `matrix-client:session` present in localStorage with all
fields including a refresh_token from MAS and the idTokenClaims needed by the
Step 4 refresher. No behavior change yet (this step is purely additive).

### Step 2 -- single buildClient path with IndexedDBStore
(status: done)

`src/client/buildClient.ts` -- `buildClient(params)` constructs an `IndexedDBStore`
(`dbName: matrix-client-sync`, `window.indexedDB` + `window.localStorage`), passes it
to `createClient`, then `await store.startup()` (required after createClient, before
startClient). Also `startAndWaitForSync(client)` (start + resolve on PREPARED). `App.tsx`
sync path now routes through these; the two remaining `sdk.createClient` calls are the
whoami probe and the auth-metadata discovery client (both correct to keep).

Verified: login + room list unchanged; IndexedDB `matrix-js-sdk:matrix-client-sync`
(7 object stores) present at origin http://127.0.0.1:5173. Sync state now persists to
disk (not yet consumed on reload -- that is Step 3).

### Step 3 -- resume on load
(status: done)

`App.tsx` bootstrap `useEffect` now branches three ways: (1) `?code` + `?state` ->
`completeLogin` (exchange code, persist, sync); (2) stored session present ->
`resumeSession` (rebuild from localStorage, no MAS visit); (3) neither -> login form.
Shared `startSyncedClient` builds the store-backed client and populates rooms. The
StrictMode guard was renamed `bootstrapStarted` and moved to cover BOTH async paths.
Stale-token handling: `resumeSession` catch -> `clearSession()` + "please log in again"
(placeholder until Step 4 adds real refresh).

Verified: fresh login -> refresh (F5) stays logged in via the resume path (no MAS
redirect), and noticeably faster than first login (resumes from saved sync token in
IndexedDB rather than full initial sync). `localStorage.clear()` + refresh -> back to
login form. Persistence milestone reached.

### Step 4 -- token refresh via OidcTokenRefresher
(status: done)

`src/client/tokenRefresher.ts` -- `PersistingOidcTokenRefresher` subclasses the SDK's
`OidcTokenRefresher` and overrides `persistTokens` to write refreshed tokens back into
the stored session (so the NEXT reload also resumes valid). `createTokenRefreshFunction()`
builds it from the OIDC params and returns a `TokenRefreshFunction`
(`refreshToken => doRefreshAccessToken`). `buildClient` threads `tokenRefreshFunction`
into `createClient`; both `completeLogin` and `resumeSession` construct and pass it.

SDK contract (41.6.0): `TokenRefreshFunction = (refreshToken) => Promise<AccessTokens>`,
`AccessTokens = { accessToken, refreshToken?, expiry? }`. SDK calls the function on a 401
from an expired access token; MAS issues fresh tokens; persistTokens saves them.

Resume catch tightened: now only clears the session when refresh ALSO fails (refresh
token expired/revoked) rather than on any stale access token.

Verification: regression check (fresh login + refresh still works) done immediately.
Actual silent-refresh fires only on real token expiry -- confirmed by leaving the tab
open past token lifetime and seeing "Token refreshed and session updated" with no
logout. (Deferred to natural occurrence; not forced in a quick test.)

---

## Phase 1 COMPLETE

The spine: persistent, IndexedDB-backed, resuming, self-refreshing sessions. A reload
keeps the user logged in; an expired access token refreshes silently. Foundation ready
for Phase 2 (unified spaces>subspaces>rooms left nav).

Files added: `src/client/session.ts`, `src/client/buildClient.ts`,
`src/client/tokenRefresher.ts`. `App.tsx` restructured into a three-path bootstrap.

Next (Phase 2): install Compound (`-im/compound-web` + design-tokens +
fonts), then build the unified left-nav tree. Confirmed React 19.2.6 satisfies Compound's
peer range. Also pending: move from one-shot sync to a living client surfaced via context
+ live event listeners (currently the client is built and synced but not retained in app
state beyond the room-name snapshot).

---

## Phase 2 -- Discord-shaped UI (IN PROGRESS)

Goal: unified, compact spaces>subspaces>rooms left nav, always-open member list,
inverted thread/channel layout, relocated typing indicators. First: Compound
foundation + living-client context, then the nav tree.

Dev-server note: Vite now runs in a persistent `tmux` session on vesper
(`tmux new-session -d -s vite '...npm run dev -- --host 127.0.0.1'`), so it
survives SSH/VS Code disconnects. Trade-off: VS Code no longer auto-forwards
5173 -- forward it manually via the PORTS tab (one-time, persists per workspace).
Attach: `tmux attach -t vite`; detach: Ctrl+b then d.

### Step 2.1 -- Compound foundation wired
(status: done)

Installed `@vector-im/compound-web@9.4.1`, `@vector-im/compound-design-tokens@10.2.2`,
`@fontsource/inter@5`, `@fontsource/inconsolata@5`. `main.tsx` imports (once, before
render): the all-in-one tokens CSS
(`@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css` --
pulls in light/dark/HC themes + prefers-color-scheme switching), Inter weights
400/500/600/700, and Inconsolata 400.

Verified: page renders clean, no import errors;
`--cpd-color-bg-canvas-default` resolves to `#101317` (dark-theme canvas) -- tokens live.

### Step 2.2 -- living client in React context
(status: in progress)

2.2a (done): `src/client/ClientContext.tsx` -- `ClientProvider` owns the full client
lifecycle (status: starting -> awaiting_login -> syncing -> ready | error), holds the
MatrixClient in state, and exposes it via the `useClient()` hook. All auth logic
(completeLogin/resumeSession/login/logout) moved here from App.tsx. Not yet wired
(nothing imports it) -- App.tsx refactor is 2.2b.

2.2b (done): `main.tsx` wraps `<App/>` in `<ClientProvider>`; `App.tsx` gutted to a
thin status-driven shell (render by ClientStatus: starting/awaiting_login/syncing/
ready/error), consuming `useClient()`. All auth logic removed from App. Added a logout
button (provider exposes `logout`). Login screen simplified -- no homeserver field
(provider defaults to https://41chan.net); can re-add multi-homeserver later.

Verified: resume (reload -> room list), logout (-> login screen), and fresh login
(-> MAS -> room list) all work through the provider. Living client now in context;
App ~230 lines -> ~80. Foundation ready for the nav tree.

Step 2.2 COMPLETE.

**fourier-signature note (2026-06-20):** fourier-signature is the renamed fourier-passport -- the identity-assertion layer of the Fourier suite, distinct from fourier-auth (the runtime broker / media gate). Spectral signature (identifies a signal) + cryptographic signature (asserts identity). Technetium's browser-side auth primitives are an identity-assertion concern, so fourier-signature is their natural extraction home.

**FOURIER EXTRACTION FLAG:** the auth primitives -- `session.ts`, `tokenRefresher.ts`,
and the login/discovery/exchange logic -- together form a complete "authenticate a
browser app against MAS + hold a Matrix-capable session + silent refresh" library,
with zero Technetium-specific logic. This is the client-side counterpart to the planned
**fourier-signature** ("unified MAS-backed identity"). Every future Fourier web frontend
(booru login, tooling) needs the same capability. DECISION: keep building it inside
Technetium for now (prove it in one consumer first), but keep these modules free of
client-specific deps so a later lift into a `fourier-signature-web` package is a move,
not a rewrite. `ClientContext.tsx` itself stays in the client (React glue); the
primitives beneath it are the reusable surface.

### Step 2.3 -- unified nav tree (spaces > subspaces > rooms)
(status: in progress)
The "image-2 target": one compact left panel showing the full hierarchy.

2.3a (done): `src/client/spaces.ts` -- `buildNavTree(client)` returns
`{ spaces, orphanRooms }`. Reads joined rooms + `m.space.child` state; identifies
top-level spaces (not parented by another space), recurses into subspaces/rooms,
sorts by the `order` field (stable manual ordering -- fixes Element auto-shuffle),
guards cycles, skips removed/unsynced children. Verified against live hierarchy:
41chan -> 5 subspaces (chrestai/degenerative/generative/get help/technetai),
CUTE AND FUNNY top-level, DMs as orphanRooms. TEMP `window.mxClient` added to App.tsx
for console verification (remove after 2.3b).

2.3b (done): `src/ui/NavTree.tsx` -- recursive `TreeRow` renders the full hierarchy
with depth indentation; spaces marked bold with a marker, rooms clickable via an
`onSelectRoom` callback; orphans under a "Direct & other" heading. `App.tsx` ready
view restructured into a two-pane layout (260px nav sidebar | main area), with a
`selectedRoom` state and a timeline placeholder on the right. TEMP `window.mxClient`
debug line removed. Verified: full nesting renders (rooms under subspaces under
41chan), room click selects + shows name on the right. (Noted in passing: a `/sync`
401 fired mid-session and was silently recovered by the token refresher -- confirms
refresh works on an active session, not just at startup.)

2.3c (done): `NavTree.tsx` rewritten -- collapsible (per-session `Set` of collapsed
space ids, default expanded, marker flips down-triangle/right-triangle), compact (24px rows, fontSize 13),
and styled with Compound tokens (text-primary/secondary, bg-subtle-secondary hover,
bg-action-primary-rest selection). `App.tsx` passes `selectedRoomId` for highlight.
Verified on live data: full 41chan hierarchy + CUTE AND FUNNY + DIRECT & OTHER render
compact and themed; collapse/expand works; room selection highlights. (Polish notes
for later: selection color a bit loud; could use a subtler selected-state token.)

2.3d (done): `src/client/useNavTree.ts` -- hook that builds the tree and rebuilds it
on `ClientEvent.Room`, `ClientEvent.DeleteRoom`, `RoomEvent.Name`,
`RoomEvent.MyMembership`, and `RoomStateEvent.Events` (covers m.space.child). Rebuilds
are debounced 200ms so event bursts coalesce; listeners + timer cleaned up on unmount.
`NavTree.tsx` swapped from one-shot `useMemo(buildNavTree)` to `useNavTree(client)`.
Verified passive: tree renders + collapse/select unchanged, no console errors. Active
(update-from-another-client) deferred to natural occurrence.

**Step 2.3 COMPLETE** -- unified spaces>subspaces>rooms nav tree: live, collapsible,
compact, themed. The "image-2 target" is real. New files: `src/client/spaces.ts`,
`src/client/useNavTree.ts`, `src/ui/NavTree.tsx`.

### Step 2.4 -- read-only timeline
(status: in progress)

2.4a (done): `src/client/useTimeline.ts` -- `useTimeline(client, room)` returns
`{ items, loadOlder, loadingOlder, atStart }`. Reads `room.getLiveTimeline().getEvents()`,
classifies each (message/encrypted/redacted/other), subscribes to `RoomEvent.Timeline`
for live appends, and `loadOlder()` calls `client.scrollback(room, 30)` (detects
start-of-room when no new events return). Returns raw MatrixEvents + kind; renderer owns
presentation.

2.4b (done): `src/ui/Timeline.tsx` -- renders rows (time / sender / body) by kind:
message = PLAINTEXT body only (no HTML yet), encrypted = "padlock" placeholder (crypto is a
later phase), redacted = "(message deleted)", other = "[type]". Scrollback button +
auto-scroll-to-newest. `App.tsx` main pane mounts `<Timeline room={selectedRoom}>` with
a room-name header, replacing the placeholder. Verified: clicking rooms shows messages;
encrypted rooms show the lock placeholder (no breakage); scrollback loads older.
Confirmed NO HTML rendering (no formatted_body/innerHTML) -- that is 2.4c with dompurify.

2.4c (done): installed `dompurify.4.11`. `src/client/messageBody.ts` --
`renderMessageBody(event)` sanitizes `formatted_body` (org.matrix.custom.html) via
DOMPurify with a STRICT allowlist (formatting/link/code/list/table tags only; no
script/iframe/style/on*; DOMPurify drops javascript: URIs), falling back to plaintext
when no formatted_body. `Timeline.tsx` renders sanitized HTML via
dangerouslySetInnerHTML (safe -- already sanitized) for message kind. Verified: bold/
italics/links render in unencrypted rooms; plain messages unaffected. TEMP window.mxClient
debug removed from App.tsx.

**Step 2.4 COMPLETE** -- read-only timeline: live events, scrollback, classified
rendering (message/encrypted/redacted/other), sanitized rich text. New files:
`src/client/useTimeline.ts`, `src/client/messageBody.ts`, `src/ui/Timeline.tsx`.

2.4d (deferred/optional): polish -- sender grouping, avatars, day separators.

### Step 2.5 -- composer (sending messages)
(status: done)

`src/ui/Composer.tsx` -- plain-text composer pinned below the timeline. `client.sendTextMessage(roomId, body)` on Enter (Shift+Enter = newline); optimistic clear with restore-on-failure so a failed send doesn't lose text; Send button disabled when empty/sending; auto-refocus after send. Sent messages appear via the existing live `RoomEvent.Timeline` subscription -- no manual insertion. `App.tsx` room view now: header / Timeline / Composer.

Verified: type + Enter sends and the message appears in the timeline; Shift+Enter newlines; Send button works and greys when empty. Plain text only for now (markdown/HTML send is a later enhancement via sendHtmlMessage).

**Technetium is now a usable client** -- login, navigate spaces>rooms, read formatted history, and send messages. The core chat loop is closed.

### Step 2.6 -- formatted (markdown) sending
(status: done)

Installed `marked@18`. `src/client/messageFormat.ts` -- `formatMessage(input)` runs
`parseInline` (no block <p> wrap, breaks:true), sanitizes the output with the SAME
strict DOMPurify allowlist as the receive side (marked passes raw HTML through by
default, so sanitizing before send is required), and decides plain-vs-HTML by comparing
the sanitized HTML against an HTML-escaped version of the input -- so escaping alone
(a < b) does NOT falsely trigger formatted send. Composer sends `sendHtmlMessage` when
formatting is present, else `sendTextMessage`. Verified: bold/italic/code/links render
after sending; plain stays plain. Read/write formatting is now symmetric.

Remaining candidates:
- room header polish (topic, member count),
- read receipts / unread markers,
- image upload + the planned client-side md5 dedup (ties into the booru pipeline),
- encryption phase (for encrypted-room support).

---

## FUTURE IDEAS (captured 2026-06-21, not scheduled)

### Technetium UX -- extreme customizability
- Settings menu shows a LIVE MOCKUP UI that updates as the user changes options
  (see your choices reflected immediately).
- Granular sliders: distance between messages, avatar size, timestamp format +
  position, etc.
- Space/room names user-customizable via right-click -> "Customize name" (local
  override of the display name; does not change the room's actual name for others).

### fourier-resonance (new Fourier component concept)
A "value / combination-of-values" organizer. Two layers:

1. Explicit rules + general "vibes" as a preference store:
   - Explicit: "always default to private", "dark mode whenever possible",
     "accept only strictly-required cookies then purge ASAP", "randomize
     username/password whenever possible".
   - Vibes: fuzzy preferences applied where no explicit rule exists.
   - Open: password-manager integration (1Password? Bitwarden/Vaultwarden already
     in the stack via fourier-envelope) for the randomize-credentials behavior.

2. Right-click "Copy Color / Copy Size / Copy Vibe" (+ Paste variants):
   - Resonance copies the INTRINSIC values of an element, decomposed into
     predefined/user-defined categories logged in a "data matrix".
   - Context-aware options: right-click text -> Color/Size/Kerning/Font/...;
     right-click a background image -> image-relevant options. The browser knows
     the element type, so the option set maps to the element.
   - Map presets to other elements directly or via translation between systems.

3. "Configuration force field" -- portable preferences the user carries to new
   sites:
   - On visiting a new site, (auto or on request) scan/research the site's full
     settings tree (with or without AI assistance).
   - Map the user's presets as closely as possible onto that site's actual
     settings.
   - Show the user visually: which settings were DIRECTLY mapped, which were
     MISSED, which were filled via "vibes" (pre-set prompts).

Note: this is a large, ambitious, mostly-separate product idea from Technetium --
captured here so it isn't lost; belongs in its own design space when revisited.

### Step 2.7 -- member list (composable, context-aware honorifics)
(status: done)

A pluggable member-source system, not a single aggregator -- so a future Discord
source (mapping Discord users to Matrix identities, if the user allows) drops in
as a provider, not a rewrite.

Files:
- `src/client/members.ts` -- `Honorific` (~ PL100 owner, @ PL50 op/mod, + PL25
  voice placeholder), `MergedMember` {id, displayName, avatarMxc, sources[],
  powerByRoom{}}, `MemberSource` interface, `maxPower()`, `createMatrixSpaceSource`.
  KEY RULE: space-structured rooms confer power+presence; orphan rooms (DMs/
  direct-joins) record presence ONLY -- DMs default both members to PL100, which
  was inflating everyone to ~. Honorifics now reflect real channel authority.
- `src/client/useMembers.ts` -- merges sources by identity (combines sources[] +
  powerByRoom{}), debounced 250ms refresh, source-array-ready for future providers.
- `src/ui/MemberList.tsx` -- 220px right panel, third column. Three modes:
  Room / All / All- (all-with-current-room-highlighted). Alphabetical sort (PLs
  carried for future honorific-sort + pull-~@+-to-top).

NOVEL FEATURE -- context-aware honorifics:
  honorific IDENTITY = member's highest power across the space (what badge).
  honorific VISUAL STRENGTH = power in the CURRENTLY-VIEWED room.
  Full vivid tier color when authority is "here"; dimmed grey (name + badge
  together) when "elsewhere" -- "I'm important, just not in this room."
  In All- mode, members present in the current room are emphasized, rest dimmed.
  No true server-wide list (would need privileged admin access -- declined as
  wrong for a client). "All" = everyone the client personally knows about,
  space-scoped (mirrors nav-tree population).

Technetium now has the full three-column Discord shape: nav tree | timeline +
composer | member list.

---

## KNOWN BUG (open, deferred to next session) -- honorific dim in ROOM mode

Symptom: in **Room** mode, a member's honorific (~/@/+) still renders at FULL
strength even in rooms where that authority does NOT apply. The name/row dims
correctly; the honorific badge does not recede as intended.

Expected: honorific IDENTITY (the badge shown) = highest power across the space;
honorific VISUAL STRENGTH should follow power in the CURRENTLY-VIEWED room -- full
vivid tier color when authority is "here", muted/dimmed when "elsewhere".

Where to look:
- `src/ui/MemberList.tsx`, `MemberRow`. The `dimmed` calc for `mode === 'room'`
  is `honorificFor(plHere) !== identityHonor`. Note: in Room mode, the list is
  ALREADY filtered to members present in the room (powerByRoom has this room),
  so `plHere` is their actual PL here. Suspect: the dim/color logic isn't firing
  for the honorific specifically, OR the All--mode fix (honorColor -> secondary
  when dimmed) isn't taking effect in Room mode, OR `dimmed` is computing false
  when it should be true (e.g. a user who is + in room A and ALSO default in
  room B should dim in B -- verify honorificFor(plHere) actually differs from
  identityHonor in that case).
- Likely a logic bug in the Room-mode branch, not the rendering: re-check that
  `plHere` and `identityHonor` produce the intended mismatch, and that the
  honorColor ternary (dimmed ? secondary : tier) is reached.

Repro: view a room where a known +/@ user is present but NOT powered; their badge
shows full color instead of dimmed.

---

## Session 2026-06-26 -- member-list dim fix, "Nearby", image posting

### Step 2.7-fix -- honorific dim decouple (resolves KNOWN BUG above)

Root cause: `MemberRow` drove BOTH the name and the honorific badge off one
`dimmed` flag. A prior fix coupled the badge color to that flag, so the badge
receded but dragged the whole name grey with it -- a member present in the viewed
room yet holding rank ELSEWHERE went fully grey instead of just the badge.

Fix -- two independent signals in `MemberRow`:
- `presentHere = !!room && room.roomId in member.powerByRoom` -> NAME (white in
  the viewed room, grey when not).
- `authorityHere = identityHonor && honorificFor(plHere) === identityHonor` ->
  BADGE (tier color when rank is backed HERE, grey when elsewhere).
- Gated by `honorsRoom = mode === 'room' || mode === 'all-highlight'`; 'all'
  overrides room context (everyone full strength).
Verified across all three modes. KNOWN BUG closed.

### Step 2.8 -- "Nearby" view + default

"All -" (all-highlight) relabeled **Nearby**; made the default
(`useState<Mode>('all-highlight')`). On first load with no room selected it shows
the full roster greyed -- reads as "connected, here's everyone" instead of the
ambiguous empty pane Room mode gave (empty == indistinguishable from
not-connected/loading).

### Step 2.9 -- image posting (render + send)

Render:
- `src/client/media.ts` -- sole owner of the media gateway. `parseMxc()`,
  `mediaUrl(mxc, width?)`, `fetchMediaObjectUrl(client, mxc, width?)`. Origin from
  `VITE_MEDIA_BASE` (default https://mxc.41chan.net); fetches with
  `client.getAccessToken()` as Bearer, returns an object URL.
- `src/ui/AuthedImage.tsx` -- renders an mxc via the helper; placeholder while
  loading, [image unavailable] on error, revokes the object URL on unmount.
- `src/ui/Timeline.tsx` -- `m.image` branch in `Row` renders <AuthedImage
  width={320}> instead of filename-as-text.

Send:
- `src/ui/Composer.tsx` -- image attach button + drag-drop; `readImageSize()` for
  info.w/h; `client.uploadContent()` -> `client.sendImageMessage()`. Synapse mints
  a fresh mxc per upload; client-side dedup still deferred (bmb findPostByMd5
  guards dup booru posts).

Auth: media is fetched through fourier-auth in **bearer mode** at mxc.41chan.net
(fourier-auth DEVLOG sec. 9), NOT the client's raw Synapse token -- keeping fourier-auth
the single authorization gateway. Verified end-to-end: post from Technetium ->
renders inline -> lands in the booru via bmb.

### Step 2.10 -- thread view (enable, pills, panel, threaded composer)

**Enablement gotcha (cost a debugging loop):** `threadSupport: true` is a
**`startClient`** option, not `createClient`. `supportsThreads()` reads
`this.clientOpts.threadSupport`, and `clientOpts` is populated by `startClient` --
so the flag on `createClient` is silently ignored and every `m.thread` reply stays
flat in the main timeline. Fix: pass it to `startClient({ initialSyncLimit: 1,
threadSupport: true })`. Also `Thread.setServerSideSupport/List/FwdPagination =
FeatureSupport.Stable` before `store.startup()`. After fixing, the prior sync was
poisoned (cached flat) -- had to `indexedDB.deleteDatabase('matrix-client-sync')` +
hard reload for a fresh threaded sync (token survives in localStorage).

- **Pills:** `ThreadChip` on `event.isThreadRoot` rows shows a live reply-count pill
  (`thread.length` + `ThreadEvent.Update/NewReply` subscription); click -> open panel.
- **Panel (`ThreadPanel.tsx`):** resolves its OWN `(roomId, rootId)` via
  `client.getRoom(roomId).getThread(rootId)`, so it **persists across room switches**
  (auto-close on room-switch deliberately removed; manual Close kept). Renders
  root + `thread.timeline` (deduped) through the shared `Row`. Own threaded Composer.
- **Composer:** optional `threadId` routes `sendTextMessage/sendHtmlMessage/
  sendImageMessage(roomId, threadId, ...)` into the thread -- text, markdown, image.
- **Layout:** `aside | main | ThreadList | ThreadPanel | MemberList`; fixed columns
  take width from `main`, member list unaffected.

### Step 2.11 -- cross-room thread list

**Decision -- client-side aggregation, no server service.** A thread list is
**per-user / membership-scoped**, so there's no single shareable list to cache; a
background aggregator would have to re-implement the homeserver's ACLs per user and
hold long-lived per-user tokens. And `room.getThreads()` is a cheap in-memory read
off sync data (not a poll), live via `ThreadEvent`. So aggregation belongs in the
client. (A server-side admin firehose of all threads regardless of membership would
be a separate, deliberate admin-API thing -- not this.)

- **`useThreadList.ts`:** iterates joined rooms -> `room.getThreads()` ->
  `{roomId, roomName, rootId, thread, lastTs}` sorted by last activity; live via
  **client-level** `ThreadEvent.New/Update/NewReply` re-emission + `ClientEvent.Room`;
  `fetchRoomThreads()` per room to backfill the server-side list on open.
- **`ThreadList.tsx`:** ~190px strip left of the panel. Tiles: room / author /
  `(untitled)` title placeholder (future) / start time / text preview or an m.image
  thumbnail (`AuthedImage` w180/h90) / reply count / last-activity time. Per-tile
  expandable **stats** toggle (footer-right, `stopPropagation` so it doesn't open the
  thread): expands to posters / posts / media plus a per-user posts+media breakdown,
  walking root+replies. Caveat: counts reflect **loaded** events -- long unpaginated
  threads undercount until scrolled.
- **JSX-text gotcha:** `\u...` escapes are invalid in raw JSX text (valid only in
  string literals) -- oxc parse error. Use literal glyph characters in JSX children.

### Step 2.12 -- restacked message rows
`Row` (shared by main timeline AND thread panel): inline `[time][sender][body]` ->
**stacked** -- sender (bold) + time (small) on a header line, body indented 16px
below, reply pill under the body. Same-sender grouping not done yet.

### Step 2.13 -- full-width layout
`#root` dropped its fixed centered column -> `width:100%` left-aligned, so the
five-column shell uses the whole viewport.

**Committed:** `7f3105a` (layout), `55e37db` (threads + list + rows). New files:
`ThreadPanel.tsx`, `useThreadList.ts`, `ThreadList.tsx`.

---

## Session 2026-06-27 -- multi-image batches, gallery grid, resizable panels

### Step 2.14 -- multi-image posting + captions
`Composer` reworked: attaching (button or drop) now builds a **pending tray**
instead of firing immediately; `multiple` file select + multi-drop; each thumbnail
removable. On send, images upload + post sequentially, each its own `m.image` (Matrix
has no album event, so bmb/Element are unaffected). Typed text rides as a **caption
on the first image** via **MSC2530** (`filename` = real name, `body` = caption,
`formatted_body` for markdown) -- built as content + `sendMessage` (the
`sendImageMessage` helper can't set caption fields). Mid-batch failure stops and keeps
the unsent images + caption in the tray.

### Step 2.15 -- gallery grouping + grid render
Every batched image carries a dormant **`net.41chan.gallery`** hint
`{id, index, count, layout}`. `toItems` coalesces same-`id` images into one **gallery
item pre-sized to `count`**, each placed by `index`; null slots are placeholders
(pending/failed/interleaved). A run of <2, or interleaved/partial batches, fall back
to normal image rows (no reordering). `GalleryBody` renders three sender-chosen
layouts:
- **grid** -- fixed ~118px square cells, arranged by count: 2/3 in a row, 4 as 2x2,
  **5 as a double-height cell on the left + a 2x2 on the right** (3-col x 2-row
  template, cell-0 spans both rows; `width: max-content` so fixed columns aren't
  clipped).
- **stack** -- constant total height (300px), N full-width rows divide it.
- **strip** -- constant total width+height (360x280), N columns divide it.
`GalleryCell` fills its track (geometry lives in `GalleryBody`); static **pending-
glyph** background (inline SVG, swappable for a served PNG) with the thumbnail layered
over it; `AuthedImage` gained **`fill`** (object-fit cover) + **`transparentLoading`**
(renders nothing while loading so the glyph shows through until paint). Caption from
index-0 below the grid. Sender picks layout in the composer (picker shows for >=2
images); `toItems` reads it off the flag and stamps it on the item -- **viewer
override deferred** (renderer already takes layout as plain input, so a local toggle
layers on cleanly).

### Step 2.16 -- drag-resizable thread list + panel
`ResizeHandle` (5px `col-resize` bar, pointer-capture drag) on each panel's **left
edge**; widths lifted into `App` state, clamped (list 140-420, panel 280-640). Left-
edge drag = inverse of pointer dx (drag left -> wider); `main` (flex:1) absorbs it so
the member list stays fixed. **In-memory** (resets on reload) -- localStorage
persistence deferred.

### Notes
- **Anchored-edit lesson:** multi-line edits keyed off `cat -n` output kept missing on
  whitespace; bare unique single-line substrings (+ a `count==1` guard) are the
  reliable anchor for files not written in-session.

**Committed:** `267488e` (panel resize), `37ed078` (multi-image + caption + gallery
grid). No new files -- all edits to existing.

### Future ideas (raised 2026-06-27) -- thread-list evolution
Sized for whoever picks these up; none built. (#1/#3 lean on Matrix **account data**.)

1. **Star/pin threads to the top.** Smallest. Splits on where the star lives:
   *local* (a `Set` in `localStorage`, sort starred-first in `useThreadList`) is
   trivial; *portable* (stars follow the user to any client) stores a
   `net.41chan.starred_threads` **account-data** event -- same effort tier, syncs
   per-user across devices for free. **Lean portable.** Key must be the
   `(roomId, rootId)` pair, not just `rootId`.
2. **Repopulate active threads across logins** -- looks like a feature, is really a
   **protocol limitation**, and is the **highest-value** of the three. Root cause: the
   list is built from `room.getThreads()`, which only sees threads whose events are in
   the synced window -- so after a fresh login / cache clear, rooms not yet scrolled
   show **nothing**. Fix isn't "remembering"; it's **eager hydration on login**: walk
   joined rooms calling `room.fetchRoomThreads()` (the server-side `/threads` endpoint
   we already enabled) so the list reflects what the server knows. Cost = N requests
   across joined rooms on login -> wants **throttle/backoff + a loading state**.
3. **Containerize threads into user-arranged spaces** (sort / filter / group / custom
   buckets) -- the **big** one. Sort/filter on data already on hand (room, author,
   activity, starred, media-count) is incremental + buildable. User-defined buckets
   with custom drag/arrange means persisting a layout model (account data again) + an
   org UI = a project, not a step. **Scope down:** ship sort + filter on existing
   fields first; custom buckets are the moonshot.

---

## 2026-06-28 (session 2) -- invite UI, nav-tree investigation, hierarchy finding

Client-side work this session:

### Invite accept UI (built, committed `9c6cb49`)
`NavTree.tsx`: rooms/spaces with `getMyMembership() === 'invite'` render **bright
green + bold** (`#3bd16f`) with a click **"join"** affordance (`marginLeft:auto`).
Click -> `client.joinRoom(roomId)`; on success the tree auto-rebuilds via the
EXISTING `RoomEvent.MyMembership` listener in `useNavTree` (already subscribed -- no
hook change needed) and the row becomes a normal joined room. Failure -> red "retry".
`stopPropagation` so join doesn't also fire row-select.
- Covers BOTH cases: channel invites render in-tree; space invites render at top
  level (an invited space passes the `!childIds.has()` top-level filter in
  `buildNavTree`, so it already flows through as a top node).
- **Join-only for now.** Decline deferred (decline == `client.leave()` == reject;
  add later as a companion).

### Dev-only client exposure (committed `9c6cb49`)
`ClientContext.tsx` after `buildClient`: `if (import.meta.env.DEV) window.mxClient = c`.
Vite strips DEV-false branches from prod, so it never ships. Gives console access to
the live authenticated client for interactive debugging (room state, hierarchy,
membership).

### KEY FINDING -- getRoomHierarchy returns the full skeleton to space members
`client.getRoomHierarchy(spaceId, 50, 3)` returns the full space skeleton -- every
subspace AND channel, with names + join rules -- to a member of the space, even for
rooms that member hasn't joined. So the server exposes space structure to space
members regardless of per-room membership. This VALIDATES building the nav tree from
hierarchy structure, not just synced rooms.

### Nav-tree requirement + deferred design (NOT built -- next session opener)
Current `buildNavTree` sources children from `m.space.child` but only renders a child
if it's in `client.getRooms()` (sync) -- so a clean space-member-no-channels session
shows the space EMPTY (channels correctly hidden, BUT subspaces also hidden).
Requirement: **subspaces always visible; channels hidden unless joined (or invited).**
The fix is a HYBRID tree (deferred, designed):
- **Structure** from `getRoomHierarchy(spaceId)` (includes unjoined subspaces +
  channels with names). Async + paginated -> `useNavTree` must gain loading/error +
  caching (fetch on space-load, refresh on `m.space.child` change; membership overlay
  stays live from sync). Real refactor of the nav-tree DATA layer, not a filter.
- **Membership** overlaid from sync (`getMyMembership()`) for styling + the show/hide
  rule.
- **Render rule:** `room_type === 'm.space'` -> always show; room -> show only if
  joined/invited, else hide.

### Dev-environment lesson (cost real time -- recurred 4x this session)
Element and Technetium share dev origin `127.0.0.1:5173`, so they share browser
storage (same-origin policy: storage is per origin, not per app). A prior Element
session left `im.vector.*`/`io.element.*` account data + `m.direct` in that origin's
IndexedDB; Technetium then rendered THOSE rooms + DMs while the live token was a
different user. Ground truth: the homeserver showed the test user in ZERO rooms --
proving the tree was 100% stale local state, not a server leak. **Firefox private
windows do NOT fix this** -- all private windows share ONE private session/storage
pool (private browsing = "forget on close", NOT "isolate concurrent identities"). The
right tool is **Multi-Account Containers** (per-identity isolated storage) or a
separate browser. Test alts there, never the admin browser at the same origin.

---

## Session 2026-06-29 -- nav-tree hybrid (built)

Resolves the "next session opener" from 2026-06-28: the deferred hybrid nav-tree got
built. Structure now from the server hierarchy, membership from sync.

- **`buildNavTree(client, rooms: HierarchyRoom[])`** (`client/spaces.ts`) -- builds
  from `getRoomHierarchy` entries (which INCLUDE unjoined-but-visible rooms).
  `TreeNode` no longer assumes a live `Room`: carries `roomId`/`name`/`membership`/
  `joinRule` explicitly with `room: Room | null` (null when unjoined). Structure from
  `children_state`; membership via `client.getRoom()`.
- **`useNavTree` is async** -- returns `{ tree, loading }`. Roots discovered from sync
  (joined space rooms not parented by another joined space -- no hardcoded root id,
  supports a future 2nd top space). Per-root `getRoomHierarchy` paginated to
  completion via `next_batch`. CHEAP cache-overlay rebuild (re-reads membership/names
  off the cached skeleton -- instant, drives join feedback) vs EXPENSIVE refetch (re-
  pulls hierarchies); a membership change does both. `RoomStateEvent.Events` triggers
  refetch ONLY for `m.space.child`. Sequence counter discards superseded fetches.
  Keep-previous: never blanks mid-fetch.
- **Three-state render** (`ui/NavTree.tsx`), by `membership` + `joinRule`:
  - joined -> normal text (open room / toggle space).
  - joinable (invite, or unjoined restricted/public) -> solid green; click `joinRoom`
    then open.
  - knock (unjoined knock) -> green pill, dark text; click `knockRoom`, row shows
    'requested'. *(Superseded 2026-06-30 -- see nav-tree fixes.)*
  - Ripple-on-join: one-shot green CSS sweep when a row transitions into joined.
- Orphan rooms (DMs/direct-joins, absent from every hierarchy) -> 'Direct & other'
  group at the bottom.

**members.ts decoupled from the nav tree:** `client/members.ts` no longer calls
`buildNavTree`; it enumerates JOINED rooms directly (`getRooms()` filtered to `join`)
with its own space-vs-orphan partition. **Load-bearing decouple, do NOT re-couple:**
the tree now intentionally holds unjoined nodes with `room: null` (no membership/PL to
feed the honorific model); member-list correctness depends on iterating only real
joined rooms.

**Tooling -- typecheck command:** reliable typecheck is
**`npx --no-install tsc --noEmit -p tsconfig.app.json`** (or `tsc -b`). Bare
`tsc --noEmit` silently checks NOTHING on this project-references layout: root
`tsconfig.json` is a solution file (`files: []` + `references`), zero input files,
always "passes." `-p tsconfig.app.json` is the project that actually `include`s
`src/`. (Bare `npx tsc` also pulls a bogus package -- always `--no-install`.)

Deferred: `buildNavTree` walks every joined non-hierarchy room into 'Direct & other'
unconditionally -- fine now, needs grouping/lazy render at DM scale.

---

## Session 2026-06-30 -- nav-tree fixes (post-open)

Real usage surfaced two nav-tree regressions.

### Invited/joined top-level spaces overlaid from sync (`b610e80`)
The hybrid tree fetched `getRoomHierarchy` only for JOINED roots, so a user invited to
the ROOT space (membership `invite`) got an empty tree -- a regression from the old
all-rooms iteration. Fix: `buildNavTree` overlays top-level spaces with membership
`invite` OR `join` from sync that the hierarchy didn't surface (independent of the
fetch). Also covers the post-accept window before the refetch lands (no flicker-to-
empty).

### Knock rooms de-emphasized (`b43ae4e`)
Supersedes the 06-29 render: knock was a green pill with dark text -- too loud. Now
plain **darker-green text** (`#2b9450`), normal weight, transparent bg, normal hover.
Joinable stays bright green (`#3bd16f`); shade alone separates join (bright) from
knock (dark), no fill.

---

## Session 2026-06-30 -- media viewer (lightbox): enlarge, save, in-gallery nav

Full-screen image viewer, built on the inline image rendering (Step 2.9) and the
gallery grid (Step 2.15). Commit `8e38f6e`; deployed to `tc.41chan.net`.

### Media viewer -- click-to-enlarge + save
- `src/ui/Lightbox.tsx` (new) -- `LightboxProvider` + `useLightbox()`, mounted ONCE at
  App root (`src/App.tsx`) so any descendant opens it with no prop-drilling. Matters
  because `Row` is shared by the timeline AND the thread panel (`ThreadPanel` imports
  `Row`) -- one provider covers both.
- Full-res: reuses `fetchMediaObjectUrl(client, mxc)` (media.ts) with NO width param
  (the inline path passes width=320/360 for thumbnails; the viewer omits it). Same
  authed bearer/gateway path -- no new fetch machinery.
- Object-URL lifecycle owned by the provider: fetch on open/navigate, revoke the prior
  blob on change + close. The blob is RETAINED so Save reuses it -- no second round-
  trip.
- Save = synthetic `<a download=filename>` at the already-fetched object URL.
  Filename: `content.filename` (MSC2530 caption case) -> `body` -> mxc mediaId, with an
  extension from `info.mimetype` when the name lacks one (`imageMeta()` in
  Timeline.tsx).
- Dismiss: backdrop / Close button / Escape; image + toolbar clicks stopPropagation.
  `AuthedImage` already exposed `onClick` (+ pointer cursor) -- wired at the single-
  image `m.image` branch in `Row` and in `GalleryCell`.

### In-gallery prev/next
Scoped to WITHIN the clicked gallery (cross-timeline nav deferred).
- Viewer holds an ordered SET + index: `open(items: LightboxItem[], startIndex)`. A
  single image is a one-element set, no arrows (`hasNav = items.length > 1`).
- `GalleryBody` (owns `cells`) builds the set: `present` = non-null valid-mxc cells in
  order + a `presentIndexByCell` map; each cell's `onOpen` opens the whole batch at
  that cell's position -- clicking the 3rd opens ON the 3rd, and prev/next walk only
  REAL images (pending/failed slots skipped, not shown as blanks).
- `GalleryCell` decoupled from the lightbox (takes `onOpen?`, no `useLightbox()`) --
  the component that owns the data owns the open call.
- Controls: prev/next buttons + an `n / N` counter (only when >1), ArrowLeft/ArrowRight
  keys, clamp at the ends (buttons disable + dim, no wrap).

**Files:** new `src/ui/Lightbox.tsx`; edits `src/App.tsx` (provider mount),
`src/ui/Timeline.tsx` (Row onClick, `GalleryCell`/`GalleryBody` nav, `imageMeta()`).
`tsc -b` clean.

**Deferred:** cross-timeline nav; save directly from an inline thumbnail (save
currently lives inside the viewer).

---

## 2026-07-02 -- Media direct-from-storage, timeline UX, thread list rebuild

**Media.** fetchMediaSrc (client/media.ts): full-size images resolve
through the media gateway to a short-lived direct download URL returned as
JSON, assigned straight to <img src> -- no blob, no CORS on the byte leg
(a 302 approach failed: browsers taint Origin to "null" following
cross-origin redirects inside fetch). Thumbnails keep the authed blob
path. Unified { src, revoke } contract; AuthedImage AND Lightbox
converted -- the lightbox was the missed second caller (JSON blobbed into
an <img> renders only alt text). Per-mxc in-memory URL memo (reuse while
>60s TTL remains) so gallery prev/next and scrollback re-views hit the
browser cache instead of re-downloading full originals.

**Timeline.** Initial back-fill to 60 events on room open. Follow-mode
scrolling: pinned to bottom through late layout shifts (async image
paints, back-fill landing) via scroll listener + ResizeObserver;
disengages when the user scrolls up; load-older preserves position via
prepend anchoring. A one-shot initial-scroll flag was insufficient -- the
back-fill prepend raced it; follow-mode makes the whole class moot.

**Room header into Timeline.** Room name + Load older + Threads toggle now
render inside Timeline; the app-level header was removed. Rationale: a
self-contained room view is the unit for future multi-window / popped-out
rooms.

**Thread list rebuild.** Normalized ThreadListItem model; scope (this room
/ all rooms, per-room default) and sort (latest / created / replies) as
pure functions. Stats dropdown replaced by an inline cluster (posts /
media / posters) with hover-or-tap per-user breakdown. SDK gotcha:
room.fetchRoomThreads() silently no-ops unless
room.createThreadsTimelineSets() has run first (the deposit is
null-chained) -- threads beyond the sync horizon never appeared, and an
empty catch hid it. Initialize-then-fetch; backfill failures now warn.

Next: favorites, user-default prefs, favorites filter.

---

## 2026-07-15 -- Thread Cards v1: draggable, live, animated thread list (overnight auto run)

Turned the thread-list rows into physical-feeling **cards**: one shared FLIP
reorder system, live per-card stats with rate-limited "pop", auto-resort
etiquette, and hand-rolled drag-to-reorder with a persisted custom order. Run
UNATTENDED with per-step self-verification (typecheck + eslint + `tsc -b` build)
gating each commit; visual/interactive checks are logged as PENDING OPERATOR
VERIFICATION below (never claimed as passing without eyes). No new dependencies
(D4 honored -- no dnd-kit).

New files: `src/ui/flip.ts`, `src/ui/pop.ts`, `src/ui/threadOrder.ts`,
`src/ui/threadDrag.ts`, `src/ui/threadOrderStore.ts`. Edited: `src/ui/ThreadList.tsx`.
`src/client/useThreadList.ts` intentionally UNCHANGED (custom order is a
presentation concern; see D-tc01).

### Per-step summary
- **Step 0 -- recon/gate.** Baseline typecheck clean; no drift from the 2026-07-02
  model; D5 stubs (`favorite`, `threadListDefaults()`) confirmed present. Sort seam
  is `SORTERS` in useThreadList; card identity is the `(roomId, rootId)` pair.
- **Step 1 -- FLIP utility** (`flip.ts`). `captureRects`/`playFLIP` + a
  `useFlipList(containerRef, orderKey)` hook. Measures in CONTAINER-CONTENT
  coordinates so a scroll between capture and play isn't mistaken for movement;
  batched read/write with a single forced reflow (no thrash, D2); cleanup uses a
  setTimeout failsafe (G-04f01d). Wired into the existing sort-mode switch.
- **Step 2 -- live stats + pop** (`pop.ts`). Card memoized with a FIELD-LEVEL
  comparator (the list rebuilds all item objects on every ThreadEvent, so a shallow
  ref-compare wouldn't isolate re-renders). `usePopOnIncrease` pulses a card on a
  last-activity increase, rate-limited to one pop / card / 2s, applied to an INNER
  element so pop-scale never fights FLIP-translate on the outer card.
- **Step 3 -- auto-resort etiquette** (`threadOrder.ts`, D3). Decouples DATA order
  from DISPLAY order: while the pointer is over the list (even parked) or
  scrolling, the on-screen order is frozen and each slot rebinds to the latest item
  (stats/pops stay live); ~1.5s after the pointer leaves, the live order is adopted
  and FLIP shuffles once. Never yanks a card out from under the pointer.
- **Step 4 -- drag core** (`threadDrag.ts`, D4 hand-rolled). Pointer-capture,
  5px engage threshold (plain click still opens the thread), lerp-follow "weight",
  live sibling displacement by the dragged card's height projected from static
  centers. FLIP is suppressed for the gesture via a `FlipControl` handle; on drop
  the new order commits (switching to custom mode) and the card settles finger->slot
  via WAAPI, then FLIP is rebaselined.
- **Step 5 -- drop physics + cancel + autoscroll.** Overshoot settle; Escape or a
  release far outside the list springs the card back with no reorder; edge
  autoscroll with the scroll delta folded into the follow target so the projected
  index stays correct in content space while scrolling.
- **Step 6 -- custom mode + persistence** (`threadOrderStore.ts`). Per-scope
  localStorage under `net.41chan.thread_order:<scopeKey>` (D5 naming, `(roomId,
  rootId)` flip-id lists). Reload restores custom mode; new/unsaved threads sort to
  the TOP with a "new" badge until the next drag re-saves the order (O3).
- **Step 7 -- polish + reduced-motion.** `prefers-reduced-motion`: FLIP shuffles
  become opacity crossfades; pop becomes an accent-color blink; drag follows
  directly (no lerp weight, no tilt) and settles/cancels without spring.

### Open-question resolutions (adopted brief recommendations)
- **O1** -- dragging in a non-custom sort SILENTLY switches to custom (baseline =
  the current visual order captured at drag start), no prompt. The `<select>`
  gaining a "Custom" entry is the mode indicator.
- **O2** -- custom order persists PER-SCOPE ("this room" vs "all rooms" independent).
- **O3** -- new arrivals in custom mode go to the TOP, marked "new".

### DRAFT fourier-phase nodes (for later canonical minting)
- **D-tc01 (decision).** Thread-list order is a two-layer model: the data hook
  (`useThreadList`) owns the three data SORTS; the UI layer owns the CUSTOM
  arrangement, the freeze/auto-resort overlay, and new-thread placement. Custom is
  a UI `SortMode`, not a data sort. Keeps the reusable data hook free of
  presentation policy.
- **D-tc02 (decision).** One FLIP system animates every order change (sort switch,
  scope switch, idle-released auto-resort, drag settle). The drag layer temporarily
  cedes control of transforms to itself via a shared `FlipControl` (setDragging +
  recapture) rather than forking a second animation path.
- **G-tc01 (gotcha).** This project's ESLint runs React-Compiler-aware rules that
  TypeScript does NOT enforce: `react-hooks/refs` (no ref `.current` access during
  render) and `react-hooks/set-state-in-effect` (no synchronous setState in an
  effect body). Order-memory that must survive renders therefore can't be a
  render-mutated ref, and can't be snapshotted via a `[dep]`-keyed setState effect.
  Working pattern: drive setState from EVENT HANDLERS / timeouts, and mirror render
  values into a ref via a no-dep effect (ref writes in effects are allowed) so
  handlers read current values. Always run eslint, not just tsc -- all of these
  pass `tsc --noEmit`.
- **G-tc02 (gotcha).** `getBoundingClientRect()` reflects active CSS transforms, so
  measuring a dragged card's "resting" slot must happen AFTER its drag transform is
  cleared, not before -- otherwise the settle starts from the finger position twice.
- **G-tc03 (observation, not this mission's doing).** `src/client/useThreadList.ts`
  on main already violates `react-hooks/set-state-in-effect` (`rebuild()` in the
  subscription effect). Pre-existing; a full-project `npm run lint` will flag it
  independently of Thread Cards. Left untouched this session.

### PENDING OPERATOR VERIFICATION (visual/interactive -- not self-runnable)
Each needs eyes (and a 2nd Multi-Account-Container identity where noted):
- Sort/scope switch visibly FLIP-shuffles surviving cards (~200ms ease-out).
- Post from a 2nd identity: stat ticks, exactly one pop, siblings do NOT re-render
  (React DevTools highlight); a burst within 2s pops once.
- Pointer parked on the list: new activity pops but does NOT move cards; on leaving,
  cards shuffle within ~1.5-2s.
- Drag feel: lift (scale/shadow/tilt/weight), live sibling displacement, plain click
  still opens, no text selection during drag, overshoot settle, Escape/outside
  cancel springs back, edge autoscroll.
- Reorder survives reload; sort away+back restores custom; per-scope orders
  independent; new-thread "new" badge at top clears after a drag.
- Reduced motion emulated in devtools: crossfades/blinks, drag without spring.

### Deferred (not built this session)
- **Touch reorder** -- mouse/pen only in v1 (distinguishing touch-drag from
  touch-scroll needs `touch-action: none` on cards, which breaks list scroll). Touch
  still scrolls the list normally.
- **Keyboard-accessible reorder** -- deferred per the feel spec.
- **v2 portable order** -- `net.41chan.thread_order` account-data (the localStorage
  key is namespaced to match, so it's a move not a rename).

---

## 2026-07-15 -- Room-list enrichment (overnight auto run, branch room-list-enrichment)

Enriched the left nav (`NavTree`) into a live, iconified, notification-aware room
list with per-room right-click controls. Run UNATTENDED with per-step
self-verification (tsc + eslint + build) gating each commit; visual/interactive
checks are logged PENDING below. Branched from main (independent of the parallel
thread-cards-v1 branch).

New files: `src/client/useRoomNotifications.ts`, `src/ui/roomListSettings.ts`,
`src/ui/RoomListSettingsProvider.tsx`, `src/ui/reducedMotion.ts`,
`src/ui/RoomContextMenu.tsx`. Edited: `NavTree.tsx`, `App.tsx`, `main.tsx`,
`index.css`, dependency manifests. New dep: `@fontsource/space-grotesk`.

### Per-step summary
- **P1.1 -- techy font.** Space Grotesk (techy + high readability), imported in
  `main.tsx`, surfaced as the swappable CSS var `--tc-ui-font` (applied to the
  nav; the future settings UI changes it in one place). Recorded in
  CLIENT_MANIFEST.md + DEPENDENCIES.md.
- **P1.2 -- settings store.** `net.41chan.room_list_settings` in localStorage via
  a context/provider: animationsEnabled, favorites, per-room icon overrides,
  per-room mutes. Context+hook in a `.ts`, provider in a `.tsx` (fast-refresh
  split, see G-rl01).
- **P1.3 -- notification data.** `useRoomNotifications` -> Map roomId ->
  {total, highlight} from `room.getUnreadNotificationCount(...)`, refreshed
  (debounced) on sync / timeline / receipt / unread-notifications events.
- **P1.4 -- icons + spacing.** A `RoomIcon` left of each name: user override
  emoji -> room/space avatar (via AuthedImage) -> generated initial. Rows given
  roomier height (28px) and gap while staying compact.
- **P1.5 -- unread treatment.** Unread rooms get an orange glow + "(N)"; a ping
  (highlight>0) adds an orange "@" and a pulse that travels the name letter by
  letter (staggered per-glyph CSS animation, ~moderate). Muted rooms render
  plain. Orange lives in CSS vars (--tc-unread*).
- **P1.6 -- fluid collapse.** Space children collapse/expand by animating
  `grid-template-rows: 1fr <-> 0fr` (fluid to auto-height, no measurement).
  Favorited descendant rooms stay pinned/visible while a space is collapsed, and
  the collapsed space header inherits an aggregated unread badge (sum of
  descendant rooms, muted excluded).
- **P1.7 -- right-click menu.** `RoomContextMenu` (portal, closes on
  outside-click/Escape): favorite/unfavorite, notification Mute + Snooze
  1h/8h/24h + Unmute, icon picker (preset emoji + custom input) + clear, and
  Leave room/space (two-click confirm).
- **P1.8 -- master toggle + reduced-motion.** A room-list Animations ON/OFF
  toggle (seed for the settings UI) gates every pulse/glow-motion/collapse
  animation; `prefers-reduced-motion` is also honored (both fold into one
  `animate` flag). Static unread indicators (glow, count, @, badge) remain when
  animation is off so information is never lost.

### Open-question resolutions / Claudecisions
- Favorites and mutes are LOCAL (localStorage) for v1. Portable lifts deferred:
  favorites -> `m.favourite` room tag; mute -> server push rules. Mute currently
  suppresses THIS client's visual treatment (glow/count/pulse and parent
  aggregation); it does not yet silence server-side pushes. FLAGGED.
- Icons are a LOCAL per-room visual override (does not change the room's real
  avatar for others) -- matches the devlog's "customize name" future-idea intent.

### DRAFT fourier-phase nodes
- **D-rl01 (decision).** Room-list client-preferences (animations toggle,
  favorites, icon overrides, mutes) live in ONE localStorage-backed context
  (`net.41chan.room_list_settings`), the same local-first -> portable path as
  thread order. Keeps all row-level UI state reactive from a single source.
- **D-rl02 (decision).** Fluid collapse uses the CSS `grid-template-rows`
  0fr<->1fr transition rather than JS height measurement -- animates to auto
  height with no ResizeObserver and no fixed-height assumptions.
- **G-rl01 (gotcha).** A React context module that exports BOTH a hook and its
  Provider component trips `react-refresh/only-export-components`. Split it: put
  the context object + hook + types in a `.ts` (no component export -> rule
  inactive) and the Provider in its own `.tsx`. (The old `ClientContext.tsx`
  predates this lint and carries the violation; do not copy it as a template.)
- **G-rl02 (gotcha).** Reading notification counts in a `useState`-map hook must
  not seed state with a synchronous setState in the effect body
  (`react-hooks/set-state-in-effect`). Seed via a lazy useState initializer and
  do the first compute through the same debounce timer as updates (setState in a
  timer callback is allowed).

### PENDING OPERATOR VERIFICATION (visual/interactive)
- Icons render left of names (override emoji / avatar / initial); rows readable
  and compact; Space Grotesk visibly applied.
- Unread: orange glow + (N); ping shows @ + a pulse traveling letter-by-letter at
  a moderate pace; muted room shows nothing.
- Collapse/expand animates fluidly (not instant); favorited rooms stay visible
  under a collapsed space; collapsed space header shows the aggregated badge.
- Right-click menu: favorite toggles (star + stays-visible-when-collapsed), mute /
  snooze suppress the treatment, snooze auto-expires, set/clear icon works, Leave
  (two-click) removes the room.
- Animations OFF toggle + reduced-motion: no pulse/collapse animation, but static
  unread indicators remain.

### Deferred / flagged
- Server-side mute (push rules) and portable favorites (`m.favourite` tag) -- v2.
- Snooze expiry refresh is best-effort (re-evaluated on the next notif event /
  interaction; no dedicated timer) -- a visual could linger briefly past expiry.
- Avatars fetch per-row through the media gateway; fine at current room counts,
  may want batching at scale.

---

## 2026-07-15 -- Spatial mode (overnight auto run, branch spatial-mode)

A visual "canvas" mode for a room: participants pick a position, their
avatar/name travels there, speech shows as bubbles attached to avatars, and the
normal chat log + composer stay below. Run UNATTENDED, self-verified per step
(tsc/eslint/build); the canvas visuals and multi-user behavior need eyes / a
second live client (flagged PENDING). Branched from main (independent of the
parallel thread-cards-v1 and room-list-enrichment branches).

New files: `src/client/useSpatialPositions.ts`, `src/client/useSpatialBubbles.ts`,
`src/ui/SpatialCanvas.tsx`, `src/ui/spatialSettings.ts`, `src/ui/SpatialView.tsx`.
Edited: `src/client/useTimeline.ts` (filter + incidental fix), `src/App.tsx`.

### Per-step summary
- **S2.1 -- position transport.** `useSpatialPositions`: each participant's
  position is a normalized (x,y) broadcast as a custom TIMELINE event
  (`net.41chan.spatial.position`). Chosen over state events because custom
  timeline events are allowed at PL0, while state events usually need PL50 --
  regular users must be able to move. Own position is also persisted locally per
  room (renders immediately, survives re-entry). Sends are throttled (trailing).
  `useTimeline.toItems` filters `net.41chan.spatial.*` out of every chat log.
- **S2.2 -- canvas.** `SpatialCanvas`: techy grid background, click anywhere to
  place yourself, avatar "pucks" (image / initial / color) that travel to their
  position with a CSS transition (reduced-motion disables the travel). Names
  under each puck; the self puck is ringed.
- **S2.3 -- bubbles.** `useSpatialBubbles`: a live message pops a speech bubble
  on the sender's avatar, auto-expiring on a readability-scaled timer (longer
  text lingers). Backfill/scrollback events are ignored so entering a room
  doesn't burst stale bubbles.
- **S2.4 -- backdrop + avatar.** `spatialSettings` (local): per-room backdrop
  image (rendered beneath the grid) and per-user avatar override (an emoji on
  the puck). Right-click your own puck -> avatar picker.
- **S2.5 -- integration.** `SpatialView` = header (room name; right-click ->
  change backdrop; + Exit) / canvas / the unchanged chat log as a sizeable panel
  / composer. `App` gains a per-session "Spatial mode" toggle on the room view.

### Claudecisions / flags
- Transport is timeline events (PL0-safe) filtered from logs; a state-event or
  EDU transport is a v2 refinement. Multi-user rendering is wired but UNVERIFIED
  (needs a second live client) -- FLAGGED.
- Backdrop + avatar overrides + own position are LOCAL (localStorage). Sharing a
  backdrop as room state, or the avatar as the real Matrix avatar, is deferred.
- **Incidental fix:** `useTimeline` had a pre-existing
  `react-hooks/set-state-in-effect` violation (`refresh()` in the effect body);
  since this step edits the file for the log filter, the reset was moved into a
  `queueMicrotask` (same frame, lint-clean) with a cancellation guard. Behavior
  unchanged; the file is now lint-clean.

### DRAFT fourier-phase nodes
- **D-sp01 (decision).** Ephemeral per-user spatial data (position) rides the
  TIMELINE as a custom event, not room state -- the only transport a PL0 user can
  actually write. Consumers filter `net.41chan.spatial.*` from message logs.
- **G-sp01 (gotcha).** `client.sendEvent` is typed to known event names, so a
  custom event type must be sent through a loosely-typed alias
  (`as unknown as (roomId, type, content) => Promise<...>`), not a bare string.

### PENDING OPERATOR VERIFICATION
- Toggle Spatial mode: canvas with grid renders; click places your avatar; it
  travels smoothly; name shows; chat log + composer usable below.
- Send a message: a bubble appears on your avatar and fades after a few seconds.
- Right-click room name -> set a backdrop URL: image shows beneath the grid;
  Remove clears it.
- Right-click your avatar -> pick an emoji: puck shows it; Reset restores.
- Multi-user (NEEDS 2ND CLIENT): a second identity's position + bubbles appear
  and their avatar travels. UNVERIFIED this session.
- Reduced motion: no travel transition.

### Deferred / flagged
- Multi-user verification; state-event/EDU transport; shared backdrop; drag-to-
  move (currently click-to-place); presence/idle fade of absent users; avatar
  images (only emoji override in v1, plus the real Matrix avatar when set).

---

## 2026-07-16 -- Post-deploy bugfix pass (thread cards / room list / spatial)

The three 2026-07-15 features shipped to production (tc.41chan.net, release
399de84) after a round of live-testing fixes. Each fix was made on its feature
branch, verified (tsc/eslint/build), merged to main, and deployed; the feature
branches were then pruned (trunk-based -- branch fresh off main next time). An
earlier consolidated note was lost with a throwaway integration branch, so this
is the canonical record.

Fixes:
- **Threads un-enterable.** The drag hook called setPointerCapture on pointerdown,
  which suppresses the following `click` in Chromium -- every press read as a drag
  and tiles never opened. Capture now happens only once the drag ENGAGES past the
  threshold; a plain click never captures and opens the thread.
- **Unread indicators frozen.** The base client never sent read receipts, so a
  room's unread count (and the room-list glow/ping) stayed at its login value and
  viewing never cleared it. New `useReadMarker` sends an unthreaded read receipt
  for the latest sent event on room open and on new live events while the room is
  the visible, open one (tab-visibility gated).
- **Avatars didn't load.** The media gateway authorizes booru content and 403s
  avatars ("not authorized for this media"), which aren't booru content. Avatars/
  chrome now load via the homeserver's Matrix authenticated-media endpoint
  (`/_matrix/client/v1/media/thumbnail`) with the access token; message images stay
  on the gateway. `AuthedImage` gained `viaHomeserver` + a `fallback` (degrade to
  an initial); new `media.ts` helper `fetchHomeserverThumb`.
- **Spatial move threw.** `client.sendEvent` was called through a detached alias so
  `this` was undefined (`this.addThreadRelationIfNeeded`) and it threw on every
  move -- positions never broadcast. Bound to the client.
- **Spatial positions rejected.** Positions were sent as [0,1] floats -> Matrix
  `M_BAD_JSON` "Bad JSON value: float". Now sent as integer permyriad [0,10000] and
  divided back to [0,1] on read.
- **Read-receipt 400.** `useReadMarker` was receipting a `~`-prefixed local-echo /
  unsent event (400). It now walks back to the latest fully-sent event with a real
  id, skipping local echoes and our own `net.41chan.spatial.*` presence events.

### DRAFT fourier-phase nodes
- **D-bf01 (decision).** Media splits by kind: booru CONTENT (message images) goes
  through the fourier-auth media gateway; CHROME (avatars, and other standard
  Matrix media the gate isn't meant to authorize) goes through the homeserver's
  Matrix authenticated-media endpoint with the access token. `AuthedImage`'s
  `viaHomeserver` selects the path.
- **G-bf01 (gotcha).** Calling `setPointerCapture` inside pointerdown suppresses the
  element's subsequent `click` in Chromium. For click-vs-drag, capture only when a
  real drag engages (past the movement threshold), never on pointerdown.
- **G-bf02 (gotcha).** A read receipt for a local-echo / unsent event (a
  `~`-prefixed transaction id, or non-null `MatrixEvent.status`) 400s. Only receipt
  fully-sent events (status null, real id).
- **G-bf03 (gotcha).** `client.sendEvent` uses `this` internally
  (`this.addThreadRelationIfNeeded`); a detached reference throws. Bind it to the
  client, or call as `client.sendEvent(...)`. Supersedes G-sp01's cast-only advice.
- **G-bf04 (gotcha).** Matrix canonical JSON forbids floats -- a float in event
  content 400s with `M_BAD_JSON` "Bad JSON value: float". Encode fractional data as
  scaled integers (e.g. positions as permyriad 0..10000).

---

## 2026-07-16 -- Domain mode, part 1 (branch domain-mode, solo run)

Start of a multi-goal UX pass renaming "spatial mode" to **domain mode** and
building it out: canvas customization (backgrounds), interactables, position/
object persistence, and an avatar right-click menu + profile. Run solo, self-
verified per step (tsc / eslint on changed files / build). One dev branch
(`domain-mode`), one commit per step. This entry covers Steps 1-3; Steps 4-6
are scoped below for the next run.

### Fourier name registry (logged as requested)
- **fourier-transform (NEW).** Named this session as "a capstone project for
  isolating and manipulating UI elements in a given operating environment." The
  UI-manipulation module that domain-mode's background Transform UI seeds
  (animated dotted selection, resize/rotate handles, per-object button overlays
  -- "the UI of the UI builder") is a *consumer library of fourier-transform*.
  Build rule: PORTABLE, destined for its own repo; every tunable (dotted-line
  shift frequency, handle marker size/shape, button-overlay style, toggle look)
  reads from a config var, never hardcoded.
- **fourier-signature (existing).** Identity-assertion layer. Binds to the
  profile module (Goal 4): the future "own your profile across platforms".
- **fourier-resonance (existing).** Portable preference/values organizer;
  adjacent to the portable-UI-config idea, not built here.
- New canonical TERMS: "domain" = the user-interactible canvas; "domain mode" =
  the feature; "roompos" = the single-source-of-truth position system (its own
  project); the portable UI-manipulation module remains unnamed (feeds
  fourier-transform).

### Per-step summary
- **Step 1 -- rename.** Files/components/hooks `Spatial*` -> `Domain*`; button
  "Spatial mode" -> "Expand Domain", "Exit spatial" -> "Collapse Domain", header
  "* domain". Wire + storage namespace (`net.41chan.spatial.*`, localStorage
  keys) kept STABLE -- protocol/persistence identifiers already in production.
- **Step 2 -- roompos SSOT.** `useDomainPositions` becomes the single source of
  truth: canonical positions are normalized [0,1] (scale-free -- each renderer
  projects onto its own rect, so multiple UI scales agree). Added a `present`
  flag to the position event: entering the domain re-asserts present:true at the
  saved spot; collapsing releases present:false at the last spot (effect
  cleanup). Absent users render desaturated/dimmed at their saved spot -- the
  "spot saver". Wire flag defaults true (pre-flag clients read as present).
- **Step 3 -- Domain Options panel.** Header "Options" button opens a panel.
  User: "Show backgrounds" toggle (local per-user display pref, default on;
  hides the backdrop layer on this screen only). Admin (PL >= 50): "Set
  background..." (opens the existing backdrop menu for now) + "Remove
  background". Admin gate lives in a non-component module (`domainRoles.ts`:
  `DOMAIN_ADMIN_PL`, `isDomainAdmin`) shared with the future avatar force-
  collapse.

### Claudecisions
- **CD-1 -- one dev branch, staged commits (not parallel branches).** The goals
  share the same surface (DomainView/DomainCanvas) and two foundations (roompos
  SSOT, Options panel), so parallel branches would collide for no isolation
  benefit; prior parallel work already lost a note to a throwaway integration
  branch. Read-only research may still fan out.
- **CD-2 -- rename code symbols but NOT wire/storage keys.** `net.41chan.spatial.*`
  and localStorage keys stay; renaming them is a breaking migration that orphans
  deployed clients' data for zero user benefit. Historical-name comment left at
  the event const.
- **CD-3 -- collapse desaturation deferred out of the rename into Step 2**, since
  it depends on the roompos SSOT (its own project, flagged "important to get
  right").
- **CD-4 -- admin/mod threshold = PL >= 50**, matching the state-write power an
  admin needs to actually change a domain for everyone; centralized in
  `domainRoles.ts` so one var retunes every gate.

### DRAFT fourier-phase nodes
- **D-dm01 (decision).** roompos canonical unit is NORMALIZED [0,1], never
  pixels -- one truth, many projections. This is how a position stays consistent
  across UI surfaces at different scales; renderers project at read time.
- **D-dm02 (decision).** Domain presence ("here" vs "was here") rides the SAME
  PL0 timeline position event via a `present` boolean, not a separate channel.
  Entry asserts true, collapse (effect cleanup) asserts false; absent = show the
  saved spot desaturated. Boolean is canonical-JSON-safe (only floats 400).
- **D-dm03 (decision).** The portable UI-manipulation module (feeds
  fourier-transform) reads every tunable from a config var. Non-negotiable for a
  clean later lift into its own repo.
- **G-dm01 (gotcha).** A `.tsx` file that exports a component AND a plain
  const/function trips eslint `react-refresh/only-export-components`. Put shared
  constants/helpers in a non-component module (e.g. `domainRoles.ts`).

### PENDING OPERATOR VERIFICATION (needs the running app; 2nd client for multi-user)
- Expand Domain / Collapse Domain labels; header reads "* domain".
- Collapse then re-open from a 2nd identity: the collapsed user shows
  desaturated at their last spot; on their re-entry they un-desaturate.
- Options -> "Show backgrounds" off: backdrop hidden on this screen only.
- Options admin section only visible at PL >= 50; "Remove background" clears.

### Next run -- Steps 4-6 (scoped, not yet built)
- **Step 4 -- background upload + Transform UI (the portable module).** Options
  "Set background" toggles the whole domain into an image drop-box; disable the
  current background; image sits BEHIND users and the grid. Left-drag to move,
  mousewheel to scale, arrows to nudge. `T` opens the Transform UI: animated
  dotted selection + square handles, free transform. Bottom-left button strip:
  "Oops" (undo one step; double-click = reset to pre-transform), "H|H"
  (h-mirror), "V/V" (v-mirror) as momentary press-and-return buttons, "4:3->4:3"
  (snap to original aspect ratio) as a lit/greyed TOGGLE, then a red Cancel and
  green Apply. After Apply, stay in interact mode with the transformed image.
  Bottom-right floating "Cancel" / "Set Background". Build portable, all tunables
  via a config var (feeds fourier-transform).
- **Step 5 -- media-post objects + TTD.** A media post in domain mode spawns
  thumbnail-card objects from the sender's avatar; cards persist on the canvas
  and click through like the inline image. Time-to-depop (TTD) control near the
  grid options: a box defaulting to 60, clears to a blinking `#`-cursor on click,
  shows "Hit Enter To Confirm" on input, restores prior focus on Enter. Range
  1..600s (hard cap). Objects visible to anyone who joins within the TTD window;
  TTD eventually scales with power level.
- **Step 6 -- avatar right-click menu + profile.** Right-click another user's
  puck -> menu. Non-admin: "Inspect" (basic profile popover: avatar, user:server
  -- scoped as the seed of a full profile module, future fourier-signature
  ownership). Admin/mod (reuse `isDomainAdmin`): "Force-collapse" (kick the user
  out of the visible space).

---

## 2026-07-16 -- Domain mode, part 2 (Step 4a: background upload)

Branch `domain-mode` continued. Delivered a working uploadable / movable /
scalable / persistent domain background, built on the first slice of the
portable transform module. Self-verified (tsc / eslint-on-changed / build).

New files: `src/ui/uitransform/transform.ts` (portable), `src/client/
useDomainBackground.ts`, `src/ui/DomainBackgroundEditor.tsx`. Edited:
`media.ts` (+`fetchHomeserverMedia`), `DomainCanvas`, `DomainView`,
`DomainOptions`.

### What shipped
- **Portable transform seed (`uitransform/transform.ts`).** Scale-free
  `Transform` (normalized center tx/ty, width-multiplier `scale`, rotation,
  flipH/V), `transformToStyle` CSS projection, canonical-JSON wire codec
  (permyriad/milli ints; bools ok), pure ops (`nudge`/`scaleBy`/`mirrorH/V`).
  Zero Matrix/Tc specifics -- this is the library fourier-transform will
  consume. Config-of-tunables (`config.ts`) lands with 4b's visual chrome.
- **Shared background as room state** (`net.41chan.domain.background`, single
  state key): admin sets `{ url: mxc, ...transformWire }`; everyone renders it.
  Non-admin state write 403s (caught). Precedence over the legacy local backdrop
  URL. `showBackgrounds` pref still gates per-user display.
- **Background media path.** Backgrounds upload via `client.uploadContent`
  (standard Matrix media, NOT booru content), so they render through the new
  `fetchHomeserverMedia` (homeserver authenticated-download), NOT the
  fourier-auth gate (which 403s non-booru media -- D-bf01).
- **Editor.** Options "Set background" -> whole domain becomes a drop-box; pick/
  drop -> drag to move, wheel to scale, arrows to nudge, image behind the grid
  (z0) with a transparent capture layer (z60); Cancel / Set Background. `T`
  routes to a callback for 4b.

### Claudecisions
- **CD-5 -- 4b free-transform stays scale-free via width-fraction + aspect
  ratio, NOT container-relative sx/sy.** A naive non-uniform model (independent
  x/y scale as fractions of the container) is NOT resolution-independent: the
  same pair renders a different visual aspect at different container aspect
  ratios, breaking the roompos SSOT principle (D-dm01). So 4b extends `Transform`
  with a display **aspect ratio** `ar` (pixel width:height, container-
  independent) rendered via CSS `aspect-ratio`; `ar` unset == natural (height
  auto). Free resize edits width `w` and `ar`; the "4:3->4:3" toggle snaps `ar`
  back to the image's natural ratio (captured on image load). Uniform wheel/
  handle keeps `ar`. Rotation + flips unchanged. *Against container-relative
  sx/sy:* not scale-free. *Against uniform-only scale:* can't satisfy "transform
  freely".

### DRAFT fourier-phase nodes
- **G-dm02 (gotcha).** React Compiler lint (`react-hooks/refs`) forbids writing
  `ref.current` during render (the "latest value" mirror pattern). Do it in an
  effect: `useEffect(() => { ref.current = x }, [x])`.
- **G-dm03 (watch).** React attaches `onWheel` as a passive listener, so
  `e.preventDefault()` inside it may be ignored/warn. Harmless here (the domain
  canvas has `overflow:hidden`, nothing to scroll), but if wheel-scale ever
  fights page scroll, attach a native non-passive wheel listener via a ref.
- **D-dm04 (decision).** The domain background is SHARED room state, not a local
  pref -- "admins set/remove backgrounds from domains" is inherently room-wide;
  PL>=50 is exactly the state-write gate. The per-user `showBackgrounds` toggle
  is the only LOCAL background pref.

### PENDING OPERATOR VERIFICATION (needs the running app; admin identity for state write)
- Options (as PL>=50) -> "Set background": domain becomes a drop-box; drop an
  image; drag/scroll/arrows reposition it behind the grid; "Set Background"
  persists; it renders for a second identity in the room.
- "Remove background" clears it. Non-admin: state write silently no-ops (403).

### Next: Step 4b (transform editor) then Steps 5-6 as previously scoped.

---

## 2026-07-17 -- Domain mode, part 3 (Step 4b: portable Transform UI)

Branch `domain-mode`. Built the Transform editor -- the portable UI-manipulation
module ("the UI of the UI builder") that fourier-transform will consume -- and
wired it as a sub-mode of the background editor (press T). Self-verified
(tsc / eslint-on-changed / build). Interaction is UNVERIFIED in-app (flagged).

New files under `src/ui/uitransform/`: `config.ts`, `SelectionOverlay.tsx`,
`TransformButtons.tsx`, `TransformEditor.tsx`. Extended `transform.ts`. Edited
`DomainBackgroundEditor.tsx`.

### What shipped
- **Model (`transform.ts`).** + `ar` display aspect ratio (pixel width:height,
  container-independent; 0 == natural). Box geometry `transformToBox` /
  `boxToTransform`, `resizeBox` (8 handles, opposite edge/corner anchored,
  aspect-lock derives the free dimension), `snapAspect`. Wire codec carries
  `ar` as a scaled int.
- **Config (`config.ts`).** `UiTransformConfig` -- every drawn value (marching-
  ants dash/gap/thickness/color/period, handle size/shape/fill/stroke/width,
  button + toggle look) is a field, none hardcoded. Components take
  `config = defaultUiTransformConfig`. The theme surface fourier-transform owns.
- **Chrome.** `SelectionOverlay` = animated marching ants (SVG stroke-dashoffset
  keyframe) + 8 square handles with resize cursors, purely presentational.
  `TransformButtons` = momentary Oops (click undo, dbl-click reset) / H-mirror /
  V-mirror, a lit/dim maintain-aspect toggle, round red Cancel / green Apply.
- **Harness (`TransformEditor`).** CONTROLLED: host owns the Transform and
  renders the target; the editor draws chrome over the target's projected box,
  resizes via handle-drag, and routes mirror/aspect/undo through an internal
  history. Decoupled from React refs by a `getRect()` accessor (portability).
  Cancel restores the transform captured on entry; Apply keeps the current one;
  both return to interact mode, still movable/scalable.

### Claudecisions
- **CD-6 -- portable module takes `getRect()`, not a React ref.** fourier-
  transform must isolate elements in arbitrary hosts, so the module can't couple
  to a host's React ref / element type. A `() => DOMRect | null` accessor is the
  minimal host contract. *Against passing a ref:* leaks host framework types
  into the portable surface.

### DRAFT fourier-phase nodes
- **D-dm05 (decision).** Free (non-uniform) transform stays scale-free via a
  container-independent display aspect `ar` rendered with CSS `aspect-ratio`
  (not container-relative x/y scale). Same transform, identical render at any
  surface size. Supersedes any sx/sy sketch.
- **D-dm06 (decision).** The portable UI-manipulation module theming contract:
  ALL chrome values live in one `UiTransformConfig`; components read from it,
  never literals. A host reskins the whole manipulation surface by passing a
  different config -- the extraction seam for fourier-transform.

### Known v1 gaps (live-tuning candidates, not blockers)
- Rotation is modelled but has no handle; `resizeBox` assumes rotation 0.
- Capture-layer move/scale/nudge are not recorded in the Oops history (only
  handle-resize / mirror / aspect are); "reset" still reverts everything to the
  pre-transform entry snapshot.
- Handle-resize math + marching-ants feel are UNVERIFIED in-app -- need eyes.

### PENDING OPERATOR VERIFICATION (needs the running app)
- Set background -> pick image -> T: marching-ants selection + 8 handles appear;
  drag a corner resizes; H|H / V/V mirror; 4:3->4:3 lights and snaps aspect;
  Oops steps back, double-click resets; Cancel reverts + returns to interact;
  Apply keeps the transform + returns to interact; Set Background persists it.

---

## 2026-07-17 -- Domain mode, part 4 (Steps 5-6: media objects, avatar menu)

Branch `domain-mode`. Completes the mission's build phase: media-post objects +
TTD control, and the avatar right-click menu (profile + admin force-collapse).
Self-verified (tsc / eslint-on-changed / build; full-tree lint still 24 = no new
problems). In-app interaction UNVERIFIED (flagged).

New files: `src/client/useDomainMedia.ts`, `src/ui/DomainTtdControl.tsx`,
`src/client/useDomainModeration.ts`, `src/ui/DomainUserMenu.tsx`. Edited
`Composer`, `DomainView`, `DomainCanvas`.

### Step 5 -- media-post objects + TTD
- A media post made in domain mode is stamped by the composer with
  `net.41chan.domain_ttd` (seconds). The stamp MARKS it as a canvas object AND
  carries its lifetime. `useDomainMedia` derives live objects from timeline
  m.image events with the stamp, younger than their ttd; expiry is a 1/s
  wall-clock filter. Cards spawn from the sender's puck (per-sender cascade,
  pop-in), click == the shared lightbox, same as inline.
- `DomainTtdControl` (top-left): default 60; click erases to a blinking `#`
  cursor; typing shows "Hit Enter To Confirm"; Enter commits (clamped 1..600)
  and hands focus back to the pre-click element.

### Step 6 -- avatar right-click menu + profile + force-collapse
- Right-click another user's puck (hit-tested at the canvas level so click-to-
  place still works; the self puck keeps its emoji menu) -> `DomainUserMenu`.
  Everyone: "Inspect" -> `DomainProfileCard` (avatar / name / user:server /
  standing+PL) -- minimal but its own component, scoped as the profile-module
  seed. Admin/mod: "Force-collapse domain".
- `useDomainModeration`: force-collapse is a custom timeline event
  `net.41chan.domain.force_collapse { target }`, honored ONLY when the sender is
  verified PL >= DOMAIN_ADMIN_PL (no PL0 forgery). A puck hides while the
  collapse ts >= the user's latest position ts; re-placing (newer ts) returns
  them. Kept OUT of the roompos SSOT.

### Claudecisions
- **CD-7 -- TTD rides with the media post, not the viewer.** Depop lifetime is a
  property of the object, so it must travel with the event (`domain_ttd` field)
  for all clients + joiners to agree. A viewer-local TTD would make "visible to
  anyone who joins during the window" ill-defined. The same stamp doubles as the
  "posted in domain mode" marker. *Against local TTD:* inconsistent lifetimes.
- **CD-8 -- force-collapse is a moderation SIGNAL verified on RECEIPT, not a
  redaction.** Redacting a user's position events would be destructive and
  heavy; a signal event that clients honor only from a verified-admin sender is
  lighter, reversible (target re-places to return), and needs no elevated send
  power. Verification is client-side against room PLs. *Against redaction:*
  destructive + many events; *against trusting the event blindly:* PL0 forgery.

### DRAFT fourier-phase nodes
- **D-dm07 (decision).** Domain media persistence needs NO bespoke transport: an
  object is any stamped m.image on the timeline younger than its ttd, so timeline
  history + a wall-clock filter make it automatically visible to later joiners.
- **D-dm08 (decision).** Cross-user moderation over a PL0 timeline transport is
  made safe by verifying the SENDER's power level on receipt (honor only if
  sender PL >= threshold), not by relying on send-side permissions.

### PENDING OPERATOR VERIFICATION (needs the running app; 2nd + admin identities)
- Post an image in domain mode -> a card pops from your puck, persists ~ttd,
  then depops; a 2nd identity joining within the window sees it; clicking opens
  the lightbox. Change TTD via the box (click -> blinking `#`, type, Enter).
- Right-click another user -> Inspect shows their profile; as an admin,
  Force-collapse hides their puck for everyone until they re-place.

### Mission status
All six planned steps built + committed on `domain-mode` (not merged/deployed).
Remaining is operator smoke-testing (much of it needs 2nd/admin identities) and
the flagged v1 gaps (transform rotation handle; Oops history for capture-layer
moves; per-post TTD power-level gating). Portable UI-manipulation module lives
in `src/ui/uitransform/` ready for later extraction into fourier-transform.

---

## 2026-07-17 -- Login flow, part 1 (branch login-flow, L1-L3)

The barebones "Log in with Matrix" button was fine for early dev; approaching a
launchable product it isn't. This mission rebuilds the entry experience around
one unchanging mission (below) and a mascot. Run solo, self-verified per step
(tsc / eslint-on-changed / build; full-tree lint held at the 24 baseline). New
module: `src/onboarding/`. Branched from main, independent of `domain-mode`.

### New canon (in auto-memory + docs)
- **Onboarding-UX-law (the unfailable mission).** Make the next action obvious
  WITHOUT agency-removing rails -- no screen-dim-to-5%-bouncing-finger tour, no
  self-checkout hostage UX. Every action gives realtime progress; no silent
  stale states ("refresh to see it" without saying so is treason against trust).
  Teach by legibility, preserve agency.
- **Fourier-chan.** Mascot/guide of the Fourier suite: cheerful, wholesome,
  genuinely DSP-knowledgeable AI who leads onboarding. Strictly PG on launch.
  Full brief lives in `docs/fourier-chan-brief.md` (living doc).

### Per-step
- **L1 -- landing + choice node.** Logo / Create account / Log in, then a choice:
  guided walkthrough vs. "I know what I'm doing" (straight to the form). The
  escape hatch is the anti-rails law made literal. Primitives: `SilentBoundary`
  (a throwing subtree renders NOTHING) and one-var asset slots (`assets.ts` /
  `AssetImage`: `text` is placeholder now AND caption later; `hasImage()` is the
  single-bit check).
- **L2 -- perceptible boot + stale-then-live rooms.** `serverShape.ts` persists
  the nav tree's structure as the "last known shape". `useNavTree` seeds from it
  so the room list paints instantly (dimmed + a "Syncing your rooms..." pulse)
  and reconciles to live opacity the moment a real tree lands. Guard: a mid-sync
  EMPTY build never clobbers a non-empty stale preview. `BootScreen` moves (a
  signal spectrum). The real shell mounts DURING sync once a client exists, with
  an indeterminate top progress bar -- no blank screen, ever.
- **L3 -- guided walkthrough.** A 5-step teaching wizard: Fourier-chan (portrait
  = an Image-TBD slot with a signal-monogram placeholder) walks a newcomer
  through what this is / account / joining rooms / done, then hands off to the
  same MAS sign-in. Back + "Skip to the form" on every step; progress dots. The
  41chan join guide 403'd on fetch -> go-fish degrade to known-flow copy + TBD
  quote slots the operator swaps in later.

### Claudecisions (continue the project sequence; CD-1..8 are on branch domain-mode)
- **CD-9 -- silent-null UI.** A UI element that fails to render is replaced by
  nothing -- no error card, no layout shift.
- **CD-10 -- go-fish data (one saving throw).** Primary source -> single next
  likeliest -> else categorical (log once, stop retrying). Accept broadened
  types; discard mismatches by the cheapest boolean.
- **CD-11 -- stale-then-live.** Cache last-known shape, paint it marked stale,
  reconcile live with a transition. Stale/live is a visual differentiator, not a
  blocking gate.
- **CD-12 -- perceptible progress.** No static "Loading"; motion + staged status;
  the stale list gives the user something real to watch.
- **CD-13 -- one var, many uses.** An asset slot is a single `{ src?, text }`;
  `text` is placeholder now / caption later. Point at existing sources; don't
  mint parallel vars.
- **CD-14 -- agency-preserving onboarding.** No rails/hostage tutorials; the
  guided flow always offers Back + Skip and shows progress.

### DRAFT fourier-phase nodes
- **D-lf01 (decision).** Room list is stale-then-live off a serialized
  "server shape" in localStorage; the live `Room` handle is dropped (not
  serializable) and stale nodes are un-clickable-until-live -- correct for boot.
- **D-lf02 (decision).** The app shell mounts DURING initial sync (once a client
  exists), not gated on PREPARED, so the cached room list shows immediately; a
  brief pre-client boot screen covers only the moment before a client exists.
- **G-lf01 (gotcha).** During initial sync `getRooms()` is empty until PREPARED,
  so a naive nav rebuild yields an EMPTY tree that would wipe the stale preview
  and the cache. Guard every commit: an empty build must not replace a non-empty
  tree, and only a non-empty tree is persisted.
- **G-lf02 (gotcha).** Seeding `useState` from `localStorage` is fine, but the
  React-Compiler lint still forbids writing a ref during render (see G-dm02);
  do stale/live bookkeeping in state + effects, not render-time ref writes.

### NEW node type: C- (comedy) -- taxonomy minted this session
The operator proposed a `C-` prefix: mint a node whenever a snarky / casual /
comedic input actually ENCODES a real decision. Threshold to adopt was 5
candidates in a session; we hit 7, so it's adopted. C-01 links only to itself,
in homage to "the robot told me to delete this useless line, but I kept it
because it was funny." Initial mint:
- **C-01.** "the robot told me to delete this useless line, but I kept it
  because it was funny." -> the C-node concept itself. Links: [[C-01]] (only).
- **C-02.** self-checkout hell (keyed 8012 for bananas, "GET HELP", 1980s
  over-inflected voice, the whole thing halting) -> onboarding must never remove
  agency -> [[onboarding-ux-law]] / CD-14.
- **C-03.** "dim the entire screen to 5% except for a circle containing a
  bouncing pointy finger" -> no spotlight/rails tutorials.
- **C-04.** "borderline treason as far as user distrust goes" -> silent stale
  states must be communicated -> CD-11 / CD-12.
- **C-05.** "apparently the creator had certain interests." -> Fourier-chan's
  canonical verbatim deflection line.
- **C-06.** "you me (the human who can kinda talk to computers) and you (the
  computer that can kinda talk to humans)" -> the trust-delegation model.
- **C-07.** "AIRPing" / "dude im so high right now braindump" -> lore-dump mode
  vs. code mode; compartmentalize the input, keep the actionable part.

### PENDING OPERATOR VERIFICATION
See `docs/smoke-login-flow.md` (the "need to feel it" list) -- landing/choice,
stale-then-live boot, and the guided wizard all need a human at the running app;
the stale->live reconcile in particular wants a reload with a warm cache.

### Deferred / next
- **L4** -- room-less default content ("click any room to join"), which is the
  DEFAULT for a room-less chat frame but NOT the generic fallback (a failed load
  leaves emptiness, CD-9).
- **L5** -- formalize the go-fish/degradation helpers app-wide; reduced-motion
  audit; polish.
- **Branch note:** `domain-mode` and `login-flow` are both unmerged off main and
  each carries its own devlog entries after the 2026-07-16 bugfix entry -- expect
  a devlog merge to reconcile them; CD/node numbering is global and continues
  across both.

---

## 2026-07-18 -- Merge to main + housekeeping

Both feature branches were approved and merged to `main` (not yet deployed --
deploy is a separate operator-only step), then pruned (trunk-based: branch fresh
off main next time).

- `domain-mode` -> main: fast-forward (11 commits).
- `login-flow` -> main: 3-way merge. Conflicts only in `App.tsx` (the auth-gate
  region from login-flow vs. the spatial->domain rename from domain-mode -- kept
  `DomainView` + `AuthLanding`/`BootScreen`, dropped the stale `SpatialView`
  import) and this devlog (both appended after the 2026-07-16 bugfix entry --
  kept both, in order). tsc / build clean; full-tree lint holds at the 24
  baseline.

Housekeeping pass (chore commit on login-flow, now on main):
- Deleted 18 untracked `.bak` snapshots from the working tree (gitignored; zero
  repo impact).
- Removed unused Vite-scaffold assets (`react.svg`, `vite.svg`, `hero.png`).
- Dropped `@types/dompurify` (dompurify 3.x bundles its own types; that stub is
  deprecated for v3). tsc still clean.
- Recorded `marked` (^18.0.5, markdown->HTML, always piped through dompurify) in
  `DEPENDENCIES.md` + `CLIENT_MANIFEST.md` per the recorded-rationale discipline.

STILL PENDING (operator): live smoke-tests of BOTH missions -- domain-mode
(`docs`-adjacent checklist / the earlier artifact) and login-flow
(`docs/smoke-login-flow.md`). Merged != verified; much needs 2nd/admin
identities. Held (not forgotten): the 24 pre-existing eslint problems, for a
future debt-burndown pass.

## 2026-07-18 -- fourier-chan-brief.md retired (Merge and Purge)

The character brief was written as instructions to CREATE the living canon
doc but was misread as BEING it. Canon now lives in the private
fourier-channel/fourier-chan repo (canon/ tree, per-aspect files). All
salvageable brief content merged there first, then this purge. Onboarding
code keeps referencing her normally; canon questions route to that repo.

---

## 2026-07-18 -- Sync robustness (deployed to main)

Live testing on a fresh, congested join surfaced three symptoms, all traced to
one root cause -- the classic `/sync` on a large community ships every room's
full member list, so everything downstream (media, presence, threads) queues
behind that overhead. Three symptom-robustness fixes; each verified, merged to
main, and DEPLOYED.

- **Self-healing media.** `AuthedImage` retried nothing on a failed fetch, so a
  transient failure under sync stuck at "[image unavailable]" until the user
  navigated away and back (a remount). Now it retries with backoff (~0.8/1.6/
  3.2/6.4s) before giving up -- images self-heal as the sync settles.
- **Late-delivered domain bubbles.** `useDomainBubbles` dropped any message with
  `ts < now - 15s`, so a lagging viewer saw the chat text but never the speech
  bubble (the message was delivered live, just late). Replaced the ts guard with
  a mount grace: skip the entry burst, then bubble every live message regardless
  of delivery lag.
- **Thread list hydration.** The server-side thread backfill ran ONCE over
  getRooms() at mount, so rooms that finished syncing later were never hydrated
  ("only the very first threads"). Backfill is now per-room, idempotent +
  retryable, re-triggered as rooms arrive (ClientEvent.Room / MyMembership).

### DRAFT fourier-phase nodes
- **D-sr01 (decision).** Root cause of fresh-join congestion is classic-sync
  member-list overhead. Ship symptom robustness now (retry / grace / re-hydrate
  so things CONVERGE as sync settles); the structural fix is sliding sync (next).
- **G-sr01 (gotcha).** A media fetch that fails under heavy sync is usually
  transient -- retry with backoff instead of latching an error state.
- **G-sr02 (gotcha).** A `ts`-based freshness guard on live timeline events drops
  genuinely-live messages delivered LATE by a lagging sync. Gate on a mount grace
  (skip the entry burst), not wall-clock age.
- **G-sr03 (gotcha).** A one-shot "backfill every joined room at mount" misses
  rooms that sync in afterwards. Drive it off ClientEvent.Room, idempotent +
  retryable, so it covers late arrivals.

---

## 2026-07-19 -- Sliding sync (MSC4186) + nav overhaul (branch sliding-sync)

The structural fix for the congestion, plus a large room-list UX pass. All on
branch `sliding-sync`; flag-gated and NOT deployed (smoke-tested live on the dev
server by the operator across the session). Self-verified per step (tsc / eslint
-on-changed / build; full-tree lint held at the 23 baseline).

### Sliding sync (native Simplified Sliding Sync, MSC4186)
- Feasibility confirmed: the homeserver advertises native simplified sliding
  sync and answers its endpoint (no proxy). matrix-js-sdk 41.6.0 HAS the engine
  (`SlidingSyncSdk`, `client.startClient({ slidingSync })`) but does NOT export
  the `SlidingSync` class publicly (only `SlidingSyncEvent`) -- so we deep-import
  the internal `matrix-js-sdk/lib/sliding-sync`. Operator-approved fragile
  deviation, ISOLATED in `src/client/slidingSync.ts`, behind `VITE_SLIDING_SYNC`
  (default off). Recorded in DEPENDENCIES.md + CLIENT_MANIFEST.md + memory with a
  STANDING RULE: scan any matrix-js-sdk upgrade for sliding-sync changes first.
- Two lists (a spaces list + a generous-range rooms list) with LEAN
  `required_state` (room chrome + own membership, never full rosters) -> the full
  nav on a light sync. Native MSC4186 ignores the proxy-era `slow_get_all_rooms`,
  so we cover the nav with explicit ranges + the dedicated spaces list.

### Nav overhaul (built + dev-smoked, not deployed)
- **Parent-gate.** Children never appear before their space. `m.space.parent` is
  often unset on child rooms, so the strong signal is a grow-only "held" set
  seeded from the cached shape; a room known to live under a space is never
  demoted to a loose orphan during a transient rebuild.
- **No-regress tree.** The cached (correct) nav no longer falls back to a
  structurally-degraded live rebuild: a `structureScore` + an `authoritative`
  flag (only a real fetched hierarchy is authoritative) hold the good tree until
  a complete live one is ready, then swap.
- **Reveals.** Room + space names get a Fourier reveal (an N-harmonic square
  composite, per-room count, drawn left->right; the name flickers in behind the
  sweep). Room + space icons get an epicycle reveal (green-glow ring; a clock
  hand + spark traces a polar wavy loop of the composite; the ring blips out and
  the icon zooms out past the ring, settles, and lands with a dust poof).
- **Two-phase expansion intro.** A state-driven sequence (main space -> all
  sub-spaces top-down -> each sub-space's rooms in order) grows each row in via
  the same grid collapse animation; the reveal fires as the row spawns. It NEVER
  gets in the way: any interaction (select / toggle / right-click) aborts it and
  shows everything at once. Animations-off / reduced-motion skips it.
- **DM pill + chrome.** DMs move to a collapsed "Direct Messages" pill at the TOP
  (icon-only, wrapping). Animations toggle is now a sine-wave pill (flows on
  hover); a sound pill (default off, volume slider) is stubbed. The sidebar is
  resizable + persisted (widest-name default with a 1.5x-outlier fallback) with a
  right-click Lock / Reset.

### Claudecisions
- **CD-15 -- member list loads ATOMICALLY (planned).** Under windowed loading the
  roster fetches on demand, but the list must never re-sort in view: stable
  placeholder during load, one sorted paint on settle, individual deltas via FLIP.
- **CD-16 -- sliding sync via an internal deep-import.** The class isn't public
  in 41.6.0; isolating the deviation in one module + a scan-before-upgrade rule is
  the pragmatic call vs. an SDK bump (only newer publish is an RC).
- **CD-17 -- the nav shows a STABLE tree.** A non-authoritative, structurally
  poorer rebuild never replaces a richer one (kills the "first live room collapses
  the cached tree" flash).
- **CD-18 -- load animations YIELD.** The intro (and any "shiny" load motion)
  must never block functionality; any interaction aborts it instantly. Ties to
  the onboarding-ux-law and the new no-forced-reflow-law.

### New standing rule (in memory)
- **no-forced-reflow-law.** A UI element must never push/pull others out of place
  unless that displacement IS its intended behavior. (Repro: a status line that
  shifted the whole list up when it disappeared -> reserve its space instead.)

### DRAFT fourier-phase nodes
- **D-ss01 (decision).** Native MSC4186 ignores `slow_get_all_rooms`; get the
  full nav with explicit list ranges + a dedicated spaces list, lean
  required_state (no rosters). Members load on demand.
- **G-ss01 (gotcha).** matrix-js-sdk 41.6.0 does not export the `SlidingSync`
  class from its public entry (only `SlidingSyncEvent`). Deep-import
  `matrix-js-sdk/lib/sliding-sync` -- unsupported surface; re-verify on any SDK
  bump. Isolate it in one module.
- **G-ss02 (gotcha).** `m.space.parent` is frequently absent on child rooms (the
  canonical link is m.space.child on the PARENT), so it's too weak to gate on
  alone. Use a cache-authoritative grow-only "held" set.
- **G-ss03 (gotcha).** A mid-load nav rebuild before the hierarchy is fetched
  degrades structure (empty spaces, orphaned children). Never let a
  non-authoritative build replace a higher-structure tree (structure-score
  no-regress); only a real fetched hierarchy is authoritative.
- **G-ss04 (gotcha).** StrictMode double-invokes effects in dev; a one-shot timed
  sequence must be guarded by a run-once ref + an abort FLAG (checked by the timer
  chain), not by effect cleanup (which double-fires and would cancel the run).

### Status / next
- Sync-robustness fixes (above) are DEPLOYED. Sliding sync + the nav overhaul are
  on `sliding-sync`, flag-gated. Deferred: (2) member-list-on-demand (CD-15)
  once windowing lands; the sound pill's actual audio.

### SHIPPED 2026-07-19
Merged `sliding-sync` -> main (no-ff), pushed, deployed. Operator call: sliding
sync ON in prod -- `VITE_SLIDING_SYNC=1` set in `.env.production` (explicit, so
the prod build no longer depends on the machine-local `.env.local`). So the
community's live sync path is now native MSC4186, and the nav overhaul is live.
Rollback is cheap: re-deploy with the flag at 0 (transport only), or flip the
`current` release symlink back (release dirs kept, last 5). The `sliding-sync`
branch is retained as a known-good checkpoint. Watch: fresh-join sync weight,
the reveal/intro on real rooms, DM pill, resizable sidebar.

---

## 2026-07-19 -- Member list under sliding sync (member-on-demand + animated backfill)

Post-deploy the member list showed only SELF: sliding sync's lean required_state
carries just $ME per room, so a client reading room.getJoinedMembers() sees one
person. Fixed + polished; deployed.

- **Member-on-demand (CD-15).** `lazyLoadMembers: true` on the sliding-sync
  startClient so the SDK treats each roster as partial; `m.room.power_levels`
  added to required_state so honorifics resolve once members load; the member
  source now also subscribes to `RoomState.members` (out-of-band member loads
  emit THAT, not `RoomState.events` -- without it the fetch never repaints);
  MemberList calls `room.loadMembersIfNeeded()` when a room opens.
- **Background backfill.** `useMemberBackfill` (sliding-sync only, 4-concurrent,
  idempotent, re-runs as late rooms arrive) hydrates the rest so All / Nearby
  fill to the whole community.
- **Animated arrivals** through the existing FLIP system (thread-cards mission):
  `useFlipList` slides the rows that moved (the push) + a new `usePopEnter`
  (scale + fade + accent glow, lagged and staggered so the push leads and the
  newcomer drops into the gap). Reduced motion -> colour blink.

### DRAFT fourier-phase nodes
- **G-ms01 (gotcha).** Sliding sync delivers only $ME per room -- getJoinedMembers
  shows just self. Needs lazyLoadMembers + load-on-open + background backfill; and
  out-of-band member loads emit `RoomState.members`, NOT `RoomState.events`, so a
  member source must subscribe to it or the fetch silently never repaints.
- **G-ms02 (gotcha).** A lone 401 on the sliding-sync long-poll is a MAS access
  token expiring mid-poll; the SDK refreshes + reconnects (benign when a 200
  follows). Only a real fault if sync WEDGES with no follow-up 200.

---

## 2026-07-20 -- Chatbox overhaul + domain interactables (branch chatbox-domain-v1, auto run)

A multi-goal UX pass run UNATTENDED (operator away): bring the chatbox up to
speed (rich text, emoji, avatar+name pillbox, Discord feel), give the chat
window a configurable background + fix the domain background "expiry", add a
domain viewport resize bar, make canvas images detachable + interactible, and
scaffold avatar action animations (square POC + throw arc). One dev branch,
one commit per feature (CD-1 discipline -- shared surfaces), each self-verified
(tsc `-p tsconfig.app.json` + full-tree eslint held at the 23 baseline + build)
before commit. Visual/interactive checks are logged PENDING below (never
claimed passing without eyes). NO new dependencies (emoji picker hand-rolled to
honor the DEPENDENCIES discipline; emoji-mart-class packages are heavy).

New files: `src/ui/linkify.tsx`, `src/ui/EmojiPicker.tsx`,
`src/ui/chatBackground.ts`, `src/ui/ChatBackground.tsx`,
`src/client/useAutoRefreshMedia.ts`, `src/client/useDomainObjects.ts`,
`src/client/useDomainActions.ts`. Edited: `Timeline.tsx`, `Composer.tsx`,
`index.css`, `AuthLanding.tsx`, `DomainView.tsx`, `DomainCanvas.tsx`,
`DomainUserMenu.tsx`.

### Per-feature summary
- **Login notice.** Operator copy added to the landing home view: Technetium
  is an alpha custom client; report anything that feels wrong/off (UI
  satisfaction is the #1 goal).
- **Rich text (chatbox).** `linkify.tsx` turns bare URLs in PLAINTEXT bodies
  into safe links (http/https only, `target=_blank rel=noopener`); wired into
  the shared `Row` + gallery caption so timeline AND thread panel get it.
  Plaintext now renders `white-space: pre-wrap`. `.tc-message-html` / `.tc-link`
  finally have styling (links, inline code, code blocks, blockquote, lists,
  headings, tables) -- the class was applied since the first HTML render but
  never themed. Markdown SEND already existed (marked -> sanitized HTML).
- **Sender pillbox.** Message rows lead with a long rounded pill carrying the
  sender's AVATAR + display name together (operator spec), time trailing
  outside. Resolves the display name + mxc avatar off the room member (was the
  raw userId); avatar via the homeserver auth-media path with a colored-initial
  fallback.
- **Emoji picker.** Hand-rolled, dependency-free, native-glyph picker
  (categorized curated set + keyword search + category tabs). New composer
  button; inserts at the textarea caret (restored post-render), stays open for
  multiple picks.
- **Configurable chat background.** Per-room, per-user LOCAL wallpaper
  (`chatBackground.ts` store + `ChatBackground.tsx`): upload an image -> mxc, or
  paste a URL, with a readability dim slider + Clear, set from a new Timeline
  header button. Rendered behind the message list (shared Timeline => also under
  the domain chat panel).
- **Background "expiry" fix.** Root cause of the domain background vanishing:
  the old layer fetched once and, on ANY failure, set the source to null -- so a
  single transient fetch error (token refresh mid-session / heavy sync) blanked
  it for the rest of the session. `useAutoRefreshMedia` KEEPS the last good
  image on failure, retries with backoff, and re-fetches on interval / tab-focus
  / online (homeserver blobs don't themselves expire; this is the defensive
  self-heal the operator asked for). Consumed by the domain background layer +
  chat backdrop.
- **Domain resize bar.** A row-resize bar splits the domain area into a canvas
  VIEWPORT (a clipping window) and the chat panel. Per spec the drag changes the
  viewport, NOT the canvas: the canvas content is held at a fixed height (= the
  viewport's max, chat at minimum, measured via ResizeObserver), so pucks and
  objects never shift under a drag -- the bar only reveals more/less of the same
  canvas.
- **Detachable canvas objects.** Right-click a canvas media card -> "Detach to
  canvas" (poster or admin) creates a persistent, draggable image.
  `useDomainObjects` transports them as PL0 timeline events
  (create/move/perm/remove ops, x/y as permyriad ints). Move permission is
  enforced ON RECEIPT (owner / admin / everyone / whitelist), perm+remove only
  from owner/admin -- no PL0 forgery. Owner/admin menu sets who-can-move (Anyone
  / Only me / Mods & me / Whitelist [edit TBD scaffold]) + Remove. Hand-rolled
  drag (capture past 5px so a plain click still opens the lightbox).
- **Avatar action animations (scaffolding + POC).** `useDomainActions` -- PL0
  `net.41chan.domain.action` events, age-gated so only LIVE triggers animate;
  each self-expires. Registry is intentionally minimal (catalog TBD per
  operator): self 'square' (pops next to you, shrinks after ~2s) and targeted
  'throw' (item arcs sender->target on a quadratic bezier, spinning) -- the seed
  of "target another user with an image". Triggers: self actions from the
  own-puck Actions row; throw from the right-click-user menu.

### Claudecisions (continue the project sequence; last was CD-18)
- **CD-19 -- one dev branch, staged commits (again).** Same rationale as CD-1:
  chatbox + domain features share Timeline/Composer/DomainCanvas, so parallel
  branches would collide for no isolation benefit.
- **CD-20 -- emoji picker is hand-rolled, NO new dep.** A native-glyph curated
  picker satisfies the need without an emoji data package; keeps the bundle lean
  and avoids a DEPENDENCIES.md rationale entry. Escalate to a package only if a
  full searchable catalog with skin tones becomes a requirement.
- **CD-21 -- chat background is LOCAL per-user (v1).** Mirrors the domain
  avatar/backdrop local-override precedent: a wallpaper restyles THIS user's
  view without touching room state. Portable (room account data) or shared
  (room state, like the domain background) is a deliberate v2; the localStorage
  key is namespaced to make that a move.
- **CD-22 -- background self-heal over root-cause certainty.** The exact vanish
  vector needs a live repro, but the blank-on-transient-failure path is a real
  bug regardless; keep-last-good + retry + refetch-on-focus fixes every vector
  (token churn, heavy sync, brief remount) at once. Honest: not a confirmed
  single root cause, a robust defense.
- **CD-23 -- resize bar holds the canvas at a FIXED size, clips the viewport.**
  The literal reading of "resize changes the viewport, not the canvas": the
  canvas content height = the largest viewport (chat at min), so shrinking chat
  never letterboxes and growing chat only clips. TRADE-OFF flagged for operator:
  at the default chat height the canvas bottom is clipped, so a puck placed near
  y=1.0 is off-screen until the chat is shrunk (previously the canvas filled the
  viewport and all pucks showed). Alternatives (fit-to-default + letterbox on
  minimize; or a smaller default chat) are one-line changes if preferred.
- **CD-24 -- detached-object default perm is 'everyone'.** Matches the fun-
  hangout intent (images immediately interactible); owner/admin can restrict.
  Permission is verified on RECEIPT (D-dm08 lineage), never trusted from a PL0
  sender.
- **CD-25 -- action catalog left EMPTY beyond POC.** Operator said do not invent
  the list; only the transport, freshness gating, lifecycle, and two proof
  entries (square/throw) are built. Adding an action = extend ACTION_REGISTRY +
  the render switch.

### DRAFT fourier-phase nodes (for later canonical minting)
- **D-cb01 (decision).** Chatbox rich text is symmetric + sanitized on BOTH
  legs: markdown->HTML on send (marked+DOMPurify), sanitized HTML on receive,
  and plaintext bare-URL linkify at render (http/https only). No raw user text
  ever reaches innerHTML unsanitized.
- **D-dm09 (decision).** Detached canvas objects ride the SAME PL0 timeline
  transport as positions/actions (create/move/perm/remove ops, last-write-wins),
  with move/perm/remove authority verified on RECEIPT against the object's owner
  + room PL -- never send-side. Extends D-sp01/D-dm07/D-dm08 to interactive
  shared objects.
- **D-dm10 (decision).** Avatar actions are ephemeral timeline events gated by
  event AGE (only fresh = live triggers animate), so room entry never replays a
  burst of stale actions -- the freshness analogue of the bubble mount grace
  (G-sr02).
- **D-dm11 (decision).** The domain resize bar resizes a VIEWPORT over a
  fixed-size canvas, not the canvas -- one canvas, a movable window. Ties to the
  roompos SSOT principle (D-dm01): normalized positions project onto a stable
  canvas rect regardless of how much is currently visible.
- **G-cb01 (gotcha).** `useAutoRefreshMedia` must not `setSrc(null)`
  synchronously in the effect body when it has no mxc (react-hooks/
  set-state-in-effect) -- clear via `queueMicrotask` with an `alive` guard, the
  same pattern AuthedImage uses.
- **G-cb02 (gotcha, standing).** A long-lived backdrop that sets its source to
  null on a transient fetch error blanks for the whole session. Keep the last
  good source and retry; never latch a working backdrop to empty on one failure.
  (The self-healing-media principle, D-sr01, applied to backdrops.)

### PENDING OPERATOR VERIFICATION (visual/interactive; 2nd + admin identities where noted)
- Chatbox: bold/italic/code/links render; a bare URL in a plain message is
  clickable; multi-line plaintext keeps its line breaks; code blocks + lists +
  blockquotes read cleanly in light AND dark.
- Sender pillbox: each row shows an avatar+name pill (avatar loads, else a
  colored initial), time trailing; applies in the thread panel too.
- Emoji: the composer emoji button opens the picker; search filters; a pick
  inserts at the caret and the picker stays open; Escape/outside-click closes.
- Chat background: set via the header button (upload OR URL), dim slider adjusts
  readability, Remove clears; the wallpaper sits behind messages and text stays
  legible. Reload -> it persists (local).
- Background self-heal (NEEDS time / a token refresh): the domain background no
  longer vanishes after a while; if it ever fails it returns on tab-focus.
- Domain resize bar: drag the bar -> the chat panel grows/shrinks and the canvas
  viewport changes, but pucks/objects do NOT move or rescale. (Review CD-23: is
  the default-clip acceptable, or prefer a different default?)
- Detach (NEEDS 2nd + admin): right-click a canvas media card -> Detach; the
  image stays as a draggable object; drag moves it (others see it move); the
  permission menu (Anyone/Only me/Mods & me) gates who can drag; a non-permitted
  user cannot move it; Remove clears it for everyone. Whitelist is a scaffold
  (sets the mode; no editor yet).
- Actions (NEEDS 2nd): own-puck menu -> Actions -> Square: a square pops next to
  you and shrinks after ~2s (and shows on the 2nd client). Right-click another
  user -> Throw: a star arcs across to them. Reduced motion: pop->fade,
  throw->appears at target.

### Deferred / flagged
- Whitelist editor for detached objects (mode is wired; per-user allow-list UI
  TBD). Object scale/rotate; object persistence beyond timeline horizon.
- The real avatar-action catalog (CD-25) + a proper action trigger UI (a
  palette/wheel) beyond the two POC entry points.
- Portable/shared chat background (account data or room state) -- v2.
- Sender grouping (consecutive same-sender messages) not done; every row shows
  its own pillbox.
- Not merged/deployed: all on `chatbox-domain-v1`, pending operator smoke-test.

---

## 2026-08-06 -- Media tags: bridge tag display on every image surface

The bridge began publishing per-image tag data, and the client had no idea. This
session built the display end to end: a live tag store, one strip component, and
attachment at every surface where an image is visible. Also written this session:
a browser-side test checklist for the (still unverified) chatbox-domain-v1
features, since that branch had never been through human eyes.

New files: `src/client/mediaTags.ts` (wire parsing), `src/client/useMediaTags.ts`
(live store + ingest), `src/ui/MediaTags.tsx` (the strip/chip), and
`src/ui/mediaTagSettings.ts` (visibility prefs). Edited: `App.tsx`,
`useTimeline.ts`, `Timeline.tsx`, `ThreadList.tsx`, `DomainCanvas.tsx`,
`Lightbox.tsx`.

### What the bridge actually sends
`net.41chan.media.tags` as ROOM STATE, one event per image, `state_key` = the
FULL mxc uri (`mxc://41chan.net/auARX...`). Content is flat: `{ post_id, tags:
[strings], rating, updated_by, updated_at }` -- no categories, no source URL.

### Attachment points (six)
Inline `m.image` in the shared `Row` covers main chat, thread view, DMs, AND the
domain chat panel in one wiring (ThreadPanel reuses `Row`). Plus gallery cells,
the thread-card preview, the domain media card, the detached canvas object, and
the lightbox. Avatars and room icons are deliberately EXCLUDED -- `AuthedImage`
is shared with chrome, so the strip attaches at CONTENT sites, never in the
primitive.

### Claudecisions (last was CD-25)
- **CD-26 -- the store is keyed by MEDIA ID, globally, not by (room, event).**
  Tags describe the media, so the same image posted in three rooms resolves from
  one entry, and no surface needs to know which room an image came from. The
  bridge's full-mxc state key is normalized down to the bare media id on read.
- **CD-27 -- three ingest paths, because none is complete alone.** currentState
  (canonical), the live timeline (the only path that fires today), and an
  on-demand `getStateEvent` fetch (the one that scales). See G-mt01.
- **CD-28 -- realtime via sync, with a 250ms coalescing flush.** No polling: room
  state already arrives over sync. The gate exists so a bridge backfilling a room
  costs one render pass, not one per image (D1 lineage). Per-image subscriptions
  (useSyncExternalStore) keep a tag arrival scoped to that image's strip.
- **CD-29 -- density-aware display, one component.** Full strip on inline chat
  and the lightbox; a count chip that expands on click for surfaces too small to
  carry a strip (gallery cells, the 180x90 thread preview, canvas cards). A strip
  on the thread preview would swamp the card and fight the drag-reorder work.
- **CD-30 -- tags render as buttons with an onTagClick seam, wired but inert in
  v1.** Operator: get them working before getting fancy. The filter/search layer
  lands later without restyling anything.

### DRAFT fourier-phase nodes
- **D-mt01 (decision).** Image tags live in ROOM STATE keyed by media id, not in
  the timeline. State gives random access at any age; timeline events resolve
  only if the client has paginated to them, which would silently show tags on
  recent images and never on old ones. Cost accepted: one state event per image,
  which is membership-shaped (Matrix survives 50k-member rooms). Bucketed
  sharding stays available as a later migration behind the same lookup API.
- **G-mt01 (gotcha, standing).** Under sliding sync, `required_state` is lean --
  custom state types are NEVER delivered in the state block, so `currentState` is
  empty for them even though the events exist server-side. They surface only by
  riding down the TIMELINE when written live. Any custom-state feature needs an
  on-demand `getStateEvent` fetch to be correct for history; do not assume
  `getStateEvents` sees what the server has.
- **G-mt02 (gotcha).** State events also travel the timeline, so a custom state
  type renders as `[type]` junk rows between messages unless explicitly filtered
  in `toItems` (the spatial-event precedent).
- **G-mt03 (gotcha).** A card with `overflow: hidden` clips any child that floats
  outside it. The detached-object card's clipping moved to an inner layer so the
  expanded tag list is not cut off; pointer handlers stayed on the root.

### PENDING OPERATOR VERIFICATION
- Tags appear under inline chat images, in the thread panel, in DMs, and under
  the domain chat panel; rating badge and #post-id chip read correctly.
- Count chips on gallery cells / thread previews / canvas cards expand on click
  and are not clipped by the card edge.
- The header tag button hides/shows tags everywhere; a per-image pin survives
  reload; the `x` on a strip hides only that image.
- Scroll back to an OLD image whose tag event is outside the loaded timeline ->
  tags still resolve (the on-demand fetch path, G-mt01).
- No `[net.41chan.media.tags]` junk rows remain in any timeline.
- Drag a detached canvas object -- unchanged by the G-mt03 restructure.

### Deferred / flagged
- Tag categories: the bridge sends flat strings, so every tag renders 'general'.
  Category coloring (artist/character/copyright/meta) is BUILT and dormant --
  it lights up if the bridge emits `{name, category}` or a category map.
- `post_id` renders as an inert `#N` chip; it becomes a link as soon as a source
  base URL is configured. Not guessed.
- Tag click behavior (filter state layer, per-room tag search) -- v2, per CD-30.
- chatbox-domain-v1 merged to main WITHOUT the human smoke test (operator's
  call); the test checklist stands as a post-merge exercise.

---

## 2026-08-06 -- parity-v1 Wave 0 + Wave 1 substrate (branch parity-v1, auto run)

Opening the parity campaign: every non-Yes row of the 2026-08-05 feature audit
across core messaging, rooms/navigation, and members/presence -- 30 features,
ordered so prerequisites land first. The campaign ledger is
`docs/plan/PARITY_PLAN.md` and it, not this devlog, is what a fresh session
boots from.

Operator confirmed the server-wide member list stays excluded (O-tp1 closed).

### Baselines held all wave

tsc clean; **lint 23 problems (22 errors, 1 warning)**; build passing. The lint
number is a hold-the-line figure with a per-file breakdown in the ledger. One
intermediate violation appeared and was fixed by restructuring rather than by
moving the baseline (see G-tp01).

Correction to the handoff: it names `useThreadList.ts` set-state-in-effect as
the known pre-existing offender. It is not in the current output. The live 23
are spread across ClientContext (7), members.ts (6), spaces.ts (3),
tokenRefresher, useMembers, useNavTree (2), Composer, Lightbox (2).

### Recon findings that changed the plan

- **`useTimeline` read no relations at all** and subscribed to exactly one sdk
  event. The handoff assumed threads had already forced the relations plumbing
  on and S1 could "extend, don't fork" -- they had not; thread awareness was
  UI-only, in ThreadChip. S1 was new plumbing.
- **Row was not memoized and had no hover state**, and its root lacked
  `position: relative`.
- **The sanitizer allowed no `class`, no `data-mx-*`, no `mx-reply`**, so
  replies, spoilers and syntax highlighting each need their own reviewed pass.
- **`messageFormat` uses `parseInline`**, so fenced code blocks never produce
  `<pre><code>` -- W2.L1 will have nothing to highlight until that is faced.
- Lane C's entire write side (invite, createRoom, m.direct, ignore list,
  profile setters, uploads) is greenfield.

### What landed

- **S1 relations read layer** (`client/relations.ts`). A pure single-pass index
  over the loaded window resolving the winning `m.replace`, aggregated
  `m.annotation` tallies, and user-authored `m.in_reply_to` targets.
  TimelineItem gained `content` / `editedTs` / `reactions` / `replyTo`.
  Live via Redaction + LocalEchoUpdated + TimelineReset, coalesced.
- **S2 action bar shell** (`messageActions.ts`, `MessageActionBar.tsx`). A slot
  registry, not props. Visibility is CSS; keyboard reach is an ARIA toolbar.
- **S3 composer modes** (`composerMode.ts`, `ComposerModeProvider.tsx`).
  One provider per composer scope; unprovided reads a frozen inert context.
- **S4 receipts helper** (`client/receipts.ts`). `findReceiptableEvent` lifted
  out of useReadMarker so Wave 3's mark-as-read cannot drift from it.
- **S5 shared ProfileCard** (`ui/ProfileCard.tsx`). Two identity sources
  (RoomMember, else MergedMember + maxPower) and an `actions` slot.

### Claudecisions

- **D-tp01 -- test path with zero new dependencies.** The standing law requires
  sanitizer negative tests, so a test path had to exist. Rather than add
  vitest, `checks/*.check.ts` are standalone harnesses run by `npm run check`
  under Node's native type stripping -- the project already compiles with
  `erasableSyntaxOnly`, so its sources are directly runnable. A module under
  check must import matrix-js-sdk TYPES only. Cheap to reverse if the operator
  prefers a real runner.
- **D-tp02 -- CLAUDE.md mission block replaced, not appended.** Thread Cards v1
  is shipped. Standing rules and environment facts preserved verbatim. Note
  CLAUDE.md is gitignored here by design, so the ledger is the only tracked
  campaign artifact and is written client-clean.
- **D-tp03 -- devlog stays at repo root.** The handoff's `docs/devlogs/` path is
  wrong for this repo; moving a 122KB tracked file to match a typo is churn.

### Gotchas

- **G-tp01 (gotcha).** `react-refresh/only-export-components` fires when one
  file exports both components and non-components. It bit twice: the action
  registry beside its components, and the composer-mode context beside its
  provider. The fix is always the same -- context/hook/types in a `.ts`,
  components in the `.tsx`.
- **G-tp02 (gotcha).** Returning a `ref` from a custom hook trips the React
  Compiler's refs-during-render rule the moment a caller spreads the returned
  object -- 8 lint errors from one `useRoving` that held a `containerRef`.
  A keydown handler on the container already has the container as
  `e.currentTarget`; no ref was needed. Related to G-tc01.
- **G-tp03 (gotcha).** Node cannot load this tree's bundler-style extensionless
  relative imports. Rather than put `.ts` on source imports to satisfy a
  harness, `checks/_hooks.mjs` registers a resolve hook.

### PENDING OPERATOR VERIFICATION
See the ledger's running list -- Wave 1 is substrate and mostly invisible.
The observable claims are: the profile card renders identically from the domain
canvas; the composer is unchanged in all three mounts; hovering a message shows
an empty bar; and remote edits/reactions no longer render as junk rows.

---

## 2026-08-06 -- parity-v1 Wave 2 message verbs, part 1 (branch parity-v1, auto run)

Reply, edit, delete, reactions and read receipts. Each verb plugs into the S2
registry, so the thread panel inherits all of them for free.

### Three live bugs fixed on the way past

These were not planned work; they were what the relations layer exposed.

1. **Remote edits rendered as duplicate messages.** An `m.replace` travels down
   the timeline as an ordinary event and `toItems` made a row of it.
2. **Remote reactions rendered as `[m.reaction]` junk rows.** Same cause.
3. **Replies from Element showed their quoted text inline.** `mx-reply` was
   already absent from ALLOWED_TAGS, but **DOMPurify UNWRAPS a disallowed tag**
   -- it drops the element and keeps the children. `FORBID_CONTENTS` removes
   the subtree. This is a sanitizer NARROWING, so it did not need its own
   commit; the Wave 2 lane's widenings still do.

### What landed

- **W2.1 replies.** Reply pill with sender, preview and click-to-jump.
- **W2.2 editing.** Own messages only, `(edited)` marker, draft stashing.
- **W2.3 redaction.** Modal confirm, PL-gated, verb hidden when not permitted.
- **W2.4 row footer design note.** Ledger only -- specified once so reactions
  and receipts did not collide in the same region.
- **W2.5 reactions.** Pills, toggle, one shared picker, roving tabindex.
- **W2.6 read receipts.** Capped seen-by cluster, member-walk not event-walk.

### Claudecisions

- **D-tp04 -- reply fallbacks quote ESCAPED PLAIN TEXT, never the target's
  `formatted_body`.** Re-emitting another user's HTML inside our own event
  makes us a relay for whatever they wrote, and buys nothing: the block is
  fallback, and any client that renders replies natively strips it first.
  Losing bold inside a quote nobody renders is the right trade.
- **D-tp05 -- Edit is offered on own messages only.** Matrix accepts an
  `m.replace` for anyone's event; only well-behaved clients ignore it. Our own
  reader rejects a forged edit, so the verb would produce an event that changes
  nothing here and might change something elsewhere.
- **D-tp06 -- Delete is HIDDEN when not permitted, not shown-and-403ing.** A
  button that always fails teaches people to distrust the whole bar.

### Gotchas

- **G-tp04 (gotcha).** An event carries only ONE `m.relates_to`. An edit must
  be sent with `threadId: null` -- passing a thread id makes the sdk add an
  `m.thread` relation and the `m.replace` is silently ignored, so the edit
  arrives as a new thread reply. Same for annotations.
- **G-tp05 (gotcha).** `MSC3440` thread replies carry an `m.in_reply_to`
  FALLBACK pointing at the thread's previous message, flagged
  `is_falling_back: true`. Treating it as a reply puts a spurious reply pill on
  every threaded message.
- **G-tp06 (gotcha, security).** An `m.replace` must be honoured only from the
  ORIGINAL sender. Without that check any room member can rewrite anyone's
  message in the renderer. Checked in `relations.ts`, with a test.
- **G-tp07 (gotcha).** Seeding an edit from `event.getContent()` depends on
  whether the sdk aggregated the replacement, so editing a message twice can
  silently revert it. Seed from the effective content the relations layer
  computed.
- **G-tp08 (gotcha).** `client.sendEvent`'s typed overloads reject the string
  `'m.reaction'`; it wants `EventType.Reaction`. The failure is a confusing
  "no overload matches" naming `keyof TimelineEvents`.

### Verification
123 pure checks pass (`npm run check`), covering edit precedence and
tie-breaking, forged-edit rejection, per-sender annotation dedupe, own-reaction
identification, reply-chain non-accumulation, hostile-input escaping, the
refusal to relay a target's `formatted_body`, and the receipt walk-back rules.

Every visual and interactive claim is PENDING OPERATOR VERIFICATION -- this box
is headless. The ledger carries the list, marking which items need a second
identity (Multi-Account Containers, never a private window at the dev origin).

### Deferred / flagged
- **Sanitizer negative tests need a DOM.** DOMPurify cannot run in bare Node,
  so the allowlist widenings in W2.L1 (syntax highlighting) and W2.L2
  (spoilers) cannot be tested by the current harness without jsdom or
  happy-dom. Recorded as **O-tp11** -- an operator decision before those steps,
  since it is the first dev dependency the campaign would add.
- Nothing deployed. Nothing outside the repo written.

---

## 2026-08-06 -- parity-v1 Wave 2 lane: highlighting, spoilers, typing (auto run)

The operator authorised the first dependency, which unblocked the two
sanitizer widenings. Everything in this entry is the messageBody /
messageFormat lane; the Wave 2 verb chain (pins, forwarding, mentions) is
still open.

### The dependency call

`jsdom` (dev-only), chosen over the lighter `happy-dom` that I had recommended
the night before. These are SECURITY tests, and spec-completeness beats speed:
DOMPurify's own suite runs against jsdom, and the parser edge cases the tests
exist to catch -- mXSS, namespace confusion, malformed nesting -- are exactly
where a lighter DOM diverges from a real browser. A less complete DOM could
pass a test a browser would fail, which is the one failure mode a security
suite must not have.

Also bumped `dompurify` 3.4.11 -> 3.4.13 (GHSA-c2j3-45gr-mqc4). We use neither
affected hook. jsdom itself added zero advisories; `npm audit` reported the
same three pre-existing findings before and after, all now resolved.

`highlight.js` was pre-approved. It costs **+171 kB raw / +57 kB gzip**, which
is recorded rather than buried; the cheaper shape (`lib/core` plus explicit
`registerLanguage` calls) is a one-file change if the operator judges the
common build too expensive.

### G-tp09 (gotcha, security) -- FORBID_CONTENTS REPLACES, it does not extend

The one that matters. Passing `FORBID_CONTENTS` to DOMPurify replaces its
default list rather than extending it. W2.1 passed `['mx-reply']` alone to
strip reply fallbacks and thereby silently un-forbade the contents of
`script`, `style`, `noscript`, `title`, `template`, `xmp`, `plaintext`,
`iframe`, `svg` and `math`. `<b><script>alert(1)</script></b>` rendered as
`<b>alert(1)</b>`.

Not executable -- React does not re-parse what it injects, and the tags
themselves were still stripped -- but a real weakening of a defence-in-depth
layer, and precisely the accidental widening the standing law warns about: I
narrowed for one tag and widened everywhere else without noticing.

What hid it for four commits: the existing test only checked a BARE
`<script>`, which DOMPurify force-removes anyway and which kept passing. Only
the NESTED form shows the difference. **The lesson is about the test, not the
config** -- a negative test that only exercises the easy shape gives false
confidence. The fix vendors DOMPurify's default list; DEPENDENCIES.md now
carries a scan-before-upgrade note, since a vendored constant drifts.

### G-tp10 (gotcha) -- a security suite that passes without a DOM is worthless

Without a DOM, DOMPurify's default export is built with a null window,
`isSupported` is false, and **`sanitize()` returns its input unchanged**.
Every negative test would have passed while sanitizing nothing.

So the suite installs jsdom onto `globalThis` before importing messageBody
(dynamic import, since static imports hoist above that) and opens with live
proof that the sanitizer is running. Verified by deleting the DOM and
confirming the suite fails on assertion one rather than passing vacuously.

### D-tp07 -- how `class` was allowed without opening a styling hole

Highlighting needs `class` to survive. Our own UI is styled by class, so a
message able to set `class="tc-row-actions"` on its content could paint
something that looks like part of the app. The shape:

  1. sanitize WITH class, so a `language-js` hint from another client survives
  2. `scrubClasses()` deletes every class except `language-*` on a `<code>`
  3. highlight -- hljs reads textContent and emits its own escaped markup
  4. sanitize again

Step 2 is what makes step 4's allowance safe: its input is our output, not the
sender's. The same scrub now runs on the SEND side too, where it matters more,
because a user can type literal HTML straight into the composer.

`data-mx-spoiler` follows the same pattern, admitted BY NAME with
`ALLOW_DATA_ATTR` still false, and the a11y attributes (`tabindex`, `role`,
`aria-*`) are set by us after pass 1 has deleted any the sender supplied -- a
sender-controlled `tabindex` could reorder the page's focus.

### G-tp11 (gotcha) -- substring assertions on HTML lie in both directions

Three checks failed on output that was correct. `<` inside an attribute VALUE
is legal and inert, so `includes('<img')` false-positives on an escaped
string, and it proves nothing about what a browser would build. Those checks
now re-PARSE the output and assert on the resulting DOM.

### The regex bug the checks caught before it shipped

`||one|| and ||two||` parsed as reason="one", text="| and ". The optional
reason group happily eats the first pipe of the closing `||`. Requiring the
reason delimiter not to be followed by another pipe forces a backtrack.

### What landed

- **W2.L1** syntax highlighting, bounded (20k skip, 2k autodetect cap), theme
  hand-written against the hljs class contract rather than importing one that
  would fight the Compound tokens.
- **W2.L2** spoiler rendering, delegated click/keydown, blur via filter so
  revealing never reflows.
- **W2.L3** spoiler composing AND fenced code blocks on the send side --
  closing the gap W2.L1 recorded, where this client could highlight code
  blocks it received but never send one. The block parser is used only when a
  fence is present; switching wholesale would wrap every message in `<p>`.
- **W2.L4** typing indicators, relocated between timeline and composer.

### Verification
260 checks pass, 61 of them sanitizer/security. Everything visual is PENDING
OPERATOR VERIFICATION; the ledger carries the list. The highest-risk
regression to eyeball is that ORDINARY messages are unchanged by the
parseInline -> parse switch.

### Still open in Wave 2
W2.7 pinned messages, W2.8 forwarding, W2.9 mention autocomplete. Nothing
deployed; nothing outside the repo written.

---

## 2026-08-07 -- parity-v1 Wave 2 COMPLETE: pins, forwarding, mentions (auto run)

Closes the Wave 2 verb chain. All 9 chain steps and all 4 lane items are in.

### What landed

- **W2.7 pinned messages.** `m.room.pinned_events` is room state, so it is
  power-level gated like any state write and the verb is hidden when
  unwritable. Writing REPLACES the whole list, so pin/unpin is
  read-modify-write; the list is re-read from state immediately before writing
  rather than trusting a render-time value, which makes the concurrent-pin
  window as small as it can be without a server-side patch operation.
- **W2.8 forwarding**, with a deliberately generic `RoomPicker` that Wave 3's
  invite and DM flows will reuse.
- **W2.9 mention autocomplete.**

### D-tp08 -- a forward strips context, and m.mentions is the one that matters

A forward is a NEW message carrying the same payload, not a copy of the event.
Off come `m.relates_to`, `m.new_content`, the gallery batch hint, the domain
TTD, and both reply fallbacks. The one with consequences for a person rather
than for rendering is **`m.mentions`**: forwarding a message must not ping
people who were mentioned in a conversation they were part of somewhere else.

Images forward by MXC REFERENCE -- the same content URI named again. No
re-upload, so no second copy on the homeserver and, worth noting against
O-tp6, no duplicate booru post from the bridge.

### D-tp09 -- mentions are masked before markdown, restored after sanitizing

The same shape spoilers use, for a sharper reason. Substituting a display name
into the FINISHED HTML means searching for that name inside markup, where it
can match inside an `href` and corrupt it: a user called "test" would rewrite
half the links in their own message. Masking first makes the substitution
positional instead of textual.

Three details that each earned a test: longest-match-first (with "@sab" and
"@saber" both pending, masking the short one first leaves a stray "er");
only mentions whose text SURVIVED in the draft are sent (picking a name then
deleting it must not ping them); and split/join rather than `replace()`,
because a `$` in a display name is read as a replacement pattern.

The sanitizer was NOT widened for this -- anchors and `href` were already
allowed, and a check asserts a matrix.to permalink survives. A reply now also
adds the answered sender to `m.mentions` per MSC3952, which is what makes
replies actually notify.

### G-tp12 (gotcha) -- derived data does not belong in state

The pinned-row list was briefly held in `useState` with an effect to keep it
in sync with props, which is a setState-in-an-effect-body and cost a lint
error (G-tc01 again). It is derived entirely from props, so it is a `useMemo`.
The rule generalises: reach for state only when something cannot be computed
from what is already in hand.

### Verification
306 pure checks pass. The ordinary send path is deliberately byte-identical
when no mentions are present -- explicit content is only constructed when
`m.mentions` has to ride along -- because Wave 2 has touched the composer's
send path five times now and the no-op case is the one worth protecting.

Everything visual is PENDING OPERATOR VERIFICATION; the ledger carries the
list with the second-identity items marked.

### Next
Wave 3 -- rooms and navigation. Nothing deployed; nothing outside the repo
written.

---

## 2026-08-07 -- parity-v1 Wave 3: rooms & navigation (auto run)

Eight of nine. W3.4 (custom room ordering) is deferred on analysis and the
analysis is in the ledger, not here -- the next session should start from it
rather than rediscover it.

### What landed

Mark-as-read, room header topic + member count, local rename override,
server-backed mute, the user picker, invites, start-a-DM, create room/space.

### D-tp10 -- mute moves to the server, snooze deliberately does not

A local mute only silenced this browser. A push rule silences the account,
including push to a phone, which is what people mean by muting a room. So the
push rule became the source of truth, with the local map surviving as a
read-fallback that migrates forward on the first toggle-touch rather than by a
silent mass rewrite (O-tp2 as recorded).

Snooze stays local, and this is the deliberate half. A push rule has no
expiry, so "mute for 8 hours" would need a timer to remove it -- and a timer
in a browser tab that may be closed is a promise the client cannot keep. A
snooze that silently became permanent is worse than one that only applies
here.

`isMutedNow` kept its exact shape, so the nav's name suppression, its
space-level notification aggregation and the context menu all inherited this
with no edits at all.

### D-tp11 -- partial success must be reported, not swallowed

Two features in this wave can half-succeed, and both say so:

- **Creating a parented room.** `m.space.child` is written INTO THE SPACE, so
  it needs power in the SPACE, not in the new room. Creation can succeed while
  parenting fails, leaving a real room the user cannot see anywhere. The
  dialog stays open, explains why, and prints the room id so it can be adopted
  by hand.
- **Starting a DM.** The `m.direct` write is awaited after creation, because
  if it fails the room exists but is a DM nowhere, including in Element.

Related: invite failures report the SERVER's reason. A 403 means insufficient
power level and now says so, instead of "invite failed" -- the kind of
vagueness that makes people retry pointlessly.

### G-tp13 (gotcha) -- m.direct is not self-cleaning

It keeps rooms the user has left. A DM-detection hit therefore has to be
verified against actual membership before being reused, or the client
cheerfully "reuses" a room nobody is in. Detection runs first regardless:
opening a second DM with someone you already have one with is the most common
way this feature goes wrong, and the room list then shows two identical
entries with the history split between them.

### G-tc01 again (twice)

The debounce effect in the user picker set state in its body for the
short-query case, and the pinned-row list was briefly held in state with an
effect to sync it. Both fixed at source rather than absorbed into the lint
baseline, which has now held at 23 across the whole campaign. The pattern is
consistent enough to state plainly: **if it can be computed from what is
already in hand, it is not state; if it must be set, set it from a handler or
a timeout, never an effect body.**

### Deferred
W3.4 custom room ordering. The store half is done and shipped; the drag UI
needs per-sibling-group containers, `data-flip-id` on nav rows, a scroll
container that is not the drag container, and a decision about favourited
descendants that render outside their group when a space is collapsed. All
tractable, none verifiable from a headless box, and it lands in a large
working file -- so it is recorded rather than rushed. Full analysis in the
ledger.

Nothing deployed; nothing outside the repo written.

---

## 2026-08-07 -- parity-v1 Wave 4: members & presence (auto run)

All five items. Honorific sorting, profile-card wiring, own-profile editing,
block/ignore, presence.

### D-tp12 -- sort by TIER, not by power level

Two moderators at PL 50 and PL 99 are both "@". Ranking them by raw power
level would split them apart in a list that is showing the same glyph for
both, so the order would visibly disagree with the labels. The comparator
buckets by tier and then sorts alphabetically inside it.

### D-tp13 -- presence renders nothing, and that is the feature

Synapse ships with presence disabled on many deployments. When it is off the
server simply never sends `m.presence`, and there is no such thing as
"offline" -- only "unknown". Drawing a grey dot for unknown would tell every
member of a room that everyone is offline: a claim the client invented rather
than anything the server said.

So an unknown user gets no dot and no status line. **This feature is expected
to render nothing until the operator enables presence server-side**, and that
absence is the correct result rather than a bug to chase.

### G-tp14 (gotcha) -- ignoring is not retroactive

`m.ignored_user_list` is account data, so the server stops sending an ignored
user's events -- but not the ones already in a loaded timeline. Those stay
until a reload. The renderer therefore has to filter as well, and it does so
in `toItems` rather than in the row: filtering at the fold point means an
ignored sender leaves no gap, no "message hidden" placeholder, and no orphaned
reaction or read receipt pointing at a message nobody can see.

Ignoring yourself is refused outright. The server would accept it, and a
client that hides its own messages reads as data loss.

### G-tp15 (gotcha) -- the harness could not load half the tree

`import.meta.env` is injected by Vite at build time; Node has none, so any
module reading it threw on import. That had been quietly limiting what could
be tested to modules avoiding `media.ts` -- a constraint I had been working
around without noticing it was a constraint.

`import.meta` cannot be patched from outside a module, so `checks/_hooks.mjs`
now rewrites the source as it loads. `toItems` became directly testable, which
is how the ignore filter is covered.

Worth stating as a lesson rather than a fix: when a harness quietly refuses a
whole class of module, the temptation is to keep choosing testable modules.
The cost is invisible until something important sits on the wrong side of the
line.

### Wave 4 leaves nothing deferred
The only outstanding Wave 3 item remains W3.4 (room ordering), whose analysis
is in the ledger. Next is Wave 5: search, link previews, polls, custom emoji.

Nothing deployed; nothing outside the repo written.

---

## 2026-08-07 -- parity-v1 CLOSEOUT: Wave 5, Wave 6, W3.4, and a media-routing fix

The campaign is feature-complete: 30 of 30 audit items. This entry covers the
final run and the closeout.

### The bug that turned into an architecture fix

Reported as "backgrounds don't reach other users, and domain backgrounds don't
even show for the setter". Two different situations, and only one was a bug.

CHAT backgrounds are per-user by design and always have been -- the header
comment in `ui/chatBackground.ts` records a shared variant as a deliberate v2.
They were not failing to send; they were never sent.

DOMAIN backgrounds were genuinely broken, in two layers:

**G-tp16 (gotcha).** `setBackground` caught every write rejection and resolved
anyway, under a comment claiming "local UI already reflects the choice". It
does not -- the background is read back from room state, so a failed write
means it exists nowhere. And because the promise resolved, the editor's
`await` passed and it called `onExit()`. **A failed save was pixel-identical
to a successful one.** Third instance of D-tp11 this campaign.

**D-tp14 -- backdrops belong on the R2 gateway.** With the failure finally
visible it read `M_MISSING_TOKEN`, which is a MEDIA error, not a state one.
Both backdrops were fetched direct from the homeserver's
`/_matrix/client/v1/media/download`. That was never intentional. They are
user-uploaded CONTENT, uploaded by the very same `client.uploadContent` call
as a chat image -- the divergence was only ever on the READ side.

This client does send an Authorization header on that route, so the header was
being LOST in transit: a cross-origin redirect strips it, and so does a proxy
that does not forward it on a media path. Either way the gateway avoids the
whole class, because its ORIGINAL response is a presigned URL delivered as
JSON rather than a redirect -- which is exactly why `fetchMediaSrc` exists.

Backdrops now route through the gateway with NO fallback. A fallback would
have hidden the remaining work; a visible 403 is worth more than a background
that loads by a means nobody chose. `fetchHomeserverMedia` was deleted rather
than left unused -- an exported helper that routes media the wrong way is a
footgun someone reaches for later.

The other half is the operator's: the fourier-auth gateway must authorize
backdrop media by ROOM MEMBERSHIP. If a user can see the room in Matrix, the
same token should fetch its background anywhere in the suite.

### Wave 5

Search, link previews, polls, MSC2545 custom emoji. The recurring theme is
refusing to overclaim: search labels its local fallback as partial rather than
answering "not found" about a room it has barely read; previews render nothing
at all when the server declines; presence and previews are both opt-in or
server-gated and say so.

Poll tallying is enforced by the READER, not trusted from the wire --
last-vote-wins, post-close votes discarded, over-selection trimmed, and only
the poll's creator may end it. That last one is the same forged-authority hole
S1 closes for edits, and it would have been easy to miss.

### Wave 6 -- and why it was correctly scheduled last

Day separators and same-sender grouping re-lay-out the Row that every Wave 2
feature decorates. Both live in `applyLayout`, a SECOND pass over the folded
items: the fold decides what exists, the layout pass decides how it looks.
Keeping them apart is precisely why grouping landed without revisiting a
single Wave 2 feature -- it collapses the HEADER and touches nothing else, and
six checks assert exactly that.

**G-tp17 (gotcha).** The day separator started as an early return inside Row,
above its hooks -- a rules-of-hooks violation worth five lint errors. It
belongs at the call site, which is what the design note said in the first
place ("Row untouched"). The note was right and I had to be told so by the
linter.

### W3.4, un-deferred

The four obstacles recorded when this was deferred all closed, and one closed
better than expected: passing the sibling GROUP as the drag container is
geometrically correct, because the group does not scroll and `scrollTop` stays
0. The only real cost is edge-autoscroll. Deferring it was still right -- the
analysis is what made the second attempt quick.

### Closing note on the lint baseline

23 problems at Wave 0; 23 at closeout, across ~40 new files. It moved five
times mid-work and was pushed back down each time by restructuring rather than
by moving the line. Every one of those five was G-tc01 or a sibling of it, and
they are worth reading as a set: React Compiler rules do not bend, and each
time the fix was better code than the version that tripped them.

### Nothing deployed. Nothing outside this repo written.

---

## 2026-08-07 -- backgrounds: post it, then reference it

Operator asked the right question: what is gating every other piece of media
that a background cannot use the same way? The answer is that nothing about
the media differs -- **the gate keys on the media having been POSTED**.

fourier-auth authorizes booru CONTENT: media that exists behind an `m.image`
message. A background was uploaded with `client.uploadContent` and then
referenced only from a STATE event, so no post ever existed, the gate had
nothing to authorize against, and it 403d for precisely the reason avatars do
(D-bf01). The upload was never the problem; the missing post was.

### D-tp15 -- make the media the thing the gate already authorizes

Rather than teaching the gateway a new case (authorize by room membership),
upload the file, POST it as a real `m.image` carrying a
`net.41chan.background` flag, and reference that mxc from the state event.

The permission model then falls straight out instead of being implemented: the
post lives in the room, so anyone who can see the room can fetch its bytes
anywhere the token is accepted. That is exactly the rule wanted, now enforced
by the same machinery as every other image.

It also deletes an infra dependency. The blocking item raised at closeout --
"the gateway must authorize backdrops by room membership" -- is gone. No
gateway change is needed at all.

The state event carries the post's `event_id` as well, so a background records
which post authorizes it and therefore who set it.

Background posts are filtered out of the chat log: they are wallpaper, not
something someone said. The filter keys on the flag alone, so an ordinary
image is untouched.

Chat backgrounds get the same treatment, which also repairs them -- routing
backdrops to the gateway would otherwise have left them 403ing too, since
their mxc was uploaded-but-never-posted for the same reason. Their SETTING
stays per-user and local, as designed; only the bytes become a room post.

### The lesson worth keeping

I had reached for the harder half of the problem. The failure was real and my
diagnosis of the routing was right, but the fix I proposed -- change the
gateway's authorization model -- was the expensive way to reach a state the
existing model already describes. The cheaper move was to satisfy the rule
that was already there. Worth remembering when a component "needs a new
permission": check first whether the thing can simply be made to fit the
permission that exists.

### The booru side is a non-issue (corrected)
I recorded "bmb must be taught to skip background posts" as an open item. It is
not one. The booru can filter or hide posts by flag on its own side, so a
flagged background reaching it is a display decision there, not a constraint
here. Carrying `net.41chan.background` on the post IS the entire requirement,
and it already ships.

Worth keeping as a pattern rather than a one-off: emitting a well-named flag is
usually the whole obligation an upstream owes a downstream. Deciding what the
downstream does with it is not this repo's call, and filing it as a blocking
question was me inventing a dependency that did not exist.

---

## 2026-08-08 -- the background bug: sliding sync never delivered the state

Resolved. The domain background works. The cause was not media, not
permissions, not encoding, and not any of the four things fixed on the way to
finding it.

### G-tp18 (gotcha) -- sliding sync delivers ONLY the state you name

`required_state` in the sliding-sync list config is an allowlist. A state type
absent from it is not delivered late or partially -- it never arrives, and
`room.currentState.getStateEvents(type, '')` returns null forever.

`net.41chan.domain.background` was not in that list. So the write returned
200, the event existed on the server, and the client that wrote it could not
see it. `background` stayed null, nothing rendered, and **no media request was
ever made** -- which is exactly what the console showed once it was read in
full: not one request to the gateway.

Three more features were reading state the sync does not deliver, all added
this campaign and all silently dead on a fresh sync: `m.room.topic` (room
header), `m.room.pinned_events` (pinned messages), `im.ponies.room_emotes`
(emoji packs). Media tags were unaffected only because they are read off the
timeline rather than currentState.

The rule is now written at the list itself: anything read through
`currentState` must be named in `required_state`.

### What made this take eight rounds

The reported symptom -- `M_MISSING_TOKEN` -- was the routine sliding-sync
token-expiry cycle. It appears in the console immediately before "Attempting
to refresh token". It had nothing to do with backgrounds at any point.

I treated a recurring symptom as the failure and built four separate
diagnoses on it without once establishing which request produced it. Each
diagnosis was internally coherent and each fixed something genuinely broken --
a swallowed write error, an unintentional homeserver read path, an `<img src>`
that cannot carry a credential, a bespoke media path nothing else used -- but
none was the bug, and the real one was invisible in every one of those frames.

Three pieces of ground truth ended it, each eliminating an entire stage in a
single message: the event source (the post is correct), the state-write PUT
returning 200 (the write is correct), and the full console (there is no media
request at all). Every one of those was available from the first round. Asking
for them instead of reasoning outward was the whole job, and I did it sixth.

### D-tp16 -- no failure is silent

The campaign's own gotcha register was ~9/17 "something silently ate or
altered data", and this bug was the purest instance: a 200, a real event, and
a client blind to it, with the only visible error belonging to something else.

So every discarded error in the tree was audited -- 36 sites. Storage writes,
behaviour-changing reads, user-initiated sends and a cache read now report
through `client/report.ts` (deduped per scope, since a failing localStorage
fails every time). Leaving a room now tells the user why it did not happen,
where before it showed nothing at all. Eleven sites remain deliberately
silent -- pointer capture mid-gesture, unparseable strings, hljs degradation,
the directory probe -- and each now states why at the site.

The generalisation worth keeping: fixing a bug and leaving the silence that
hid it means the next failure down that path is invisible again. `useReadMarker`
proved it -- a past gotcha records that exact call failing silently and
freezing unread counts for a session; the fix landed, the swallow stayed.

### Deployed
tc.41chan.net, release 20260808-035127-de5fff9. Confirmed working by the
operator.

---

## 2026-08-13 -- UI pass: layout that stays put, counts that exist, and arrivals

Branch `ui-pass-v1`. Five reported bugs, one that turned out not to be a bug
here at all, and a new feature. Nothing deployed.

### The two layout faults were the same law twice

Hovering a message bumped the whole conversation. The row footer existed only
to hold the hover-revealed "+", so it collapsed to `height: 0` and grew ~22px on
hover -- and because the timeline re-pins to the bottom while following, every
hover slid the log up and every mouse-off dropped it back. The affordance was
being paid for in row height.

So it moved out. `ReactionStrip` split into `ReactionAdd` and `ReactionPills`,
because the two halves belong in different places: a media body takes a rail to
the RIGHT of the picture, a text body takes a reserved inline slot after the
text. The "+" is pinned at the TOP of the rail rather than after the pills, so
it does not migrate as reactions accumulate -- an affordance that moves as
content arrives is one the user has to re-find.

The autoscroll fault had the same shape and a nastier second half. An inline
image was a 120x90 placeholder and then an image up to 320px -- a couple hundred
px of late growth. That growth fired a scroll event, and the handler read it as
"the user scrolled up" and disengaged follow mode, after which the ResizeObserver
had nothing left to re-pin because it checks the very flag the growth had just
cleared. **A scroll event says the viewport moved relative to the content; it
does not say the user moved it.** Images now reserve their box from the event's
own `info.w`/`info.h`, so there is nothing to chase, and the handler compares
`scrollHeight` between samples before believing anything about intent.

### The selected room was invisible, and provably so

`bg-action-primary-rest` and `text-primary` both resolve to `gray-1400`. The
current room painted #ebeef2 on #ebeef2: contrast 1.00:1. It is a SOLID token,
and Compound pairs solids with `text-on-solid-primary` -- the row had paired it
with the ordinary text colour. Worth keeping as a habit: a semantic token name
is not evidence that two tokens differ.

### The unread coloration was never broken

The operator asked for green unread and orange ping counters, and then said to
fix the existing coloration first because it had never worked. It had been
working perfectly, rendering a number that was always zero.

Simplified Sliding Sync does not deliver notification counts. Synapse sends
`notification_count: 0` for every room, always -- and it SENDS the field, so the
sdk's `!= null` guard passes and `setUnreadNotificationCount` is called with a
real zero. Nothing errors. Nothing warns. Every room has read 0 since sliding
sync landed on 2026-07-19.

It took five rounds, but the right five: the render path first (the getter reads
what the setter writes), then a hook on `sendReadReceipt` proving no receipt was
being sent, then the push rules (`.m.rule.message` enabled, notifying), and
finally the same question asked down the classic path -- which answered
`notification_count: 5` for a room the sliding-sync path had just set to 0. Each
step eliminated a whole layer instead of adding a theory on top of one.

That discipline is the direct inheritance of 2026-08-08, and it is the reason
nothing was built on a wrong diagnosis this time. **The check that ended it was
non-destructive**: one filtered classic `/sync` through `client.http`, no mode
change, no re-login, the running session untouched. Worth reaching for that
shape first -- the A/B I had queued up would have cost a full re-sync to learn
the same thing.

Counts now come from a stateless classic `/sync`. Stateless is a requirement,
not a shortcut: an incremental sync would ack the to-device queue out from under
the sliding-sync stream, which costs nothing today and would silently break the
deferred encryption phase.

### And then I starved my own poller

Shipped it debouncing on `ClientEvent.Sync`, which under sliding sync fires on
every long-poll cycle -- a few hundred ms apart in a busy room. Each one cleared
and re-armed the 1.5s timer, so the deadline outran the clock and it never fired
at all. Counts updated only when traffic went quiet, which in practice meant
when the current room changed. **The burst that most needs a refresh was exactly
the burst preventing it.**

Caught by the operator, not by a gate. It typechecked, linted, built and passed
every check. The scheduling rule is now a pure function with the burst simulated
against it -- 200 events at 15ms intervals, asserting none of them can re-arm or
postpone an armed poll.

A second, quieter instance of the same class turned up on review: if the timer
fired while a poll was in flight, the refresh was dropped and nothing re-armed.
Both faults are "an event was received and then silently discarded", which is
what D-tp16 is about, and neither was visible from the outside as anything but
"it updates sometimes".

### Membership events are people now

`[m.room.member]` had no case in `classify()` and fell through to the
unknown-type branch. The most common non-message event in a room rendered as its
own type name.

An arrival now bursts the person's own avatar pill into the log, one of six
variants -- poof, warp, slam, sparkle, glitch, iris -- picked from the event id,
so a given join always looks the same on replay while the log varies. It replays
on each entry into view, because scrolling to a message is a deliberate act:
read straight through and each plays once; go back and look on purpose and it
plays again.

Two decisions worth keeping. **Only arrivals animate** -- a ban rendered as a
cheerful pop is a moderation action made illegible, and restricting motion to
arrivals is what keeps it meaning something. And it keys on the membership
TRANSITION, never on rendered text: an `m.room.member` carries the whole member
state every time, so `join -> join` is a profile edit rather than an arrival,
and `ban -> leave` is an unban rather than a kick even though a moderator sent
it. None of those are separable from the text.

The last check written was the one that mattered most: everything else proved
the classifier correct, and none of it proved a membership event ever reaches
the renderer. `toItems` drops four other event classes; had it dropped these
too, the feature would have been dead and every other check would still have
passed.

### The tooling lied

`grep -P` is unreliable here -- `grep` resolves to ugrep, and it reported no
match for a literal plainly present in the file and zero non-ASCII characters on
a line that contained one. Every ASCII-discipline result this session had to be
re-run through Python before it could be trusted. They held, but the method had
not been sound. **A clean result from a tool that greps for what it hopes not to
find is not evidence unless the tool is known to work.**

### Not done, and why

The green/ping counters that started all this are still not built. The counts
they need existed for the first time only a few hours ago, and the operator's
instruction was to see the existing treatment work before deciding whether the
redesign is warranted. Building badges on a number that had always been zero
would have produced a feature that looked finished and never fired.

---

## 2026-08-14 -- interactions-v1: things you can say that are not sentences

Branch `interactions-v1`. Four features requested; two built, one part-built to
a deliberate scope line, one blocked on a fact I could not obtain. Spec for all
four in `docs/plan/INTERACTIONS_PLAN.md`.

### The through-line

A slap, a sticker, a reaction, a badly-chosen GIF -- all the same idea, which is
that a chat client should be able to say things that are not sentences. They
share a technical shape too: ephemeral or embedded media, addressed at a person,
rendered without disturbing the log. Writing that down first is what made the
catalog shared and the transports separate, rather than the other way round.

### Interactions live above the log, not in it

The obvious implementation is to render a slap inside the row of the person
being slapped. That is wrong twice over: rows are recycled as the timeline
scrolls and re-laid-out by same-sender grouping, so an animation parented to one
dies mid-play; and anything drawn inside a row can move it, which is the fault
this project has now fixed twice (G-tp19, G-tp20).

So interactions draw on an overlay that never occupies layout and never takes
pointer events, resolving both anchors from the DOM when the play starts.
`AvatarPill` was already extracted and shared by sender rows and membership
rows, so tagging it `data-user-anchor` made every one of them an anchor for
free -- the extraction done for the arrival animations paid for itself a day
later.

**A play whose anchor is off-screen is dropped, not clamped to the edge.** An
interaction nobody visible can receive is not worth faking, and the alternative
is a hand flying at the border of the viewport for no reason.

### What the wire deliberately does not carry

Who did it. The actor is always `getSender()`; an actor field in content would
let anyone author a slap "from" anyone else. That is the third time this shape
has come up -- an `m.replace` honoured only from the original sender, only a
poll's creator may end it -- and it was cheaper to close on the way in than to
find later.

The freshness gate rejects the FUTURE as well as the past, which is not
symmetry for its own sake: a client choosing its own timestamp could otherwise
pin an animation on everyone's screen indefinitely. The rate limit is enforced
by the receiver as well as the sender, because a limit only the sender enforces
is a limit only honest clients have. And a backwards clock jump does not reopen
it.

Forty-six checks, and almost all of them are the hostile cases rather than the
happy path. The happy path is one line.

### The catalog was the easy part, once it was shared

The domain registry carried two proof-of-concept entries under a comment saying
the real catalog was deliberately TBD, "per the operator -- do not invent the
catalog". With that gate lifted, the expansion turned out to be a data change:
`SelfActionEffect` and `ThrownProjectile` each animate whatever glyph the
definition carries, so the canvas renderers needed no change at all. Two to
eight entries, no rendering code touched.

The transports stay separate and the definitions are shared. Duplicating the
definitions would guarantee drift on the first addition; unifying the transports
would mean refactoring deployed canvas code whose lifecycle is entangled with
positions, on a box that cannot see it. The check that matters operationally is
the boring one: `square` and `throw` still exist, because those are the ids the
DEPLOYED client sends, and renaming either would look like "actions stopped
working for some people".

### A scope line, drawn on purpose

Custom emoji have been readable since W5.4 and pickable by nobody. Packs now
appear in the picker -- but only where an mxc key is usable, which today means
reactions, whose key IS the mxc and which already render as images.

The composer deliberately does not get packs. Inserting an mxc there would paste
`mxc://...` into the message as literal text, which is worse than not offering
it. Inline sending needs a shortcode-to-`<img data-mx-emoticon>` conversion and
a DOMPurify allowlist widening, and the standing law calls a sanitizer widening
security-critical: its own commit, minimal, with tests proving `javascript:`,
`data:` and non-mxc `src` still die. Bolting that onto the end of a long
unattended run is how a sanitizer gets a hole in it. Stopped instead.

### The GIF picker is blocked, and guessing would have hidden that

KLIPY is real and is one of three pickers Zulip supports alongside GIPHY and
Tenor; usefully, all three treat the API key as non-secret and expect every
browser to hold a copy, so a client-side picker is the intended shape and needs
no proxy.

What I could not get is the contract. `docs.klipy.com` refuses automated
fetches, so the base URL, auth parameter, endpoint paths, pagination and
response schema are unverified. **An adapter written from memory would look
finished and 404** -- and it would 404 quietly, behind a picker that renders an
empty grid. That is precisely the failure class of the last two campaigns, so
the split is: the provider-agnostic half is specified and buildable now, the
concrete adapter waits for the docs and a key.

Two things worth the operator's attention before a provider is chosen, neither
of them technical: KLIPY's stated model places ads between content and it ships
an Ads API; and all three providers see a search query and an IP for every user
who opens the picker, which is the same privacy surface that made URL previews
opt-in here.

### The thing I keep relearning

Three of the four areas were sized correctly only because the spec got written
before the code. The fourth was sized correctly because I checked a fact instead
of assuming it. Both are cheap; neither feels like progress at the time.

## 2026-08-21 -- the chat window, taken apart and put back (branch interactions-v1)

A long session that started as "why is a slap landing in the wrong place" and
turned into most of the chat window. Grouped by what it was really about rather
than by commit order, because the commits interleave.

### Everything silent turned out to be silent on purpose

Three separate bugs this session were invisible, and all three were invisible
because something had been written to make them so.

The interaction overlay resolved anchors against the scroller's VISIBLE box,
which is what its own comment says it intends, but it was mounted INSIDE that
scroller -- and `position: absolute; inset: 0` on a child of an `overflow: auto`
element pins it to the top of the SCROLLED CONTENT, not to the visible box. The
two origins differ by exactly scrollTop, so every play drew that far above the
screen and the layer's own overflow clipped it. It could only ever have looked
right in a room scrolled hard to the top. The menu opened, the event went out,
the optimistic play was admitted, and nothing appeared.

Then images. `fetchMediaSrc` keeps the failure body deliberately -- its comment
reads "Discarding it is why a media failure could only ever be diagnosed from
the browser's network tab" -- and `AuthedImage` caught it as `.catch(() => {`
and threw the whole thing away. The no-silent-failure sweep counted 36 sites and
missed the one behind every picture on screen.

And the console message the operator finally did get was not from the reporting
path at all: `pending.finally(() => inFlight.delete(key))` returns a NEW promise
that rejects whenever `pending` does, and nothing ever awaited that one. The
handled rejection and an unhandled one, side by side, every time.

The lesson is not "add logging". It is that a deliberate swallow needs a
deliberate report at the same moment, or the reasoning that justified the
swallow outlives the person who can remember it.

### An authorization that changes its mind is not a client bug

Thumbnails 403'd with M_FORBIDDEN and then, on retry, loaded. Same URL, same
token, same hint. An authorization decision that flips from deny to allow with
nothing changing on the client is a server-side race, and retrying a 403 --
normally pointless -- was the only reason images appeared at all.

What was ours: the room hint. Its comment said "Only ever needed for ENCRYPTED
rooms" and the code sent it for every room that had an id. Every room here is
unencrypted, so it was on every request and needed by none. Not free either: in
an unencrypted room the server can already see the event, so the hint adds
nothing but asks a stricter question -- "is this media yours in THAT room" --
about media legitimately rendered elsewhere, which is a forward, a thread panel,
a gallery cell. Avatars were the one thing that always worked, and avatars are
the one thing that never sent it. That was the tell, and it was sitting in the
operator's own description of the symptom the whole time.

### Speed had a ceiling nobody had named

An `<img>` cannot send an Authorization header, so every picture is a JS fetch,
which costs the browser's scheduling: no priority, no native lazy loading, and
nothing painted until the whole file lands. A paginating timeline fired every
request at once and the six on screen queued behind the forty-four that were
not. A cap of six fixes that, and LIFO rather than FIFO because requests arrive
in scroll order, so the newest is the likeliest to be under the reader's eyes.

The placeholder is the reservation, not decoration: one `box` value feeds both
the placeholder and the loaded image, so they cannot disagree and the row is
settled from first paint.

### The anchor bug was the layout's fault, twice

A slap aimed at somebody whose latest line was directly above flew to the top of
the screen. Only the LEAD row of a cluster carried an anchor, and resolveAnchor
takes the last match -- so the error was proportional to how much the target had
just said. Five messages in a row put them five messages above where you aimed.
The operator guessed date separators; the observation was exact and the guess
was wrong, which is the most useful kind of bug report.

The "empty space between names" was the second half: membership rows carried
anchors too, so a join notice could win the search and take the slap.

Worth recording that the anchor rule I had written two iterations earlier --
anchor only the cluster head, so a repeat avatar cannot steal it -- was a direct
instruction from the operator at the time, followed correctly, and wrong. The
instruction was about which thing the effect should centre on; it was not about
which rows should be candidates.

### Layout, four times, and that is the process working

Avatars moved right, then left. Names went left-aligned, then centred over the
avatar, then left again. The timestamp went beside the name, then into a gutter,
then stacked over the message. Each move was a response to seeing the previous
one, which is what a headless box cannot do and the operator can.

Two things fell out of it worth keeping. Absolutely positioning the avatar is
not a detail: 09:05 and 12:45 are not the same width, and in flow that walks the
avatar sideways line to line. And when the operator asked for the stacked lines
to equal the avatar's height, they specifically asked NOT to derive them from
it -- so they are their own tokens that happen to sum correctly. That is the
right instinct: a calc() would make resizing the avatar silently restyle the
text beside it.

### Where a decision was mine rather than theirs

Speech bubbles were specified as four shapes -- standard, thinking, yelling,
questioning -- with nothing said about how a line finds one. Rather than build
shapes nothing could select, the tone is inferred from conventions people
already use, and the whole rule is one pure function so that replacing it with a
per-message choice touches nothing else.

The ambiguous cases are decided on purpose: volume beats interrogation, so
"WHAT?!" shouts rather than asks, which is how it reads out loud. Brackets beat
both. And caps detection is ASCII-ONLY, because `toUpperCase()` is the identity
for scripts without case, so the obvious test would call every CJK and Cyrillic
message a shout -- asserted in a check so nobody helpfully fixes it later.

### One mechanism, because "exactly the same" has only one implementation

The domain and the thread strip both had to arrive and leave the same way. Two
transition implementations drift by their second edit, so there is one --
`useReveal` -- and both call it.

It unmounts on a TIMER rather than on `transitionend`, which is G-04f01d paid
for a second time: `transitionend` never fires for a no-op property change, so a
panel closed before it finished opening, or one whose transition is suppressed
under reduced motion, would never unmount and would sit invisibly over the app.

The carousel is the same idea stated as geometry: the track moves so the focused
card is under the middle, and the reading position never moves. The ends are
deliberately not clamped -- a carousel that refuses to centre its first and last
cards leaves them off-centre while every other card is centred, which reads as
broken edges rather than as a boundary.

### Two things I got wrong, recorded

I declared the connection-leak theory dead on an `ss` count taken AFTER the
mass teardown that was the evidence for it -- measuring the aftermath and
calling it exoneration. And I reported check counts in three commit messages
that were undercounts; the verified figure was 754 where I had written 737.
Neither changed what shipped, and both are the same failure: trusting a
measurement without checking when it was taken.

### Gates

tsc clean, lint at the 23 baseline throughout, build passing. Checks 626 -> 847.
Six new check files: media, systemEvents, concurrency, carousel, bubbleTone, and
the geometry added to interactions. Nothing visual is claimed -- this box is
headless, and the pending list in `docs/plan/INTERACTIONS_PLAN.md` is what needs
the operator's eyes.

**Still unbuilt: squirt and guard**, specified in the ledger with D-in08, D-in09
and D-in10 recorded and unchanged.

## 2026-08-21 (later) -- squirt, guard, and three panels that did not fit

### The panels were wrong in the way a headless box cannot see

The domain was built as an overlay across the whole chat, and what the operator
actually wanted was for it to EXPAND INTO the empty space beside the
conversation -- floor to ceiling, chat still readable to its left. The bubbles
stop well short of the edge; everything past that was already dead space.

So the bubble's max width and the panel's left edge became one number. Two
values would overlap the first day either changed, and this is exactly the case
where they must agree.

The thread strip could not be closed, and the reason is worth writing down: the
strip lands over the top of the timeline, which is where the timeline's own
Threads toggle lives. Opening it hid the only control that could dismiss it. A
panel whose dismiss control is underneath itself is a trap, and it is the kind
that only appears the first time somebody opens it -- there is no way to reason
your way to it from the code, and no test that would have caught it.

And the cards ran out of the bottom because 178px had been budgeted for either
the header or a whole card, not both.

### Squirt: the first thing here that outlives its own animation

Everything before this was strictly ephemeral, and the campaign's second
constraint said so. Persistent droplets sit close enough to that line that
building them quietly would have retired the constraint by accident, so it was
amended out loud instead: **nothing is ever reconstructed from history.** A live
effect may outlive its animation; once gone it never comes back. That keeps the
protection that mattered -- no burst of month-old slaps on join -- and allows
water to sit on a row for ten seconds.

The droplets live on the ROW rather than on the interaction overlay, and that is
not an implementation preference. The overlay resolves its anchors once and
holds them, deliberately, because chasing a scrolling list looks like a bug. A
persistent mark there would have to re-resolve on every scroll, which is the
exact cost the layer exists to avoid. On the row they scroll for free.

Clearing them needed an IntersectionObserver rather than an unmount, because the
timeline is not windowed -- every loaded event stays in the DOM, so a row that
scrolls away never unmounts and the water would sit there for hours.

### Who got wet is a different answer on every screen

The splash follows the rule the operator set: every client computes its own. The
wire carries who squirted whom and nothing else. A sender's list of casualties
would describe the sender's viewport, not yours, and would be forgeable besides
-- the third time this shape has come up, after the actor read from getSender()
and the m.replace honoured only from its original sender.

The geometry is perpendicular distance to the SEGMENT, not to the infinite line
through it. Somebody standing well past the target, or well behind the shooter,
is not in the line of fire however neatly they line up with it. That clamp is
one `Math.max(0, Math.min(1, t))` and dropping it soaks the entire room, so it
has its own check.

### Guard, and the flag that could not go on the wire

Nothing in the event says "this was reflected". It cannot: a sender who could
set that flag could also decline to set it, and a shield you can talk your way
past is not a shield. Every client works it out from the guard event it already
received.

That leaves a race, and it is the honest one -- a client that never saw the
guard plays the hostile action straight. It is not wrong, it simply knows less,
and a handshake to fix it would cost more than the mismatch does.

Two answers rather than one, because there are two questions. Hostile things
REFLECT: the ends are swapped, which reuses the entire travel choreography
instead of inventing a backwards one. Everything else DEFLECTS -- it plays and
stops short. A hug should not be punished for arriving while somebody is
defensive, and refusing it outright would read as the client dropping the event.

Hostility had to be a catalog flag rather than "is it targeted", because a hug
is targeted and welcome. And a guard timestamped in the future is refused for
the same reason the freshness gate rejects future events: otherwise a client
with a chosen clock holds a shield up permanently. That is the second time that
exact reasoning has been needed, which suggests it is a property of the whole
transport rather than of either feature.

### Gates

tsc clean, lint at the 23 baseline, build passing. Checks 847 -> 890, with the
splash geometry, the stand-off, and guard's reflection rules each covered --
including the degenerate cases that would otherwise hand a NaN to a CSS
transform, which fails silently by dropping the whole rule.

## 2026-08-22 -- faces, and three surfaces that were carrying each other's furniture

### Seven faces, and the rule that made them safe

Typing `:3` puts it over your avatar for a moment. The whole feature is one pure
function plus some keyframes; what took the thinking was the matching rule.

`:3` appears inside `12:30` and inside `http://host:3000`. A substring match
would fire an animation at somebody every time they mentioned a time or a port,
and -- this is the part that decided it -- they would have no way to work out
what they had done. So it matches whole tokens only, whitespace or the ends of
the message on either side. The cost is that `:3!` does not fire, which is the
cheaper mistake by a wide margin.

Case-sensitivity is not a preference here either: `o_O` and `O_o` are two
different faces, so folding case collapses them. Which means `O_O` has to be
NOT a face rather than being helpfully normalised into one of the two, and that
has its own check -- "normalise the input" is exactly the tidy-up somebody
performs later in good faith.

The operator asked for random entrances and exits. They are seeded from the
event id instead, and that is a deviation worth defending: the arrival
animations already record why, which is that a fresh pick per replay makes one
row look like a different event each time it scrolls past. It also means two
people in a room watch the same face arrive the same way. Random across
messages, fixed for a given message.

### Three surfaces, each carrying furniture that belonged to another

The domain brought a whole second chat with it -- its own Timeline, TypingBar
and Composer. That was correct when domain mode REPLACED the timeline: there
would have been no conversation otherwise. It stopped being correct the moment
the domain became a panel beside the real chat, and nobody noticed because the
code had not changed; its meaning had.

The interesting part was what fell out when removing it. The embedded composer
was doing one thing nothing else could: stamping a time-to-die on a post. Delete
it naively and that feature quietly disappears. So the TTD's value moved up to
the caller and is handed to the one real composer while the domain is open. The
control stays on the canvas, which is what it applies to; only the value
travels.

The thread strip had the mirror-image problem: its scope chips sat on their own
row, which was free in a tall side column and expensive in a 236px strip. And
when the chips moved up, the sort select was left alone on the row below -- the
first pass hid that row in carousel mode, which is how a control gets lost
because its container was in the way.

### The leash

Opening a thread froze the carousel on it, and the cause was not the click
handler. The effect that brings an opened thread's card to the reader listed
`focus` as a dependency, so every time the reader scrolled away it re-fired,
observed that the active card was no longer centred, and pulled it back. A
one-off nudge expressed as a continuous condition becomes a leash.

Recording which thread has already been centred for makes it happen once. And
that immediately created a second problem worth noticing: while the carousel was
leashed, "the thread being read" and "the card under your eyes" were the same
card, so one visual treatment served both. Freeing the scroll split them apart,
and the open thread needed to say so on its own -- at any distance, including
the far end of the track where cards dim to a third of opacity.

### A design borrowed, and the part deliberately left behind

The thread cards now follow fourier-sampling's `.tcard`: square cover, small
accent line for provenance, subject in bold, faint counts. Adapted rather than
copied, and the adaptations are where the thinking is.

There is no board or post number, so the accent line became the ROOM. There is
no thread title in Matrix, so the opening message stands in -- over two lines,
because one line rarely distinguishes two threads that begin similarly.

And the archive's present/missing counts were left out for a better reason than
"the operator said so". They describe a capture that can be COMPLETE. A live
Matrix thread never is, so there is no state for that pill to report; it would
be a gauge wired to nothing.

### The constant that lives in two files

The card width is arithmetic in ThreadList and a rule in the stylesheet. The
strip height has to hold a card plus its header. I got the second one wrong
twice in a row, so there are now six checks that read both files and compare
them.

That is not a normal thing to test, and it is worth being explicit about why it
earns its place: a drift there does not throw and does not fail a build. Every
card is simply centred by the difference, and the carousel aims slightly wrong
for ever after -- which presents as a rendering bug rather than as a mismatched
number, and would be diagnosed in the wrong file.

### Housekeeping

The Guard row had taken the ledger id `G1`, which the GIF-picker row has held
since the campaign opened. Renamed to `GD1`; the older claim wins.

### Gates

tsc clean, lint at the 23 baseline throughout, build passing. Checks 890 -> 951.
Two new check files (faces, guard) plus splash geometry, the guard stand-off and
the cross-file constants.

One report is unresolved rather than fixed: the operator says the card design
did not take. It is live -- the markup branch renders, the rules are in
src/index.css, and `tc-tcard-cover` is present in the built stylesheet -- so the
next step is a hard reload, and if it still does not appear the fault is
somewhere I have not looked yet rather than somewhere I have.

## 2026-08-23 -- the wrong card, and how long it took to find out

### Two cards, and I built the other one

The operator asked for fourier-sampling's thread card design. I searched the
repo, found `.tcard` in `public/style.css`, built from it, and reported it done.
They said the design had not taken. I checked the markup, the stylesheet and the
built bundle, confirmed all three were correct, and said so.

We were both right, which is why it took three exchanges. fourier-sampling has
TWO thread cards: the compact `.tcard` in the sidebar of `style.css`, and the
much richer `.card` in `curate.css`. I had built the first faithfully. They
meant the second.

The screenshot is what ended it, and it should have come first from my side --
not from theirs. When somebody says a design does not match and the code
provably renders, the remaining possibilities are that they are looking at a
stale build or that we are looking at different designs. I checked the first
exhaustively and never checked the second, which is the one that costs nothing:
grep the repo for a SECOND card before insisting the first one is live.

### What transferred, and what could not

FIRST/LAST transferred without adaptation, and it is the best part. Its purpose
in the archive is that two absolute times sit at the same x on every card down a
page -- fixed-width columns, tabular numerals -- because that alignment is the
only thing that makes a column of them comparable. Matrix hands us exactly those
two instants for a thread. Nothing to translate.

The completion bar could not transfer, and the reason is sharper than "it does
not apply here". It measures how much of a FINISHED thread has been captured. A
live Matrix thread is never finished, so the bar has no value to display -- it
would be a gauge wired to nothing, which is worse than an absent gauge because
it looks like it is telling you something.

The liveness column did transfer, by asking the archive's question -- is this
still happening, and for how long -- of the only signal Matrix offers, which is
when somebody last posted.

### A clock a component may not read

`Date.now()` during render is impure, and the compiler rule says so plainly: the
same render can produce different output on a re-render nobody asked for. But a
card reading "4h 25m" genuinely needs the time, and needs it to tick.

So the clock moved out of React and is read through a store. One interval for
the whole app, started on the first subscriber and stopped after the last,
ticking once a minute because a minute is the smallest unit anything renders.
The alternative -- a timer inside each card -- is dozens of them firing to say
the same thing.

### A mistake borrowed along with the design

The sampling repo's CSS carries a comment about a placeholder that reused a
global `.empty` class, inherited an 80px margin, and inflated every card in the
grid from 62px to 216px. The catalog looked entirely correct and was simply
enormous.

Ours uses a scoped data attribute instead. Copying a design is a good moment to
read the comments about what went wrong the first time, since they are written
by somebody who has already made the mistake you are about to.

### Gates

tsc clean, lint at the 23 baseline, build passing. Checks 951 -> 981, the new
ones covering the two formats -- durations that never print three units or a
negative, and timestamps that are the same WIDTH for any date, since equal width
is what the aligned columns actually depend on.

---

## 2026-08-23 (later) -- e2ee-dms: the premise was wrong, and that was the finding

Opened the encryption campaign, and the first real work was not code. The
ledger had been written on the premise "add encryption to a client that has
none". Checking the deployed server rather than assuming it replaced that
premise outright: users arriving at this client overwhelmingly ALREADY hold a
cross-signing identity and a live key backup, made by another client that
encrypts DMs by default. Human-to-human DMs here are already encrypted.
Technetium is the LAST client on this network to adopt E2EE, not the first.

That reorders everything. The dangerous call stops being "set encryption up"
and becomes "set encryption up on an account that already has it", which is
the same call wearing the same word. Bootstrapping cross-signing with the
SDK's reset option against an existing identity replaces working credentials
and orphans every key in the user's backup.

Three consequences fell straight out of it. Device verification left the
deferred pile, because a fresh login is an unverified device on an account
that already has cross-signing and therefore receives no room keys. The
"encrypt every new DM" step turned out to be a bug as written -- it would have
broken DMs with the bridge bots, which is the onboarding path. And "should we
offer to encrypt existing DMs" stopped being hypothetical in the other
direction: there were no human plaintext DMs left to offer it on.

### Two things the documentation says that are not true

**A docstring that lies about deleting keys.** Synapse's
`delete_e2e_room_keys_version` carries the line "Doesn't delete their actual
key data." The transaction underneath it runs a delete against the room-keys
table before flagging the version deleted. Every deleted backup version on the
deployed server holds zero keys, against thirty-seven in a live one. Anyone
reading upstream's own documentation would build the opposite safety
assumption and ship a reset flow that quietly incinerates history.

**A method that stays true after it stops being true.**
`MatrixEvent.isEncrypted()` reads the WIRE event type, so it remains true
forever after a message decrypts perfectly well. The timeline's classifier
tested `getType() === 'm.room.encrypted' || ev.isEncrypted()`, which means
every SUCCESSFULLY decrypted message would have kept rendering as the padlock,
with the SDK insisting decryption was working. The moment encryption switched
on, whole conversations would have looked broken while nothing was wrong.

The second was found by reading the SDK, not in a browser, and that is the
whole point: in a browser the symptom points nowhere near the cause. The
correct tests are `isDecryptionFailure()` and `isBeingDecrypted()`;
`getType()` returns the CLEAR type once decrypted and stops saying
`m.room.encrypted` at exactly the right moment.

### Proving the thing that cannot be undone

The identity decision is a pure function over six observed facts, and its
checks enumerate all 96 reachable states rather than testing examples. Four
properties hold across every one of them: a reset is permitted for exactly one
decision; a reset is never reached while any non-destructive route remains; an
identity is never created over an existing one; and an account with no
identity is never sent to a recovery prompt for a key that does not exist.

An example test proves the case you thought of. The states worth worrying
about here are the ones nobody writes an example for.

Underneath that sits a source-level guard: the four SDK calls that destroy
keys may not be NAMED in any module outside the gated reset. Not "passed as
false" -- absent, so a future edit cannot flip a boolean. It failed on first
run against two of my own comments, which is why neither comment says those
words any more.

### Reading is not a zero, and unknown is not a no

The same distinction came up three times in one night, in three unrelated
modules, which is usually a sign it is the real rule.

A failed device lookup is not "they have no keys". A crypto state we could not
read is not "no identity exists". A backup we could not check is not "no
backup". Each of those collapses would produce a confident, wrong sentence
about someone's privacy -- and in two of the three, the wrong sentence is the
one that makes a destructive act look safe.

So every one of them gets its own outcome and its own words. The device lookup
uses `downloadUncached` for the same reason: on a first conversation the local
cache is empty, and reading it would answer "no devices" for every new DM,
leaving them all unencrypted while looking like a considered decision.

### What we are allowed to claim

A padlock is cheap to draw and enormously expensive to be wrong about.
Somebody who believes a conversation is end-to-end encrypted will say things
in it they would not otherwise say.

So "the room has an encryption state event" is not sufficient grounds to draw
one. With our own engine down we cannot decrypt, cannot check the recipients,
and cannot tell a working encrypted room from a broken one. That produced a
fourth shield state -- unverifiable -- which is neither private nor plainly
unencrypted, because reporting either would be false in a different direction.
One tells the user to trust it; the other tells them the server can read
messages the server in fact cannot.

The badge deliberately does not appear on content rooms. A "not encrypted"
badge on every one of them is noise that trains people to ignore the badge in
the one place it matters, and content rooms are unencrypted by design.

### The engine, and a meter that would have lied

The crypto wasm is 5.58MB on disk and 1.9MB gzipped on the wire, served
immutable under a content-hashed name -- so it is fetched once, effectively
ever. A fresh build reproduces the deployed filename byte for byte, which is
as close to proving that as a headless box can get.

Showing its arrival needed two things the SDK does not offer. There is no
progress hook, and the URL cannot be named from our source at all: the crypto
package's exports map has no subpaths, so importing the wasm with `?url` is a
hard build error. Verified, not assumed. So the URL is never named -- `fetch`
is wrapped for the duration of the load, the one response ending in `.wasm` is
teed through a byte counter, and `fetch` is restored in a `finally`.

The alternative was aliasing the asset in the Vite config and prefetching it
by URL, which emits the file down a second path and warms a URL the SDK may
not be the one asking for. A meter measuring a different download than the one
being waited on is worse than no meter.

And the denominator lies: `Content-Length` is the COMPRESSED length while the
stream yields DECODED bytes, so the obvious meter runs to about 290%. The true
size is a constant, and a check reads the real asset out of `node_modules` and
compares -- drift fails the gate rather than shipping a bar that aims wrong
without ever throwing.

### The harness noticing

Extending the classifier broke four check files, because their `MatrixEvent`
doubles did not implement the methods it now calls. They threw rather than
misclassifying, which is the harness working: a double that silently returned
undefined would have passed while the real interface had moved underneath it.

One check in the shield batch failed against correct code -- the assertion
tested a string I had not written. The copy was right and the test was wrong,
so the test changed.

### Gates

tsc clean, lint at the 23 baseline throughout, build passing. Checks 981 ->
1124, essentially all of them properties over whole input spaces rather than
examples, because this is the part of the client where being wrong is
permanent.

Seven steps landed behind a default-off flag: the engine and its arrival, the
identity decision, encrypted DM creation with the capability guard, the
decryption taxonomy, key-backup connection, visibility, and honest
degradation. Recovery-key entry and device verification are next, and they are
the two that most need a human looking at them, which is why they were not
started unattended.

Draft nodes for later minting: G-e1 (the docstring that lies about deleting
keys), G-e2 (resetting cross-signing does not make old messages unreadable),
G-e3 (the progress meter with no hook and a lying denominator), G-e4
(`isEncrypted()` after successful decryption); D-e1..D-e8 (the operator's
rulings, recorded in the campaign ledger).

---

## 2026-08-26 -- everything on main, and one branch too many

Merged the campaign and every other outstanding branch to `main`, then
removed branches from the project entirely.

### What "default off" did not mean

The merge question was asked before the merge rather than after, which is the
only reason the next part was caught. E2EE sits behind `VITE_E2EE`, off by
default, so merging looked inert. It was not. Three things changed for every
user with the flag off, and all three landed on DMs that another client had
already encrypted: the unreadable-row text, a new red badge in the header, and
`m.room.encryption` becoming visible in the log.

The badge and the log change were intended. The row text was a regression,
and a self-inflicted one. Rows said "This message could not be decrypted" --
but with no engine present nothing had ATTEMPTED to decrypt them. That
describes an event that did not happen and implies a fault where there is only
an unshipped feature.

The fix was a fifth outlook, `unavailable`, rather than letting "there is no
decryptor" fall into the same bucket as "the decryptor failed". This campaign
has refused that collapse everywhere else -- a failed lookup is not a zero, an
unreadable crypto state is not an absent one -- and the flag-off path deserved
the same treatment. It short-circuits before consulting the failure code,
because with no engine every per-code reason is not unknown but inapplicable.

The flag was also PINNED. `VITE_E2EE=0` now sits in `.env.production` with its
precondition written beside it, because it previously appeared in neither env
file: the only record that it must stay off lived in ledger prose, and an
undocumented flag next to `VITE_SLIDING_SYNC=1` is one a future session could
reasonably switch on. A flag that is off because nobody set it looks identical
to one that is off on purpose.

### No branches

Ruled by the operator, and the reasoning is worth more than the rule:

> We go off on adventures and apparently write branches willy-nilly then
> another session declares "that other branch's" work sacred like it wasn't
> literally me and you in the other room.

That is a real failure mode and not a stylistic preference. Work parked on a
branch acquires a false authority the moment it stops being visibly in
progress; a later session inherits it as somebody else's finished artifact and
defers to it rather than judging it. On `main` there is one history and
everything in it is equally open to being wrong.

The gate already does the job the branch was pretending to do. Nothing lands
unless typecheck, lint at baseline, checks and build all pass -- and an
unfinished feature ships behind a flag defaulted off, which is exactly how
seven E2EE steps are sitting on `main` today doing nothing.

Recorded in CLAUDE.md and ALSO in the committed ledger, because CLAUDE.md is
gitignored and would not have travelled. A rule that exists on one machine is
how the superseded rule survives.

### The branch I created while removing branches

The sweep found three branches, which is what the first sweep had found. But
I reported them piecemeal -- once as branches, again as a worktree, again as
local-versus-remote refs -- which read as discovering new problems when it was
one list the whole time. Same branch, three framings.

One was genuinely new, and it was mine. "Merge all branches" had included
`renovate/configure`, whose single file is the on-switch for a dependency bot
installed at the org level. Merging it put that config on the default branch,
which woke the bot, which began doing its job: one branch per outdated
package. Two appeared within the hour. I had merged a branch generator about
an hour before being told branches were unworkable.

Then the fix for that was wrong too, in a way that would have recreated the
problem. Deleting `renovate.json` does not uninstall an org-level app -- it
makes the repo look UNCONFIGURED, which is the exact state that makes the bot
open a fresh onboarding branch. Delete file, bot opens branch, delete branch,
bot opens it again. The file came back containing nothing but an off switch,
because the documented way to tell that bot to leave a repo alone is a config
saying so. The repo now reads as configured-and-disabled rather than awaiting
setup, and neither state produces a branch.

The general shape, which is the part worth keeping: **removing a tool's
configuration is not the same as removing the tool, and for anything that
watches a repo from outside, an absent config is an invitation rather than a
refusal.**

### Gates

Every merge gated on `main` afterwards rather than only on the branches,
because merges interact in ways the branches never showed. tsc clean, lint at
the 23 baseline throughout, build passing, checks 1124 -> 1131.

Final state: one branch, `main`, locally and on the remote, one worktree, in
sync. E2EE inert behind a pinned flag. E3, E7 and E11 still open, E6 still
deferred, and the nine browser verifications still outstanding.

## 2026-09-04 -- the ticker strip [auto]

A dedicated strip above the chat box: one slow continuous crawl, hover to
pause, still under reduced motion. The MVP is the MECHANISM -- the operator's
words: "the actual content isn't relevant for the MVP, I just need the
mechanism to function and the ability to point it at a source of data."

The pointing is `TickerSource` (src/ui/tickerSource.ts): `subscribe(onItems)`
delivering `{id, text, href?}` items now and on change. `staticTickerSource`
feeds the placeholder run mounted in App.tsx; `pollingTickerSource(url,
interval, map)` is the one-line path to "top 10 tags of the last hour" once an
endpoint exists. A failed poll delivers nothing, so a flaky source degrades to
stale, never to blank.

The crawl renders the run twice and animates the track by exactly half its own
width, so the loop point is invisible; the duration is derived from measured
content width (written straight onto the element -- no state, no re-render)
so speed stays constant at any length.

Verified: tsc clean, eslint clean on the three touched files, build passing.
**PENDING OPERATOR VERIFICATION** (needs a signed-in room): the strip sits
between the typing bar and the composer, crawls smoothly, pauses on hover,
and holds still with reduced motion on. Repro: open any room; the placeholder
run ("TICKER ONLINE -- awaiting a data source", sample tags) should crawl.

## 2026-09-05 -- the pin that pointed the wrong way [auto]

Production incident, minutes after the first deploy to carry the E2EE
arrival flow: every login met "Argh the Keys" failing red, with no way
past it. Rolled back to the 2026-08-23 release inside two minutes (the
release ledger is the rollback), then diagnosed.

Two defects, one lesson each:

1. `VITE_E2EE=0` -- the line WRITTEN to pin the flag off (ed7a11f) -- is
   what turned it on. Vite env values are strings; `!!'0'` is true. Dev
   never noticed because dev doesn't load .env.production, so the flag
   read as absent-false there and present-true in the one environment
   nobody had proven it in. e2eeEnabled() now compares === '1'. A pin
   that cannot hold the thing it pins is worse than no pin: it reads as
   configured-off while being on.

2. The failed arrival was a trap: shouldShowCryptoBox keeps answering
   true for 'failed' (correct -- it IS something to say), but the modal
   had no dismiss and nothing ever leaves 'failed', so the truth-telling
   box sat forever over a WORKING client. The state machine keeps its
   fact; dismissal now lives in CryptoArrivalHost, and the box gains one
   button: "Continue without encryption".

E2EE returns to genuinely-off until the E3/E7/E11 work and the browser
verifications happen against a live login. The initRustCrypto failure
itself is still undiagnosed -- it never got to run anywhere proven, and
that diagnosis belongs to the E2EE effort, not to this incident.

Verified: tsc, eslint, build, ALL CHECKS PASSED. Redeployed and
confirmed live post-fix; rollback release retained.

## 2026-09-05 -- the launch batch [auto]

Eight operator asks for the weekend launch, all landed, all pending the
visual pass (no test account yet -- see the standing request below):

- ALPHA banner across the shell header: things WILL break, message
  @saber, and "I'm not sure what I should be clicking on" named as the
  most valuable report there is.
- "+ New room or space" removed (client-side; Synapse has no vanilla
  "rooms no, DMs yes" switch -- server enforcement would be a small
  spam-checker module, recorded as an open option).
- Room panel identity: name shrunk to the tree's scale, own avatar
  beneath it.
- "<-- Click to join" beside green joinable rooms (not spaces, not
  invites).
- DM strip: wider spacing, pulsing orange ring on waiting messages,
  and a Recent -> Favorites Only -> All cycle pill; waiting rooms
  always show through any filter.
- Expand Domain: header button retired for a tab on the chatbox's
  right edge (room icon + chevron, orange hover glow, immediate
  tooltip) that travels with the panel and flips to Collapse Domain.
- Moderation: invite-to-space/room from the right-click menu (power-
  gated by room state), Remove-from-room on profile cards (two-click,
  kick-threshold + outrank gates), and knock answering in the member
  panel -- the missing half of "request access" was that nobody who
  could answer ever SAW the knock.
- Ticker: absent in DMs entirely, collapsible elsewhere, state in
  account data so it follows the user.

### E2EE review (operator-requested second opinion)

The architecture is genuinely strong: pure decision cores checked over
their whole input spaces, the honest-unknown discipline held
everywhere, and the one destructive path (reset) reachable from
exactly one decision that is never defaulted into. Three real bugs
found this session, all fixed: the VITE_E2EE string-truthiness
inversion (the pin that pointed the wrong way), the inescapable
failure modal, and observeCryptoIdentity defaulting a failed device
query toward the reset branch.

What a live test must settle before the flag turns on:
1. bootstrapCrossSigning({}) passes no UIA callback -- fine iff MAS
   spares the upload (MSC3967); the first real login will say.
2. The initRustCrypto production failure from the incident is still
   undiagnosed; it has never run in a proven environment.
3. The wasm progress tee assumes the module arrives via globalThis
   .fetch with a .wasm URL; if vite loads it another way the meter
   degrades to an honest jump-to-ready (cosmetic, but confirm).

What is WRITTEN but has no UI: every non-silent identity action
('recover-from-secret-storage', 'verify-with-other-device', the gated
'reset-required' -- E11) and every key-backup attention state (E8).
The state machines publish; nothing consumes. Turning E2EE on for
real means building those surfaces, not just flipping the flag.

**PENDING OPERATOR:** two test accounts (offered 2026-09-05) would let
this session verify E2EE live end-to-end -- DM both ways, decryption
states, the arrival flow -- plus the visual pass on everything above.

---

## 2026-09-15 -- ui-depth-v1: chrome, bubbles, permissions [auto]

A nine-row braindump from the operator, taken as a campaign
(`docs/plan/UI_DEPTH_PLAN.md`). All nine landed, plus two findings that
came out of building them.

**What changed.** Title bars sink below their panels with a shade and a
lip, from one class; the room list's header left the scrolling list, so
who you are signed in as no longer scrolls away under a long room list.
Dividers became grooves with raised rails that squash when grabbed, and
they are outlined green or orange by a rule that lives in
`ui/dividerTone.ts`: a divider belongs to the panel on its RIGHT, and it
is orange while that panel is one that gets pulled out and is currently
out. The domain got a drag grip it never had.

The post time stopped owning a 14px line above every message and now
floats at the end of the bubble; the bubble is 22% shorter, measured
42.1px to 32.9px, and the avatar came down 40px to 34px in the same
breath because the line's height is max(bubble, avatar) and the avatar
was the taller of the two. The three bubble animators were rebuilt: all
open as the ordinary pill and then become the burst, the cloud, or a
pill with question marks rising off it.

Enter with a picture waiting posts it. The user card sets room power
levels, from one implementation, in the member list, the chat panel and
the domain canvas. Settings grew a Server Permissions tab. The user list
grew a Full/Compact switch whose compact half IS the low-animation
display.

**The measuring instrument mattered more than any of it.** vesper is
headless and the standing rule has been that browser behaviour is never
claimed. A Playwright Chromium build is already installed here and
renders, so `tools/visual/` now builds a harness page against the repo's
own stylesheets and screenshots it. Four things were caught by LOOKING
that no check would have found: the burst rendering with no outline at
all (clip-path is applied after filter on the same element, so the
shadows were cut away), a shape layer at `z-index: -1` rendering as
nothing (any opaque element background above it paints later), a cloud
that came out as scales (a tiled silhouette in a translucent colour
doubles its alpha where its layers overlap) and then as a cog (circles
butted edge to edge leave a notch at every tangent, and the outline
traces every notch), and a settings grid laying its labels and values
out in independent columns.

**draft-01 (gotcha) -- `clip-path` is applied AFTER `filter` on the same
element.** An outline built from drop-shadows is therefore clipped away
by a clip-path beside it, and the element renders with no outline and no
error. The filter has to live one level up, on the parent of the clipped
element.

**draft-02 (gotcha) -- a `z-index: -1` layer is not behind its parent,
it is behind its nearest stacking context.** Negative-z-index
descendants paint at step 3; ordinary element backgrounds paint at step
4. Any opaque background between the layer and that stacking context
paints over it, and the layer renders as nothing at all.

**draft-03 (gotcha) -- a tiled silhouette cannot be drawn in a
translucent colour.** Its background layers overlap, the alpha doubles
where they do, and a cloud comes out as scales. Mix the tone into an
opaque colour instead. Circles must also overlap their tile: butted edge
to edge they leave a notch at every tangent and any outline traces all
of them.

**draft-04 (gotcha) -- the org's infinite-animation rule had three
violations here, and one was the incident itself.** `infinite-animations
-cost-a-core` says an infinite animation may touch transform and opacity
and nothing else. The DM waiting glow animated `box-shadow` forever on a
face that is lit for as long as a DM is unread; the image placeholder
animated `background-position` for as long as anything was still
loading; every letter of a pinging room name animated `color` and
`text-shadow`. All three hid the same way the original did -- they run
only while something is unread or loading, so the page is at its most
expensive exactly when somebody is looking at it, and a census on a
quiet day finds nothing. `checks/cssAnimations.check.ts` now reads every
stylesheet and CSS-in-JS block and fails the gate.

**draft-05 (gotcha) -- the operator's own example of a feature was
unreachable by clicking.** With the domain out, `openThreadView` refused
at every fraction and on every screen size: it took the whole of the
reading pane's width from the panels touching the region's right edge,
which by then is only the domain, and the domain cannot spare that much
above its 240px minimum. The width was available the whole time and was
never asked of the panel to the LEFT. Fixed by squeezing the region with
an affine map of its x axis rather than a per-column cascade -- the DM
dock spans the whole region, so a cascade leaves it overlapping the new
pane.

**draft-06 (decision) -- an audit that does not invent a policy.** The
Server Permissions panel answers "is everything holding the right
settings" in two registers that are never mixed: FAULTS, true of any
Matrix room regardless of taste, and DIFFERENCES from the rest of this
server, computed from the server's own rooms and never called faults. A
consensus needs a strict majority; with too few rooms the panel says so
rather than showing an empty list.

**draft-07 (decision) -- the admin tab hides a VIEW, and says so.** The
tab appears when Synapse's admin API says this account administers the
server. Every setting in it is room state any member can read with any
client, and the panel says that out loud, because the honest answer to
"any way to make this show up for me only" would be a lie if it implied
the data were protected.

**Three mutations survived the first draft of the U8 checks**, and by
the doctrine that means the tests were wrong rather than the score being
good: a consensus floor tested with identical rooms proves nothing, a
tie test that the majority rule already catches proves nothing (and
showed an explicit tie-break to be unreachable, so it is deleted), and a
cycle test using two spaces that each claim the other never recurses at
all because neither is a root. All three fixed and now killing.

**CLAUDE.md's gate numbers were three campaigns stale** -- it said the
lint baseline was 23 problems against a tree that lints clean, and 981
checks against a suite of 1869. A session obeying it would have believed
it had 23 problems of headroom. Canon now carries the commands instead
of the counts (WORKING-RULES rule 6).

Gate at the end of the session: tsc clean, lint 0 problems, 1869 checks
passing, build passing.

**PENDING OPERATOR VERIFICATION.** Everything visual was rendered from
this tree's stylesheets and looked at; nothing was exercised against a
live homeserver. Specifically unverified: the feel of the divider
squash, the pacing of the three animators, Enter-posts-the-picture in a
real browser, a power level actually round-tripping through a room, and
the Server Permissions panel against real server state.

## 2026-09-19 -- the booru cookie outlived its token [auto]

**draft-01 (gotcha) -- a zero-click booru session is minted from ONE
access token, and MAS access tokens live five minutes.** The SDK refreshes
Technetium's own token on a 401, and `persistTokens` saved the new pair,
but the booru frame's cookie still carried the old one; the gate cannot
renew a session minted from a client's bearer, so Matrix pictures inside
the frame were refused until the frame happened to remount with the new
token. `persistTokens` now calls `ensureBooruSession(newToken)` at once
(memoised per token, so one exchange per refresh). Same-day siblings in
fourier-auth: the login path keeps its refresh token and renews; the gate's
`/healthz` goes red on refusals to signed-in readers; the booru's session
bar says the token's own life.

Gate: tsc clean, lint clean, checks passing (`npm run check`), build
passing. PENDING OPERATOR VERIFICATION in a live browser: a frame left open
across a token refresh keeps loading Matrix pictures. Not deployed; the
operator runs `./deploy.sh`.

## 2026-09-24 -- launch-polish: the thread strip, tags under the picture, bigger reactions [auto]

A seven-ask braindump from the operator, opened as a campaign
(`docs/plan/LAUNCH_POLISH_PLAN.md`), with more asks announced. All seven
landed, and an adversarial review of every commit confirmed further
defects, all fixed. CLAUDE.md was rewritten in canon first, to steer by
the project's direction rather than by this devlog.

**What changed.** The thread strip is exactly its header, one card and a
lane for its tab -- 180px, every part declared in the CSS and compared by
a check -- where it had been a share of the layout with dead space above
and below the cards. The title bar reads "Show Threads: (Here)
(Everywhere) | Thread Listing | Sort By: (...)", with the title on the
true centre. A thread can be pinned: first whatever the sort, held in
account data. One wheel notch moves one card. Every chat image carries a
line under it -- the creator tag, the character tag, and "expose tags",
which unfurls the rest as a popup over the page. Reactions are the first
column beside the picture, and twice the size.

**The review was worth more than the first pass.** Two review workflows
(three lenses each, every finding then argued against by a verifier)
confirmed 12 defects in the strip commits and 10 in the tags commit, one
claim refuted. The ones worth remembering are below; the rest are in the
commit messages of `d43f19a`, `906c73d` and `f1435d7`.

**draft-01 (gotcha) -- matrix-js-sdk's setAccountData sends NOTHING when
the content asked for deep-equals its local store, and that store changes
only when the echo arrives.** A write per click therefore loses clicks:
unpin, pin fast sent the unpin, then asked for a list the stale store
still held, sent nothing, and the thread ended unpinned against the last
click. The rule: one write in flight, never ahead of the previous write's
echo (with a deadline), and a click meanwhile only changes what the next
write carries. `client/pinSync.ts` has no SDK in it so a check can drive
it against a fake server with the SDK's shortcut.

**draft-02 (gotcha) -- a mouse-wheel notch is known by its timing, not its
size.** Notches run from 4px (a slow tick of an ordinary mouse in Chrome
on macOS) to 400px. The first fix told a notch from a stream by size and
stalled on small-notch mice while letting trackpad flings cross the list.
An event that arrives on its own is one step whatever its size; a burst of
events a few ms apart is a stream, paced at about a card's width of scroll
per step.

**draft-03 (gotcha) -- `overflow: hidden` is still a scroll container.**
Focusing a control on a card the carousel had translated off-screen
scrolled the strip by 1510px, and every later step centred wrong, because
the geometry assumes the strip never scrolls. `overflow: clip` is not a
scroll container.

**draft-04 (gotcha) -- a React portal's events climb the COMPONENT tree,
not the DOM.** A popup portalled to body still delivered its wheel to the
thread strip, its right-click to a canvas object's menu, its focus to the
card behind it. A popup's root must stop the whole family, not just click.

**draft-05 (gotcha) -- flex-shrink factors that sum to less than one
remove only that fraction of the overflow.** A 0.2 meant to protect a pill
left the line spilling past its box.

**draft-06 (gotcha) -- an animation with fill-mode `both` leaves its last
keyframe applied.** A clip-path unfurl kept clipping the popup's own
shadow for as long as it was open.

**draft-07 (gotcha) -- `:root { font: 18px/145% }` hands every element
that sets no line-height a computed 26px line box.** The strip's header
was budgeted at 25px and rendered at 36; heights that arithmetic depends
on must be declared in the CSS, not left to inheritance.

**draft-08 (decision) -- the tag line is reserved only in rooms that
carry tag state.** Reserving it everywhere leaves an empty line under
every image in rooms that are never tagged; reserving it nowhere lets
every new picture push the conversation 25px when its tags arrive.

**draft-09 (decision) -- "for all images" covers every image that is a
message; mosaic tiles keep their count chip.** Gallery cells, thread-card
covers and canvas cards are tiles in fixed geometry; their chips open the
same popup, which no longer clips.

**Found, not fixed: the thread drag is vertical inside a horizontal
carousel.** Any press with 5px of vertical movement reorders a card to an
end and switches the list to Custom. Recorded in the ledger.

Gate at the end of the session: tsc clean, lint 0 problems, checks
passing (`npm run check`), build passing. Rendered in
`tools/visual/threadstrip.html` and `tools/visual/mediarow.html`.
PENDING OPERATOR VERIFICATION against a live homeserver: the wheel and
trackpad feel, the pin round trip, the sort pill's list, the tag line
filling on the live read, the popup over the member list and in the
lightbox. Not deployed; the operator runs `./deploy.sh`.

### 2026-09-24 (later) -- pins are the room's; drag-to-reorder dropped; replaced rules deleted

The operator read the first pins as favourites, which they were: "My idea
was more of an admin-pinned thread that has priority over all others ...
the 'Welcome' thread in #chat. Pinned threads would start open by default,
and hideable behind a Pushpin icon." Pins are now room state
(`net.41chan.thread.pins`), written by whoever the room's power levels
allow; asked where "start open" lives, the answer was the thread strip:
entering the room pulls it down with the pinned threads first, and a
pushpin at its left end folds them away per person. Drag-to-reorder in the
strip is dropped, as ruled. Commits `f1391fa`, `385119f`.

**draft-10 (gotcha) -- a new room-state type is invisible under sliding
sync until `required_state` asks for it.** Added with the pins; the check
that sweeps `getStateEvents` reads is what holds it.

**draft-11 (decision, operator) -- a replaced rule is deleted, not marked
superseded** (WORKING-RULES rule 7, fourier-basis `cb6da37`): "They stop
reading after the first Allow." "One step per turn", a copy-paste-era rule,
had outlived four months in CLAUDE files. An agent sweep of every canon
CLAUDE file did most of it; its rewrite of fourier-sampling's was blocked by
the permission classifier as self-modification and reworded current
production gates, so it was reverted and only the two asked-for edits
applied by hand. That file's struck-through production and merge gates wait
for a ruling.

## 2026-09-25 -- thinner title bars, the Discord row, and images a new account could not load

Deployed on the operator's word on 2026-09-24: production now serves
`ba90733`, the launch-polish work through the pinned threads.

**Images on a new account.** Some pictures never loaded for a fresh
account, and only some. The cause was in the media authority, not this
client: it remembered a viewer's joined rooms for minutes and an image's
rooms for hours, and refused from that memory. A new account joins rooms in
its first minutes, so images in rooms joined after its first image were
refused; an image posted again in a second room was refused there to anyone
not also in the first -- invisible to an account that is in every room.
Fixed in fourier-auth (`d2068f4`: a refusal is re-asked of the source before
it is given; an allow is unchanged), deployed by the operator, and confirmed
by them: "It works."

**draft-12 (gotcha) -- a refusal outlives this client's retries.**
`AuthedImage` spends its four retries in about twelve seconds and then shows
"[image unavailable]" until the room is reopened, so any server-side refusal
that corrects itself later still reads as permanent here. That is right for a
real denial; it is why a stale one looked like a broken image rather than a
slow one.

**draft-13 (finding) -- the console "spam" was two kinds of logging, not a
loop.** Every request prints the SDK's own debug lines (`FetchHttpApi:
-->`), which this client never turned down, and a report-only
Content-Security-Policy that this site does not send -- most likely added at
the edge to a sample of page loads -- which logs a would-be violation per
request and blocks nothing. By the code, the initial scrollback runs once per
room open and a read receipt once per new event.

**L9, L10, L11 -- `62f5cfc`.** The operator: the room, DM and thread title
bars were "too thick" and their buttons "all Windows 3.1"; the space around
status lines and date changes about half; and "going back to the old
Discord-style 'avatar on the left, name on the top right, text under name'",
the avatar on a run's first message only.

- Title bars are a declared 24px (room 51 -> 24, thread 47 -> 24, DM 88 ->
  24), measured in `tools/visual/titlebars.html` against a literal copy of
  the old ones. Their buttons wear the thread strip's pill -- one rule for
  both, not a second style. The DM dock no longer stacks its own bar over the
  room header; its label and edit chrome ride in the one bar.
- Date dividers and membership lines at half their spacing.
- The name line sits beside the avatar at the top of the text column; a
  follow-up line has no picture and no avatar-height floor, and keeps its
  interaction anchor. The narrow thread panel keeps its user line.

**draft-14 (decision) -- reuse the header control that exists.** The title
bar buttons could have been a new "icon button" style; the thread strip's
pill was already the header-control shape (L3), so `.tc-head-pill` shares its
rule. Org ruling the same day: plan on existing routes and purpose-built
modules, never a new route (memory `reuse-existing-routes-sender-receiver-agnostic`).

Checks: `panelHeaders` rewritten for the one-bar dock and the pill (8 fail
against the previous commit), `rowShape` new (13 fail against it). Gate
passing at `62f5cfc`. Seen in the harness only: PENDING OPERATOR
VERIFICATION in the browser for L9-L11. Not deployed.

The fourier-sampling CLAUDE file's struck-through gates, left for a ruling
in the previous entry, were cleaned by another session (`046898f`).


## 2026-09-30 -- Settings and Server permissions, one click for people, the Profile panel, mentions

Not deployed: a new line of work, and a deploy waits for the operator's word.
Everything below is on `main`, each ask its own gated commit; the ledger
(LAUNCH_POLISH_PLAN L19-L25) carries the readings chosen and the pendings.

**L19 + L22 -- `65c6b27`.** Server permissions gained "Set a level in many
rooms" (who, a tier or any whole number, which rooms; every row says what
would happen before anything is written; the run room by room, rate limits
waited out, one failed room never stopping the rest). DMs are off the tab,
one filter feeding the list and the count.

**L21 -- `73b21c6`, L20 -- `043f246`.** Settings is one 880x720 box for every
tab, header and tabs fixed; and formant throughout, held by a check that
walks every rule naming a piece of it.

**L23 -- `d2ba5c3`.** On a person: left click performs a chat action where
one applies (else previews), right click previews -- the reverse of the first
convention, which the operator's ruling replaced. One function
(`ui/personGesture.ts`); timelines lend their menu and card to the member
list and thread panel per room (`personRouter.ts`).

**L24 -- `9bcd4a8` (begun, as asked).** The Profile panel and a look -- mask,
edge, animation, name face and colour -- published as the custom profile
field `net.41chan.look`, which everyone reads. The homeserver advertises
stable custom profile fields, measured this day, so O-in6 is closed; canon's
2026-08-23 "still off" line was stale.

**L25 -- `f04e0e3`.** A click on an @mention opens the person's preview; any
other link in a formatted message opens a new tab.

**draft-15 (gotcha) -- the SDK's setPowerLevel writes from its cache.** It
builds the PUT from the client's own copy of the power-levels event, and the
event is replaced whole, so whatever that copy had not caught up with is
deleted -- another admin's promotion, a script's `events` grant. For a room
with no power-levels event it writes one naming only the target, taking the
creator's implicit 100 away. Every level write here now goes through
`client/powerWrite.ts` (read fresh, change one entry). Memory
`sdk-setpowerlevel-writes-from-cache`. This is a candidate cause for a bot
losing its tag-write grant after someone set its level by hand from a client
whose copy predated the grant.

**draft-16 (finding) -- Settings rendered a colour no Fourier surface uses.**
The dialog drew from `--tc-panel` and `--tc-line`, defined nowhere, so their
literal fallbacks (a cool #14171c) were what showed. The same undefined names
(and `--tc-mono`) remain OUTSIDE Settings: the DM notice's rule, the send-error
bar, code blocks. Not fixed; out of this brief.

**draft-17 (gotcha) -- a harness page must load what the component loads.**
A look rendered in `tools/visual/profile.html` showed an absent member's name
in its chosen colour; the app dims it. The page lacked `userline.css`, which
`UserLine.tsx` imports itself. Rendering proves the stylesheets it was given.

**draft-18 (finding) -- formatted-message links navigated the client away.**
Sanitized anchors carry no target, so any link in an HTML body replaced
Technetium in its own tab; only the plaintext path opened a new one.

**Not done.** An adversarial review of the L19-L24 commits was started and
stopped at the operator's usage limit before any finding completed: re-run it.
Nothing was exercised in a browser or against the live server: the bulk run,
a look saved and seen from a second account, the clicks, the animations, a
phone -- all PENDING OPERATOR VERIFICATION.

## 2026-10-01 -- three loose ends from 2026-09-30

No new asks. The previous entry left three tidy-ups open; all are closed.

**Undefined tokens (draft-16), `e6195c9`.** `--tc-line` and `--tc-mono` now
alias formant's `--mod-line` and `--mod-mono` in the bridge, beside
`--tc-link`. Draft-16 named the wrong readers: they were the thread cards,
the DM notice's rule and the layout editor's rule, not the send-error bar or
code blocks. A scan of every token read in `src` found one more, the DM close
warning's `--tc-ui-dim`, now `--mod-ink-dim`. Rendered before and after: the
two hairlines move from a neutral to formant's warm line; the mono stacks
resolve to the same face on the headless box, so a difference there would only
show on a system with Consolas.

**draft-19 (gotcha) -- a fallback is not a definition.**
`var(--tc-line, rgb(255 255 255 / 10%))` with no `--tc-line` anywhere renders
its fallback, the page looks roughly right, and nothing reports it. That is how
three surfaces and the whole Settings dialog wore colours no Fourier surface
uses. `checks/cssTokens.check.ts` now fails on any `--tc-*` or `--mod-*` name
read by `var()` or `getPropertyValue()` with no definition in the tree. It
proves "defined somewhere", not that the defining selector reaches the reader.
Two mutations killed: dropping the aliases, and restoring the `--tc-ui-dim`
read.

**Canon.** The roadmap's tc.43 said BLOCKED on a server flag that was already
on; it is BUILT_HELD by L24, and the stale O-in6 references in tc.29, tc.108,
id.52 and the interactions ledger's L3 row now say what is true. The sign-in
rebrand's last gate, Technetium in step, is met: the served bundle carries the
onboarding change.

**The review, then all 38 of its findings.** At the operator's go-ahead the
adversarial review of L19-L25 ran: 102 agents on Sonnet (7 finders, two
skeptics per finding and a third on a split, three critic rounds that each
found more), 68 minutes, 6.3M tokens -- against an estimate of 40-70 agents,
because the checks finder alone reported 15 and the critics never ran dry.
38 confirmed, 6 rejected. The operator: "Fix all 38." Five commits by area
-- power `b9eccd5`, links `973cd8f`, look `619b104`, people `6ac9189`,
settings `a40ec2f` -- each fix with a check that a mutation restoring the
bug turns red: 65 mutations, all caught (one survived the first pass -- a
Stop that mutated the run in place, which no React subscriber would see --
and the check was tightened until it did not). The serious ones are in the
ledger's review row; twelve findings were checks green with their feature
broken.

**draft-20 (gotcha) -- a retry must repeat the read, not the write.** The bulk
setter waited out a 429 and resent the content it had read BEFORE the pause,
so whatever another admin changed during it was deleted -- the exact loss
L19 was built to prevent, reintroduced by the retry loop around it. The
whole read-judge-write attempt is what gets retried.

**draft-21 (gotcha) -- a media query adds no specificity.** `@media
(prefers-reduced-motion: reduce) { .tc-av > .tc-av-body { animation: none } }`
(0,2,0) lost to every `.tc-av[data-anim-play='spin'] > .tc-av-body` (0,3,0).
The check matched the dead rule's text and was green; headless Chromium with
reduced motion forced still ran the spin. The check now compares weights.

**draft-22 (gotcha) -- a transformed ancestor captures position: fixed.** The
chat-actions menu, rendered inside the timeline, opened displaced and
clipped in the DM dock, whose inner wrapper keeps `transform: translateX(0)`
while shown. Anything fixed to the window is portalled to the page.

**draft-23 (gotcha) -- a local echo is the same event, re-keyed.** When the
server confirms a sent line the SDK rewrites its id in place; a row keyed
by id remounts, and anything it does on mount happens twice. Per-line state
that must survive that is keyed by the event OBJECT (a WeakMap). And an age
for "was this just said" is `Date.now() - event.localTimestamp`, never
`- getTs()`: origin_server_ts is the server's clock, and a viewer behind it
saw every fresh line as from the future.

**Still open.** The deploy of L19-L25 and these fixes, and every live pass
the previous entry lists -- now including the iOS tap path and the DM-dock
menu, which were reasoned about and checked from source, not seen.

## 2026-10-05 -- rosters from sync, and the "Offline" that was never true

**What the operator saw.** Request counts showed a single client call -- the
member re-check -- as about four in five of everything the server received,
and the user list and profile cards had only ever shown "Offline".

**Rosters.** The 2026-09-06 fix for "a join after first load is invisible
until reload" blamed rooms outside the sliding window and re-asked every
room's members every minute in every tab. Reproduced against a local
homeserver at production's version with this client's own sync setup and no
re-check: no join or leave by anyone else ever reached a roster, even in a
quiet room with sync healthy. The window was never the cause. A third sync
list now asks for every room's members; the server sends each roster once,
then every change as it happens, gaps included. The startup member pass, the
minute re-check and the per-open member fetch are gone, and the
required-state check holds the new list in place.

**Presence.** Unknown presence was drawn as "Offline": the SDK's user record
starts out offline, and the client read that default as if the server had
said it. Only a presence event the server actually sent counts now. Under
sliding sync none arrive, so presence shows nothing -- which is the truth.

**draft-24 (gotcha) -- sliding sync never applies timeline state.** The SDK
adds sliding sync's timeline events with addToState false: a membership
event lands in the timeline and room state never hears of it. State moves
only through required_state. A state type the UI reads but the request does
not list is not late, it is absent -- the same law the required-state check
already enforces, met here by membership, which `$ME` covered only for us.

**draft-25 (gotcha) -- a list widened later waits for activity.** Adding the
roster list after the first response, to keep that response lean, left
quiet rooms with no roster: the server applies a widened required_state to
a room only on that room's next event. The list is in the first request.

**draft-26 (gotcha) -- an SDK default is not a server fact.** `User.presence`
is "offline" before any presence event exists. Reading a field whose
default is a legal value cannot tell "said" from "never said"; the event
behind it can.

**Still open.** The deploy, and a live pass: a second account joining and
leaving a room while the list is open, and a profile card showing no
presence line.

## 2026-10-08 -- captions, gallery reactions, @room, dividers, DMs in the user list

Five asks in one message, launch-polish L26-L30; one commit each on main:
`556fe89`, `d5c475e`, `374f8c2`, `cb78b39`, `b6a473a`. Not deployed.

**Captions (L26).** "Image posts are swallowing any text that came with
them" -- the first feature this client ever had. The words were on the
server the whole time: the composer has sent MSC2530 captions since
2026-06-27. Only the gallery drew one, and a single picture is never a
gallery, so every one-picture post with words lost them, for as long as the
feature has existed. One rule, one place it is drawn, under the picture and
its reactions together.

**Gallery reactions (L27).** The gallery's row was built with no reaction
lookup at all, so nothing anyone added to a gallery was ever drawn. The row
now shows the union of its images' reactions, and a new one goes to the
first image.

**@room (L28).** Measured on a local homeserver at production's version
before changing anything: "@room" typed alone pings; "@room" with a picked
name, or in a reply, does not; neither does a sender below the room's level.
The client offered @room nowhere, and a caption dropped picked names.

**Dividers (L29).** "It looks like all the dynamic resizing from the
profile/settings/etc buttons" was exactly right: the four pills under the
name went from one row to two at 300px, and the room list jumped a pill row
every time its wall crossed that width. Two more causes underneath, both
fixed: arrival transitions running on every drag step, and refused drag
deltas lost at a wall.

**DMs in the user list (L30).** The section moved whole. The room tree and
the per-room counts became one shared instance, since the user list would
otherwise have run a second copy of both.

**draft-27 (gotcha) -- m.mentions switches off the body rules.** Since
MSC3952 a message that carries m.mentions is judged by it alone: the old
"body contains @room" rule stops applying. Any send that adds m.mentions for
one reason (a picked name, a reply) must also carry `room` when the words say
@room, or the @room silently notifies nobody. Measured, not assumed.

**draft-28 (gotcha) -- an arrival transition is also a drag lag.** A panel
that eases its size to arrive eases it on every drag step too, and trails
the hand. Turn transitions off while a divider is held. And drive a drag by
TARGET (start plus travel), not by deltas: a delta the model refuses at a
wall is lost, and the divider comes apart from the pointer.

**draft-29 (gotcha) -- a breakpoint in a header is a jump under a drag.** A
width rule that changes a header's height reflows everything below it at
the moment a drag crosses the width. A header in a resizable panel keeps one
shape at every width.

**draft-30 (decision) -- a hook that does network work has one owner.** When
a second surface needs what a fetching or polling hook provides, the hook is
lifted to one instance and shared, and a check walks the source for a
second caller. Two copies double the traffic from every tab, invisibly.

**Still open.** The deploy, and a live pass of all five: a captioned single
picture, a reaction on a gallery from another client, @room in a reply
pinging a second account, a drag across the room list's old 300px, and a DM
arriving while the user list is put away.

## 2026-10-19 -- BURs through Neru-chan, decided from a card in chat

Ledger: `docs/plan/BUR_PLAN.md`. Commits: fourier-tunnel `59d76d3`,
technetium `ef05e14`; promoted as v2026.10.19.

Anyone at Voice or higher in the bots room can now have Neru-chan file a booru
bulk update request with `!bur <reason>` followed by script lines. Her reply
carries a pointer to the BUR, and Technetium draws it as a card that reads the
BUR live from the booru as the viewer, where an admin approves or rejects it
as themselves. She files and never approves.

The + now means something. The rank rule that the member list and the timeline
share draws a rank held in this room at full strength and a rank held only
elsewhere dimmed. The timeline used to draw this room's rank alone, and the
member list let a higher rank elsewhere hide the one held here.

**draft-31 (decision) -- a bot files, a person approves.** A BUR runs as the
booru's system user once approved. Anything that lets a bot approve on a lower
rank's say-so promotes that rank to admin. The trust line stays where the
approval happens, so Voice only gets to ask.

**draft-32 (gotcha) -- a creator in room v12 is not in users.** A power-level
check that reads `users[sender]` alone sees the room's own creator as level 0.
Read the create event's sender and `additional_creators` as well.

**Still open.** A live `!bur` from a Voice account, an admin deciding one from
the card (the booru's per-viewer fields and its CORS for the BUR routes are
with chanbooru), and the dimmed + seen in a live room.

**Later the same day -- creators replace their pictures.** Ledger:
`docs/plan/PICTURE_REPLACE_PLAN.md`. Commits: technetium `a0b004a` (held),
`a5815de`; fourier-tunnel `22bf6ab`; promoted as v2026.10.19.2.

A creator edits their own picture message to carry a new file. The message
then shows it, and Neru-chan points the booru post at it. The original stays on
the booru's record, and the creator chooses whether the old file is kept or
expires. The booru side is with chanbooru, so the action is held.

**draft-33 (gotcha) -- an old URL cannot be made to change.** A download served
immutable for a year, behind a gate that caches its index for a day, keeps its
bytes for anyone who already fetched it. To show different bytes, change the
URL. In Matrix that means an edit.

**draft-34 (gotcha) -- a media edit carries a url in its fallback.** A bridge
that handles `m.image` without looking at `m.relates_to` treats every picture
edit as a new picture. Consume edits first.


## 2026-11-05 -- frequent processes turned into skills, and a note warning at release

The operator asked which processes the org runs often enough to become skills.
Eighty-two session transcripts were mined and five working sessions consulted.
Five skills were built, attacked and evaluated, and live in canon: deploy,
paste block, workflow, take-back and machine triage. They are linked per
machine, not carried in this repo, because this repo is public.

One change landed here. Commit `e8300c4`: `deploy.sh` now warns at preview and
at promote about a code commit with no `Release-note:` trailer, after `2ece881`
shipped without one and needed a note after the fact (`26777f3`).

**Verified.** The warning's logic and the gate. **Not verified.** A real
preview or promote carrying the warning end to end.

**draft-35 (gotcha) -- a trigger eval that stops at the first tool measures
the setup too.** Six of 15 prompts loaded their skill in round one, and 45 of 45
after a rewording. The test setup changed between rounds as well, so the jump
is not all wording. Held-out prompts gave 24 of 30, which is the number to
quote.


## 2026-11-07 -- reactions kept, thoughts, chosen bubbles and an IRC style

Ledger: `docs/plan/INTERFACE_OPTIONS_PLAN.md`. Promoted as v2026.11.07,
v2026.11.07.2 and v2026.11.07.3.

Reactions and edits the SDK left outside every timeline are read again
(`38c265c`). A line opening with an ellipsis is a thought (`af7d02c`). The
operator picked three bubble designs from a comparison page, and `503919e`
landed them: the shout's double ring, the thought's cloud, the question's
raised tail. It also added Settings -> Interface Options, first among the
tabs. That tab turns the styled bubbles on or off, sets each bubble's colour
and the space between messages, and switches to an IRC style: `<~name> text`,
no avatars, pictures as links to their booru posts. Choices live in account
data.

**Verified.** The geometry is proved over its input space by the check
suite, and the rows and panel were seen in a headless render. The served
bundle is the promoted one. **Not verified.** Live behaviour on the
homeserver.

**draft-36 (gotcha) -- a var() fallback is not a definition.** Custom
properties set from script through a template string are invisible to the
token check, and a fallback at the read hides an undefined token. Define the
default once in the stylesheet and check it equals the script's default.

**draft-37 (gotcha) -- a button is an atomic box.** Chromium lays out a
`<button>` as one box whatever its `display` says, so a reaction in a line of
text sets the line's height. Give it a fixed height and `vertical-align: top`.


## 2026-11-11 -- withheld pictures pop out of the room, and back in

Promoted as v2026.11.11 and v2026.11.11.2.

A picture whose booru post the live tag read reports as withheld from this
reader (sensitive below Gold, deleted, jailed) now plays a short burst and
leaves the room, its gallery closing up with no hole (`0b43ef4`). Only a
404 that says `withheld` pops a picture; a plain 404 is a post not yet known
and leaves it alone.

Withholding is not final, so a popped picture is asked about again
(`90c5cec`): a minute after it went, doubling to every fifteen minutes, only
while the tab is visible -- seven reads in its first hour, then four an
hour, each the same small read an on-screen picture costs, and nothing for a
picture that never popped. A tag-state push for it re-reads it at once. When
the booru shows the post again, the client first fetches the row's own
thumbnail, because the media gate caches its refusal for a minute or so; once
the image loads, the picture pops back in (the burst in reverse) and can pop
out again later.

**Verified.** The pop store, its recheck schedule and the room's regrouping
are proved by the check suite, with seven sabotage mutants each killed. The
served bundle is the promoted one. **Not verified.** Live behaviour against
the booru: a sensitive tag removed from a popped picture's post, watched
come back.

**draft-38 (gotcha) -- a popped row has no listener.** The tag store
re-reads on a state push only for an image something is rendering. A picture
that left the room is rendered by nothing, so every path that should reach it
(the push, the recheck) has to name the gone set explicitly.


## 2026-11-14 -- pictures leave without their poster (QuickQueue M1)

Promoted as v2026.11.14. Ledger `docs/plan/QQ_M1_PLAN.md`.

Every picture is cleared before it leaves the browser (`6ade7f6`): the
composer tray, the background save, Replace picture and the avatar. What
stays is an allowlist from canon -- the pixels, orientation, colour profile
and the generation data that identifies the image; location, camera, serial
numbers, every date, XMP, IPTC and trailing bytes go. The strip runs before
encryption, so encrypted rooms get it too. AVIF is cleared in place rather
than rebuilt. HEIC, TIFF and files the stripper cannot read are refused
before anything is uploaded, and the poster reads why and how to post it.

**Verified.** The check suite plants GPS, device and time in a fixture of
each format and judges the output with its own parsers, not the stripper's;
the raw fixtures and a wiped prompt are the sabotage controls, and six hand
mutants each went red. Outputs decode pixel-identical. A cleared fixture
uploaded, posted and read back through the media gate carried nothing
planted. **Not verified.** The tray and the refusal sentence in a live
browser.

**draft-39 (gotcha) -- an upload nobody references cannot be read back.**
The media gate admits a reader by room membership, so a bare upload is
refused to everyone, its uploader included. A read-back test has to post it.

**draft-40 (decision) -- the served file carries no prompt, by design.** The
tunnel takes generation data into the booru's record and serves the one
stripped file, so a read-back shows the prompt gone. The client keeps it
so that the tunnel can record it.


## 2026-11-14 (later) -- the server gate clears pictures by the same list

The tunnel half of QuickQueue M1 landed (ledger `docs/plan/QQ_M1_PLAN.md`,
M1.8-M1.10). The booru's ingest now clears pictures by the same canon list
the client uses, clears AVIF rather than refusing it, and answers a picture
it refuses with a reply in the room naming why and how to post it. So a
picture posted from a client that does not clear it first is still cleared,
and a refusal is no longer silent.

**Verified.** Live in a test room: a picture the ingest must refuse was
posted, and the reply arrived about a second later, as a reply to it
mentioning the poster. **Not verified.** The client's tray and refusal
sentence in a live browser (M1.11).

**draft-41 (decision) -- only a live picture is answered.** A walk over
history re-judges pictures nobody is waiting on; answering those would fill a
room with notices. They stay in the server's log.


## 2026-11-18 -- QuickQueue opens inside Technetium (step 1, behind a flag)

QuickQueue M2 began (ledger `docs/plan/QQ_M2_PLAN.md`, roadmap tc.152). A
drawer pulls up from the chat box, above the ticker, and is resized by its top
edge. In it, a member picks a folder on their device; Technetium remembers it,
asks for permission again each visit instead of assuming it, and shows the
folder's subfolders and pictures in natural order, with thumbnails made on the
device. A picture opens full screen in the same Lightbox a room's images use,
read straight from the file. The panel is downloaded only the first time the
drawer is opened. It is off for everyone; a Settings switch with a passphrase
turns it on for one browser, as domain mode does.

**Verified.** The gate's checks cover the flag (it fails closed), which files
are shown, the order, the grid's window and the panel's height. A harness
drives the real drawer on real directory handles: the folder listed and
ordered, hidden entries left out, 40 thumbnails, a subfolder's breadcrumbs,
and a picture in the Lightbox. **Not verified.** The system folder picker, a
permission brought back after a restart, the tablet and a very large folder.

**draft-42 (gotcha) -- a GPU-less headless browser can hang encoding a
canvas.** `OffscreenCanvas.convertToBlob` to PNG never returned on the ninth
picture, so the harness stalled before reaching anything it tests. A watchdog
that reports the stage it was stuck at found it in one run. The harness now
writes its PNGs by hand.

## 2026-11-25 -- the notification sound (tc.91)

The sound button and its slider now do something. With sound on, a room the
user is not looking at plays a short chime when a mention arrives or when it
goes from read to unread; muted and snoozed rooms stay silent, and the default
stays off. The decision is a pure module; the sound is WebAudio, created only
inside a gesture and suspended again once it has rung out. A chime the browser
refuses is dropped and reported, never queued behind the next click.

**Verified.** The gate; 18 broken versions of the rules each ran and answered
wrongly. Firefox: resume refused before a gesture and allowed at and after a
click (its own autoplay log), and an offline render that scales with the
slider. Chromium: the context running and at rest. **Not verified.** A running
context in Firefox (no audio server on the dev box), and live behaviour with
two accounts: PENDING OPERATOR VERIFICATION.

**draft-43 (gotcha) -- a headless box with no audio server proves nothing
about autoplay.** Firefox left every AudioContext suspended, even with autoplay
allowed, so "suspended before a click" passed for the wrong reason. The
test page's evaluate call also counted as allowed. The autoplay log, read
against page timers and a real click, was the control that told them apart.

## 2026-11-27 -- room list drag polish (tc.36)

The room-list drag had never been connected: the group built the gesture and
threw it away, so no room could be dragged since the room-list rebuild. It is
now wired through a context the rows read. The drag arithmetic moved into a
pure module the checks prove (autoscroll, drop order, and a one-place move
agreeing with a drag), and edge-autoscroll now drives the sidebar's own scroll
box instead of the per-space group, which never scrolls. A keyboard reorder
joins it: rows take focus, Alt+Up/Down moves a room among its siblings through
the same write as a drag, and a polite live region says where it landed.
Shipped v2026.11.27.5.

**Verified.** The gate; 10 broken versions of the rules each ran and were
caught. A harness of the real tree in Playwright Firefox and Chromium, 15 of
15 each; the old wiring fails it. **Not verified.** A live drag against the
homeserver: PENDING OPERATOR VERIFICATION.

**draft-44 (gotcha) -- a hook whose return value is discarded compiles and
lints clean.** Nothing in the type check or the lint noticed that the gesture
was built and never attached; only a browser run showed that nothing moved.


## 2026-11-27 -- go-fish as one module, and a reduced-motion audit (tc.113)

Go-fish (CD-10) is now src/client/goFish.ts. Three sites that carried the
pattern inline now use it: AuthedImage, App openRoomById and
serverShape.fromShape. Five that rhyme with it were left alone on purpose,
each with its reason in the module header.

The stylesheet scanner is now shared by two checks. The new one,
reducedMotionAudit, proves that every animation that loops forever stops when
the system asks for reduced motion. Its first run found four animations that
ignored the preference and two files reading the preference behind the shared
module's back. All six are fixed. Live in v2026.11.27.7 (2a101a7, fbe23ce).

**Verified.** Gate rc=0; mutation 9/9 on cssAnimations and 21/22 on the audit
(the survivor is equivalent on a clean tree). The served bundle carries the
new reduce blocks and one reader of the media query. **Not verified.** Live
OS reduce-motion in Firefox: PENDING OPERATOR VERIFICATION.

**draft-45 (gotcha) -- a scanner's failure paths never run on a clean tree.**
A scanner that stopped reporting duplicate or unresolved keyframes still
passed, because the tree had none. It now has fixtures that must fail.

**draft-46 (gotcha) -- a fixture can pass for the wrong reason.** An audit
fixture meant to test the pseudo-element rule passed because the cascade
rejected the override first. It now uses !important, so only the rule under
test can reject it.

## 2026-11-29 -- early token renewal; three encrypted-conversation gaps closed

**The sign-in renews before it lapses (ruling 2026-11-29, queue question 11, part a).**
The access token used to renew only when a request was refused, because the
token present at page load has no expiry the SDK knows of. So the picture
gate's session, which is bounded by that token's five-minute life, kept being
asked with a token past its end. The client now arms a timer from the
token's known expiry and, about 45 s before the end, asks the SDK's own
refresher to renew it, so a renewal it starts and one a refused request
starts are the same single use of the refresh token. The 45 s lead stays
inside the SDK's 60 s window for treating a refused old-token request as a
logout. The renewal re-trades the picture pass as before. Manage session's
access-token line says so. Not covered: a closed or sleeping tab (the picture
gate's own grace, part b), and a background tab in an engine that throttles
timers.

**draft-49 (gotcha) -- the SDK renews early only for an expiry it learned
itself.** matrix-js-sdk's eager refresh reads the expiry of its own last
refresh; a token restored at page load has none, so it renews only after a
refusal. Anything bounded by the token's life sees it expire first.

**A fresh sign-in knows its token's life too.** The sign-in path read the
token's life from a field the SDK drops, so a fresh sign-in armed no early
renewal and Manage session said "not recorded" until the first renewal. It now
reads the absolute expiry the SDK does pass. Two checks had pinned the old
expression and were green over the bug.

**draft-50 (gotcha) -- the SDK's sign-in token response carries expires_at,
in seconds, and no expires_in.** Its normalizer keeps the oidc-client-ts
absolute expiry and drops the relative one. Read expires_at * 1000.

**Encrypted conversations, three gaps closed.** A chat background picked in an
encrypted DM is now encrypted before it is uploaded (a shared-library
background is refused there, since it cannot be). An interaction sent in an
encrypted DM now plays for the receiver: the listener also hears messages
when they finish decrypting. Search now includes encrypted conversations over
the messages this browser has decrypted, and says that this part of the
search is not complete, instead of answering "No matches".

## 2026-12-03 -- the ticker pops open for news; loaders end with their load

- Developer ruling: the ticker pops open when there is an update, crosses a few times, and pops closed. Keeping it open is the user's choice and the only way it stays. One pure module decides when it shows (ui/tickerShow.ts, checked over every phase). The crawl is three passes, ended by a timer that hover and focus pause. Floating, it covers the timeline's bottom edge and moves nothing; kept, it takes its row. "Keep open" is on the strip and in Interface Options, remembered in account data.
- Reading, for the Developer to overturn: kept open, it still crosses its passes per update and then rests still, so no user keeps an endless animation. Which update was last shown is not remembered.
- Loaders: each must be removed when its load finishes, and two were not. The top loading sweep could run forever after a slow first connection: the wait for the first sync heard only the first state, and a failed first request is reported as "reconnecting" before the success. The wait now listens until success or failure. The picture sheen ran on pictures not yet asked for; it now runs only while a picture loads. The boot screen bar and the keys bar already ended.
- 7033f07 (v2026.12.03). Verified live, Firefox 157: the ticker popped open on the first update, crossed three times (a long line: about 6 minutes in all) and closed. After that, no animation was running and the browser used 0 to 0.6% of a core. Twelve finished entrance animations (member arrivals, room icon reveals) stay listed because they hold their last frame.
- draft-51: a wait on "the first event" is a wait on the right event only if nothing else can come first. Listen until one decides, then remove the listener.

## 2026-12-03 -- a room at phone width (tcprobe)

- tcprobe joined a test room and read it at 390 px. The timeline, composer and thread strip fit, with no sideways scroll and no page errors. No test post was made.
- a30d9ad (v2026.12.03.2): with the thread list closed, its tab hangs into the room's title bar. At a phone's width it sat over Load older and search, and on touch its press area took their taps. When the controls would reach under the tab, the bar now grows a band of the tab's depth and the tab hangs in it. Verified live at 390 in Firefox: each of the five header buttons receives its own tap.
- draft-52: a check that matches an opening tag as one exact string breaks on any new attribute. Match the attribute, not the tag.

## 2026-12-03 -- reset a password from Server settings

- 0e7cd79 (v2026.12.03.3): Server settings can reset someone's password. The administrator signs in again in a separate window that asks for administrator rights; that sign-in is ended when the action ends and is never stored. MAS 1.27.1 was read from source, not probed: an administrator may set a password without the old one, and setting one ends no session. So signing the person out everywhere is its own box, unticked by default. Verified live: the pop-up landing, and that an ordinary account sees no such panel. The administrator's own run was verified by the Developer on 2026-12-03 on tcprobe: generated password, sign-out ticked, the count rose to about 163-168 sessions signed out (his reading).

## 2026-12-03 -- sound cues, lists that fold, probes that sign out

- 758a622 (v2026.12.03.4): switching sound on plays the notification sound once as a preview; switching it off plays nothing. With sound on, the room list's unfold has a mechanical cue (servo whine, a clank as rows arrive, a lock-in chord as the last icon lands), and newcomers popping into the user list get a short burst of static. Both are built in the browser from oscillators and generated noise, with no recording. Timing comes from the same constants the animations use (ui/soundCues.ts, checked over 1 to 400 rows), and the shared sound bus is silent at volume 0.
- 7b7c642 (same release): hiding and showing the room list and the user list slide instead of jumping. Each list folds inside a tile that narrows to zero while the list keeps its width, on one clock per list (useReveal). The edge tab arrives only after the fold. Under reduced motion the lists simply appear or go.
- Verified live in Firefox 157 at 1280 and 390 (32 ok, 0 fail): the fold, the phone tabs, the sound pill's one-note preview, and silence with sound off. The synthesized cue and static were proved in Firefox (stubbed audio) and Chromium (a real audio context) on the dev server. NOT exercised in the app: the unfold cue and the member static, because the probe account has no rooms. PENDING OPERATOR VERIFICATION, by ear.
- draft-53 (gotcha): React StrictMode rehearses every effect, running each cleanup and then each setup again at once. A sound started by a run-once intro (guarded by a ref) and stopped by an unmount cleanup is killed by the rehearsal and never restarted, so every unfold was silent in development only. The stop now waits a tick and checks the list really went.
- 2753916: probes sign out. Each browser probe had signed the probe account in from a fresh browser and closed it without logging out, one live session per sign-in; the Developer's password reset ended about 165. The probe helper (tools/probe/tcprobe.mjs) now ends both halves when it finishes. Proved by counts that stayed at 1 device and 1 browser sign-in across two full four-sign-in runs.
- draft-54 (gotcha): the client's Log out ends the Matrix session but not the sign-in server's own browser session, which a person's browser keeps for the next sign-in. A throwaway browser never comes back to it, so a probe must end that session too.

## 2026-12-03 -- sounds wait for the client to be caught up; unfold sound on trial

- 212b448 (v2026.12.03.5, live): the Developer heard a chime play as the page loaded. Its baseline was the first unread-counts answer after the client started, but sliding sync keeps delivering backlog for a while after PREPARED, so the backlog counted as new. A sound gate (src/client/soundGate.ts) now holds every sound until the sync has been live for 3 s, and each reconnect starts a new wait. The chime's baseline is an answer asked after going live; the unfold plays only for a list brought back, not the one built at load; the newcomer static plays only for a join newer than going live. Pinned in checks/soundGate.check.ts (38 ok): a load with unread backlog plays nothing, a new message after load plays one chime, a reconnect catch-up plays nothing. Live Firefox proof PENDING: the probe account has no rooms.
- draft-55 (gotcha): "ready" is not "caught up". A client that sets a baseline at its first answer after start counts the backlog sliding sync is still delivering. Take the baseline from an answer asked after the sync went live, and start again on every reconnect.
- aa844a3 (preview only): the Developer found the unfold sound too goofy. Three quieter synthesized candidates (Swish 260 ms filtered noise, Tick 70 ms, Felt 180 ms mallet knock; no pitch bend, nothing above 2.5 kHz) can be picked by name under the volume slider on preview builds only. Production keeps the current Servo sound until he picks. Measured in Chromium through a real audio context at volume 50 (peak / audible): servo 0.24 / 2971 ms, swish 0.050 / 206 ms, tick 0.079 / 72 ms, felt 0.10 / 122 ms. PENDING OPERATOR VERIFICATION, by ear.
- draft-56 (gotcha): a test harness that imports a second instance of the same module measures a different, silent audio graph. Import the exact URL (with its ?t= stamp) that Vite hands the code under test.

## 2026-12-05 -- provenance mode reads the roadmap (tc.154 steps 3 and 4)

- ec829a7 (preview only): provenance mode's box was fed an empty placeholder map. It now uses the bundle canon's exporter writes (src/canon-provenance.json), joined by roadmap row id to horizon's live list of public rows. The bundle supplies which rows shaped which element, with dates; horizon supplies the words. A bundle row horizon does not list right now is dropped, so the box only links to rows horizon serves. Any failure to read horizon discards the map and the box and badge say so, with no older copy in its place. A key no row names yet lists the rows that changed the file it is drawn in, marked as an inference from the files. The bundle loads as its own chunk (about 8 kB compressed) only when the mode is switched on. The ticker and the mode share one read of horizon. Pinned in checks/provenanceBundle.check.ts; four sabotages caught.
- Found on the way: horizon's file allowed cross-site reads from the production client only, so the preview and the dev server, the only places the mode exists, could not read it. Opened to every origin by the basis desk (it is a public file read without credentials).
- 2bf50f9: the first UI key in the bundle, `ticker` on tc.114 (step 4, written in canon).
- 3aef587: a row that appears more than once in one box shows its summary once.
- Verified live in Firefox on the preview as tcprobe, nothing patched: the badge read ready; resting on the room list opened the box after the dwell (none at 400 ms, open at 1100 ms) with an inferred row linking to its horizon anchor; the list did not move. An element carrying the ticker key opened a box listing tc.114 as origin (2026-09-04) and two dated decisions, each linking to horizon's tc.114 anchor, which exists on the served page. NOT exercised: the real ticker strip, because the probe account is in no room where the strip renders; its key is pinned in source by checks. PENDING OPERATOR VERIFICATION on the strip itself.
- draft-57 (gotcha): a cross-origin header fixed to production's origin passes every check from production and silently fails on the preview, which is the only place a preview-only feature runs. When a feature is limited to a host, check the cross-origin answer from that host.


## 2026-12-25 -- popups that hold still: Manage session, tags, provenance

- 2ff8b5c, 89cda35, 672d8b6 (dev; the build to promote, held for the Developer's answer): Manage session is three tabbed pages (this sign-in, devices and sessions, encryption) at one fixed height, and nothing in it scrolls. AnchoredPopup now places, re-reads and settles before paint, so the popup no longer drops 2 px after it arrives. The devices page opens with Sessions, a block of known height. The sessions line never counts zero, and the tabs never wrap. Proven by a sampling probe (every pressable control, from first paint to settled, three sizes, both engines). Accepted by the coordinator.
- a161c6b, 359bcd8 (dev): the tags popup is placed once at its final size (AnchoredPopup `hold`). A tag that has been drawn does not move again while the popup is open: the live answer recolours tags in place, and a long list pages instead of scrolling (src/ui/tagPages.ts). The opener has a fixed place. Proven by the same kind of probe, 24/24 still. Accepted.
- 44395a1 (dev only; provenance mode exists only on preview and dev): the provenance box gets the same treatment. It is placed once at its final size, a loading box reserves the usual room, and a long box pages with Previous and Next. The pager buttons in the tags popup and on the devices page keep their look and take a finger on touch screens: about 40 px of hit area, with Hide kept apart. tools/probe/prov-shift.mjs samples every pressable control in the box, from first paint to settled, at three sizes in both engines, early and late. Result: 66/66 still. The one named movement: the badge's right edge moves as its words change. tools/probe/touch-targets.mjs proves the hit areas; with them switched off it fails, as it should. With `hold` removed from this code, the same probe fails 24/24 (the box moves 16 to 174 px).
- draft-58 (gotcha): a requestAnimationFrame callback runs at the start of a frame, before that frame's ResizeObserver delivery. A layout cut first written from an observer can therefore be read at rAF time in a state that is never painted. The probe saw page-two links at their old place in one run of 66. Write the cut to the DOM at commit (a layout effect, DOM only) and again from the observers.
- draft-59 (gotcha): a control run against the old code was refused as unmeasured, because the old box lacks the state attribute the probe requires. Its raw samples showed the old box jumping 592 px. A control proves the probe only if the probe's own preconditions hold, so break the new code by one change (here: drop `hold`) instead of running the old code.
