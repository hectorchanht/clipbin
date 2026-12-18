# Live-verify slow buttons (design-lint T28)

**When:** after any deploy that touches a button which waits on a request
(save, delete, download, sign out, checkout), and before calling T28 work done.

**Rule:** Dawn-App-Playbook §E: a slow button is disabled AND shows a spinner
in its own place until the reply is back. In Clipbin this is Astryx
`isLoading` (spinner + `aria-busy` + `aria-disabled`) or AlertDialog
`isActionLoading`. Pure clipboard writes are instant and carry
`design-lint: skip T28`.

## Steps
1. Static + rendered lint: `node ~/agent-board/tools/design-lint/lint.js check .`
   (T28 must be PASS).
2. Unit seam: `npx vitest run src/Components/SlowButtons.test.jsx`.
3. Live probe on the deploy:
   `npm run live:t28 -- https://<deploy>.rushbin.pages.dev/` (preview, before
   moving `main`), then `npm run live:t28` (production, https://clipbin.lol/).
   It holds the clipboard read and the image fetch open, clicks Save clipboard
   and Download image, and exits 1 unless each shows aria-busy + aria-disabled +
   a spinner, with the other image actions disabled.

The Pages project is named `rushbin`: the per-deploy preview URL is in the
Cloudflare Pages check on the commit (GitHub check-runs API).

script: scripts/live-t28-probe.mjs
