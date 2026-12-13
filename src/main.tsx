import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Compound design tokens -- CSS custom properties for color, spacing, typography,
// plus automatic light/dark theming via prefers-color-scheme. Imported once here
// so every Compound component (and our own CSS using cpd-* vars) inherits them.
import '@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css'

// Fonts Compound expects: Inter (UI) and Inconsolata (monospace). Only the
// weights we actually use, to keep the bundle lean.
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inconsolata/400.css'

// Space Grotesk: the "techy but highly readable" UI face for the room list,
// surfaced as the CSS var --tc-ui-font so a future settings UI can swap it.
import '@fontsource/space-grotesk/400.css'
import '@fontsource/space-grotesk/500.css'
import '@fontsource/space-grotesk/600.css'
import '@fontsource/space-grotesk/700.css'

// IBM Plex: TEMPORARY with the ?font= review aid (ui/reviewCompare.ts) until
// the Developer picks. The same fontsource 5.3.0 files the domain serves
// (byte-identical); bundled onto this origin like the faces above, and a face
// is only downloaded when something on the page uses it.
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/400-italic.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'

import './index.css'
// Formant last, and canon before the bridge. Two orderings matter here:
// formant-tokens.css must define --mod-* before the bridge reads them, and
// both must follow index.css, whose prefers-color-scheme block redefines the
// same local names -- a media query adds no specificity, so the later file
// wins and the local cool-grey palette would otherwise survive untranslated.
import './formant-tokens.css'
import './formant-bridge.css'
import App from './App.tsx'
import { ClientProvider } from './client/ClientContext'
import { CryptoArrivalHost } from './onboarding/CryptoArrivalHost'
import { SpaceProvider } from './ui/SpaceProvider'
import { handleStepUpCallback } from './client/adminStepUp'
import { applyReviewCompares } from './ui/reviewCompare'

// TEMPORARY (#1367 item 7): ?case=upper|lower for the Developer to compare.
applyReviewCompares()
import { bootWantsZero, bootZero } from './client/zeroBoot'

// The administrator step-up's pop-up lands here with its code: it hands the
// code to the window that asked and closes, and starts no app (adminStepUp.ts).
// Zero mode starts here, before anything opens storage (client/zeroBoot.ts).
if (!handleStepUpCallback()) {
  const host = document.getElementById('root')!
  const render = () => createRoot(host).render(
    <StrictMode>
      <ClientProvider>
        <SpaceProvider>
          <App />
        </SpaceProvider>
        <CryptoArrivalHost />
      </ClientProvider>
    </StrictMode>,
  )
  if (bootWantsZero()) void bootZero(host, render)
  else render()
}
