'use strict'

// ---------------------------------------------------------------------------
// The only bridge between any renderer and the main process.
//
// Loaded into BOTH windows. The remote window gets isDesktop only; the local
// consent window gets two booleans in, two booleans out. Neither carries a
// path, a token, a filesystem handle or a way to ask for one. Widening this file is the
// moment to stop and think, not a routine edit.
// ---------------------------------------------------------------------------

const { contextBridge, ipcRenderer } = require('electron')

// The QuickQueue calls are offered only to a local page (the consent window).
// The main process checks the sender as well (navpolicy.isConsentSender); this
// keeps the remote client's window from even seeing the calls.
const local = window.location.protocol === 'file:'

contextBridge.exposeInMainWorld('technetiumShell', local
  ? {
      isDesktop: true,
      quickQueue: {
        get: () => ipcRenderer.invoke('qq:get'),
        set: (next) => ipcRenderer.invoke('qq:set', next),
      },
      closeConsent: () => ipcRenderer.send('qq:close'),
    }
  : { isDesktop: true })
