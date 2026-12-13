import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Compound design tokens -- CSS custom properties for color, spacing, typography,
// plus automatic light/dark theming via prefers-color-scheme. Imported once here
// so every Compound component (and our own CSS using cpd-* vars) inherits them.
import '@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css'

// IBM Plex, the one face (Developer 2026-12-13, board #1373: "Go with Plex
// for everything"): Sans for the chrome and message text, Mono the only mono,
// named by formant's --mod-face / --mod-face-data. The same fontsource 5.3.0
// files the public site self-hosts, byte for byte; bundled onto this origin.
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/400-italic.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'

// Space Grotesk and Inter are no longer any of Tc's faces. They stay ONLY as
// two of the name faces a person may choose for their own look
// (client/look.ts LOOK_FONTS, [data-name-font] in index.css): other people
// chose them, so they are not withdrawn silently. A face downloads only when
// someone's name on screen uses it.
import '@fontsource/space-grotesk/600.css'
import '@fontsource/inter/600.css'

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
