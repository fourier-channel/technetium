// What a link may hand to the desktop shell's operating system.
//
// The shell (electron/) passes URLs from window.open and from off-site
// navigations to shell.openExternal, which runs any scheme the OS has a
// handler for. Two halves keep that to web addresses:
//   - the shell: one checked function (navpolicy.externalUrl) in front of
//     every openExternal, and framed pages policed as well as the main frame;
//   - the client: a tag's url, written by whoever wrote the tag event, is kept
//     only when it is http(s), the same rule `source` already had.
// A first-party picture or video opened in a new window is the one exception:
// it opens in an app window sharing the session (navpolicy.opensInApp), since
// the media gate answers from a cookie the system browser does not hold.
// The shell's own table (electron/tests/run.js) runs here so the gate covers it.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseTagContent } from '../src/client/mediaTags.ts'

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
  check('it covers the hand-off to the OS', /navpolicy\.externalUrl/.test(out) && /navpolicy\.frameMayLoad/.test(out))
  check('it covers what opens in an app window', /navpolicy\.opensInApp/.test(out))
}

console.log('== the shell wiring (electron/main.js)')
{
  const main = readFileSync('electron/main.js', 'utf8')
  const calls = main.match(/shell\.openExternal\(/g) ?? []
  check('openExternal is called in exactly one place', calls.length === 1, calls.length)
  check('and only with what externalUrl returned', /const href = externalUrl\(url\)[\s\S]{0,200}shell\.openExternal\(href\)/.test(main))
  check('window.open goes through openOutside', /setWindowOpenHandler\([\s\S]{0,160}else openOutside\(url\)/.test(main))
  check('only a first-party media address opens in the app', /setWindowOpenHandler\([\s\S]{0,80}if \(opensInApp\(url, APP_ORIGIN\)\) openInApp\(url, openOutside\)/.test(main))
  const inApp = main.match(/function openInApp\([\s\S]*?\n}\n/)?.[0] ?? ''
  check('the media window exists', inApp.length > 0)
  check('it shares the default session (no partition)', inApp.length > 0 && !/partition|session:/.test(inApp.split('webPreferences')[1]?.split('})')[0] ?? 'partition'))
  check('it runs with no preload and the three flags', /nodeIntegration: false,\s*contextIsolation: true,\s*sandbox: true,\s*}/.test(inApp) && !/preload/.test(inApp))
  // Each handler's body is compared whole, so dropping a preventDefault or a
  // test inside it fails rather than still matching a looser pattern.
  const body = (name: string) => {
    const m = inApp.match(new RegExp(`\\.on\\('${name}', \\([^)]*\\) => \\{\\n([\\s\\S]*?)\\n  \\}\\)`))
    return m ? m[1].split('\n').map((l) => l.trim()).filter(Boolean).join('\n') : ''
  }
  check('it sends any other address outside', body('will-navigate') ===
    ['if (opensInApp(target, APP_ORIGIN)) return', 'event.preventDefault()', 'openOutside(target)'].join('\n'))
  check('a redirect away from media is stopped, sent outside, and the window closes', body('will-redirect') ===
    ['if (!details.isMainFrame) return', 'if (opensInApp(details.url, APP_ORIGIN)) return', 'details.preventDefault()',
      'openOutside(details.url)', 'setImmediate(() => { if (!win.isDestroyed()) win.close() })'].join('\n'))
  check('only the media window polices redirects (sign-in redirects in the main one)', (main.match(/'will-redirect'/g) ?? []).length === 1)
  check('it loads no frames', body('will-frame-navigate') ===
    ['if (details.isMainFrame) return', 'details.preventDefault()'].join('\n'))
  check('a framed page is policed too', /'will-frame-navigate'/.test(main) && /frameMayLoad\(details\.url, APP_ORIGIN\)/.test(main))
}

console.log('== a tag\'s url (client)')
{
  const urlOf = (url: string) => parseTagContent({ tags: [{ name: 'madeup_tag', url }] }, 'madeUpMediaId01', 1000)?.tags[0]?.url
  check('an https tag url is kept', urlOf('https://booru.example/posts?tags=madeup_tag') === 'https://booru.example/posts?tags=madeup_tag')
  check('an http tag url is kept', urlOf('http://booru.example/') === 'http://booru.example/')
  for (const bad of ['file:///C:/Windows/win.ini', 'smb://attacker.example/share', 'ms-msdt:/id x', 'search-ms:query=x', 'javascript:alert(1)', 'data:text/html,x', '\\\\attacker.example\\share']) {
    check(`a ${bad.split(':')[0].slice(0, 12)} tag url is dropped`, urlOf(bad) === undefined, urlOf(bad))
  }
  check('the tag itself survives a dropped url', parseTagContent({ tags: [{ name: 'madeup_tag', url: 'file:///x' }] }, 'madeUpMediaId01', 1000)?.tags[0]?.name === 'madeup_tag')
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
