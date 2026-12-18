---
name: fix-sole-credit-copy
description: Fix published copy that gives one person sole credit while git history shows AI (Claude Code) co-authors.
symptoms:
  - "credit sweep (agent-board tools/residence-lint/sweep.js --rule credit) reports contradicts-history: sole credit to Hector Chan"
  - "copy says \"built by one creator\" / \"I built\" with no AI co-credit"
---

# Fix sole-credit copy (conv-556)

Rule: Dawn-App-Playbook §G "Credit from commit details" — a credit claim must match the commit
details; sole credit is wrong when another identity holds >= 5% of commits.

1. Find the hits: `node ~/agent-board/tools/residence-lint/sweep.js --rule credit <repo>`.
2. Find where the line is generated before editing it:
   - Clipbin: the footer tagline is a prop in `dawn-chrome.json`; edit it there, then
     `npm run chrome:sync` (the shared component at dawnstudio.app/lib/dawn-chrome/v1 regenerates
     `src/chrome/dawn-chrome.html`), then `npm run chrome:check`.
   - Other apps keep their own string (moneyrate `whyFree`, openmusic-genius `src/lib/i18n/*.ts`
     `whyFree`, realufo `worker/lib/about.ts`): there is no shared generator for this line, so each
     repo is fixed in its own source.
3. Wording that passes: "built by one creator with AI, for himself first and for everyone, free"
   (any "with AI" / "+ AI" / "working with AI" / 與 AI co-credit). Test a candidate before editing:
   `echo "<line>" | node ~/agent-board/tools/residence-lint/credit.js --repo <repo> -` → PASS.
4. Add a seam test that fails if the sole-credit line returns (clipbin:
   `src/Components/DawnChrome.test.jsx` "footer tagline credits the AI co-builder").
5. Re-run the sweep → 0 hits; push; live-verify the deployed page shows the new line
   (`curl -s <url> | grep "one creator with AI"`; for a SPA, grep the built JS bundle).
6. First-person copy in Hector's own voice (hectorchan.com blog) is not reworded without him:
   he picks reword ("I built … with Claude Code") or an override on record
   (`override: { by: "Hector", record, reason }` in the post's `.credit.json`).
