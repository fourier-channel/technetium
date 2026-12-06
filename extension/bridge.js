// Content script on Technetium's own pages (manifest content_scripts): the
// page's only door to the extension. The page posts {source:'waveboard-page',
// id, op, ...}; this hands it to background.js and posts the reply back with
// the same id. Messages from any other window or origin are ignored. The page
// never gets more than background.js allows: every fetch still passes
// extension/allowlist.js there.
/* global browser */
const PAGE = 'waveboard-page'
const EXT = 'waveboard-ext'

window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin) return
  const m = e.data
  if (!m || m.source !== PAGE || typeof m.id !== 'number' || typeof m.op !== 'string') return
  let reply
  try {
    reply = await browser.runtime.sendMessage({ op: m.op, frame: m.frame, range: m.range })
  } catch (err) {
    reply = { error: String((err && err.message) || err).slice(0, 200) }
  }
  window.postMessage({ source: EXT, id: m.id, reply }, location.origin)
})

// Say we are here, so the page can tell "no extension" from "not answering".
window.postMessage({ source: EXT, id: 0, reply: { hello: 1, v: 1 } }, location.origin)
