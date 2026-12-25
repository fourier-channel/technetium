// What a page inside the desktop shell may be granted, and who may use the
// shell's QuickQueue channels.
//
// Electron approves every permission request when no handler is installed,
// 'openExternal' included, so a framed page that navigates itself to a
// registered scheme would reach the OS without passing window.open or
// will-navigate. The shell installs both permission handlers, answering from
// navpolicy.permissionAllowed. The QuickQueue channels answer the local consent
// page only (navpolicy.isConsentSender), and the preload offers them only to a
// local page. The pure halves are tabled in electron/tests/run.js; this file
// runs that table and checks the wiring in main.js and preload.js.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('== the shell table (electron/tests/run.js)')
{
  const r = spawnSync(process.execPath, ['electron/tests/run.js'], { encoding: 'utf8' })
  const out = (r.stdout ?? '') + (r.stderr ?? '')
  check('the shell table ran and passed', r.status === 0 && /ALL CHECKS PASS/.test(out), out.split('\n').filter((l) => /FAIL|Error/.test(l)).slice(0, 8).join('\n'))
  check('it covers permissions', /navpolicy\.permissionAllowed/.test(out) && /PASS\s+openExternal, off-site frame/.test(out))
  check('it covers the consent channels', /navpolicy\.isConsentSender/.test(out) && /PASS\s+the remote client/.test(out))
}

console.log('== the wiring (electron/main.js)')
{
  const main = readFileSync('electron/main.js', 'utf8')
  check('a permission request handler is installed', /setPermissionRequestHandler\([\s\S]{0,160}permissionAllowed\(permission, details\?\.requestingUrl, APP_ORIGIN\)/.test(main))
  check('a permission check handler is installed', /setPermissionCheckHandler\([\s\S]{0,160}permissionAllowed\(permission, requestingOrigin, APP_ORIGIN\)/.test(main))
  check('both on the session the windows use', (main.match(/session\.defaultSession\.setPermission(Request|Check)Handler/g) ?? []).length === 2 && !/partition\s*:/.test(main))
  for (const ch of ['qq:get', 'qq:set', 'qq:close']) {
    const re = new RegExp(`ipcMain\\.(handle|on)\\('${ch}', \\(e[^)]*\\) => \\{\\s*if \\(!fromConsent\\(e, '${ch}'\\)\\)`)
    check(`${ch} answers the consent page only`, re.test(main))
  }
  check('the consent check compares against the loaded file', /fromConsent[\s\S]{0,80}isConsentSender\(e\.senderFrame\?\.url, CONSENT_URL\)/.test(main) && /CONSENT_URL = pathToFileURL\(CONSENT_PATH\)\.href/.test(main) && /loadFile\(CONSENT_PATH\)/.test(main))
  check('every ipcMain channel is one of the three', (main.match(/ipcMain\.(handle|on)\(/g) ?? []).length === 3)
}

console.log('== the bridge (electron/preload.js)')
{
  const pre = readFileSync('electron/preload.js', 'utf8')
  check('QuickQueue is offered to a local page only', /const local = window\.location\.protocol === 'file:'/.test(pre) && /local\s*\?\s*\{[\s\S]*quickQueue[\s\S]*\}\s*:\s*\{ isDesktop: true \}\)/.test(pre))
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
