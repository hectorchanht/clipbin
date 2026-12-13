// End-to-end check of encrypted share links (+ optional Pro) in a real
// headless Chrome, no dependencies (Chrome DevTools Protocol over Node's
// WebSocket). Point it at any deployment:
//
//   node tests/e2e/share-pro.e2e.mjs https://clipbin.lol
//   node tests/e2e/share-pro.e2e.mjs http://localhost:8799        # wrangler pages dev
//
// Pro leg (only where you control the webhook secret, i.e. local/preview):
//   E2E_WEBHOOK_SECRET=whsec_... E2E_USER_ID=<users.id> E2E_SESSION=<raw session token> node ...
//
// Prints one line per step and `e2e ok` at the end; exits non-zero on the
// first failure. It creates real share links (10-minute, burn-after-read)
// and burns them itself.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BASE = (process.argv[2] || 'http://localhost:8799').replace(/\/$/, '');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SECRET = `e2e-secret-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (m) => console.log('✔ ' + m);
function fail(m) { throw new Error(m); }

async function cdp() {
  if (!existsSync(CHROME)) fail('Chrome not found at ' + CHROME);
  const dir = mkdtempSync(path.join(tmpdir(), 'clipbin-e2e-'));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
  }
  if (!target) fail('Chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); }
  };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pending.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => pending.has(i) && (pending.delete(i), j(new Error('timeout ' + method))), 15000); });
  const close = () => { try { ws.close(); } catch {} proc.kill('SIGKILL'); setTimeout(() => rmSync(dir, { recursive: true, force: true }), 500); };
  return { send, close };
}

async function main() {
  const { send, close } = await cdp();
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) fail('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const waitFor = async (expr, what, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = await evaluate(expr).catch(() => null); if (v) return v; await sleep(200); }
    fail('timed out waiting for ' + what);
  };
  // about:blank first: a fresh load every time, like opening the link in a new tab.
  const goto = async (url) => { await send('Page.navigate', { url: 'about:blank' }); await sleep(100); await send('Page.navigate', { url }); await sleep(300); await waitFor('document.readyState === "complete"', 'load of ' + url); };
  const click = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  try {
    await send('Page.enable');
    await send('Runtime.enable');

    // 1. A signed-out user with one local clip.
    await goto(BASE + '/');
    await evaluate(`localStorage.setItem('clipbin-data', JSON.stringify([{ id: 1, val: ${JSON.stringify(SECRET)}, created_at: new Date().toISOString() }])); localStorage.setItem('clipbin-id', '1'); true`);
    if (process.env.E2E_SESSION) {
      const u = new URL(BASE);
      await send('Network.setCookie', { name: 'clipbin_session', value: process.env.E2E_SESSION, domain: u.hostname, path: '/', secure: u.protocol === 'https:', httpOnly: true });
    }
    if (process.env.E2E_SESSION) {
      // Signed in, the list comes from the cloud: save the clip there.
      const st = await evaluate(`fetch('/api/clips', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ val: ${JSON.stringify(SECRET)} }) }).then(r => r.status)`);
      if (st >= 300) fail('could not save the cloud clip: ' + st);
    }
    await goto(BASE + '/');
    // Record every request body the page sends, to prove the plaintext never leaves the browser.
    await evaluate(`(() => { window.__bodies = []; const f = window.fetch; window.fetch = (u, i) => { window.__bodies.push(String(u) + ' ' + (i && i.body ? String(i.body) : '')); return f(u, i); }; return true; })()`);
    await waitFor(`[...document.querySelectorAll('textarea')].some(t => t.value === ${JSON.stringify(SECRET)}) && !!document.querySelector('[aria-label="Share as a private link"]')`, 'share button on the clip row');
    step('app loads; clip row has a Share button');

    // 2. Free plan: 30-day expiry is shown but locked behind Pro.
    await click('[aria-label="Share as a private link"]');
    await waitFor(`[...document.querySelectorAll('button')].some(b => /30 days/.test(b.textContent))`, 'share dialog');
    const proUser = Boolean(process.env.E2E_SESSION && process.env.E2E_WEBHOOK_SECRET);
    if (!proUser) {
      const locked = await evaluate(`[...document.querySelectorAll('button')].some(b => /30 days · Pro/.test(b.textContent))`);
      if (!locked) fail('30-day option is not marked Pro for a free user');
      step('free user sees 30-day links marked Pro');
    }

    // 3. Create a 10-minute burn-after-read link.
    await evaluate(`[...document.querySelectorAll('button')].find(b => /^10 min/.test(b.textContent.trim())).click(); true`);
    await sleep(200);
    await click('[aria-label="Create link"]');
    const link = await waitFor(`(() => { const i = [...document.querySelectorAll('input')].find(x => x.value.includes('/s#')); return i && i.value; })()`, 'the created link');
    const u = new URL(link);
    if (u.pathname !== '/s' || u.search) fail('link has server-visible parts: ' + link);
    const bodies = await evaluate('window.__bodies.join("\\n")');
    if (!bodies.includes('/api/shares')) fail('no POST /api/shares seen');
    if (bodies.includes(SECRET)) fail('PLAINTEXT LEFT THE BROWSER');
    const key = u.hash.split('.')[1];
    if (bodies.includes(key)) fail('KEY LEFT THE BROWSER');
    step('link created; request carried ciphertext only (no plaintext, no key): ' + u.origin + '/s#…');

    // 4. Opening without the key fragment gives a clear error, burns nothing.
    await goto(u.origin + '/s');
    await waitFor(`document.querySelector('[data-testid="share-view"]')?.dataset.state === 'badlink'`, 'bad-link state');
    step('a link missing its #key explains itself');

    // 5. The recipient opens it: metadata first, nothing burned until "Show".
    await goto(link);
    await waitFor(`document.querySelector('[data-testid="share-view"]')?.dataset.state === 'ready'`, 'ready state');
    const metaStatus = await evaluate(`fetch('/api/shares/${u.hash.slice(1).split('.')[0]}').then(r => r.status)`);
    if (metaStatus !== 200) fail('link burned before Show was pressed');
    await click('[aria-label="Show the clip"]');
    await waitFor(`document.querySelector('[data-testid="share-view"]')?.dataset.state === 'open'`, 'open state');
    const shown = await evaluate(`document.querySelector('textarea').value`);
    if (shown !== SECRET) fail('decrypted text mismatch: ' + shown);
    step('recipient decrypts the exact text in the browser');

    // 6. Burn after reading.
    await goto(link);
    await waitFor(`document.querySelector('[data-testid="share-view"]')?.dataset.state === 'gone'`, 'gone state after first view');
    step('second open: link is gone (burned after reading)');

    // 7. Pro dialog states its price.
    await goto(BASE + '/');
    await waitFor(`!!document.querySelector('[aria-label="More options"]')`, 'header menu');
    await click('[aria-label="More options"]');
    await waitFor(`!!document.querySelector('[aria-label="Clipbin Pro"]')`, 'Pro menu item');
    await click('[aria-label="Clipbin Pro"]');
    const dlg = await waitFor(`(() => { const d = [...document.querySelectorAll('dialog, [role="dialog"]')].map(x => x.textContent).join(' '); return /Clipbin Pro/.test(d) && d; })()`, 'Pro dialog');
    if (!proUser && !/US\$3\.99\/mo/.test(dlg)) fail('Pro dialog does not show US$3.99/mo: ' + dlg.slice(0, 200));
    const billing = await evaluate(`fetch('/api/billing').then(r => r.json())`);
    step(`Pro dialog shows ${billing.price.label}; checkout ${billing.available ? 'OPEN' : 'not open yet (no Stripe keys)'}; plan=${billing.plan}`);
    if (proUser && billing.plan !== 'pro') fail('expected plan=pro for the E2E Pro user');
    if (proUser) {
      const r = await evaluate(`fetch('/api/shares', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ciphertext: 'A'.repeat(64), ttl: '30d', maxViews: 5 }) }).then(r => r.status)`);
      if (r !== 201) fail('Pro user could not create a 30-day link: ' + r);
      step('Pro user creates a 30-day, 5-view link');
    }
    console.log('e2e ok');
  } finally {
    close();
  }
}

main().catch((e) => { console.error('✖ ' + e.message); process.exit(1); });
