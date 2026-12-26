'use strict'

// ---------------------------------------------------------------------------
// What this window is allowed to navigate to.
//
// The risk being managed is narrow: a link in a message navigating the app
// window away from the client, in a frame with no address bar to get back with.
// Those go to the user's real browser. First-party hosts do not -- and getting
// that boundary wrong is not a cosmetic failure, it BREAKS LOGIN, because MAS
// sign-in is a full-page navigation off-origin and back.
//
// Paid for once: the first version listed hosts from memory (tc, 41chan,
// matrix) and omitted the identity provider, which lives on its own host
// discovered at runtime. Sign-in was ejected to the system browser, MAS
// redirected there, and the callback landed in a browser holding none of the
// state the app had stored -- surfacing as "the state available to log in is
// not in storage on this machine", which names the symptom and hides the cause.
//
// So the rule is DERIVED, not enumerated: the app origin, plus any https host
// in the same registrable domain as the app origin. auth, matrix, mxc and any
// future first-party host are covered without another edit, and another edit is
// exactly what went missing last time.
// ---------------------------------------------------------------------------

// Last two labels of the app's own host. Deliberately not a hardcoded literal:
// it follows TECHNETIUM_ORIGIN, so a staging origin allows its own siblings and
// not production's.
function baseDomainOf(host) {
  const labels = host.split('.')
  return labels.length >= 2 ? labels.slice(-2).join('.') : host
}

function isFirstParty(url, appOrigin) {
  let u, app
  try {
    u = new URL(url)
    app = new URL(appOrigin)
  } catch {
    return false
  }

  // Compared on parsed origin, never string prefix: `https://tc.41chan.net.evil.tld`
  // starts with our origin as text and is a different site.
  if (u.origin === app.origin) return true

  // A loopback or bare-host dev origin has no meaningful sibling zone, so it
  // gets exact-match only rather than a suffix rule over `0.1` or `localhost`.
  const appHost = app.hostname
  if (appHost === 'localhost' || /^[0-9.]+$/.test(appHost)) return false

  if (u.protocol !== 'https:') return false

  const base = baseDomainOf(appHost)
  return u.hostname === base || u.hostname.endsWith('.' + base)
}

// What may be handed to the operating system. shell.openExternal runs any
// scheme the OS has a handler for: file: and UNC paths open or execute files,
// smb: authenticates to a remote host, ms-* and search-ms reach Windows
// handlers. A URL arriving from a page (window.open, a link, a framed site) is
// written by whoever wrote that page, so only a web address leaves: http(s),
// parsed, with no credentials in it. Returns the normalized href, or null.
function externalUrl(url) {
  if (typeof url !== 'string') return null
  let u
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  if (u.username || u.password) return null
  return u.href
}

// What a SUBFRAME may load in place. The two frames the client draws (the booru
// panel and the sign-in door) are first-party; anything else a framed page
// navigates to would sit inside the app window with no address bar, so it is
// cancelled and, if it is a web address, opened in the user's browser instead.
// about:blank and about:srcdoc are how a frame starts, and carry nothing.
function frameMayLoad(url, appOrigin) {
  if (url === 'about:blank' || url === 'about:srcdoc') return true
  return isFirstParty(url, appOrigin)
}

// What a NEW WINDOW opens inside the app instead of in the user's browser. A
// picture or video on a first-party host is gated by a cookie the app's own
// session holds; the system browser holds none, so an original opened there is
// refused for anyone signed in only here. Those open in an app window that
// shares the session. Everything else -- pages, other first-party paths, other
// sites -- still goes to the browser, which has an address bar.
//
// The media paths are listed, and a path missing from the list falls back to
// the browser, which is what happened before: the failure is a refused picture,
// never a page trapped in a window with no address bar.
//   /_matrix/client/v1/media/  homeserver downloads and thumbnails
//   /_matrix/media/            the same, older API
//   /fourier/                  the booru's door onto the media gate
//   /data/                     the booru's own file store
const MEDIA_PATHS = ['/_matrix/client/v1/media/', '/_matrix/media/', '/fourier/', '/data/']

function opensInApp(url, appOrigin) {
  const href = externalUrl(url)
  if (!href) return false
  const u = new URL(href)
  if (u.protocol !== 'https:') return false
  if (!isFirstParty(href, appOrigin)) return false
  return MEDIA_PATHS.some((p) => u.pathname.startsWith(p))
}

// What a page may be granted. Electron approves every permission request when
// no handler is installed, and that includes 'openExternal': a framed page
// that navigates itself to a registered scheme would launch the OS handler
// without passing through window.open or will-navigate at all. So the shell
// installs handlers that answer from this one function: never openExternal
// (the only route to the OS is openOutside, behind externalUrl), and
// otherwise only what the client uses -- copy to the clipboard, and a video
// going full screen -- and only for a first-party page. Anything else the
// client starts to need is added here, beside its test, on purpose.
const GRANTABLE = new Set(['clipboard-sanitized-write', 'fullscreen'])

function permissionAllowed(permission, url, appOrigin) {
  if (permission === 'openExternal') return false
  if (!GRANTABLE.has(permission)) return false
  return typeof url === 'string' && isFirstParty(url, appOrigin)
}

// Whether an IPC message came from the local consent page. The preload runs in
// the remote client's window too, so the main process answers the QuickQueue
// channels only for a sender frame whose URL is the consent file itself:
// file:, same host (empty), same path. A remote page, or any other local
// file, is refused.
function isConsentSender(senderUrl, consentUrl) {
  if (typeof senderUrl !== 'string' || typeof consentUrl !== 'string') return false
  let a, b
  try {
    a = new URL(senderUrl)
    b = new URL(consentUrl)
  } catch {
    return false
  }
  return a.protocol === 'file:' && b.protocol === 'file:' && a.host === b.host && a.pathname === b.pathname
}

module.exports = { isFirstParty, baseDomainOf, externalUrl, frameMayLoad, opensInApp, permissionAllowed, isConsentSender }
