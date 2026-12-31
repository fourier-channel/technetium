// formant: the dock. Canon, hydrated -- do not edit a delivered copy.
//
// ONE CONTAINER, IN ONE PLACE, ON EVERY SURFACE (board #1382). It attaches
// to the same place on every page and sizes to its content; each surface
// names itself, and a central registry decides its buttons and what they run.
//
// So this file is two things, kept in ONE file so every surface receives them
// together and no consumer's renaming can break an import between them:
//
//   THE REGISTRY (top half, pure, proven by dock.test.mjs). BUTTONS says what
//   each button is; SURFACES says, per surface id, which buttons that surface
//   gets and what each one runs there. Changing what a button does on one
//   surface is an edit to that surface's entry HERE, hydrated everywhere. The
//   generic runs (purge, hard refresh) are written here once, lifted from
//   fourier-domain's site-reset.js, which sampling and the booru confirmed
//   do the same thing (posts #1419, #1421, #1430).
//
//   THE ELEMENT (bottom half): <fourier-dock surface="ID">. It asks the
//   registry with its id -- an in-process lookup on the copy served beside
//   it, same-origin, no network, no route -- draws N equal buttons in one
//   row, and runs what the registry says.
//
// WHAT ONLY A SURFACE CAN DO, the surface lends by name: dock.provide({
// "booru.session.signOut": fn, ... }). The registry decides whether and when
// to call it; the surface only lends hands. A run that needs a primitive the
// surface did not provide is refused on its button, naming what is missing.
//
// FAIL LOUDLY. An unknown or missing surface id is one error pill on the dock
// and a console.error -- never an empty dock. A KNOWN surface listed with no
// buttons draws nothing at zero size; that is the empty-safe first step.
//
// THE PAGE WORKS WITHOUT IT. If this module never loads, <fourier-dock> is an
// inert unknown tag; consumers hide it with fourier-dock:not(:defined).
//
// PLACEMENT IS THE PERSON'S (board #1436). The person places the dock: a
// right click (or the menu key, or Shift+F10) on the dock opens its own menu
// of the four corners; bottom-left until they choose. The dock publishes its
// size as --fourier-dock-w / --fourier-dock-h and its corner as
// data-fourier-dock-corner, all on the root element, so a surface reserves
// that corner; it never pushes anything. On a narrow screen it folds to one
// handle, which sits in the chosen corner too.
//
// A SURFACE MAY GIVE IT A HOME (board #1647). A surface that lends
// "dock.anchor" (returning an element, or null) makes that element the
// default position instead of bottom-left: the dock sits over it, as wide as
// it, and follows it; the root carries data-fourier-dock-corner="anchor" so
// the surface gives that slot the dock's height. The menu then also offers
// "default position", which forgets the corner chosen. While the anchor is
// absent, hidden or off screen (a phone showing another panel), the dock
// sits bottom-left. Tc's home is under Manage session and Options.
//
// ANIMATIONS AND SOUND ARE THE PERSON'S, ON EVERY DOCK (board #1647). Two
// buttons every surface has: animations on/off, and sound on/muted with its
// volume as a slider that opens from the button, over the page (nothing
// reflows). Turning sound on opens it; hovering the button while sound is on
// opens it; arrow keys on the button move it by 5. Both are kept like the
// corner -- "dock.animations.load/save" and "dock.sound.load/save" where the
// surface keeps them for the person, else localStorage -- and only then is
// the window told, with the event DOCK_PREFS_EVENT, so a follower that
// re-reads finds the new value. A surface that plays no sound or moves
// nothing still shows both and still keeps the choice. The sound contract
// (key, event, shape, default) is formant sounds.js's; the copies here are
// held equal to it by dock.test.mjs. The root carries
// data-fourier-animations="on|off" for any stylesheet to key on.
//
// LABELS ARE THE PERSON'S TOO (board #1647). The same menu has a "labels"
// checkbox; off, each button is its icon alone, its name kept as its
// accessible name and its tooltip. On by default, remembered like the corner
// ("dock.labels.load" / "dock.labels.save", else localStorage
// "fourier-dock-labels").
//
// WHERE THE CHOICE IS REMEMBERED, written down so it does not just happen:
//   - Where the surface has a signed-in person and somewhere of theirs to
//     keep it (Tc: account data), it provides "dock.corner.load" (returns a
//     corner or null) and "dock.corner.save" (takes one); the choice follows
//     the person to every device, and a purge does not touch it, because it
//     is not stored in this browser.
//   - Otherwise it is kept in this origin's localStorage under
//     "fourier-dock-corner". A purge clears it like everything else the site
//     stored, and the dock returns to bottom-left: a purge means nothing of
//     this site is left in the browser, a dock position included.
//
// Its look reads formant tokens by name -- custom properties cross the shadow
// boundary, so nothing is copied: Plex, the rectangular pill, lowercase
// labels, and no infinite animation (Zero's glow is painted once and held).
//
// FRAMEWORK-FREE ON PURPOSE. Plain DOM, no build, no dependency, like
// calendar.js: Tc imports it, the booru's pack imports it, sampling and the
// domain load it as a script module.

// ---------------------------------------------------------------------------
// THE REGISTRY
// ---------------------------------------------------------------------------

/** The question asked before every purge (memory
 *  purge-refresh-on-every-surface): the same sentence on every surface. */
export const QUESTION = "Are you sure you want to do this? While we're confident that our services are configured to work " +
  "properly regardless of the age of your access token, that token itself is unique, and you are performing " +
  "an irreversible action.";

export const PIP2 = { href: "https://41chan.net/pip2.html", title: "Potentially Personally Identifying Information Policies and Pledges" };

/** The words a generic purge says it does, on the site the visitor is on. */
export function genericWhat(site) {
  return "Purge deletes what " + site + " has stored in this browser: its local and session storage, the files it " +
    "saved for offline use, its databases and every cookie a page here can see. A sign-in is kept in a cookie no page " +
    "can see, so it signs you out of nothing. It cannot remove Cloudflare's cookie, cf_clearance: Cloudflare sets it so " +
    "that no page can read or delete it, and only your browser's own settings can. Images your browser kept in its own " +
    "cache are also out of a page's reach: clear this site's data in your browser's settings to remove them. " +
    "What 41chan keeps, and why: ";
}

// The booru's purge is not the generic one: it signs out of the booru and the
// media gate, and its server answers with Clear-Site-Data "cache", "storage",
// which asks the browser to empty this origin's cache (security-1225 item 10).
// "Asks" because the browser decides, and an image served from another origin
// is not covered; the settings route is named for what is left.
const BOORU_WHAT = "Purge signs you out of the booru and the media gate, and deletes what the booru stored in this " +
  "browser: its local and session storage, the files it saved for offline use, its databases and every cookie a page " +
  "here can see. It also asks your browser to empty its cache of this site; if an image is still there afterwards, " +
  "clearing this site's data in your browser's settings removes it. It cannot remove Cloudflare's cookie, " +
  "cf_clearance: Cloudflare sets it so that no page can read or delete it, and only your browser's own settings can. " +
  "What 41chan keeps, and why: ";

const ICONS = {
  purge: "M3.5 6.5h17M9 6.5v-2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5.5 6.5l1.2 13a1.6 1.6 0 0 0 1.6 1.5h7.4a1.6 1.6 0 0 " +
    "0 1.6-1.5l1.2-13M10 10.5v6.5M14 10.5v6.5",
  refresh: "M8.31 8.78L10.64 4.75Q12 2.4 13.36 4.75L16.07 9.46M16.93 6.27L16.07 9.46L12.89 8.6M18.02 12.81L20.34 " +
    "16.85Q21.7 19.2 18.98 19.2L13.55 19.19M15.88 21.53L13.55 19.19L15.89 16.87M9.67 19.21L5.02 19.2Q2.3 19.2 3.66 " +
    "16.85L6.38 12.15M3.19 13L6.38 12.15L7.22 15.33",
  blocklist: "M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M6 6l12 12",
  animations: "M2 12c2.5-6 5-6 7.5 0s5 6 7.5 0 3.5-4.5 5-3",
  sound: "M3 9.5h3.5L11 6v12l-4.5-3.5H3zM15 9.5a3.5 3.5 0 0 1 0 5M17.5 7a7 7 0 0 1 0 10",
  muted: "M3 9.5h3.5L11 6v12l-4.5-3.5H3zM15 9.5l5 5M20 9.5l-5 5",
  zero: "M12 4c3 0 5.5 2.5 5.5 5.5v5c0 3-2.5 5.5-5.5 5.5s-5.5-2.5-5.5-5.5v-5C6.5 6.5 9 4 12 4M15 7.5L9 16.5",
};

/** What each button is, the same everywhere. Labels are lowercase ASCII. */
export const BUTTONS = Object.freeze({
  blocklist: Object.freeze({ label: "blocklist", title: "Your blocklist: the tags whose posts you never see", icon: ICONS.blocklist }),
  purge: Object.freeze({ label: "purge", title: "Purge: delete what this site has stored in this browser", icon: ICONS.purge, confirm: true }),
  refresh: Object.freeze({ label: "refresh", title: "Hard refresh: fetch every file of this page from the server again, skipping your browser's cache", icon: ICONS.refresh }),
  animations: Object.freeze({ label: "animations", title: "Animations: whether this site's moving parts move", icon: ICONS.animations }),
  sound: Object.freeze({ label: "sound", title: "Sound: on or muted; the volume opens from here (arrow keys move it)", icon: ICONS.sound }),
  zero: Object.freeze({ label: "zero", title: "Zero: nothing of yours is fetched or kept until you turn it off", icon: ICONS.zero }),
});

/** The most buttons one dock holds (the equal-width row, board #1374). */
export const MAX_BUTTONS = 6;

/** The corners, in the order the menu offers them; the first is the default. */
export const CORNERS = Object.freeze(["bottom-left", "bottom-right", "top-left", "top-right"]);
export const CORNER_KEY = "fourier-dock-corner";
export function asCorner(v) { return CORNERS.includes(v) ? v : null; }

/** Where the dock goes: the corner the person chose, else the surface's
 *  home when it has one ("anchor"), else the first corner. */
export function position(saved, hasAnchor) {
  return asCorner(saved) || (hasAnchor ? "anchor" : CORNERS[0]);
}

/** The box the dock takes over an anchor, from the anchor's rect and the
 *  viewport: its left, top and width, or null when the anchor cannot hold it
 *  (no size, or wholly off screen), and the dock sits in the first corner. */
export function anchorBox(rect, vw, vh) {
  if (!rect || !(rect.width > 0)) return null;
  if (rect.right <= 0 || rect.left >= vw || rect.bottom <= 0 || rect.top >= vh) return null;
  return { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width) };
}

/** Where a popup opened above the dock (rect: its box) should go instead:
 *  "down" when its top is off the screen, "up" when its bottom is, else null
 *  (it fits where it is). At home under a header, above can be off screen. */
export function popupSide(rect, vh) {
  if (!rect || !(rect.height > 0)) return null;
  if (rect.top < 0) return "down";
  if (rect.bottom > vh) return "up";
  return null;
}

// The sound preference: formant sounds.js's contract, mirrored (the test
// holds the two equal).
export const SOUND_PREF_KEY = "fourier-dock-sound";
export const DOCK_PREFS_EVENT = "fourier-dock-prefs";
export const DEFAULT_SOUND_PREF = Object.freeze({ on: false, volume: 5 });
/** A sound preference from an object or its JSON text, or null. */
export function asSoundPref(v) {
  let o = v;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { return null; } }
  if (!o || typeof o !== "object" || Array.isArray(o) || typeof o.on !== "boolean") return null;
  const n = typeof o.volume === "number" ? o.volume : NaN;
  if (!Number.isFinite(n)) return null;
  return { on: o.on, volume: Math.min(100, Math.max(0, Math.round(n))) };
}
export const ANIMATIONS_KEY = "fourier-dock-animations";
/** The volume after an arrow key: 5 a step, held to 0..100. */
export function stepVolume(v, key) {
  const d = key === "ArrowUp" || key === "ArrowRight" ? 5 : key === "ArrowDown" || key === "ArrowLeft" ? -5 : 0;
  return Math.min(100, Math.max(0, v + d));
}

export const LABELS_KEY = "fourier-dock-labels";
/** Labels on or off as remembered: true, false, or null (no choice, so on). */
export function asLabels(v) {
  if (v === true || v === "on") return true;
  if (v === false || v === "off") return false;
  return null;
}

// A run is { needs: [primitive names], optional?: true, run: async (ctx) =>
// result }. ctx = { env, call(name, ...args), site }. A result is
// { failed: [what could not be done], reload?: true }. `badge` names a
// primitive answering a number shown on the button (0 shows nothing).
// A surface's `guard`, when it provides one, is asked before any press is
// handled; returning true means the surface took the press itself. `state` names a
// primitive answering whether the button is on (Zero). `optional` means the
// button is shown only where its primitives are provided (a held feature is
// simply not provided), instead of being refused.
const generic = {
  purge: { needs: [], run: async (ctx) => ({ failed: await purgeStorage(ctx.env), reload: true }) },
  refresh: { needs: [], run: async (ctx) => { await hardRefresh(ctx.env); return { failed: [], reload: true } } },
};
// A person's preference: the element toggles and keeps it (ctx.pref).
const pref = { needs: [], run: async (ctx) => { ctx.pref(); return { failed: [] }; } };
const prefs = { animations: pref, sound: pref };
// A lent run is handed the pressed button's box, so a panel can open at it.
const lent = (name) => ({ needs: [name], run: async (ctx) => (await ctx.call(name, ctx.anchor)) || { failed: [] } });

// The booru's purge: its own three server steps, each on its own and each
// failure named (#1421), then the generic clear.
const booruPurge = {
  needs: ["booru.session.signOut", "booru.gate.logout", "booru.server.purge"],
  run: async (ctx) => {
    const failed = [];
    for (const step of ["booru.session.signOut", "booru.gate.logout", "booru.server.purge"]) {
      try { await ctx.call(step); } catch (e) { failed.push(step + " (" + ((e && e.message) || "no reason given") + ")"); }
    }
    return { failed: failed.concat(await purgeStorage(ctx.env)), reload: true };
  },
};

const sample = { buttons: ["purge", "refresh", "animations", "sound"], run: { purge: generic.purge, refresh: generic.refresh, ...prefs } };
const booru = {
  buttons: ["blocklist", "purge", "refresh", "animations", "sound"],
  // Framed inside Technetium, the booru's dock does not draw: one screen,
  // one dock (#1421 3b). How Tc's dock acts for the frame is step (c).
  hideWhenFramed: true,
  words: { what: BOORU_WHAT },
  run: { blocklist: lent("booru.blocklist.open"), purge: booruPurge, refresh: generic.refresh, ...prefs },
};

/** Every surface, by the id it names itself with. Exact match only: there is
 *  no prefix fallback, so "booru/x" never quietly becomes "booru". */
export const SURFACES = Object.freeze({
  // Technetium: its purge keeps the encryption keys and signs out, which only
  // Tc can do; Zero is a held feature, shown only where Tc provides it.
  "tc": {
    buttons: ["blocklist", "purge", "refresh", "zero", "animations", "sound"],
    // While Zero is on nothing may touch storage or the network: every press
    // goes to Tc's guard first, which asks to leave Zero and swallows it.
    guard: "tc.guard",
    words: {
      // A page cannot empty the browser's own cache, so this says what stays
      // and how to remove it (security-1225 item 10).
      what: "Purge signs you out of Technetium and the booru, if you are signed in, and deletes what Technetium " +
        "stored in this browser except your encryption keys, so your encrypted messages still open when you sign " +
        "back in. Images your browser kept in its own cache stay until you clear this site's data in your browser's " +
        "settings. To delete the keys as well, use the reset at the bottom of Manage session. What 41chan keeps, and why: ",
    },
    run: {
      // Optional: signed out (the landing) there is no blocklist to open.
      blocklist: { ...lent("tc.blocklist.open"), badge: "tc.blocklist.count", optional: true },
      purge: lent("tc.purge"),
      refresh: generic.refresh,
      zero: { ...lent("tc.zero.toggle"), optional: true, state: "tc.zero.on" },
      ...prefs,
    },
  },
  "booru/modulation": booru,
  "booru/classic": booru,
  "sample/catalogue": sample,
  "sample/curate": sample,
  "sample/jail": sample,
  "sample/ledger": sample,
  "sample/discord": sample,
  "sample/published": sample,
  "domain/41chan.net": sample,
  "domain/fourier.channel": sample,
});

/** What a surface gets: its spec, or an Error that says what to do. */
export function forSurface(id) {
  if (typeof id !== "string" || !id) return new Error("this dock names no surface: give it surface=\"<id>\" (known: " + Object.keys(SURFACES).join(", ") + ")");
  if (!Object.prototype.hasOwnProperty.call(SURFACES, id)) {
    return new Error("unknown surface \"" + id + "\": add it to SURFACES in formant dock.js (known: " + Object.keys(SURFACES).join(", ") + ")");
  }
  return SURFACES[id];
}

/** The buttons a surface draws given what it provided: each is shown,
 *  skipped (optional and not provided) or refused (naming what is missing). */
export function plan(spec, provided) {
  const out = [];
  for (const name of spec.buttons) {
    const r = spec.run[name];
    const missing = r.needs.filter((n) => !provided.has(n));
    if (missing.length && r.optional) continue;
    out.push({ name, missing });
  }
  return out;
}

// The files a hard refresh fetches again: the page and every resource it
// loaded from this origin, but for Cloudflare's own under /cdn-cgi/ (its
// beacon answers a GET with 405). A host that merely begins with this
// origin's letters is not this origin.
export function refreshUrls(pageUrl, entries, origin) {
  const urls = [pageUrl];
  for (const e of entries) {
    const n = e && e.name;
    if (typeof n === "string" && n.startsWith(origin + "/") && !n.startsWith(origin + "/cdn-cgi/")) urls.push(n);
  }
  return urls;
}

/** The paths a script-visible cookie may sit at: / and each directory of the page's path. */
export function cookiePaths(pathname) {
  const paths = ["/"];
  const parts = pathname.split("/");
  for (let p = 2; p <= parts.length; p++) {
    const dir = parts.slice(0, p).join("/");
    if (dir && !paths.includes(dir)) paths.push(dir);
  }
  return paths;
}

async function hardRefresh(env) {
  const entries = env.performance && env.performance.getEntriesByType ? env.performance.getEntriesByType("resource") : [];
  const urls = refreshUrls(env.location.href, entries, env.location.origin);
  await Promise.all(urls.map((u) => env.fetch(u, { cache: "reload", credentials: "same-origin" }).catch(() => null)));
}

/** Everything script can reach for this origin. Resolves to the list of what
 *  could NOT be cleared, so the dock says so instead of claiming it. It never
 *  sends Clear-Site-Data "cookies": that reaches the registrable domain and
 *  would sign the visitor out of every 41chan app. */
export async function purgeStorage(env) {
  const failed = [];
  try { env.localStorage.clear(); } catch { failed.push("local storage"); }
  try { env.sessionStorage.clear(); } catch { failed.push("session storage"); }
  const doc = env.document;
  const names = [];
  for (const c of doc.cookie ? doc.cookie.split(";") : []) {
    const name = c.split("=")[0].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  // A __Host- or __Secure- cookie can only be expired by a Secure write.
  const secure = env.location.protocol === "https:" ? "; Secure" : "";
  for (const n of names) for (const p of cookiePaths(env.location.pathname)) doc.cookie = n + "=; Max-Age=0; path=" + p + secure;
  for (const c of doc.cookie ? doc.cookie.split(";") : []) {
    const still = c.split("=")[0].trim();
    if (still) failed.push("the cookie " + still);
  }
  if (env.caches && env.caches.keys) {
    try { await Promise.all((await env.caches.keys()).map((k) => env.caches.delete(k))); } catch { failed.push("cached files"); }
  }
  let idb = null;
  try { idb = env.indexedDB || null; } catch { failed.push("databases"); }
  if (idb) {
    if (!idb.databases) failed.push("databases (this browser cannot list them to a page)");
    else {
      try {
        const dbs = await idb.databases();
        await Promise.all(dbs.filter((d) => d.name).map((d) => new Promise((done) => {
          const req = idb.deleteDatabase(d.name);
          req.onsuccess = () => done();
          req.onerror = () => { failed.push("the database " + d.name); done(); };
          req.onblocked = () => { failed.push("the database " + d.name + ", open in another tab (close it and purge again)"); done(); };
        })));
      } catch { failed.push("databases"); }
    }
  }
  return failed;
}

// ---------------------------------------------------------------------------
// THE ELEMENT
// ---------------------------------------------------------------------------

const STYLE = `
:host { position: fixed; z-index: 2147483000; display: block; font: 500 12px var(--mod-face, system-ui, sans-serif);
  color: var(--mod-ink-dim); inset: auto auto calc(8px + env(safe-area-inset-bottom, 0px)) calc(8px + env(safe-area-inset-left, 0px)); }
:host([corner="bottom-right"]) { inset: auto calc(8px + env(safe-area-inset-right, 0px)) calc(8px + env(safe-area-inset-bottom, 0px)) auto; }
:host([corner="top-left"]) { inset: calc(8px + env(safe-area-inset-top, 0px)) auto auto calc(8px + env(safe-area-inset-left, 0px)); }
:host([corner="top-right"]) { inset: calc(8px + env(safe-area-inset-top, 0px)) calc(8px + env(safe-area-inset-right, 0px)) auto auto; }
:host([hidden]), :host([data-empty]) { display: none; }
:host([corner="anchor"]) { inset: auto; left: var(--fourier-dock-x, 0px); top: var(--fourier-dock-y, 0px); width: var(--fourier-dock-width, auto); }
:host([corner="anchor"]) .row { min-width: 0; }
/* At home the dock has the anchor's width, not its own: each button is a
   container, and one too narrow for its label shows the icon alone, the name
   kept as with labels off. Wide enough again, the labels come back. */
:host([corner="anchor"]) .row > button { padding-inline: 4px; container-type: inline-size; }
@container (max-width: 103px) {
  .label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .badge { min-width: 0; }
}
.label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:host([labels="off"]) .label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.corners hr { border: none; border-top: 1px solid var(--mod-line); margin: 2px 0; width: 100%; }
.row { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; border: 1px solid var(--mod-line);
  border-radius: var(--mod-tag-tile-radius); background: var(--mod-surface); overflow: hidden; }
button { font: inherit; color: inherit; background: none; border: none; padding: 5px 10px; cursor: pointer; min-width: 0;
  display: flex; align-items: center; justify-content: center; gap: 5px; text-transform: lowercase; }
.row > button + button { border-left: 1px solid var(--mod-line); }
button:hover, button:focus-visible { color: var(--mod-accent); background: var(--mod-surface-3); outline: none; }
button[aria-busy="true"] { cursor: progress; opacity: 0.6; }
button[data-refused] { cursor: not-allowed; opacity: 0.45; }
button[data-on] { color: var(--mod-accent); box-shadow: inset 0 0 0 1px var(--mod-accent), 0 0 12px 2px color-mix(in srgb, var(--mod-accent) 45%, transparent); }
svg { width: 15px; height: 15px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.error { border: 1px solid var(--mod-active-fg); color: var(--mod-active-fg); border-radius: var(--mod-tag-tile-radius);
  background: var(--mod-surface); padding: 5px 10px; text-transform: lowercase; }
.panel { position: absolute; bottom: calc(100% + 6px); left: 0; width: min(340px, calc(100vw - 16px)); box-sizing: border-box;
  border: 1px solid var(--mod-line-strong); border-radius: var(--mod-tag-tile-radius); background: var(--mod-surface-2);
  color: var(--mod-ink); padding: 10px; font-weight: 400; line-height: 1.45; }
:host([corner^="top"]) .panel { bottom: auto; top: calc(100% + 6px); }
:host([corner$="right"]) .panel { left: auto; right: 0; }
.panel p { margin: 0 0 8px; }
.panel a { color: var(--mod-accent); }
.panel .go { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; }
.panel .go button { border: 1px solid var(--mod-line-strong); border-radius: var(--mod-tag-tile-radius); }
.corners { position: absolute; bottom: calc(100% + 6px); left: 0; display: grid; min-width: 9em;
  border: 1px solid var(--mod-line-strong); border-radius: var(--mod-tag-tile-radius); background: var(--mod-surface-2); color: var(--mod-ink); }
:host([corner^="top"]) .corners { bottom: auto; top: calc(100% + 6px); }
:host([corner$="right"]) .corners { left: auto; right: 0; }
.corners button { justify-content: flex-start; }
.corners button[aria-checked="true"] { color: var(--mod-accent); }
.corners button[role="menuitemcheckbox"]::before { content: "[ ] "; font-family: var(--mod-face-data, monospace); }
.corners button[role="menuitemcheckbox"][aria-checked="true"]::before { content: "[x] "; }
.volume { position: absolute; bottom: calc(100% + 6px); left: 0; display: flex; align-items: center; gap: 8px;
  padding: 8px 10px; border: 1px solid var(--mod-line-strong); border-radius: var(--mod-tag-tile-radius);
  background: var(--mod-surface-2); color: var(--mod-ink); }
:host([corner^="top"]) .volume { bottom: auto; top: calc(100% + 6px); }
:host([corner$="right"]) .volume { left: auto; right: 0; }
.volume input { width: 9em; accent-color: var(--mod-accent); }
.volume output { font: 500 11px var(--mod-face-data, monospace); min-width: 3.2em; text-align: end; }
.badge { font: 500 10px var(--mod-face-data, monospace); color: var(--mod-active-fg); min-width: 2.2em; text-align: start; }
.handle { display: none; }
@media (max-width: 600px) {
  .handle { display: flex; border: 1px solid var(--mod-line); border-radius: var(--mod-tag-tile-radius); background: var(--mod-surface); }
  :host(:not([data-open])) .row { display: none; }
  :host([data-open]) .row { position: absolute; bottom: calc(100% + 6px); left: 0; }
  :host([corner$="right"][data-open]) .row { left: auto; right: 0; }
  :host([corner^="top"][data-open]) .row { bottom: auto; top: calc(100% + 6px); }
}
`;

const NS = "http://www.w3.org/2000/svg";
function glyph(d) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  svg.appendChild(path);
  return svg;
}
function el(tag, attrs, text) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}

/** Defined only in a browser: the registry half above loads anywhere. */
export function defineDock(registry = customElements) {
  if (registry.get("fourier-dock")) return;
  registry.define("fourier-dock", class FourierDock extends HTMLElement {
    static get observedAttributes() { return ["surface"]; }
    constructor() {
      super();
      this.primitives = new Map();
      this.root = this.attachShadow({ mode: "open" });
    }
    /** Lend the registry what only this surface can do: { name: fn }. */
    provide(map) {
      for (const k of Object.keys(map)) this.primitives.set(k, map[k]);
      if (map["dock.corner.load"] || map["dock.anchor"]) this.placeFromMemory();
      if (map["dock.labels.load"]) this.labelsFromMemory();
      if (map["dock.sound.load"] || map["dock.animations.load"]) this.prefsFromMemory();
      this.render();
    }
    // The person's corner: theirs if the surface keeps it, else this origin's,
    // else the default. Never set by the surface's markup.
    placeFromMemory() {
      let c = null;
      const load = this.primitives.get("dock.corner.load");
      try { c = asCorner(load ? load() : localStorage.getItem(CORNER_KEY)); } catch (e) { console.warn("[fourier-dock] corner not readable", e); }
      this.chosen = c;
      this.place(position(c, this.primitives.has("dock.anchor")));
    }
    // "anchor" is a wish: it holds only while the anchor can hold the dock.
    place(where) {
      this.wish = where;
      this.follow();
    }
    follow() {
      let at = this.wish || CORNERS[0];
      let box = null;
      if (at === "anchor") {
        let a = null;
        try { a = this.primitives.get("dock.anchor")(); } catch (e) { console.warn("[fourier-dock] anchor not readable", e); }
        const visible = a && a.isConnected && (!a.checkVisibility || a.checkVisibility());
        box = visible ? anchorBox(a.getBoundingClientRect(), window.innerWidth, window.innerHeight) : null;
        if (!box) at = CORNERS[0];
        this.watchAnchor(visible ? a : null);
      } else this.watchAnchor(null);
      if (box) {
        this.style.setProperty("--fourier-dock-x", box.left + "px");
        this.style.setProperty("--fourier-dock-y", box.top + "px");
        this.style.setProperty("--fourier-dock-width", box.width + "px");
      }
      if (this.getAttribute("corner") !== at) this.setAttribute("corner", at);
      if (document.documentElement.getAttribute("data-fourier-dock-corner") !== at) document.documentElement.setAttribute("data-fourier-dock-corner", at);
    }
    // While anchored, the dock follows its anchor: any size change of the
    // anchor or of what holds it, a scroll, the window, and the frames of a
    // transition or animation anywhere (a panel sliding in moves it without
    // resizing it), for at most a second after each starts.
    watchAnchor(a) {
      if (this.anchorEl === a) return;
      if (this.anchorRo) this.anchorRo.disconnect();
      this.anchorEl = a;
      if (!this.followNow) {
        this.followNow = () => { if (!this.followFrame) this.followFrame = requestAnimationFrame(() => { this.followFrame = 0; this.follow(); }); };
        this.followMoving = () => {
          const until = performance.now() + 1000;
          const step = () => { this.follow(); if (performance.now() < until && this.anchorEl) requestAnimationFrame(step); };
          requestAnimationFrame(step);
        };
      }
      const listen = a ? "addEventListener" : "removeEventListener";
      window[listen]("resize", this.followNow);
      window[listen]("scroll", this.followNow, true);
      document[listen]("transitionrun", this.followMoving, true);
      document[listen]("animationstart", this.followMoving, true);
      if (!a) return;
      this.anchorRo = new ResizeObserver(this.followNow);
      for (let n = a; n && n !== document.documentElement; n = n.parentElement) this.anchorRo.observe(n);
    }
    choose(corner) {
      this.chosen = corner;
      this.place(position(corner, this.primitives.has("dock.anchor")));
      const save = this.primitives.get("dock.corner.save");
      try {
        if (save) save(corner);
        else if (corner) localStorage.setItem(CORNER_KEY, corner);
        else localStorage.removeItem(CORNER_KEY);
      } catch (e) {
        // Said, not hidden: the dock moved, but will not be there next time.
        console.error("[fourier-dock] could not remember the corner", e);
      }
      this.publishSize();
    }
    labelsFromMemory() {
      let on = null;
      const load = this.primitives.get("dock.labels.load");
      try { on = asLabels(load ? load() : localStorage.getItem(LABELS_KEY)); } catch (e) { console.warn("[fourier-dock] labels not readable", e); }
      this.setAttribute("labels", on === false ? "off" : "on");
    }
    // Sound and animations as kept: the surface's, else this origin's, else
    // the defaults. A value that is not one is said, then the default stands.
    prefsFromMemory() {
      const read = (name, key) => {
        const load = this.primitives.get(name);
        try { return load ? load() : localStorage.getItem(key); } catch (e) { console.warn("[fourier-dock] " + name + " not readable", e); return null; }
      };
      const s = read("dock.sound.load", SOUND_PREF_KEY);
      this.sound = asSoundPref(s) || { ...DEFAULT_SOUND_PREF };
      if (s != null && !asSoundPref(s)) console.warn("[fourier-dock] the kept sound preference is not one; the default stands");
      this.animations = asLabels(read("dock.animations.load", ANIMATIONS_KEY)) !== false;
      document.documentElement.setAttribute("data-fourier-animations", this.animations ? "on" : "off");
    }
    // Kept first, then the window is told; refused loudly when not a preference.
    keepPref(kind, value) {
      if (kind === "sound" && !asSoundPref(value)) throw new Error("not a sound preference: " + JSON.stringify(value) + "; it is { on: boolean, volume: 0..100 }");
      if (kind === "animations" && typeof value !== "boolean") throw new Error("not an animations choice: " + JSON.stringify(value));
      const save = this.primitives.get("dock." + kind + ".save");
      try {
        if (save) save(kind === "sound" ? { ...value } : value);
        else localStorage.setItem(kind === "sound" ? SOUND_PREF_KEY : ANIMATIONS_KEY, kind === "sound" ? JSON.stringify(value) : (value ? "on" : "off"));
      } catch (e) {
        console.error("[fourier-dock] could not keep the " + kind + " choice", e);
      }
      if (kind === "animations") document.documentElement.setAttribute("data-fourier-animations", value ? "on" : "off");
      window.dispatchEvent(new Event(DOCK_PREFS_EVENT));
    }
    togglePref(name, btn) {
      if (name === "animations") {
        this.animations = !this.animations;
        this.keepPref("animations", this.animations);
      } else {
        this.sound = { on: !this.sound.on, volume: this.sound.volume };
        this.keepPref("sound", this.sound);
        if (!this.sound.on) this.closeVolume();
      }
      this.render();
      if (name === "sound" && this.sound.on) this.openVolume();
    }
    closeVolume() {
      clearTimeout(this.volumeTimer);
      const v = this.root.querySelector(".volume");
      if (v) v.remove();
      if (this.volumeOff) { this.volumeOff(); this.volumeOff = null; }
    }
    // Over the page, beside the dock: it moves nothing. Closes on Escape, a
    // press elsewhere, or the pointer leaving it and the button for a moment.
    openVolume() {
      if (this.root.querySelector(".volume")) { clearTimeout(this.volumeTimer); return; }
      const box = el("div", { class: "volume", role: "group", "aria-label": "volume" });
      const input = el("input", { type: "range", min: "0", max: "100", step: "1", "aria-label": "volume" });
      input.value = String(this.sound.volume);
      const out = el("output", {}, this.sound.volume + "%");
      input.addEventListener("input", () => { out.textContent = input.value + "%"; });
      input.addEventListener("change", () => {
        this.sound = { on: this.sound.on, volume: Number(input.value) };
        this.keepPref("sound", this.sound);
      });
      box.append(el("span", {}, "vol"), input, out);
      box.addEventListener("pointerenter", () => clearTimeout(this.volumeTimer));
      box.addEventListener("pointerleave", () => this.closeSoon());
      const away = (e) => {
        if (e.type === "keydown" && e.key !== "Escape") return;
        if (e.type === "pointerdown" && e.composedPath().includes(this)) return;
        this.closeVolume();
      };
      window.addEventListener("pointerdown", away, true);
      window.addEventListener("keydown", away, true);
      this.volumeOff = () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", away, true); };
      this.show(box);
    }
    closeSoon() {
      clearTimeout(this.volumeTimer);
      this.volumeTimer = setTimeout(() => this.closeVolume(), 700);
    }
    // A popup appended to the dock opens toward the room there is.
    show(node) {
      this.root.append(node);
      const side = popupSide(node.getBoundingClientRect(), window.innerHeight);
      if (side === "down") { node.style.bottom = "auto"; node.style.top = "calc(100% + 6px)"; }
      if (side === "up") { node.style.top = "auto"; node.style.bottom = "calc(100% + 6px)"; }
    }
    chooseLabels(on) {
      this.setAttribute("labels", on ? "on" : "off");
      const save = this.primitives.get("dock.labels.save");
      try {
        if (save) save(on);
        else localStorage.setItem(LABELS_KEY, on ? "on" : "off");
      } catch (e) {
        console.error("[fourier-dock] could not remember the labels choice", e);
      }
      this.publishSize();
    }
    menu() {
      const old = this.root.querySelector(".corners");
      if (old) old.remove();
      const m = el("div", { class: "corners", role: "menu", "aria-label": "move the dock" });
      const anchored = this.primitives.has("dock.anchor");
      const here = this.chosen || (anchored ? null : CORNERS[0]);
      for (const c of CORNERS) {
        const item = el("button", { type: "button", role: "menuitemradio", "aria-checked": String(c === here) }, c.replace("-", " "));
        item.addEventListener("click", () => { m.remove(); this.choose(c); });
        m.append(item);
      }
      if (anchored) {
        const home = el("button", { type: "button", role: "menuitemradio", "aria-checked": String(here === null) }, "default position");
        home.addEventListener("click", () => { m.remove(); this.choose(null); });
        m.append(home);
      }
      m.append(el("hr", { role: "separator" }));
      const on = this.getAttribute("labels") !== "off";
      const labels = el("button", { type: "button", role: "menuitemcheckbox", "aria-checked": String(on) }, "labels");
      labels.addEventListener("click", () => { m.remove(); this.chooseLabels(!on); });
      m.append(labels);
      const close = (e) => {
        if (e.type === "keydown" && e.key !== "Escape") return;
        if (e.type === "pointerdown" && e.composedPath().includes(m)) return;
        m.remove();
        window.removeEventListener("pointerdown", close, true);
        window.removeEventListener("keydown", close, true);
      };
      window.addEventListener("pointerdown", close, true);
      window.addEventListener("keydown", close, true);
      this.show(m);
      m.querySelector("[aria-checked=true]").focus();
    }
    connectedCallback() {
      this.ro = new ResizeObserver(() => this.publishSize());
      this.ro.observe(this);
      this.placeFromMemory();
      this.labelsFromMemory();
      this.prefsFromMemory();
      // Another tab of this origin changed one (or purged it): follow it.
      this.onStorage = (e) => {
        if (e.key !== null && e.key !== SOUND_PREF_KEY && e.key !== ANIMATIONS_KEY) return;
        if (this.primitives.has("dock.sound.load")) return;
        this.prefsFromMemory();
        this.render();
      };
      window.addEventListener("storage", this.onStorage);
      this.addEventListener("contextmenu", (e) => { e.preventDefault(); this.menu(); });
      this.addEventListener("keydown", (e) => {
        if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { e.preventDefault(); this.menu(); }
      });
      this.ready = true;
      this.render();
    }
    disconnectedCallback() {
      this.ro && this.ro.disconnect();
      this.watchAnchor(null);
      this.closeVolume();
      window.removeEventListener("storage", this.onStorage);
      document.documentElement.style.removeProperty("--fourier-dock-w");
      document.documentElement.style.removeProperty("--fourier-dock-h");
      document.documentElement.removeAttribute("data-fourier-dock-corner");
    }
    // Before connectedCallback, the attribute is read there; rendering here too
    // would draw (and report) everything twice on upgrade.
    attributeChangedCallback(_name, was, now) { if (this.ready && was !== now) this.render(); }
    publishSize() {
      const r = this.getBoundingClientRect();
      document.documentElement.style.setProperty("--fourier-dock-w", Math.ceil(r.width) + "px");
      document.documentElement.style.setProperty("--fourier-dock-h", Math.ceil(r.height) + "px");
    }
    render() {
      const id = this.getAttribute("surface");
      const spec = forSurface(id);
      // An open volume slider survives a redraw (a surface re-lending its
      // primitives redraws mid-drag).
      const volume = this.root.querySelector(".volume");
      this.root.replaceChildren(el("style", {}, STYLE));
      this.removeAttribute("data-empty");
      if (spec instanceof Error) {
        console.error("[fourier-dock] " + spec.message);
        this.root.append(el("div", { class: "error", role: "alert", title: spec.message }, "dock: unknown surface " + (id || "(none)")));
        return;
      }
      if (spec.hideWhenFramed && window.top !== window) { this.setAttribute("data-empty", ""); return; }
      const buttons = plan(spec, new Set(this.primitives.keys()));
      if (!buttons.length) { this.setAttribute("data-empty", ""); return; }
      const handle = el("button", { class: "handle", type: "button", "aria-expanded": "false", "aria-label": "this site's controls" }, "...");
      handle.addEventListener("click", () => {
        const open = !this.hasAttribute("data-open");
        this.toggleAttribute("data-open", open);
        handle.setAttribute("aria-expanded", String(open));
      });
      const row = el("div", { class: "row", role: "group", "aria-label": "this browser's copy of " + location.hostname });
      for (const b of buttons) {
        const def = BUTTONS[b.name];
        const btn = el("button", { type: "button", title: def.title, "data-button": b.name, "aria-label": def.label });
        btn.append(glyph(def.icon), el("span", { class: "label" }, def.label));
        const badge = spec.run[b.name].badge;
        const n = badge && this.primitives.has(badge) ? Number(this.primitives.get(badge)()) : 0;
        // The badge's room is always reserved, so a count arriving or leaving
        // never moves the row (no-forced-reflow).
        if (badge) {
          const tag = el("span", { class: "badge" }, n > 99 ? "99+" : String(n));
          if (n > 0) btn.setAttribute("aria-label", def.label + ": " + n + " hidden here");
          else tag.style.visibility = "hidden";
          btn.append(tag);
        }
        const state = spec.run[b.name].state
        if (state && this.primitives.has(state) && this.primitives.get(state)()) btn.setAttribute("data-on", "")
        if (b.name === "animations" || b.name === "sound") {
          const on = b.name === "sound" ? this.sound.on : this.animations;
          btn.setAttribute("aria-pressed", String(on));
          if (on) btn.setAttribute("data-on", "");
          if (b.name === "sound") {
            if (!on) btn.firstChild.replaceWith(glyph(ICONS.muted));
            btn.setAttribute("title", def.title + " -- " + (on ? "on, volume " + this.sound.volume + "%" : "muted"));
            btn.addEventListener("pointerenter", () => { if (this.sound.on) this.openVolume(); });
            btn.addEventListener("pointerleave", () => { if (this.root.querySelector(".volume")) this.closeSoon(); });
            btn.addEventListener("keydown", (e) => {
              const v = stepVolume(this.sound.volume, e.key);
              if (v === this.sound.volume && !/^Arrow/.test(e.key)) return;
              e.preventDefault();
              if (!this.sound.on || v === this.sound.volume) return;
              this.sound = { on: true, volume: v };
              this.keepPref("sound", this.sound);
              this.openVolume();
              const input = this.root.querySelector(".volume input");
              if (input) { input.value = String(v); input.nextSibling.textContent = v + "%"; }
              btn.setAttribute("title", def.title + " -- on, volume " + v + "%");
            });
          }
        }
        if (b.missing.length) {
          const why = "refused: this surface did not provide " + b.missing.join(", ");
          console.error("[fourier-dock] " + id + " " + b.name + " " + why);
          btn.setAttribute("data-refused", "");
          btn.setAttribute("title", def.title + " -- " + why);
        } else {
          btn.addEventListener("click", () => {
            const guard = spec.guard && this.primitives.get(spec.guard);
            if (guard && guard(b.name)) return;
            if (def.confirm) this.ask(id, spec, b.name, btn);
            else this.run(id, spec, b.name, btn);
          });
        }
        row.append(btn);
      }
      this.root.append(handle, row);
      if (volume) this.root.append(volume);
      this.publishSize();
    }
    ask(id, spec, name, btn) {
      const old = this.root.querySelector(".panel");
      if (old) { old.remove(); return; }
      const site = location.hostname.replace(/^www\./, "");
      const panel = el("div", { class: "panel", role: "alertdialog", "aria-label": BUTTONS[name].label });
      const what = el("p", {}, (spec.words && spec.words.what) || genericWhat(site));
      // PIP2, written PIP<sup>2</sup> as on every surface (board #1486).
      const pip = el("a", { href: PIP2.href, title: PIP2.title, target: "_blank", rel: "noopener noreferrer" }, "PIP");
      pip.append(el("sup", {}, "2"));
      what.append(pip, ".");
      const go = el("button", { type: "button" }, "purge it");
      const cancel = el("button", { type: "button" }, "cancel");
      const row = el("div", { class: "go" });
      row.append(go, cancel);
      panel.append(el("p", {}, QUESTION), what, row);
      cancel.addEventListener("click", () => { panel.remove(); btn.focus(); });
      // Escape is cancel, for the keyboard (board #1498).
      panel.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        e.preventDefault(); e.stopPropagation(); panel.remove(); btn.focus();
      });
      go.addEventListener("click", () => { panel.remove(); this.run(id, spec, name, btn); });
      this.show(panel);
      cancel.focus();
    }
    async run(id, spec, name, btn) {
      const r = spec.run[name];
      btn.setAttribute("aria-busy", "true");
      const ctx = {
        env: window,
        site: location.hostname,
        anchor: btn.getBoundingClientRect(),
        pref: () => this.togglePref(name, btn),
        call: (n, ...args) => {
          const fn = this.primitives.get(n);
          if (!fn) throw new Error("this surface did not provide " + n);
          return fn(...args);
        },
      };
      let result;
      try { result = await r.run(ctx); } catch (e) { result = { failed: [(e && e.message) || "no reason given"] }; }
      btn.removeAttribute("aria-busy");
      const failed = (result && result.failed) || [];
      this.dispatchEvent(new CustomEvent("fourier-dock:ran", { bubbles: true, composed: true, detail: { surface: id, button: name, ok: !failed.length, failed } }));
      if (failed.length) {
        const panel = el("div", { class: "panel", role: "alert" });
        panel.append(el("p", {}, "not everything could be done: " + failed.join(", ") + ". your browser's own settings for this site can remove the rest."));
        const close = el("button", { type: "button" }, "close");
        close.addEventListener("click", () => panel.remove());
        panel.append(close);
        this.show(panel);
        return;
      }
      if (result && result.reload) location.reload();
    }
  });
}

if (typeof customElements !== "undefined" && typeof HTMLElement !== "undefined") defineDock();
