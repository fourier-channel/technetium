import { useEffect, useState } from 'react'
import { useClient } from '../client/clientContextValue'
import { applyDomainOptIn, domainOptInStore, domainEnabled } from '../client/domainMode'
import { replaceEnabled, replaceOptInStore } from '../client/pictureReplace'
import { waveboardEnabled, waveboardOptInStore } from '../waveboard/waveboard'
import { doorEnabled, doorOptInStore } from '../client/doorMode'
import { showDoorPreview } from './doorPreview'
import { zeroEnabled, zeroOptInStore } from '../client/zeroOptIn'
import { signedDevicesEnabled, signedDevicesOptInStore } from '../client/signedDevices'
import { reportEnabled, reportOptInStore } from '../client/contentReport'
import { applyQqOptIn, qqEnabled, qqOptInStore } from '../client/qqMode'
import { clientTokenSource } from '../client/masSessions'
import { loadSession } from '../client/session'
import { observeServerAdmin, type AdminFacts } from '../client/serverAdmin'
import { ServerPermissions } from './ServerPermissions'
import { InterfaceOptions } from './InterfaceOptions'
import { ProvenanceSettings } from './ProvenanceSettings'

// Settings: how the conversation is drawn (Interface Options, first and open
// by default, for everyone -- INTERFACE_OPTIONS IO6), then what this account
// ADMINISTERS -- server permissions, and the unfinished features an
// administrator can try on one browser. Encryption
// and the sign-in itself moved to Manage session, under your name in the
// room list (operator, 2026-10-05); the panel says so to anyone who opens it
// looking for them.

// Options (Developer 2026-12-13, board post 1374): the one dialog behind the user
// panel's Options button. The interface and the layout are tabs of it, and
// the admin tabs ride the same strip.
export function SettingsDialog({ onClose, onEditLayout }: { onClose: () => void; onEditLayout: () => void }) {
  const { client } = useClient()
  // U8. Which tab is up, and whether the server says this account administers
  // it. `null` until asked -- absent is not "no" (VERIFICATION-DOCTRINE rule 8),
  // and the panel says which of the three answers it got.
  const [tab, setTab] = useState<'interface' | 'layout' | 'server' | 'features'>('interface')
  // Domain mode's per-browser switch. `domainOn` is what is STORED; whether
  // the feature is actually offered also depends on the build, which this
  // panel says out loud rather than leaving the switch looking broken.
  const [domainOn, setDomainOn] = useState(() => domainEnabled())
  const [replaceOn, setReplaceOn] = useState(() => replaceEnabled())
  const [waveboardOn, setWaveboardOn] = useState(() => waveboardEnabled())
  const [waveboardNote, setWaveboardNote] = useState<string | null>(null)
  const [doorOn, setDoorOn] = useState(() => doorEnabled())
  const [doorNote, setDoorNote] = useState<string | null>(null)
  const [zeroOn, setZeroOn] = useState(() => zeroEnabled())
  const [zeroNote, setZeroNote] = useState<string | null>(null)
  const [replaceNote, setReplaceNote] = useState<string | null>(null)
  const [signedOn, setSignedOn] = useState(() => signedDevicesEnabled())
  const [signedNote, setSignedNote] = useState<string | null>(null)
  const [reportOn, setReportOn] = useState(() => reportEnabled())
  const [reportNote, setReportNote] = useState<string | null>(null)
  const [domainPass, setDomainPass] = useState('')
  const [domainNote, setDomainNote] = useState<string | null>(null)
  const [qqOn, setQqOn] = useState(() => qqEnabled())
  const [qqPass, setQqPass] = useState('')
  const [qqNote, setQqNote] = useState<string | null>(null)
  const [admin, setAdmin] = useState<AdminFacts | null>(null)

  // Asked once per open. Read-only: it is a GET that answers yes or 403.
  useEffect(() => {
    if (!client) return
    let cancelled = false
    queueMicrotask(() => {
      void (async () => {
        const facts = await observeServerAdmin(client, clientTokenSource(client), fetch, loadSession()?.oidc.issuer ?? null)
        if (!cancelled) setAdmin(facts)
      })()
    })
    return () => { cancelled = true }
  }, [client])

  return (
    <div
      className="tc-settings"
      // ONE size for every tab (operator, 2026-09-30: "give it a standard size
      // that doesn't change when you flip between menus"). The header and the
      // tabs hold still; only the body below them scrolls.
      role="dialog"
      aria-label="Options"
      aria-modal="true"
    >
      <div className="tc-settings-row tc-panel-head" data-inset="true">
        <strong>Options</strong>
        <button type="button" className="tc-pill" onClick={onClose}>Done</button>
      </div>

      {/* Interface Options is everyone's; the two after it ride the strip
          only for an account the server says administers it. */}
      <div className="tc-settings-tabs" role="tablist" aria-label="Options sections">
        <button type="button" role="tab" aria-selected={tab === 'interface'} onClick={() => setTab('interface')}>
          Interface Options
        </button>
        <button type="button" role="tab" aria-selected={tab === 'layout'} onClick={() => setTab('layout')}>
          Layout
        </button>
        {admin?.verdict === 'admin' && (
          <>
            <button type="button" role="tab" aria-selected={tab === 'server'} onClick={() => setTab('server')}>
              Server permissions
            </button>
            <button type="button" role="tab" aria-selected={tab === 'features'} onClick={() => setTab('features')}>
              Unfinished features
            </button>
          </>
        )}
      </div>
      <div className="tc-settings-body">
      {tab === 'layout' && (
        <div className="tc-settings-layout">
          <p className="tc-settings-note">
            Resize, lock and pin the panels by their dividers, and export your layout as a number to keep or share. Your layout is saved to your account.
          </p>
          <button type="button" className="tc-pill" onClick={onEditLayout}>
            Edit the layout
          </button>
        </div>
      )}
      {tab === 'interface' && client && <InterfaceOptions client={client} />}
      {tab === 'interface' && <ProvenanceSettings />}
      {tab === 'interface' && (
        <>
          {/* Where encryption went. Said here because this is where people
              will look for it, and a panel without it would read as
              encryption gone. */}
          <p className="tc-settings-note">
            Encryption, this sign-in and Log out are under <strong>Manage session</strong>, beside Options.
          </p>
          {admin === null && <p className="tc-settings-note">Checking what this account administers...</p>}
          {admin !== null && admin.verdict !== 'admin' && <p className="tc-settings-note">{admin.because}</p>}
        </>
      )}
      {tab === 'server' && admin?.verdict === 'admin' && client && (
        <>
          {/* Said out loud on the panel, because the honest answer to "make
              this show up for me only" is that it hides a VIEW. Every setting
              below is room state any member can read with any client. */}
          <p className="tc-settings-note">
            {admin.because} This hides the panel, not the information: everything in it is room
            state that any member of these rooms can read with any client.
          </p>
          <ServerPermissions client={client} />
        </>
      )}

      {tab === 'features' && (
        <>
          <h3 className="tc-settings-head">Unfinished features</h3>
          {/* This tab rides the strip, which only renders for admins -- so an
              ordinary account cannot reach it. That is a consequence of the
              strip's own rule, NOT a security boundary: the passphrase ships
              in the bundle and so does this panel. It is a speed bump, said
              plainly rather than dressed up. */}
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              Domain mode is not finished and is turned off for everyone. Turning it on here
              affects this browser only, so it can be worked on against the real site.
            </p>
            {domainOn ? (
              <>
                <p className="tc-settings-note">Domain mode is on for this browser.</p>
                <button
                  className="tc-pill"
                  type="button"
                  onClick={() => {
                    applyDomainOptIn(domainOptInStore, '', false)
                    setDomainOn(false)
                    setDomainNote('Off after a reload.')
                  }}
                >
                  Turn domain mode off
                </button>
              </>
            ) : (
              <div className="tc-settings-confirm">
                <input
                  className="tc-input"
                  type="password"
                  value={domainPass}
                  onChange={(e) => setDomainPass(e.target.value)}
                  placeholder="Passphrase"
                  aria-label="Domain mode passphrase"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  className="tc-pill"
                  type="button"
                  disabled={!domainPass.trim()}
                  onClick={() => {
                    const result = applyDomainOptIn(domainOptInStore, domainPass, true)
                    if (result === 'enabled') {
                      setDomainOn(true)
                      setDomainNote('On after a reload.')
                    } else {
                      setDomainNote('That passphrase is not right, or this browser refused to store the setting.')
                    }
                    setDomainPass('')
                  }}
                >
                  Turn domain mode on
                </button>
              </div>
            )}
            {domainNote && <p className="tc-settings-note tc-tone-warn">{domainNote}</p>}
            {/* Not cosmetic: App reads the answer once per mount, so a session
                that started without it has the control unrendered. */}
            <p className="tc-settings-note">A reload is needed either way.</p>
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              Waveboard is not finished: the emoji button opens the Waveboard panel with tabs. Its Clips tab makes a clip
              from a YouTube video with the Waveboard extension and posts it into the chat. Turning it on here affects this
              browser only.
            </p>
            <button
              className="tc-pill"
              type="button"
              onClick={() => {
                try {
                  if (waveboardOn) waveboardOptInStore.remove()
                  else waveboardOptInStore.write('1')
                  setWaveboardOn(!waveboardOn)
                  setWaveboardNote(waveboardOn ? 'Off after a reload.' : 'On after a reload.')
                } catch {
                  setWaveboardNote('This browser refused to store the setting, so nothing changed.')
                }
              }}
            >
              {waveboardOn ? 'Turn Waveboard off' : 'Turn Waveboard on'}
            </button>
            {waveboardNote && <p className="tc-settings-note tc-tone-warn">{waveboardNote}</p>}
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              The closed door is not finished: while signed out, this browser shows the sign-in and the encryption box
              in panels on a closed door instead of the usual welcome page. Turning it on here affects this browser only,
              and you see it only after you log out. To see it now without logging out, use Show me the door.
            </p>
            <button
              className="tc-pill"
              type="button"
              onClick={() => {
                try {
                  if (doorOn) doorOptInStore.remove()
                  else doorOptInStore.write('1')
                  setDoorOn(!doorOn)
                  setDoorNote(doorOn ? 'Off. The usual welcome page shows after you log out.' : 'On. You see it after you log out, or now with Show me the door.')
                } catch {
                  setDoorNote('This browser refused to store the setting, so nothing changed.')
                }
              }}
            >
              {doorOn ? 'Turn the closed door off' : 'Turn the closed door on'}
            </button>
            {' '}
            <button className="tc-pill" type="button" onClick={showDoorPreview}>
              Show me the door
            </button>
            {doorNote && <p className="tc-settings-note tc-tone-warn">{doorNote}</p>}
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              Zero mode is not finished: the 0 button beside Hard refresh stops Technetium writing anything to this device
              while it is on. Turning it on here affects this browser only.
            </p>
            <button
              className="tc-pill"
              type="button"
              onClick={() => {
                try {
                  if (zeroOn) zeroOptInStore.remove()
                  else zeroOptInStore.write('1')
                  setZeroOn(!zeroOn)
                  setZeroNote(zeroOn ? 'Off after a reload.' : 'On after a reload.')
                } catch {
                  setZeroNote('This browser refused to store the setting, so nothing changed.')
                }
              }}
            >
              {zeroOn ? 'Turn Zero mode off' : 'Turn Zero mode on'}
            </button>
            {zeroNote && <p className="tc-settings-note tc-tone-warn">{zeroNote}</p>}
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              Replace picture is not finished: the booru does not take the new version yet, so the message changes and
              the booru post does not. Turning it on here affects this browser only.
            </p>
            <button
              className="tc-pill"
              type="button"
              onClick={() => {
                try {
                  if (replaceOn) replaceOptInStore.remove()
                  else replaceOptInStore.write('1')
                  setReplaceOn(!replaceOn)
                  setReplaceNote(replaceOn ? 'Off after a reload.' : 'On after a reload.')
                } catch {
                  setReplaceNote('This browser refused to store the setting, so nothing changed.')
                }
              }}
            >
              {replaceOn ? 'Turn Replace picture off' : 'Turn Replace picture on'}
            </button>
            {replaceNote && <p className="tc-settings-note tc-tone-warn">{replaceNote}</p>}
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              Signed devices only is not finished: with it on, this browser shares and reads private messages only with
              devices their owner has confirmed, and stops before you send to someone whose identity changed. People
              who have not finished setting up encryption cannot read you. Turning it on here affects this browser only.
            </p>
            <button
              className="tc-pill"
              type="button"
              onClick={() => {
                try {
                  if (signedOn) signedDevicesOptInStore.remove()
                  else signedDevicesOptInStore.write('1')
                  setSignedOn(!signedOn)
                  setSignedNote(signedOn ? 'Off after a reload.' : 'On after a reload.')
                } catch {
                  setSignedNote('This browser refused to store the setting, so nothing changed.')
                }
              }}
            >
              {signedOn ? 'Turn Signed devices only off' : 'Turn Signed devices only on'}
            </button>
            {signedNote && <p className="tc-settings-note tc-tone-warn">{signedNote}</p>}
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              Report a message is not finished: a report reaches the server, and nothing brings it to the moderators'
              room yet. Turning it on here affects this browser only.
            </p>
            <button
              className="tc-pill"
              type="button"
              onClick={() => {
                try {
                  if (reportOn) reportOptInStore.remove()
                  else reportOptInStore.write('1')
                  setReportOn(!reportOn)
                  setReportNote(reportOn ? 'Off after a reload.' : 'On after a reload.')
                } catch {
                  setReportNote('This browser refused to store the setting, so nothing changed.')
                }
              }}
            >
              {reportOn ? 'Turn Report a message off' : 'Turn Report a message on'}
            </button>
            {reportNote && <p className="tc-settings-note tc-tone-warn">{reportNote}</p>}
          </div>
          <div className="tc-settings-optin">
            <p className="tc-settings-note">
              QuickQueue is not finished: it shows a folder of pictures on this device and opens them full screen, and
              does not post yet. Turning it on here affects this browser only.
            </p>
            {qqOn ? (
              <>
                <p className="tc-settings-note">QuickQueue is on for this browser.</p>
                <button
                  className="tc-pill"
                  type="button"
                  onClick={() => {
                    applyQqOptIn(qqOptInStore, '', false)
                    setQqOn(false)
                    setQqNote('Off after a reload.')
                  }}
                >
                  Turn QuickQueue off
                </button>
              </>
            ) : (
              <div className="tc-settings-confirm">
                <input
                  className="tc-input"
                  type="password"
                  value={qqPass}
                  onChange={(e) => setQqPass(e.target.value)}
                  placeholder="Passphrase"
                  aria-label="QuickQueue passphrase"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  className="tc-pill"
                  type="button"
                  disabled={!qqPass.trim()}
                  onClick={() => {
                    const result = applyQqOptIn(qqOptInStore, qqPass, true)
                    if (result === 'enabled') {
                      setQqOn(true)
                      setQqNote('On after a reload.')
                    } else {
                      setQqNote('That passphrase is not right, or this browser refused to store the setting.')
                    }
                    setQqPass('')
                  }}
                >
                  Turn QuickQueue on
                </button>
              </div>
            )}
            {qqNote && <p className="tc-settings-note tc-tone-warn">{qqNote}</p>}
          </div>
        </>
      )}
      </div>
    </div>
  )
}
