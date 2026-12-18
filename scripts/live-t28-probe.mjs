#!/usr/bin/env node
// Live T28 probe (Dawn-App-Playbook §E "Slow buttons show a spinner").
// Opens a deployed Clipbin page in headless Chrome (via the board's
// live-eval tool), holds each request open, clicks the slow buttons and
// checks each one shows a spinner in place + aria-busy + aria-disabled.
// Exit 1 if any check misses. Read-only: it only seeds this headless
// profile's localStorage with one 1×1 image; nothing reaches the server.
//
//   node scripts/live-t28-probe.mjs [url]     (default https://clipbin.lol/)
//
// Runbook (internal, agent-board): docs/runbooks/clipbin-live-verify-slow-buttons.md
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] || 'https://clipbin.lol/';
const liveEval = process.env.LIVE_EVAL || join(homedir(), 'agent-board/tools/live-eval/live-eval.js');

// Runs inside the page. Seeds one local image, loads the app in a
// same-origin iframe (a reload would end the evaluation), then probes.
const PROBE = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  localStorage.setItem('clipbin-images', JSON.stringify([{ id: 0, dataUrl: px, mime: 'image/png', size_bytes: 68, width: 1, height: 1, created_at: new Date().toISOString(), user_id: 'localStorage' }]));
  localStorage.setItem('clipbin-images-id', '1');
  const f = document.createElement('iframe'); f.style.cssText = 'width:390px;height:800px'; f.src = location.href;
  document.body.appendChild(f);
  await new Promise(r => f.onload = r);
  const d = () => f.contentDocument, w = f.contentWindow;
  const q = l => d().querySelector('button[aria-label="' + l + '"]');
  const st = l => { const b = q(l); return b ? { busy: b.getAttribute('aria-busy') === 'true', disabled: b.getAttribute('aria-disabled') === 'true', spinner: !!b.querySelector('[role=progressbar]') } : null; };
  const out = {};
  for (let i = 0; i < 60 && !q('Save clipboard'); i++) await sleep(150);
  // 1. Save clipboard: the clipboard read never answers.
  Object.defineProperty(w.navigator, 'clipboard', { value: { readText: () => new Promise(() => {}) }, configurable: true });
  q('Save clipboard').click(); await sleep(300);
  out.saveClipboard = st('Save clipboard');
  // 2. Image download: fetch never answers.
  for (let i = 0; i < 60 && !d().querySelector('img[loading=lazy]'); i++) await sleep(150);
  const img = d().querySelector('img[loading=lazy]');
  if (!img) return JSON.stringify({ error: 'no image thumbnail rendered' });
  img.click(); await sleep(600);
  if (!q('Download image')) return JSON.stringify({ error: 'image dialog did not open' });
  w.fetch = () => new Promise(() => {});
  q('Download image').click(); await sleep(300);
  out.download = st('Download image');
  out.copyWhileBusy = st('Copy image');
  out.deleteWhileBusy = st('Delete image');
  return JSON.stringify(out);
})()`;

let raw;
try {
  raw = execFileSync('node', [liveEval, url, '390', PROBE], { encoding: 'utf8', timeout: 120000 }).trim().split('\n').pop();
} catch (e) {
  console.error(`live-t28-probe: live-eval failed: ${e.message}`);
  process.exit(1);
}
let r = JSON.parse(raw);
if (typeof r === 'string') r = JSON.parse(r);
if (r.error) { console.error(`live-t28-probe: FAIL ${url}: ${r.error}`); process.exit(1); }

const fails = [];
for (const k of ['saveClipboard', 'download']) {
  const s = r[k];
  if (!s || !s.busy || !s.disabled || !s.spinner) fails.push(`${k}: ${JSON.stringify(s)} — needs aria-busy + aria-disabled + spinner while pending`);
}
for (const k of ['copyWhileBusy', 'deleteWhileBusy']) {
  if (!r[k] || !r[k].disabled) fails.push(`${k}: ${JSON.stringify(r[k])} — other image actions must be disabled while one runs`);
}
console.log(JSON.stringify(r));
if (fails.length) { console.error(`live-t28-probe: FAIL ${url}\n  ${fails.join('\n  ')}`); process.exit(1); }
console.log(`live-t28-probe: PASS ${url}`);
