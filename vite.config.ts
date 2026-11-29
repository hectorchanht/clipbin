import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

// Vite replaced react-scripts (CRA) in the React 19 wave (2026-11-29):
// CRA has no React 19 path. The build output dir stays "build" so the
// Cloudflare Pages contract (wrangler.toml pages_build_output_dir and
// the dashboard build command `npm run build`) is unchanged.
export default defineConfig({
  plugins: [react()],
  // Keep the CRA-era REACT_APP_* env names working (PostHog key/host
  // overrides are set under those names in the Pages dashboard).
  envPrefix: ["VITE_", "REACT_APP_"],
  build: {
    outDir: "build",
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/setupTests.ts",
    // tests/ belongs to `npm run test:auth` (node --test) — not vitest.
    exclude: ["**/node_modules/**", "**/build/**", "tests/**"],
    // The App render tests carry an explicit 20 s budget in-file (they
    // render the full Chakra tree in jsdom); match it at suite level.
    testTimeout: 20000,
  },
})
