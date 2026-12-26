'use strict'

// ---------------------------------------------------------------------------
// Technetium desktop shell.
//
// Wrapper A: this window loads the DEPLOYED client rather than bundled assets.
// That is not laziness, it is what keeps the login path untouched -- the client
// derives its OIDC redirect_uri from window.location.origin, so serving the
// same origin means the registered MAS client, the redirect and the CORS
// allow-list all keep working with no production change. It also means a
// deploy updates the product without shipping a new installer.
//
// The cost, recorded so nobody rediscovers it: the shell needs the network at
// launch, and it inherits the browser cache. The cache half is handled at the
// origin (Cache-Control on the deployed shell) and again by the Reload
// Ignoring Cache item in the View menu.
// ---------------------------------------------------------------------------

const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { app, BrowserWindow, Menu, shell, ipcMain, session } = require('electron')
const settings = require('./settings')
const quickqueue = require('./quickqueue')
const { isFirstParty, externalUrl, frameMayLoad, opensInApp, permissionAllowed, isConsentSender } = require('./navpolicy')

const APP_ORIGIN = process.env.TECHNETIUM_ORIGIN || 'https://tc.41chan.net'
const CONSENT_PATH = path.join(__dirname, 'consent', 'consent.html')
const CONSENT_URL = pathToFileURL(CONSENT_PATH).href

const log = (...a) => console.log(...a)

let mainWindow = null
let consentWindow = null

// --- single instance -------------------------------------------------------
// The whole QuickQueue design rests on this: a shell verb invoking the exe
// while it is already running must hand its selection to the LIVE window, not
// boot a second copy. Electron gives the lock holder the second instance's
// argv; the second process exits before it paints anything.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const files = quickqueue.parseArgv(argv, app.getAppPath())
    if (files.length) {
      log(`[qq] second-instance delivered ${files.length} path(s):`)
      files.forEach((f) => log(`      ${f}`))
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(start)
}

function start() {
  const s = settings.read()

  const first = quickqueue.parseArgv(process.argv, app.getAppPath())
  if (first.length) {
    log(`[qq] first-instance launched with ${first.length} path(s):`)
    first.forEach((f) => log(`      ${f}`))
  }

  quickqueue.applyIntegrations(s, log)

  // Both windows use the default session. With no handlers Electron approves
  // every permission request, openExternal included; navpolicy.permissionAllowed
  // says what is granted and why.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const ok = permissionAllowed(permission, details?.requestingUrl, APP_ORIGIN)
    if (!ok) log('[perm] refused:', permission)
    callback(ok)
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
    permissionAllowed(permission, requestingOrigin, APP_ORIGIN))

  createWindow(s)
  buildMenu()

  // Consent is shown once, after the main window exists, so the first thing a
  // new user sees is the app rather than a permissions dialog in front of a
  // void. Never shown again unless reopened from the menu -- an opt-out that
  // asks again next launch is not an opt-out.
  if (!s.consentShown) openConsent()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(settings.read())
  })
}

function createWindow(s) {
  mainWindow = new BrowserWindow({
    width: s.window.width,
    height: s.window.height,
    x: s.window.x,
    y: s.window.y,
    minWidth: 940,
    minHeight: 600,
    title: 'Technetium',
    backgroundColor: '#101317', // Compound canvas -- no white flash before paint
    autoHideMenuBar: true,
    webPreferences: {
      // Remote content in this window. The three flags below are the whole
      // security posture and none of them is optional: no Node in the renderer,
      // an isolated context so the preload's bridge cannot be reached or
      // rewritten by page script, and Chromium's sandbox on.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  if (s.window.maximized) mainWindow.maximize()

  // A remote document should not be naming the desktop window, whatever its
  // <title> says (it read "matrix-client" until 2026-09-28 and says
  // "Technetium - tc.41chan.net" now). Hold the title we set; the taskbar and
  // the window list are ours, not the page's.
  mainWindow.on('page-title-updated', (event) => event.preventDefault())

  mainWindow.loadURL(APP_ORIGIN)

  // Anything that is not our origin opens in the user's real browser. Without
  // this a link in a message would navigate the app window away from the
  // client, and the user would have no address bar to get back with.
  // Every URL handed to the OS goes through openOutside: web addresses only
  // (navpolicy.externalUrl says why), anything else is dropped with a line.
  const openOutside = (url) => {
    const href = externalUrl(url)
    if (!href) {
      log('[nav] not opened outside (not a web address):', String(url).slice(0, 80))
      return
    }
    shell.openExternal(href)
  }

  // A first-party picture or video opens in an app window instead
  // (navpolicy.opensInApp says why); everything else leaves as before.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (opensInApp(url, APP_ORIGIN)) openInApp(url, openOutside)
    else openOutside(url)
    return { action: 'deny' }
  })

  // Server-side redirects are deliberately NOT policed. An OAuth flow is a
  // chain of them, and interrupting one mid-chain is precisely the failure
  // navpolicy.js records; the destination is still governed by will-navigate.


  // Same rule for in-page navigation. MAS sign-in is a full-page navigation to
  // the identity provider and back, so this boundary decides whether login
  // works at all -- see navpolicy.js for what that cost the first time.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isFirstParty(url, APP_ORIGIN)) {
      event.preventDefault()
      openOutside(url)
    }
  })

  // will-navigate is the main frame only. A framed page (the booru panel) that
  // follows a link off-site would otherwise load that site inside the app
  // window, where it can call window.open and reach the handler above.
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) return
    if (!frameMayLoad(details.url, APP_ORIGIN)) {
      details.preventDefault()
      openOutside(details.url)
    }
  })

  const remember = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const maximized = mainWindow.isMaximized()
    const b = mainWindow.getNormalBounds()
    settings.update({ window: { width: b.width, height: b.height, x: b.x, y: b.y, maximized } })
  }
  mainWindow.on('close', remember)
  mainWindow.on('closed', () => { mainWindow = null })
}

// A window for one first-party picture or video. It shares the default session,
// so the media gate sees the cookie the client signed in with; the system
// browser has none and would be refused. It is our own window, not one the
// page opened: no opener, no preload, the same three flags as the main window.
// It shows media and nothing else -- any other address it is sent to goes to
// the user's browser, as from the main window.
function openInApp(url, openOutside) {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    title: 'Technetium',
    backgroundColor: '#101317',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  win.on('page-title-updated', (event) => event.preventDefault())

  const route = (target) => {
    if (opensInApp(target, APP_ORIGIN)) openInApp(target, openOutside)
    else openOutside(target)
  }
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    route(target)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, target) => {
    if (opensInApp(target, APP_ORIGIN)) return
    event.preventDefault()
    openOutside(target)
  })
  // A server redirect does not fire will-navigate, so without this a media
  // address answering with a redirect to a page would open that page here. A
  // redirect to media passes; anything else is stopped, handed outside, and
  // the window closes. Only this window: sign-in in the main window is a
  // chain of redirects. Frames are refused below.
  win.webContents.on('will-redirect', (details) => {
    if (!details.isMainFrame) return
    if (opensInApp(details.url, APP_ORIGIN)) return
    details.preventDefault()
    openOutside(details.url)
    setImmediate(() => { if (!win.isDestroyed()) win.close() })
  })
  win.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) return
    details.preventDefault()
  })

  // A save link answers with a download, which leaves this window blank. Hide
  // it while the download runs and close it when the download ends.
  const onDownload = (_event, item, wc) => {
    if (wc !== win.webContents) return
    win.hide()
    item.once('done', () => { if (!win.isDestroyed()) win.close() })
  }
  session.defaultSession.on('will-download', onDownload)
  win.on('closed', () => session.defaultSession.removeListener('will-download', onDownload))

  win.loadURL(url)
}

function openConsent() {
  if (consentWindow && !consentWindow.isDestroyed()) {
    consentWindow.focus()
    return
  }
  consentWindow = new BrowserWindow({
    width: 620,
    height: 620,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: mainWindow || undefined,
    modal: false,
    title: 'QuickQueue',
    backgroundColor: '#101317',
    autoHideMenuBar: true,
    webPreferences: {
      // LOCAL page, and it stays local. It never shares a window, and never
      // shares an origin, with the remote client -- privileged UI that can flip
      // an OS integration must not sit in the same origin as remote content.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  })
  consentWindow.loadFile(CONSENT_PATH)
  consentWindow.on('closed', () => { consentWindow = null })
}

// --- IPC: the consent screen's entire surface -------------------------------
// Two channels, both narrow. The renderer can read the two booleans and write
// the two booleans. It cannot reach the filesystem, the registry, or anything
// else, because nothing else is exposed.
//
// The preload is in the remote client's window as well, so every channel
// answers only the consent page itself (navpolicy.isConsentSender): a page
// that reached the main window cannot flip the integrations or mark consent
// as shown.
const fromConsent = (e, channel) => {
  if (isConsentSender(e.senderFrame?.url, CONSENT_URL)) return true
  log(`[ipc] ${channel} refused: not the consent page`)
  return false
}

ipcMain.handle('qq:get', (e) => {
  if (!fromConsent(e, 'qq:get')) throw new Error('qq:get answers the consent page only')
  return settings.read().quickQueue
})

ipcMain.handle('qq:set', (e, next) => {
  if (!fromConsent(e, 'qq:set')) throw new Error('qq:set answers the consent page only')
  const clean = {
    contextMenu: next?.contextMenu === true,
    keybind: next?.keybind === true,
  }
  const s = settings.update({ consentShown: true, quickQueue: clean })
  quickqueue.applyIntegrations(s, log)
  return s.quickQueue
})

ipcMain.on('qq:close', (e) => {
  if (!fromConsent(e, 'qq:close')) return
  if (consentWindow && !consentWindow.isDestroyed()) consentWindow.close()
})

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [{ role: 'quit' }],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        // The reason this item exists: a wrapper inherits Chromium's HTTP
        // cache, and there is no Ctrl+Shift+R reflex in an app window.
        { role: 'forceReload', label: 'Reload Ignoring Cache' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'QuickQueue',
      submenu: [{ label: 'Integration settings...', click: openConsent }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
