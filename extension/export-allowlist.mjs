// Writes extension/relay_allowlist.json from extension/allowlist.js. Run after
// changing the lists: node extension/export-allowlist.mjs
import { writeFileSync } from 'node:fs'
import { relayAllowlistExport } from './allowlist.js'

writeFileSync(new URL('./relay_allowlist.json', import.meta.url), JSON.stringify(relayAllowlistExport(), null, 2) + '\n')
console.log('wrote extension/relay_allowlist.json')
