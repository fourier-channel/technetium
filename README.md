<!-- coherence:hydrated -- canon is fourier-basis/docs/repos/technetium/README.md
     Edit canon and run `coherence hydrate`, never this delivered copy.
     An edit here is drift: hydration will refuse to overwrite it and the
     doc axis reports it edited-in-place until someone promotes or discards it. -->
# Technetium

A custom [Matrix](https://matrix.org) client for the 41chan community.

Technetium is a from-scratch web client built directly on the Matrix
Client-Server API. Its goal is a more compact, familiar chat experience than
existing Matrix clients tend to offer -- closer to the everyday tools people
are already used to. It speaks standard Matrix, and it is also shaped around
one deployment: authentication is delegated to
[matrix-authentication-service (MAS)](https://github.com/element-hq/matrix-authentication-service),
session management talks to MAS directly, and a family of `net.41chan.*`
state and account-data events drives layout and the features below. On
another homeserver it works as a plain client; those features stay dormant.

## Status

**Beta, deployed, in daily use by its community.** Single-developer software
that changes constantly. There is no stable version and no support; the
in-app banner asks for bug reports. If you need a mature Matrix client today,
use [Element](https://element.io).

## What it does

- The ordinary chat surface: replies, edits, redactions, reactions, read
  receipts, pinned messages, forwarding, mention autocomplete, threads,
  polls, search, spaces, typing indicators, link previews, a lightbox for
  media, room creation and a user directory.
- **End-to-end encryption for direct messages**, on by default and switched
  off per browser behind a passphrase; one tab per device, enforced by a
  browser lock with a "Use it here" handover. Encrypted DMs, encrypted
  attachments with sender-side thumbnails, device verification by emoji, key
  backup, recovery keys (set up, restore, rotate), and a panel under Manage
  session that says plainly what state your keys are in.
- **Manage session**, under your name: the life of every token this sign-in
  holds, counting down live, and every session on the account, with the
  unverified ones, or all others, signed out in one action. Logout also signs
  out of the booru and revokes the tokens at the sign-in server.
- **Sliding sync** (MSC4186) behind a build flag, through a deliberate
  deep-import of the SDK's internals. Re-verify before any SDK bump.
- **A DM dock**: a pinned panel of direct messages across the top of the
  main column, with lock, pin and proportional resizing of every pane.
- **Domain canvas**: a spatial room view with movable objects, per-domain
  backgrounds and moderation controls.
- **Chat interactions** between users, rendered in the timeline, and
  **media tags** on images from the community's tagger.
- **Onboarding**: the mascot says a short intro on the landing, then speaks
  on the sign-in and sign-up pages themselves, beside what each line explains.
- **Egress consent**: before the client hands your information to any
  surface it does not control, it tells you plainly and you can decline;
  every ambiguous state resolves to blocked.
- **A desktop shell** in `electron/`, which hosts the deployed origin rather
  than bundled assets and has its own first-run consent screen.

## Getting started

```
npm install
npm run dev            # Vite dev server
npm run build          # tsc -b && vite build
npm run preview        # serve the built dist locally
npm run lint           # eslint
npm run check          # the whole check suite (see below)
npm run check:derived  # the derived-facts check alone
npm run gate           # lint + check + build: the pre-merge gate
```

To log in to 41chan from a local copy, serve it at exactly
`http://127.0.0.1:5173/` (or `http://localhost:5173/`) -- the addresses the
development client is registered for -- and sign in with a 41chan account:

```
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Any other address is refused by the sign-in service ("redirect_uri is not
allowed for this client"). The image board panel may not sign in from a local
copy, since it relies on a cookie set by another site.

Configuration is by `VITE_*` variables at build time. Without them the
client falls back to in-repo development defaults, which is the wrong
homeserver for anyone but the developer, so set them for any real build:

| Variable | Meaning |
|---|---|
| `VITE_HOMESERVER` | Homeserver base URL |
| `VITE_MAS_CLIENT_ID` | The OIDC client id registered with MAS |
| `VITE_SLIDING_SYNC` | `1` to use sliding sync instead of classic sync |
| `VITE_DOMAIN` | `1` to offer domain mode to every user of the build. Compared as the string `1`; any other value is off, so `0` and `false` are both off. A dev server has it without setting anything. On a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_REPLACE_PICTURE` | `1` to offer "Replace picture" on your own pictures to every user of the build: an edit that gives the message a new file, which Neru-chan carries to its booru post. Held until the booru takes creator replacements. Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_TC_DOOR` | `1` to show every signed-out visitor of the build the closed door: the sign-in and the encryption box in panels on a closed door, with no full-page redirect to the sign-in service. Held while it is built. Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_WAVEBOARD` | `1` to offer Waveboard to every user of the build: the composer's emoji button opens the Waveboard panel (emoji, and clips made through the Waveboard extension). Held while it is built. Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_WAVEBOARD_ORIGIN` | Where Waveboard's clip engine routes live (the relay socket and the cut). Defaults to the gated media host; set it only to point a build at another engine. |
| `VITE_SIGNED_DEVICES` | `1` to turn on "Signed devices only" for every user of the build: room keys go only to devices their owner has cross-signed, and when someone's identity changes, the composer in that conversation is replaced by a warning until it is accepted. Held until setting up encryption is required at sign-in (Q4). Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_QQ` | `1` to offer QuickQueue, the panel above the chat box that shows a folder of pictures on this device, to every user of the build. Held while it is built in steps. Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_ZERO` | `1` to offer Zero mode to every user of the build: the 0 beside Hard refresh, with which Technetium writes nothing to the device while it is on. Held until the browsers' own access-time bookkeeping is ruled on. Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser, and the `#tc-zero` boot fragment is ignored. |
| `VITE_REPORT` | `1` to offer Report on other people's messages to every user of the build: it files the message with the server's content-report route. Held until the hub carries reports to the moderators' room. Compared as the string `1`; a dev server has it without setting anything; on a build with it off, the per-browser switch under Settings -> Unfinished features turns it on for one browser. |
| `VITE_BOORU_URL`, `VITE_BOORU_LOGIN_URL`, `VITE_BOORU_EXCHANGE_URL` | The community image board panel and its sign-in bridge |

Deployment is `./deploy.sh`, which builds `dist/`, ships it into a
timestamped release directory and flips a `current` symlink. It is the only
sanctioned deploy path.

## Tests

The suite is dependency-free: each `checks/*.check.ts` is a plain script
run under `node --import ./checks/_hooks.mjs`, and `npm run check` runs them
all. Several are source guards that read files and refuse specific patterns;
that is deliberate, and their headers say what they protect.

## Layout

| Path | What |
|---|---|
| `src/client/` | Protocol and state: the Matrix client, crypto, sliding sync, sessions, recovery, and the pure decision modules the checks exercise |
| `src/ui/` | React components |
| `src/onboarding/` | The guided flow before sign-in |
| `checks/` | The check suite |
| `electron/` | The desktop shell |
| `docs/plan/` | Campaign ledgers: parity, interactions, E2EE, egress consent. The design record lives here. |

## Built with

- [matrix-js-sdk](https://github.com/matrix-org/matrix-js-sdk) with its Rust crypto engine
- Vite + React + TypeScript
- Element's Compound design system and tokens
- DOMPurify for every rendered message body; marked and highlight.js for formatting

## License

Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0). See
[LICENSE](LICENSE).

If you run a modified version of this software as a network service, the AGPL
requires you to make your modified source available to its users.
