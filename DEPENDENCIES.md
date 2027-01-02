<!-- coherence:hydrated -- canon is fourier-basis/docs/repos/technetium/DEPENDENCIES.md
     Edit canon and run `coherence hydrate`, never this delivered copy.
     An edit here is drift: hydration will refuse to overwrite it and the
     doc axis reports it edited-in-place until someone promotes or discards it. -->
# Technetium -- Dependency Chart & Manifest

Deliberate version choices and the dependency structure of the Technetium client.
Companion to the Fourier `DEPENDENCIES.md`; same "record decisions, not the whole
resolved tree" discipline (`package-lock.json` is authoritative for the full tree).

Last verified: 2026-08-06.

---

## Dependency graph

### External packages

```mermaid
graph TD
    react["react 19.2.6"]
    reactdom["react-dom 19.2.6"]
    sdk["matrix-js-sdk 41.6.0<br/>(protocol engine)"]
    crypto["@matrix-org/matrix-sdk-crypto-wasm 18.x<br/>(E2EE engine -- transitive)"]
    cw["@vector-im/compound-web 9.4.1<br/>(UI primitives)"]
    cdt["@vector-im/compound-design-tokens 10.2.2<br/>(CSS theme vars)"]
    inter["@fontsource/inter 5.x"]
    incon["@fontsource/inconsolata 5.x"]

    sdk -->|bundles| crypto
    cw -->|peer| cdt
    cw -->|peer| inter
    cw -->|peer| incon
    cw -->|peer| react

    classDef installed fill:#1a3a2e,stroke:#3ba776,color:#e8f5ee;
    classDef transitive fill:#2a2a3a,stroke:#7a7ad0,color:#e8e8f5;
    class react,reactdom,sdk,cw,cdt,inter,incon installed;
    class crypto transitive;
```

### Internal module graph (`src/`)

```mermaid
graph TD
    main["main.tsx<br/>(entry: imports tokens+fonts, mounts provider)"]
    app["App.tsx<br/>(thin status-driven shell)"]
    ctx["client/ClientContext.tsx<br/>(ClientProvider + useClient)"]
    build["client/buildClient.ts<br/>(IndexedDBStore + createClient)"]
    sess["client/session.ts<br/>(localStorage session)"]
    refresh["client/tokenRefresher.ts<br/>(OidcTokenRefresher persist)"]
    sdk["matrix-js-sdk"]

    main --> app
    main --> ctx
    app -->|useClient| ctx
    ctx --> build
    ctx --> sess
    ctx --> refresh
    ctx --> sdk
    build --> sdk
    refresh --> sdk
    refresh --> sess

    subgraph fourier_candidate["flag Fourier-passport extraction candidate"]
        sess
        refresh
    end

    classDef mod fill:#1a2a3a,stroke:#4a90d0,color:#e8f0f8;
    classDef flag fill:#3a2e1a,stroke:#d0a040,color:#f8f0e0;
    class main,app,ctx,build,sdk mod;
    class sess,refresh flag;
```

The flagged modules (`session.ts`, `tokenRefresher.ts`) plus the login flow are a
reusable browser-side MAS-auth library -- the client-side counterpart to the planned
**fourier-signature**. Kept inside Technetium for now; deliberately free of
client-specific deps so a later extraction is a move, not a rewrite.

---

## Version table

| Package | Version | Constraint / reason |
|---|---|---|
| `matrix-js-sdk` | `41.6.0` | Protocol engine + OIDC. Stay on stable (latest tag is an RC). Bundles crypto-wasm. |
| `@matrix-org/matrix-sdk-crypto-wasm` | `18.x` | **Transitive** via js-sdk (`^18.2.0`). Never pinned directly. Powers E2EE when activated. Since 2027-01-02 also imported directly by `src/client/keyRescueRun.ts`, which opens an ended sign-in's crypto store in this browser to rescue its room keys (board #4874); it must be the SDK's own copy, and `checks/keyRescue.check.ts` fails if the app and the SDK resolve different ones. |
| `react` / `react-dom` | `19.2.6` | Satisfies Compound's `^18 \|\| ^19` peer range. |
| `@vector-im/compound-web` | `^9.4.1` | Element's design system -- UI primitives. |
| `@vector-im/compound-design-tokens` | `^10.2.2` | Theme CSS vars (`--cpd-*`); light/dark via prefers-color-scheme. |
| `dompurify` | `^3.4.17` | Mandatory HTML sanitizer before rendering any message HTML. Ships its OWN types since v3, so no `@types/dompurify` (that stub is deprecated for v3 and was removed 2026-07-18). Bumped 3.4.11 -> 3.4.13 on 2026-08-06 for GHSA-c2j3-45gr-mqc4 (`CUSTOM_ELEMENT_HANDLING` bypassing `afterSanitizeElements`); we use neither hook, so we were not exposed, but this is the security-critical component and the fix was a patch bump. Bumped 3.4.13 -> 3.4.17 on 2026-10-24 (d239dc0) for GHSA-cg2g-xh64-v4q7 (`SAFE_FOR_TEMPLATES` in shadow roots) and GHSA-mrv2-3pqr-j5jr (`IN_PLACE` hook leaving handlers armed); `src/` uses neither option. **3.4.17 is a floor**: `checks/sanitizer.check.ts` fails if the LOADED copy is older, and reproduces both advisories (all four cases fail on 3.4.13). |
| `marked` | `^18.0.5` | Markdown -> HTML for the composer (`messageFormat.ts`); its output is ALWAYS piped through `dompurify` before render. Chosen for its small, sync, zero-dep core. |
| `highlight.js` | `^11.11.1` | Syntax highlighting for received code blocks (`codeHighlight.ts`). Pre-approved for parity-v1 W2.L1. Imported as `highlight.js/lib/common` -- the core plus ~40 common languages, NOT the full ~190-language build. **Costs +171 kB raw / +57 kB gzip** (index chunk 1382 -> 1553 kB, gzip 404 -> 461). If that is judged too much, the cheaper option is `highlight.js/lib/core` plus explicit `registerLanguage` calls for the handful the community actually posts; that is a one-file change in `codeHighlight.ts`. Its output is re-sanitized before render regardless. BSD-3-Clause. |
| `@fontsource/inter` | `^5.2.8` | A peer of Compound. Since 2026-12-13 (board #1373, "Plex for everything") no longer a Tc face: weight 600 is imported ONLY as one of the name faces a person may choose for their look (`client/look.ts`), and downloads only when such a name is on screen. |
| `@fontsource/inconsolata` | `^5.2.8` | A peer of Compound, installed for it and NOT imported: since 2026-12-13 (board #1373) Plex Mono is the only mono. Removing it from package.json would leave npm installing it anyway as Compound's peer. |
| `@fontsource/space-grotesk` | `^5.2.10` | Was the room list's face (`--tc-ui-font`) until 2026-12-13 (board #1373). Weight 600 is imported ONLY as one of the name faces a person may choose for their look, as with Inter. OFL. |
| `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono` | `5.3.0` (exact) | IBM Plex, Technetium's one face since 2026-12-13 (the Developer, board #1373: "Go with Plex for everything"): Sans for the chrome and message text, Mono the only mono, read through formant's `--mod-face` / `--mod-face-data`, the faces the public site serves. Sans 400/400 italic/500/600/700, Mono 400/500/600 imported. The same files the domain self-hosts, byte for byte (checked 2026-12-13), bundled onto Tc's own origin like the faces above: no other host. Pinned exact (5.3.1 was a week old when added). OFL. |
| `fake-indexeddb` | `6.2.8` (exact) | Zero mode's in-memory IndexedDB (`src/client/zero.ts`; canon TC_ZERO.md). In Zero the page's `indexedDB` global, and the IDB classes beside it, point at an instance of this, seeded from the disk databases, so the SDK sync store and the crypto engine run on memory unedited. Hand-rolling IndexedDB's transaction and versioning semantics is not light; this is pure JS, Apache-2.0, no dependencies. Also lets `checks/zero.check.ts` run the copy and write-back under Node. Pinned exact (6.2.9 was under two weeks old when added, 2026-12-08). |
| `vite` | `8.0.14` | Dev server + build. |
| `typescript` | (scaffold) | -- |

### Dev-only

| Package | Version | Constraint / reason |
|---|---|---|
| `jsdom` + `@types/jsdom` | `^30.0.1` | **DEV ONLY -- never bundled.** Added 2026-08-06 (parity-v1, O-tp11). DOMPurify cannot run without a DOM, so the sanitizer's security tests (`checks/sanitizer.check.ts`) had nowhere to run, and the standing law requires a negative test proving script/style/on*/`javascript:` still die before ANY allowlist widening. Chosen over the lighter `happy-dom` deliberately: these are security tests, and spec-completeness beats speed. DOMPurify's own suite runs against jsdom, and the parser edge cases the tests exist to catch (mXSS, namespace confusion) are exactly where a lighter DOM diverges from a real browser -- a less complete DOM could pass a test that a browser would fail. Added zero new advisories (`npm audit` reported the same 3 pre-existing findings before and after; all since resolved). |

### Deferred (install when the phase needs them)
- `@matrix-org/matrix-wysiwyg` -- rich composer (Phase: composer). Still deferred;
  the current composer uses `marked` + `dompurify` (both now installed, above).
- `matrix-widget-api` -- only if widgets are embedded (later/maybe).

---

## Vendored upstream constant (SCAN BEFORE ANY dompurify UPGRADE)

`src/client/messageBody.ts` vendors DOMPurify's default `FORBID_CONTENTS`
list verbatim and appends `mx-reply`. This is necessary because passing the
option REPLACES the default rather than extending it -- passing `['mx-reply']`
alone silently un-forbids the contents of `script`, `style`, `noscript`,
`title` and the rest, so `<b><script>alert(1)</script></b>` renders as
`<b>alert(1)</b>`.

**On any dompurify upgrade: re-extract the upstream list and diff it against
ours.** `checks/sanitizer.check.ts` exercises the important entries in their
NESTED form (the bare-tag form passes either way, which is what hid the
regression originally), so drift surfaces as a test failure.

---

## Vendored fourier-soundbench engine (ours, zero dependencies)

`src/vendor/soundbench/engine.js` is fourier-soundbench's
`static/sb/engine.js` at soundbench cefd97d, byte-identical: git blob
`fb389534b7079dbcc1df5e9f6cb4a084e9a2f0fc`, vendored in technetium 8779400 for
the sound picker. It is our own code (the patch engine, format v1), with no
dependencies of its own, so it adds no package and no licence.

The same blob is vendored in fourier-formant as `vendor/soundbench/engine.js`
(formant d622fa4), injected into `createSounds`.

It is pinned by blob hash, with a test in each repo:
`checks/soundPicker.check.ts` here (and `engine.d.ts` names the same commit
and blob), `sounds.test.mjs` in formant against `ENGINE_PIN` in `sounds.js`.
A new engine is taken by copying the file from soundbench at the new commit
and moving the pin in both repos together; never edit the vendored copy.

---

## Fragile internal imports (SCAN BEFORE ANY matrix-js-sdk UPGRADE)

- **`matrix-js-sdk/lib/sliding-sync`** -- `src/client/slidingSync.ts` deep-imports
  the INTERNAL `SlidingSync` class. It is NOT public in 41.6.0 (only
  `SlidingSyncEvent` is exported from the package root), so this reaches into
  unsupported surface. Operator-approved deviation (2026-07-18) to use native
  Simplified Sliding Sync (MSC4186), which `matrix.41chan.net` advertises
  (`org.matrix.simplified_msc3575`) with no proxy. Kept behind `VITE_SLIDING_SYNC`
  (default off); all the fragile surface lives in that ONE module.
  - **RULE:** before recommending ANY matrix-js-sdk bump, scan the target version
    for sliding-sync changes -- is `SlidingSync` public yet? did the class
    signature / list-config shape / endpoint move? -- and re-verify
    `slidingSync.ts` against it. **Never bump the SDK blind.**

---

## License note

All current dependencies are permissively licensed (matrix-js-sdk: Apache-2.0;
Compound: Apache-2.0; fontsource: OFL fonts + MIT tooling), imposing no copyleft
floor. Technetium itself is AGPL-3.0 by choice, not obligation. Re-check with a
license pass before any public release if new deps are added.
