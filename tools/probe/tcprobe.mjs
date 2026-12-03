// Signing the probe account in and OUT of a page, for one-off browser probes.
//
// Not part of `npm run gate`: playwright is not a technetium dependency, and
// the gate never contacts a live server. Callers bring their own playwright
// (on vesper, the fourier-sampling checkout's playwright-core).
//
// Why signOut exists (2026-12-03): every probe run signed tcprobe in from a
// fresh browser context and closed the context without logging out, so each
// run left a live session at the sign-in server. An administrator's password
// reset on tcprobe signed out about 165 of them at once. A probe now ends its
// own session before the context closes, both halves of it: the app's Log out,
// which revokes the Matrix tokens (client/signOut.ts), and then the sign-in
// server's own browser session, which a Log out leaves standing (a person's
// browser keeps it; a fresh probe context never comes back to it). Same rule
// as a test removing its own temp folder.
//
// The credentials are read from ~/technetium/.env.probe (TC_PROBE_USER,
// TC_PROBE_PASSWORD, mode 0600) and typed with insertText. They are never
// printed, never passed on argv, never put in a URL.
import { readFileSync } from 'node:fs'

const ENV_FILE = new URL('../../.env.probe', import.meta.url)
// The sign-in server's origin, as each page's sign-in found it.
const issuers = new WeakMap()

function creds() {
  const env = Object.fromEntries(readFileSync(ENV_FILE, 'utf8').split('\n')
    .map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]))
  if (!env.TC_PROBE_USER || !env.TC_PROBE_PASSWORD) {
    throw new Error('tcprobe: .env.probe lacks TC_PROBE_USER or TC_PROBE_PASSWORD; ask the coordinator to place the password through the secret drop (id tcprobe-password)')
  }
  return env
}

/** Signs tcprobe in at `base` (a Technetium origin with trailing slash) and
 *  waits for the app to settle. Throws when the app is not back at `base`. */
export async function signIn(page, base, settleMs = 12000) {
  const env = creds()
  const onRequest = (r) => {
    const u = new URL(r.url())
    if (/\/authorize$/.test(u.pathname)) { issuers.set(page, u.origin + '/'); page.off('request', onRequest) }
  }
  page.on('request', onRequest)
  await page.goto(base)
  await page.getByRole('button', { name: /log in/i }).first().click()
  await page.waitForSelector('input[name="username"]', { timeout: 30000 })
  await page.click('input[name="username"]'); await page.keyboard.insertText(env.TC_PROBE_USER)
  await page.click('input[name="password"]'); await page.keyboard.insertText(env.TC_PROBE_PASSWORD)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(3000)
  const cont = page.getByRole('button', { name: /continue/i })
  if (!page.url().startsWith(base) && await cont.count()) await cont.first().click()
  await page.waitForURL((u) => u.href.startsWith(base), { timeout: 30000 })
  await page.waitForTimeout(settleMs)
}

/** Ends this page's sign-in, both halves, and answers what ended:
 *  `revoked` is how many token revocations the sign-in server answered 200
 *  (2 = refresh and access token); `browser` is true once the sign-in server's
 *  browser session is gone (its account page asks for a sign-in again). A 200
 *  proves the request was accepted, not that a live session ended (RFC 7009
 *  2.2): a count that stays flat across runs is that proof. */
export async function signOut(page) {
  const logout = page.locator('button.tc-pill', { hasText: /^Log out$/ })
  if (!(await logout.isVisible().catch(() => false))) {
    // The button sits in the room list's header: bring the list back.
    const tab = page.locator(".tc-pulltab[data-target='sidebar']")
    if (await tab.count()) await tab.first().click()
    await logout.waitFor({ state: 'visible', timeout: 10000 })
  }
  let revoked = 0
  const done = new Promise((resolve) => {
    const onResponse = (r) => {
      if (/\/oauth2\/revoke\b/.test(r.url()) && r.status() === 200 && ++revoked === 2) {
        page.off('response', onResponse); resolve()
      }
    }
    page.on('response', onResponse)
    setTimeout(resolve, 20000)
  })
  await logout.click()
  await done
  await page.getByRole('button', { name: /log in/i }).first().waitFor({ timeout: 15000 })
  return { revoked, browser: await endBrowserSession(page) }
}

/** Ends the sign-in server's browser session this page's sign-in made, from
 *  the account page's list of browsers (the one marked Current). */
async function endBrowserSession(page) {
  const issuer = issuers.get(page)
  if (!issuer) throw new Error('tcprobe: no sign-in server seen for this page; sign in with signIn() first')
  const m = await page.context().newPage()
  try {
    await m.goto(issuer + 'account/sessions/browsers')
    const remove = m.getByRole('button', { name: 'Remove device' })
    const card = m.locator('section, li, article').filter({ hasText: 'Current' }).filter({ has: remove }).last()
    await card.waitFor({ timeout: 15000 }).catch(async (e) => {
      if (process.env.TCPROBE_DEBUG) console.log('DEBUG', m.url().replace(issuer, '<issuer>/'), (await m.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500))
      throw e
    })
    await card.getByRole('button', { name: 'Remove device' }).click()
    await m.getByRole('dialog').getByRole('button', { name: 'Remove device' }).click()
    await m.waitForTimeout(2000)
    await m.goto(issuer + 'account/')
    return await m.locator('input[name="username"]').waitFor({ timeout: 15000 }).then(() => true, () => false)
  } finally {
    await m.close()
  }
}

/** The account's live devices, as the homeserver lists them. Development
 *  builds only: it reads the client the dev server exposes on window. */
export async function countDevices(page) {
  return page.evaluate(async () => {
    const c = window.mxClient
    if (!c) throw new Error('countDevices needs a development build (window.mxClient)')
    return (await c.getDevices()).devices.length
  })
}
