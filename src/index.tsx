import { ColorModeScript } from "@chakra-ui/react"
import * as React from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import "./index.css"
// Astryx (fleet optimization wave step 5): the compiled StyleX sheet +
// the Dawn theme load AFTER the app sheet — cascade layers give
// later-declared layers higher priority, so Astryx component classes
// are never stripped by app-level styles (the pilot's make-or-break
// rule). The scope sheet (brand mapping + mode following) loads last.
import "@astryxdesign/core/astryx.css"
import "@dawn-studio/astryx-theme/theme.css"
import "./theme/astryx-scope.css"
import { initAnalytics } from "./libs/analytics"
import reportWebVitals from "./reportWebVitals"

// PostHog product analytics — browser-only init (the module guards itself).
initAnalytics()

const WELCOME_MESSAGE = `
██████╗ ██╗   ██╗███████╗██╗  ██╗
██╔══██╗██║   ██║██╔════╝██║  ██║
██████╔╝██║   ██║███████╗███████║
██╔══██╗██║   ██║╚════██║██╔══██║
██║  ██║╚██████╔╝███████║██║  ██║
╚═╝  ╚═╝ ╚═════╝ ╚══════╝╚═╝  ╚═╝
      ██████╗ ██╗███╗   ██╗      
      ██╔══██╗██║████╗  ██║      
█████╗██████╔╝██║██╔██╗ ██║█████╗
╚════╝██╔══██╗██║██║╚██╗██║╚════╝
      ██████╔╝██║██║ ╚████║      
      ╚═════╝ ╚═╝╚═╝  ╚═══╝      


https://github.com/hectorchanht/rushbin-clipboard
`;

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ColorModeScript />
    <App />
  </React.StrictMode>,
)

// The PWA service worker (/sw.js in public/) is registered from
// index.html. The CRA template's serviceWorker.unregister() call was
// removed so it doesn't unregister that worker on every boot.

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
console.log(WELCOME_MESSAGE);
reportWebVitals()
