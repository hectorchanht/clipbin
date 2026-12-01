import { describe, expect, it } from 'vitest';
import { buildShareUrl, decryptText, encryptText, fromB64url, parseShareHash, toB64url } from './shareCrypto';

describe('share-link encryption', () => {
  it('round-trips text, including unicode', async () => {
    const text = 'secret 🔐 密碼 line\nline2';
    const { ciphertext, key } = await encryptText(text);
    expect(await decryptText(ciphertext, key)).toBe(text);
  });

  it('ciphertext never contains the plaintext or the key, and differs per encryption', async () => {
    const a = await encryptText('hunter2-password');
    const b = await encryptText('hunter2-password');
    expect(a.ciphertext).not.toContain('hunter2');
    expect(atob(a.ciphertext.replace(/-/g, '+').replace(/_/g, '/') + '==')).not.toContain('hunter2');
    expect(a.ciphertext).not.toContain(a.key);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.key).not.toBe(b.key);
    expect(fromB64url(a.key).length).toBe(32);
  });

  it('a wrong key or a tampered ciphertext fails to decrypt', async () => {
    const { ciphertext, key } = await encryptText('x');
    const other = (await encryptText('y')).key;
    await expect(decryptText(ciphertext, other)).rejects.toBeTruthy();
    const bytes = fromB64url(ciphertext);
    bytes[bytes.length - 1] ^= 1;
    await expect(decryptText(toB64url(bytes), key)).rejects.toBeTruthy();
  });

  it('the link carries id and key only in the #fragment (never sent to the server)', async () => {
    const { key } = await encryptText('x');
    const id = 'A'.repeat(22);
    const url = new URL(buildShareUrl('https://clipbin.lol', id, key));
    expect(url.pathname).toBe('/s');
    expect(url.search).toBe('');
    expect(parseShareHash(url.hash)).toEqual({ id, key });
    expect(parseShareHash('#short.key')).toBeNull();
  });

  it('the ciphertext matches the server-side format check', async () => {
    const { ciphertext } = await encryptText('');
    expect(ciphertext).toMatch(/^[A-Za-z0-9_-]{38,}$/);
  });
});
