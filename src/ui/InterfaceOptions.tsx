import type { MatrixClient } from 'matrix-js-sdk'
import { useInterfacePrefs } from '../client/interfaceStore'
import { useTickerKept } from './tickerKept'
import { useTagPillBorder } from './tagPillBorder'
import { useMediaTagPrefs } from './mediaTagSettings'
import {
  DEFAULT_PREFS,
  SPACING_DEFAULT,
  SPACING_MAX,
  SPACING_MIN,
  TONES,
  TONE_DEFAULT_HEX,
  TONE_LABEL,
  clampSpacing,
  dmMountOf,
  normalizeHex,
  phoneNav,
  samePrefs,
  type ChatMode,
} from '../client/interfacePrefs'

// Settings -> Interface Options (INTERFACE_OPTIONS IO7-IO11): how the
// conversation is drawn. Every control here writes account data at once and
// shows the change at once, so the timeline behind the panel is the preview;
// what is chosen follows the person to every device until they reset it.

// Where the DM window opens (TC_PANELS 3, board #1896). Side by side is the
// default; a window too narrow for two chats opens it on top regardless.
const DM_MOUNTS: { id: 'side' | 'top'; label: string; detail: string }[] = [
  { id: 'side', label: 'Side by side', detail: 'A direct message opens to the right of the chat, so both conversations are in view.' },
  { id: 'top', label: 'On top', detail: 'A direct message opens across the top of the chat.' },
]

const MODES: { id: ChatMode; label: string; detail: string }[] = [
  { id: 'bubbles', label: 'Bubbles', detail: 'Avatars, names and speech bubbles.' },
  { id: 'irc', label: 'IRC style', detail: 'One line per message: <name> and the words. Pictures are links to their booru posts.' },
]

export function InterfaceOptions({ client }: { client: MatrixClient }) {
  const { prefs, update } = useInterfacePrefs(client)
  // Its own account data, not one of these prefs, so the reset below leaves
  // it alone: it is the same choice as the ticker's own Keep open / Close.
  const [tickerKept, setTickerKept] = useTickerKept(client)
  // Its own account data too (tagPillEcho.ts), for the same reason.
  const [tagBorder, setTagBorder] = useTagPillBorder(client)
  const tagPrefs = useMediaTagPrefs()
  const bubbles = prefs.mode === 'bubbles'
  const atDefaults = samePrefs(prefs, DEFAULT_PREFS)
  const nav = phoneNav(prefs)

  return (
    <div className="tc-io">
      <h3 className="tc-settings-head">Chat style</h3>
      <div className="tc-io-modes" role="radiogroup" aria-label="Chat style">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            className="tc-io-mode"
            aria-checked={prefs.mode === m.id}
            onClick={() => update((p) => ({ ...p, mode: m.id }))}
          >
            <strong>{m.label}</strong>
            <span>{m.detail}</span>
          </button>
        ))}
      </div>

      <fieldset className="tc-io-bubbles" disabled={!bubbles}>
        <legend className="tc-settings-head">Bubbles</legend>
        {!bubbles && (
          <p className="tc-settings-note">
            IRC style draws every message the same way, close together. These apply when the chat style is Bubbles.
          </p>
        )}

        <label className="tc-io-check">
          <input
            id="tc-io-styled"
            type="checkbox"
            checked={prefs.styled}
            onChange={(e) => {
              const styled = e.target.checked
              update((p) => ({ ...p, styled }))
            }}
          />
          <span>
            Styled bubbles
            <span className="tc-settings-note"> -- a shout, a thought and a question each get their own shape.</span>
          </span>
        </label>

        <div className="tc-io-colors">
          {TONES.map((tone) => {
            const picked = prefs.colors[tone]
            const shown = picked ?? TONE_DEFAULT_HEX[tone]
            // Off, every line is the plain bubble, so only Plain's colour is seen.
            const unseen = !prefs.styled && tone !== 'standard'
            return (
              <div key={tone} className="tc-io-color" data-unseen={unseen ? 'true' : undefined}>
                <input
                  id={`tc-io-color-${tone}`}
                  type="color"
                  value={shown}
                  aria-label={`${TONE_LABEL[tone]} bubble colour`}
                  onChange={(e) => {
                    const hex = normalizeHex(e.target.value)
                    if (hex === null) return
                    update((p) => ({ ...p, colors: { ...p.colors, [tone]: hex } }))
                  }}
                />
                <label htmlFor={`tc-io-color-${tone}`}>{TONE_LABEL[tone]}</label>
                <button
                  type="button"
                  className="tc-pill"
                  disabled={!picked}
                  title={picked ? 'Back to the default colour' : 'This is the default colour'}
                  onClick={() =>
                    update((p) => {
                      const colors = { ...p.colors }
                      delete colors[tone]
                      return { ...p, colors }
                    })
                  }
                >
                  Reset
                </button>
              </div>
            )
          })}
        </div>

        <div className="tc-io-spacing">
          <label htmlFor="tc-io-spacing">Space between messages</label>
          <input
            id="tc-io-spacing"
            type="range"
            min={SPACING_MIN}
            max={SPACING_MAX}
            step={1}
            value={prefs.spacing}
            onChange={(e) => {
              const spacing = clampSpacing(Number(e.target.value))
              update((p) => ({ ...p, spacing }))
            }}
          />
          <output htmlFor="tc-io-spacing">
            {prefs.spacing}px{prefs.spacing === SPACING_DEFAULT ? ' (default)' : ''}
          </output>
        </div>
      </fieldset>

      <fieldset className="tc-io-phone">
        <legend className="tc-settings-head">Phone navigation</legend>
        <p className="tc-settings-note">
          On a screen that shows one panel at a time: how you move between the rooms, the chat and the members. At least one stays on.
        </p>
        <label className="tc-io-check">
          <input
            id="tc-io-swipe"
            type="checkbox"
            checked={nav.swipe}
            disabled={nav.swipe && !nav.tabs}
            onChange={(e) => {
              const swipe = e.target.checked
              update((p) => ({ ...p, swipe, panelTabs: swipe ? p.panelTabs : true }))
            }}
          />
          <span>
            Swipe between panels
            <span className="tc-settings-note"> -- slide a finger sideways to bring in the next panel.</span>
          </span>
        </label>
        <label className="tc-io-check">
          <input
            id="tc-io-tabs"
            type="checkbox"
            checked={nav.tabs}
            disabled={nav.tabs && !nav.swipe}
            onChange={(e) => {
              const panelTabs = e.target.checked
              update((p) => ({ ...p, panelTabs, swipe: panelTabs ? p.swipe : true }))
            }}
          />
          <span>
            Tabs on the panel edges
            <span className="tc-settings-note"> -- the small tabs at the sides of the screen. Wider screens always show them.</span>
          </span>
        </label>
      </fieldset>

      <fieldset className="tc-io-dmdrop">
        <legend className="tc-settings-head">Direct messages</legend>
        {/* Where the DM window opens (TC_PANELS 3): side by side unless the
            person chose the top; null reads as side (dmMountOf). An open DM
            moves there at once (SpaceProvider). */}
        <div className="tc-io-modes" role="radiogroup" aria-label="Where a direct message opens">
          {DM_MOUNTS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              className="tc-io-mode"
              aria-checked={dmMountOf(prefs) === m.id}
              onClick={() => update((p) => ({ ...p, dmMount: m.id }))}
            >
              <strong>{m.label}</strong>
              <span>{m.detail}</span>
            </button>
          ))}
        </div>
        <label className="tc-io-check">
          <input
            id="tc-io-dmdrop"
            type="checkbox"
            checked={prefs.dmDropConfirm}
            onChange={(e) => {
              const dmDropConfirm = e.target.checked
              update((p) => ({ ...p, dmDropConfirm }))
            }}
          />
          <span>
            Ask before a dropped person becomes a DM
            <span className="tc-settings-note"> -- drag anyone's picture onto your direct messages to talk to them. A conversation you already have just opens.</span>
          </span>
        </label>
      </fieldset>

      <fieldset className="tc-io-ticker">
        <legend className="tc-settings-head">Ticker</legend>
        <label className="tc-io-check">
          <input
            id="tc-io-ticker-kept"
            type="checkbox"
            checked={tickerKept}
            onChange={(e) => setTickerKept(e.target.checked)}
          />
          <span>
            Keep the ticker open
            <span className="tc-settings-note"> -- otherwise it opens above the chat box when there is news, crosses a few times, and closes.</span>
          </span>
        </label>
      </fieldset>

      <fieldset className="tc-io-tags">
        <legend className="tc-settings-head">Tags</legend>
        {/* Was the tag button at the top right of the room header (Developer
            2026-12-13, #1367: "can move into settings"). The same stored value
            (mediaTagSettings.ts, this browser), so nobody's choice is lost; a
            picture's own show/hide pin still overrides it. */}
        <label className="tc-io-check">
          <input
            id="tc-io-tags-shown"
            type="checkbox"
            checked={tagPrefs.enabled}
            onChange={(e) => tagPrefs.setEnabled(e.target.checked)}
          />
          <span>
            Show tags on pictures
            <span className="tc-settings-note"> -- under every picture, in every room. A picture you showed or hid by hand keeps its own choice.</span>
          </span>
        </label>
        <label className="tc-io-check">
          <input
            id="tc-io-tag-border"
            type="checkbox"
            checked={tagBorder}
            onChange={(e) => setTagBorder(e.target.checked)}
          />
          <span>
            Tag borders
            <span className="tc-settings-note"> -- an edge around every tag. Off, tags are soft tiles.</span>
          </span>
        </label>
      </fieldset>

      <div className="tc-io-reset">
        <button type="button" className="tc-pill" disabled={atDefaults} onClick={() => update(() => DEFAULT_PREFS)}>
          Reset all to defaults
        </button>
        <p className="tc-settings-note">Saved to your account, so these follow you to every device.</p>
      </div>
    </div>
  )
}
