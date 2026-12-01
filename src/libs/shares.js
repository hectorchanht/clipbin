import { api } from './apiClient';
import { buildShareUrl, decryptText, encryptText } from './shareCrypto';

/** Encrypt in the browser, upload ciphertext only, return the full link. */
export async function createShareLink(text, { ttl, maxViews }) {
  const { ciphertext, key } = await encryptText(text);
  const res = await api('/shares', { method: 'POST', body: { ciphertext, ttl, maxViews } });
  return { ...res, url: buildShareUrl(window.location.origin, res.id, key) };
}

export const shareMeta = (id) => api(`/shares/${id}`);

/** Consume one view and decrypt locally. */
export async function openShare(id, key) {
  const res = await api(`/shares/${id}`, { method: 'POST' });
  return { ...res, text: await decryptText(res.ciphertext, key) };
}
