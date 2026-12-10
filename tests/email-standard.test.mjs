// Dawn Email Standard gate (rollout 2026-12-10, @dawn-studio/auth 0.2.2).
// Seam: Clipbin's real sendSignInEmail with its exact buildSignInEmail
// params, Resend mocked at fetch. The mail Resend would receive must pass
// checkDawnEmailStandard with zero violations — a lib bump or a param
// change that breaks the standard fails this run (and so the deploy).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDawnEmailStandard } from '@dawn-studio/auth';
import { sendSignInEmail } from '../functions/_lib.js';

test('sign-in email sent to Resend passes the Dawn Email Standard', async () => {
  assert.equal(typeof checkDawnEmailStandard, 'function',
    '@dawn-studio/auth must be >= 0.2.2 (checkDawnEmailStandard missing)');
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    assert.ok(String(url).startsWith('https://api.resend.com/'), `unexpected fetch: ${url}`);
    sent.push(JSON.parse(init.body));
    return new Response('{}', { status: 200 });
  };
  try {
    await sendSignInEmail(
      { RESEND_API_KEY: 're_test_mock' },
      'someone@example.com',
      'https://clipbin.lol/?magic=' + 'a'.repeat(64),
      '123456',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(sent.length, 1);
  const mail = { subject: sent[0].subject, html: sent[0].html, text: sent[0].text };
  assert.deepEqual(checkDawnEmailStandard(mail), []);
  assert.match(mail.subject, /123456/);
  assert.equal(sent[0].from, 'Clipbin <login@clipbin.lol>');
});
