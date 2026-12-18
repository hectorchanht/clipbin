// T28 (Dawn-App-Playbook §E "Slow buttons show a spinner"): a button whose
// click starts a request is disabled AND shows a spinner in its own place
// until the reply is back — a greyed button alone is never enough.
// These tests hold the request open and fail if any of the three cues
// (aria-busy, aria-disabled, a spinner inside the button) is missing.
import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { render } from '../test-utils';

// jsdom has no <dialog> modal API; Astryx Dialog calls it on open.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
}

const hold = () => {
  let release;
  const p = new Promise((r) => { release = r; });
  return { p, release };
};
let copyHold;
vi.mock('../libs/imageStore', async (orig) => ({
  ...(await orig()),
  copyImageToClipboard: vi.fn(() => copyHold.p),
  deleteImage: vi.fn(() => new Promise(() => {})),
}));

// eslint-disable-next-line import/first
import ImageList from './ImageList';
// eslint-disable-next-line import/first
import ComposeRow from './ComposeRow';

const expectBusy = (btn) => {
  expect(btn).toHaveAttribute('aria-busy', 'true');
  expect(btn).toHaveAttribute('aria-disabled', 'true');
  // The spinner sits inside the button, in the icon's place.
  expect(btn.querySelector('[role="progressbar"]')).not.toBeNull();
};
const expectIdle = (btn) => {
  expect(btn).not.toHaveAttribute('aria-busy', 'true');
};

const items = [{ id: 1, url: 'blob:img-1', mime: 'image/png', created_at: '2026-12-18T00:00:00Z' }];
const renderList = () => render(
  <ImageList items={items} loading={false} page={1} hasMore={false} onPrev={() => {}} onNext={() => {}} />,
);
const openImage = async () => {
  fireEvent.click(document.querySelector('img'));
  return screen.findByRole('button', { name: /copy image/i });
};

test('image copy: spinner in place + disabled while pending, siblings disabled, idle after', async () => {
  copyHold = hold();
  renderList();
  const copy = await openImage();
  fireEvent.click(copy);
  expectBusy(screen.getByRole('button', { name: /copy image/i }));
  expect(screen.getByRole('button', { name: /download image/i })).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('button', { name: /delete image/i })).toHaveAttribute('aria-disabled', 'true');
  await act(async () => { copyHold.release(); await copyHold.p; });
  expectIdle(screen.getByRole('button', { name: /copy image/i }));
});

test('image download: spinner in place + disabled while the fetch is pending', async () => {
  const fetchHold = hold();
  const orig = global.fetch;
  global.fetch = vi.fn(() => fetchHold.p);
  try {
    renderList();
    await openImage();
    fireEvent.click(screen.getByRole('button', { name: /download image/i }));
    expectBusy(screen.getByRole('button', { name: /download image/i }));
    expect(screen.getByRole('button', { name: /copy image/i })).toHaveAttribute('aria-disabled', 'true');
  } finally {
    global.fetch = orig;
  }
});

test('image delete: spinner in place + disabled while pending', async () => {
  renderList();
  await openImage();
  fireEvent.click(screen.getByRole('button', { name: /delete image/i }));
  expectBusy(screen.getByRole('button', { name: /delete image/i }));
});

test('save clipboard: spinner in place + disabled while the clipboard read is pending; a second tap is dropped', async () => {
  const read = vi.fn(() => new Promise(() => {}));
  Object.defineProperty(navigator, 'clipboard', { value: { readText: read }, configurable: true });
  render(<ComposeRow />);
  const btn = screen.getByRole('button', { name: /save clipboard/i });
  fireEvent.click(btn);
  expectBusy(screen.getByRole('button', { name: /save clipboard/i }));
  fireEvent.click(screen.getByRole('button', { name: /save clipboard/i }));
  expect(read).toHaveBeenCalledTimes(1);
});
