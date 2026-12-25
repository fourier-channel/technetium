import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { framePolicy } from './src/client/framePolicy.ts'

// Writes the page's frame policy into index.html: frames may show the booru
// and the sign-in page and nothing else (src/client/framePolicy.ts says why).
// Built from the same env the frames read, so it moves when they do.
export function framePolicyPlugin(env: Record<string, string>): Plugin {
  const content = framePolicy(env)
  return {
    name: 'tc-frame-policy',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content }, injectTo: 'head-prepend' },
      ],
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), framePolicyPlugin(loadEnv(mode, process.cwd(), 'VITE_'))],
  server: {
    // Reachable over the tailnet via `tailscale serve`, which forwards the real
    // Host header (vesper.tail93f93d.ts.net). Vite blocks unknown hosts by
    // default; scope the allowance to this tailnet rather than disabling it.
    allowedHosts: ['.tail93f93d.ts.net'],
  },
}))
