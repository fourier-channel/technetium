<!-- coherence:hydrated -- canon is fourier-basis/docs/repos/technetium/docs/plan/LAUNCH_POLISH_PLAN.md
     Edit canon and run `coherence hydrate`, never this delivered copy.
     An edit here is drift: hydration will refuse to overwrite it and the
     doc axis reports it edited-in-place until someone promotes or discards it. -->
# LAUNCH_POLISH_PLAN.md -- technetium launch-polish campaign ledger

> Spec + ledger for the campaign opened 2026-09-24 from an operator braindump,
> with more asks announced ("more to come").
>
> Same discipline as the earlier ledgers: a fresh session boots from CLAUDE.md
> + this file. Every landed step writes its result here immediately. Written
> client-clean -- no infra internals, origins, ports, room names or gating
> config.

---

## Compact state

| field | value |
| --- | --- |
| campaign | launch-polish |
| branch | `main` (no branches) |
| base | `main` at `3564e92` |
| gate at base | `npm run gate` passing, lint 0 problems (2026-09-24) <!-- derived-ok: dated --> |
| deploys | operator's call, `./deploy.sh` only |

**Why this campaign is named for launch.** On 2026-09-21 the operator said
launch is imminent and held domain mode back for it. Everything in this brief
is about how the surfaces people will reach on day one look and behave.

---

## The brief, as given

Operator, 2026-09-24, one row per ask. Nothing here was narrowed; where a
reading had to be chosen it is stated below.

| id | ask | state |
| --- | --- | --- |
| L1 | The thread list has dead space above and below the thread cards; remove it | DONE `db9208f` |
| L2 | Threads travel two positions per mouse-wheel tick; it should be one | DONE `58921de`, `906c73d` |
| L3 | The thread list's title bar: the panel's label "Thread Listing" centred; left of centre "Show Threads: (Here) (Everywhere)"; right of centre "Sort By: (Replies)" | DONE `db9208f`, `d43f19a` |
| L4 | Pin a thread: it keeps the leftmost/first position whatever sort is chosen. Clarified 2026-09-24: "an admin-pinned thread that has priority over all others. For example, I would pin the 'Welcome' thread in the one room everyone automatically lands in: #chat. Pinned threads would start open by default, and hideable behind a Pushpin icon." | DONE `f1391fa`, `385119f` |
| L8 | Drag-to-reorder in the thread strip: "we can drop that functionality now" | DONE `f1391fa` |
| L5 | For ALL images, the tag bubble sits underneath the image, its top-left anchored to the image's bottom-left. Reuse chanbooru's Modulation preset: the creator tag ALWAYS shows, the character tag whenever present; the rest hide behind the "expose tags" button, which unfurls to the right as a true attached popup that may cover the user list -- not constrained to its own panel in thread view | DONE `6138231` |
| L6 | Reactions own the first column on the right side of the image; the unfurled tag list may overlap them | DONE `6138231` |
| L7 | Emoji about twice as big as they are now, in general | DONE `6138231` |
| L9 | Operator, 2026-09-25: the room, DM and thread title bars are "too thick" -- shrink them about 50% -- "and restyle the buttons so they're not all Windows 3.1" | DONE `62f5cfc` |
| L10 | "the space between status update lines and date changes": about 50% less | DONE `62f5cfc` |
| L11 | "I regret that we are going back to the old Discord-style 'avatar on the left, name on the top right, text under name'"; avatar on the first message of a run only (asked, answered) | DONE `62f5cfc` |
| L12 | Operator, 2026-09-26: "the avatar travel down the gutter to match each new line ... the NAME stays at the top ... the previous lines then lose their speech arrows, while keeping the other effects" | DONE `d226e73` |
| L13 | Operator, 2026-09-28: "Pretty up the top left status bar" -- avatar right onto the column's gutter, the name to its right, Settings/Layout/Log out as pills like "Direct Messages", a border round the avatar, avatar and name in their own panel, minimum margins | DONE `279e237` |
| L14 | "Reclaim dead space to the left of the roomlist so the roomlist does not have to be so wide" | DONE `279e237` |
| L15 | The expand/collapse tabs: collapsed a bit wider and taller, border and "V" formant green; expanded the same width but taller, formant orange; the sideways ones rotated 90 degrees | DONE `279e237` |
| L16 | "Chat panel's scrollbar is too chonky and out of place" -- sleeker, still showing where in the buffer you are | DONE `279e237` |
| L17 | The browser tab: "matrix-client" and Vite's purple bolt become "Technetium - tc.41chan.net" with 41chan's icon as a placeholder | DONE `279e237` |
| L18 | Operator, 2026-09-29: on mobile "only chanbooru shows up ... user list, room list, nothing shows"; then the list tabs overlapping into a loop, "Room List has the upper position, user list has the lower position, in both states", "no way out of thread view", and Back going to auth.41chan.net -- "Back should not leave", "Back should function as 'back' does in any other application" | DONE `11c8d33` `419d240` `dcb36f0` |
| L19 | Operator, 2026-09-30: "a new server permissions menu option to set a given user to a given power level in multiple rooms at a time. it's a pain to go down through each channel just to set global mods" | DONE `65c6b27` |
| L20 | "bring the entire settings menu into formant compliance" | DONE `043f246` |
| L21 | "give it a standard size that doesn't change when you flip between menus" | DONE `73b21c6` |
| L22 | "DMs should not be shown on the server permissions tab. for obvious reasons." | DONE `65c6b27` |
| L23 | "Standardize Left vs Right click user avatars across the various panels. Left Click -> Perform Chat Action (where appropriate) Right Click -> Profile preview." | DONE `d2ba5c3` |
| L24 | "Begin work on an actual profile panel, with its button to the left of the settings button under the current user information panel. Profile: Set avatar options. change avatar. mask shape. border/glow effect. occasional animation (like a spin or a flip, or sucked into a black hole. played on adding a line of text to chat, AND a randomized timer, not persisting forever.) Set name font, name color." | BEGUN `9bcd4a8` |
| L25 | "Currently, @ing a user just places a clickable link in chat to that user's "matrix.to/" address--which seems incorrect. have it open that user's profile instead." | DONE `f04e0e3` |
| L26 | Operator, 2026-10-08: "image posts on the matrix server are swallowing any text that came with them. This is funny because it's the whole reason I decided to make this chat client and also the first feature I added." | DONE `556fe89` |
| L27 | "emojis aren't attaching to the 'correct' post on a gallery, so they don't ever get shown." | DONE `d5c475e` |
| L28 | "I don't seem to be able to do @room or anything from Technetium." | DONE `374f8c2` |
| L29 | "the grab-and-drag bars between panels are kinda janky, it looks like all the dynamic resizing from the profile/settings/etc buttons." | DONE `cb78b39` |
| L30 | "We're also going to take a radical step and move DMs from the room list and put them in the user list. You're only going to be having conversations with people in the server, so kinda silly for them to be with the rooms, even though yes technically they are rooms." | DONE `b6a473a` |

---

## Readings chosen, and why

Recorded because a reading is a decision and an unrecorded decision is
re-litigated by the next session.

**L1, "dead space".** The strip is exactly header + card + a tab lane, a
fixed 180px, rather than a share of the layout: nothing in the interface
resizes it, so there was never a size the user chose for a share to honour.

**L2, "one position per tick".** A notch is known by its TIMING, not its
size: an event arriving on its own steps once whatever its delta (notches
run from 4px to 400px across browsers and mice); a burst of events a few ms
apart is a stream (hi-res wheel, trackpad) and is paced at about a card's
width of scroll per step. A very fast spin may move fewer cards than
notches; it never moves more.

**L3, "Sort By: (Replies)".** Read as a pill showing the CURRENT sort, like
"(Here) (Everywhere)", that opens the choices (Latest, Created, Replies, and
Custom once a drag has made one). It is a native select wearing the pill, so
its list is drawn outside the strip. "Left of centre" / "right of centre"
read as the two sides of a centred title, hugging the edges.

**L4, "Pin".** A pin is the ROOM's: one `net.41chan.thread.pins` state event
per room, listing its pinned thread roots in order. Everyone in the room sees
pinned threads first under every sort; only someone the room's power levels
allow to send that state gets the control, and everyone else sees a pushpin
mark. Several pins keep their order and a new one is appended. "Here" shows
this room's pinned threads first; "Everywhere" shows every room's pins first,
the current room's leading. Not `m.room.pinned_events`, which is pinned
MESSAGES and has its own panel.

**L4, "start open, hideable behind a Pushpin icon".** Asked, and answered
"out in the thread strip": entering a room whose pinned threads you have not
folded away pulls the strip down, once per entry, with them at the front. The
pushpin at the strip's left end folds them out of the strip (not back into the
order) and brings them back, with a count. Folds are yours, per thread, in
account data -- a thread pinned later starts out again -- and folded threads
stop opening the strip. Closing the strip sticks for that visit.

**L5, "the creator tag".** The ARTIST-category tag -- every upload mints the
poster's tag as artist, and Modulation's creator axis is built from artist
names. Never provenance 'creator', which is the private prompt bucket.
Modulation's shelf also shows copyright; the operator named creator and
character, so copyright folds. The button is labelled as the operator named
it, "expose tags". The popup opens ON the button, with "collapse" where
"expose tags" was, so it reads as the button unfurling.

**L5, "for all images".** Every image that is a message -- the timeline, the
DM dock, the thread view, the lightbox -- gets the line under it. Gallery
cells, thread-card covers and canvas cards are tiles in a fixed mosaic and
keep their count chip, which now opens the same popup (and no longer clips
it). If the mosaic should carry lines too, that is a one-line change of
variant per surface.

**L6.** The reactions are one column; if they outgrow the picture's height
the column continues down rather than opening a second one.

**L7, "in general".** Every reaction pill, the rail's "+", and custom emoji,
everywhere reactions show. Not emoji inside message text (that would undo
the U4 bubble height), and not the "+" inside a text line, which is a
control and keeps its size.

**L9, "title bars".** Asked which headers, answered: the room, DM and thread
title bars. Their buttons were the browser's own grey bevelled buttons; they
now wear the thread strip's pill -- the one header-control shape already built
for that bar (L3) -- rather than a second style. The DM dock stacked its own
bar over the room header of the timeline inside it; it is now one bar.

**L10, "status update lines".** The membership lines (joins, leaves, name
changes) and the date dividers between days.

**L11, "the old Discord-style".** Avatar at the left of the FIRST message of a
run only, the name on the top line to its right, the text under the name;
follow-up lines keep the text column and carry no avatar. The narrow thread
panel keeps its one-line user line, which is already that shape without a
gutter. Bubbles and the trailing timestamp are unchanged.

**L19, "a given power level".** The four tiers, or any whole number 0-100
(the grant a bot needs is 10, not a tier). Rooms the person has not joined
are offered and labelled: the level waits in the room's power levels and
applies when they join, which is what a global mod needs. Your own level is
not set in bulk -- stepping down is the one change nobody below you can
undo, and doing it everywhere at once is not a thing to reach from a list;
the one-room row still allows it. A banned person and a room-version-12
creator are refused, each with its reason. Every write reads the room
fresh; the preview only decides.

**L19, "menu option".** A second view inside the Server permissions tab
(two pills: Rooms, Set a level in many rooms), not a fourth Settings tab.

**L20, "formant compliance".** Every colour, line, radius and face a formant
NAME; every control the house pill or the formant field; the two modals
Settings opens (create a room, pick a person) share one look. Held by a
check that walks every rule naming a piece of Settings.

**L21, "a standard size".** One box for every tab, the widest tab's width
(880px, capped by the screen) and a fixed height (720px, capped); header
and tabs hold still, one body scrolls.

**L22, "DMs".** Not listed, not audited, not counted: one filter feeds the
list and the summary.

**L23, "Chat Action".** The existing chat actions menu (slap, poke, hug,
wave...). Left click opens it wherever it applies; where it does not, left
click opens the profile preview too, so a person is never a dead click.
Right click is the preview everywhere. The room list's DM faces keep their
own left (open the conversation) and right (the conversation's menu, the
only home of close, mute and favourite): they stand for a conversation, not
a person. Pickers keep their pick; domain mode keeps its own grammar.

**L24, "an actual profile panel".** A sibling of the Settings box, opened by
a Profile pill left of Settings (the four pills sit two by two under 300px).
Picture and display name are the standard profile and save as they are made;
the LOOK is a draft with a live preview, Undo, Discard and Save. The look is
one custom profile field (MSC4133), which the homeserver advertises as
stable (measured 2026-09-30), so everyone sees it with no server change; a
server without it makes Save refuse rather than save where nobody sees.
Colours are seven NAMES from formant's palette, faces the app's own three
plus the system serif. "A randomized timer, not persisting forever": the
avatar plays when a line is just said, then up to twice more at gaps seeded
from the line inside three minutes, then never; seeded so every viewer sees
the same moments. "Begin work" is taken literally: this is the first cut.

**L26, "swallowing any text".** The words were on the server all along: the
composer has sent MSC2530 captions since 2026-06-27. The timeline drew a
caption only under a gallery, and a single picture is never one. One rule
(filename present, body different) and one place that draws it, the row,
under the picture and its reactions together -- inside the picture's column
it would widen it and push the reactions off the picture's edge (L6).

**L27, "the correct post on a gallery".** A gallery is one post on screen and
several events on the server, and other clients react to the image they
clicked. So the correct post is the gallery as a whole: its tallies are the
union over its images, a person counted once per emoji, and a new reaction
goes to the first image, the one carrying the caption. Un-reacting takes
back every one of yours.

**L28, "@room or anything".** Measured against a local Synapse of
production's version before anything changed: a message carrying m.mentions
is judged by it alone, so "@room" with a picked name, or in a reply, pinged
nobody. Read as: @room offered in the picker (also for "@everyone" and
"@here"), last so a bare "@" and Enter cannot call a room by accident; sent
whenever the words say it and the room's level allows it; never on an edit;
a reason shown to someone below the level; and a line that calls on you
marked where it lands. The server's display-name fallback is not copied.

**L29, "janky ... the profile/settings/etc buttons".** Three causes, all
fixed: the name card's four pills changed from one row to two at 300px, so
the room list jumped whenever its wall crossed that width (now two by two at
every width); the panels that come and go eased their size on every drag
step (now no transition runs while a divider is held); and a drag was a
stream of deltas that lost what a wall refused (now a target: where the edge
started plus the pointer's travel).

**L30, "move DMs ... to the user list".** Moved whole, not redrawn: the
section as it was, under the user list's "+ DM". The room tree and the
counts it reads stay one instance each, shared, because both do network
work. A closed panel shows nothing where the closed section kept waiting
faces in view, so the Members tab glows while a conversation waits.

---

## Ledger

One line per landed step, appended as it lands.

| step | result | pendings |
| --- | --- | --- |
| L2 `58921de` | The wheel's rule became wheelStep in carousel.ts, pure and checked: one step per event at most, the remainder spent. | Superseded by the second pass below. |
| L1 + L3 + L4 `db9208f` | The strip is 180px -- header 32 + 8 + card 124 + 16 -- every part declared in the CSS and compared by checks/threadStrip; the card is border-box (which also ended a 2px-per-card centring drift) and its foot row appears for the first time. The title bar is three columns with the title centred. Pins: applied last, in account data, optimistic; pinned cards are not draggable. | PENDING OPERATOR VERIFICATION: the pin round trip, the sort pill's list, the tab positions. |
| L5 + L6 + L7 `6138231` | Tags under the picture as one line exactly its width; the rest in AnchoredPopup, portalled over the page, which follows its control and cannot be clipped. Chips open the same popup. Reactions are the first column beside the picture; emoji 2x from one set of tokens; custom emoji in a box of definite size. | PENDING OPERATOR VERIFICATION: the live read filling the line, the popup over the member list and the lightbox. |
| review `d43f19a` | An adversarial review of the strip commits confirmed 12 defects; this fixes: pins lost a fast second click (the SDK skips a write equal to its stale store) -- now one write in flight, never ahead of its echo (client/pinSync.ts, checked against a fake SDK server); the DM tab covered the scope pills -- now on the strip, right of the title, clamped; the strip was a scroll container that a focused Pin could scroll -- now overflow:clip; header columns named; the freeze release resets the idle detector. | None beyond the browser feel. |
| L2 second pass `906c73d` | A notch is known by its timing, not its size: the first rule stalled on small-notch mice (4px ticks) and let trackpad flings cross the list. Checked against the reviewers' streams; fails 12 ways against the first rule. Enter after clicking a Pin opens the card; a drag keeps pinned threads' places. | PENDING OPERATOR VERIFICATION: the feel under a real wheel and trackpad. |
| L4 revised + L8 `f1391fa` | Pins are room state, moderators only, applied last; sliding sync requests the event. Drag-to-reorder, the Custom sort and the "new" chip are gone from the thread list; threadDrag.ts stays for the room list. | PENDING OPERATOR VERIFICATION: a moderator pinning and a member seeing it first. |
| L4 start-out `385119f` | Pinned threads pull the strip down on entering their room, once per entry; a pushpin at the strip's left end folds them away and back, per person, in account data. | PENDING OPERATOR VERIFICATION: a newcomer landing in #chat. |
| L9 + L10 + L11 `62f5cfc` | Title bars a declared 24px (room 51 -> 24, thread 47 -> 24, DM 88 -> 24, one bar in the dock); buttons are the thread strip pill, one rule. Date dividers and membership lines at half their spacing. Rows in the Discord shape, avatar and name on the first message of a run. | PENDING OPERATOR VERIFICATION: all three in the browser. |
| L12 `d226e73` | The avatar sits beside a run's newest line and travels down to each new one (transform, skipped under reduced motion); the name stays on the first line; earlier lines keep their bubble and lose the arrow. | VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in, reading a three-line run sent by a second account: one head row and two grouped; only the newest row is the speaker, with the disc and the name; the two earlier rows lose the arrow and the newest keeps it; the avatar's top equals the newest row's top. The travel motion itself was not watched. |
| L13-L17 `279e237` | Header: a bordered card holding the framed avatar and the name to its right, on the room list's 8px gutter; one row of three equal pills sharing the DM pill's line and radius. Room list: only spaces draw the chevron slot, and a level of indent is that slot, so a child's icon sits under its parent's (a room one level down 14px further left; width budget 100 -> 86). Pull tabs 56 x 16 green collapsed, 56 x 20 orange expanded, one "v" rotated; the thread strip's tab lane grew 16 -> 24. Chat log and thread panel: thin trackless scrollbar in formant ink, green under the pointer. Tab title "Technetium - tc.41chan.net", 41chan.png icon. | Seen in tools/visual/sidebar.html (headless Chromium, scrollbars shown). VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in: the header card, the pill row, the room list indent, the pull tabs, the scrollbar's colour. Correction: the row holds TWO equal pills, not three. PENDING OPERATOR VERIFICATION: the scrollbar's width in Firefox (headless Firefox draws none to measure). |
| L18 `11c8d33` `419d240` `dcb36f0` | A phone is a one-slot screen: Rooms (left edge, upper) and Members (right edge, lower) bring each list back as the whole screen, each list's Back on the far edge at its own height; a thread filling the screen has a Back on the left edge. Back walks the client's own stack of views (room or booru, thread, phone panel) and stays at the first; a panel put away by its tab is a step back. CLAUDE.md's mobile exclusion deleted in canon. | Layout routes proven (spaceOverflow, spaceFuzz); stack decisions proven (backButton). PENDING OPERATOR VERIFICATION: the tabs and Back on a real phone (on the Developer's checklist, 2026-12-22). |
| L19 + L22 `65c6b27` | Server permissions: "Set a level in many rooms" -- who, level, rooms, each row saying what would happen and why before anything is written; the run room by room with live progress, rate limits waited out, one failed room never stopping the rest. Every level write (this view, the Rooms rows, the profile card) now reads the room fresh and writes it back with one entry changed: the SDK's setPowerLevel wrote from its cached copy, deleting anything it had not caught up with. A refused level change no longer says "invite". Room-version-12 creators count as a room's admin. DMs are gone from the tab. | Run against a fake server whose state moves between preview and write. PENDING OPERATOR VERIFICATION: a real run, a real rate limit (the test account holds no server permissions; on the Developer's checklist, 2026-12-22). |
| L21 `73b21c6` | One 880x720 box (capped by the screen) for every tab; header and tabs fixed, one body scrolls. | Seen: three tabs at real size in tools/visual/settings.html. Desktop VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in. PENDING OPERATOR VERIFICATION: a phone (on the Developer's checklist). |
| L20 `043f246` | Formant throughout: the box was drawn from two names defined nowhere, rendering a cool #14171c; tones, lines, radii, faces are formant names; 33 browser buttons became the house pill; the create-room dialog and the user picker share one modal look; "cannot be undone" hints are amber, not alarm red. | Checked by a rule walk with five mutations. VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in. |
| L23 `d2ba5c3` | personGestures is every person's handlers: left, Enter, Space perform the chat action (or preview where none applies); right, the menu key, a long press preview. Timelines register their menu and card per room so the member list and thread panel open the same ones; the thread panel's people answer at all, and its Message opens the DM. | Desktop VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in: a left click on a member row opens the chat actions menu with focus inside it; a right click opens the profile preview. PENDING OPERATOR VERIFICATION: long press and tap on a real phone (on the Developer's checklist). |
| L24 `9bcd4a8` | The Profile panel and the look (mask, edge, animation, name face and colour) in the profile field net.41chan.look, read by everyone, closed-set validated, cached ten minutes, re-read when a preview opens. AvatarDisc is three layers so an edge follows any mask. O-in6 closed. | Seen: every mask with every edge, the palette, faces, animations frozen mid-run, the panel at 940 and 390px. VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in: a new mask picked and saved in the Profile panel (Save enabled before, disabled after); a second account read the profile field before (no look) and after (the saved mask). |
| L25 `f04e0e3` | A click on an @mention opens that person's profile preview (left or right); any other link in a formatted body opens in a new tab instead of navigating the client away. | VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in: a left and a right click on a mention in a second account's message each open that person's profile preview; the page did not navigate and no tab opened. |
| review `b9eccd5` `973cd8f` `619b104` `6ac9189` `a40ec2f` | An adversarial review of L19-L25 (102 agents: 7 finders, two skeptics per finding and a third on a split, three critic rounds) confirmed 38 defects and rejected 6; all 38 fixed in five commits by area, each fix with a check that a mutation restoring the bug turns red (65 mutations, all caught). The serious ones: a rate-limited power-levels write retried the pre-pause read and deleted changes made during the pause; protocol-relative and relative links still navigated the client in place; reduced motion never stopped a look's animation (cascade weight, measured in headless Chromium); the chat-actions menu opened displaced and clipped in the DM dock and off screen from the member list, and took no focus; on iOS a tap could no longer reach anyone's profile. Twelve were checks that stayed green with their feature broken. | Exercised on the live build 2026-12-22 through the L20, L21, L23, L24 and L25 rows. PENDING OPERATOR VERIFICATION: the iOS tap path and the bulk levels run, as for L23 and L19. |
| L26 `556fe89` | hasCaption (client/mediaCaption.ts) and one MediaCaption drawn by the row for a single, an encrypted and a gallery picture; the gallery's own caption removed. | checks/mediaCaption (6 failures on the old Timeline). PENDING OPERATOR VERIFICATION: a captioned picture in the browser (needs an upload to a live room; on the Developer's checklist, 2026-12-22). |
| L27 `d5c475e` | mergeReactions over a gallery's images; TimelineItem.reactTo, the first image; myEventIds on every tally, all redacted on un-react. | checks/galleryReactions (7 failures on the old code). PENDING OPERATOR VERIFICATION: reacting to a gallery in the browser (needs a gallery upload; on the Developer's checklist, 2026-12-22). |
| L28 `374f8c2` | client/roomMention.ts: picker entry, word match, level check (creators included), m.mentions block, mentionsMe. Every text send, reply and caption carries m.mentions.room when said and allowed; rows calling on you marked. | Proven on a local Synapse 1.152.1: the reply and picked-name shapes that did not ping now do; a power-0 sender is not given room. checks/roomMention (old composer 7 failures; 3 rule mutations caught). Seen rendered: the picker's @room entry and refusal (tools/visual/l30-react.html). VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in: a second account's message carrying m.mentions for the reader is the one marked row (accent wash and a 2px inset bar in the accent); no other row marked. Test event redacted. |
| L29 `cb78b39` | ui/edgeDrag.ts, the one gesture for every divider; space.ts dragEdgeTo; root data-tc-resizing turns transitions off; .tc-me-actions two by two always. | Measured in headless Chromium (tools/visual/dividerdrag.sh): a held 120px step 114 -> 220px one frame later; the name card 84.3-110.6px -> 110.6px at every width. spaceFuzz with a dragTo op. Gesture VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in. DEFECT L29b, below. |
| L30 `b6a473a` | ui/DmList.tsx in the user list; RoomIcon.tsx shared; navShared.ts holds the one tree and the one counts poller, run by App; MembersPullTab glows while a conversation waits. | checks/dmInUserList (13 failures on the old tree). Seen rendered with a fake client: the shut section with two waiting faces at 220px, the glowing tab. VERIFIED 2026-12-22 on live 2026.12.19 (aa94527), Firefox, tcprobe signed in: the DM section in the user list against a live account. PENDING OPERATOR VERIFICATION: a DM arriving while the section is shut (on the Developer's checklist). |
| L29b `f7ef03d` (DEFECT found 2026-12-22) | After a reload the DM dock's leaf is restored open (the layout is in account data) but nothing is drawn in it (the docked conversation is not remembered), so the left divider cannot be dragged inward past the empty leaf; the thread leaf at its 300px minimum stops the right divider. Against TC_PANELS 4 (a saved layout with the window open stays as saved until the person closes it or chooses), the faithful fix remembers and restores the docked conversation. | FIXED in `f7ef03d`: the docked room id rides in the layout's account data (`dock`, room-id shaped or null); ui/dockMemory.ts restoreDock decides once the client is ready: restore a joined DM, wait for a room sliding sync has not loaded yet, otherwise forget it and close the leaf (never over a layout still in flight; dismiss on a one-slot screen). checks/dockMemory.check.ts was RED first (14 FAIL on the prior tree), all ok after over the 40-case table; gate green. Reload against the live server PENDING OPERATOR VERIFICATION (in the preview; promote held). |
