// What this page may draw inside a frame.
//
// Technetium frames exactly two things: the booru (BooruFrame) and the
// sign-in page (the Door). The Door's frame ends on this page's OWN origin:
// the sign-in server sends it back to the redirect address (origin + '/'),
// and that page hands the code to its parent by postMessage, which the Door
// accepts only from its own origin (framedSignIn.ts callbackFrom). So the
// policy carries 'self' as well, or the browser refuses the return and the
// framed sign-in never finishes. Anything else that ends up in one of those frames
// -- a link on a booru page that navigates the frame in place, a redirect --
// is a page someone else chose, drawn inside this client's chrome with no
// address bar. The browser refuses it if the page says so up front, so the
// build writes a Content-Security-Policy meta tag carrying frame-src with
// 'self' and the two origins and nothing else (vite.config.ts, tc-frame-policy).
//
// Read at BUILD time, from the same env vars the frames use, so a deployment
// that repoints the booru or the sign-in host repoints the policy with it.
// The sign-in origin is the issuer the Door frames; the Door discovers it at
// run time, and if a server ever names a different one the frame is refused
// and the Door's own "could not be shown here" offer opens it in a window.
//
// Pure, with no import.meta: vite.config.ts loads this under Node.

export const DEFAULT_BOORU_URL = 'https://booru.41chan.net/'
export const DEFAULT_AUTH_ORIGIN = 'https://auth.41chan.net'

export type FrameEnv = Record<string, string | undefined>

function originOf(name: string, value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} is not a URL (${JSON.stringify(value)}); set it to an https:// address or remove it to use the default.`)
  }
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  if (url.protocol !== 'https:' && !local) {
    throw new Error(`${name} must be an https:// address (got ${url.protocol}); set it to one or remove it to use the default.`)
  }
  return url.origin
}

/** The origins a frame in this page may show, booru first. */
export function frameOrigins(env: FrameEnv): string[] {
  const booru = originOf('VITE_BOORU_URL', env.VITE_BOORU_URL || DEFAULT_BOORU_URL)
  const auth = originOf('VITE_AUTH_ORIGIN', env.VITE_AUTH_ORIGIN || DEFAULT_AUTH_ORIGIN)
  return booru === auth ? [booru] : [booru, auth]
}

/** The policy text for the page's Content-Security-Policy meta tag. 'self'
 *  is the Door's return to the redirect address on this origin. */
export function framePolicy(env: FrameEnv): string {
  return `frame-src 'self' ${frameOrigins(env).join(' ')}`
}
