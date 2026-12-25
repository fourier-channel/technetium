// Dev harness for the Tags popup (board post 3708). Served by the dev server
// at tools/visual/tags-harness.html; not an entry of the production build.
//
// It mounts the REAL tag line (TagBubble) or chip (TagChip), and so the real
// AnchoredPopup and TagPanel, with MADE-UP tags: no account, no homeserver,
// no booru. The media id is unknown to the tag store, so refreshBooruTags is
// a no-op and nothing leaves the page. Instead the harness plays the live
// read itself, 1.2 s after the opener is pressed, the way a real one lands
// after the popup opens: the rating arrives, six tags are recategorised from
// general to creator, character and series, two are added and one removed.
//
//   ?view=bubble|chip   which opener
//   ?at=top|bottom      where it sits; bottom is where the newest picture in
//                       a chat is, and makes the popup slide up to fit
import '@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '../index.css'
import '../formant-tokens.css'
import '../formant-bridge.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TagsHarness } from './TagsHarness'

// Mounted once the faces are in: the app loads them at start, long before
// any popup opens, and a face swapping in mid-measure is not the popup moving.
// Every face the panel can use is loaded before mount: fonts.ready only waits
// for faces already requested, and a face first requested by the popup swaps
// in a frame later and moves every pill (seen in Firefox, board post 3708).
const faces = ['400 12px "IBM Plex Sans"', '500 12px "IBM Plex Sans"', '600 12px "IBM Plex Sans"', '400 12px "IBM Plex Mono"', '500 12px "IBM Plex Mono"']
void Promise.all(faces.map((f) => document.fonts.load(f, 'a1'))).then(() => document.fonts.ready).then(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><TagsHarness /></StrictMode>)
})
