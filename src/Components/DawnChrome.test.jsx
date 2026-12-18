import React from 'react';
import { render, screen } from '@testing-library/react';
import { DawnFooter, DawnHeader, region } from './DawnChrome';
import { App } from '../App';
import { render as renderApp } from '../test-utils';

// Seam: the shared chrome markup (generated into src/chrome/dawn-chrome.html)
// must reach the page, with React filling its slots. `npm run chrome:check`
// covers drift from the component; these fail if the React side breaks.

test('header renders the shared region and fills brand + actions slots', () => {
  const { container } = render(
    <DawnHeader brand={<span>WORDMARK</span>} actions={<button>ACT</button>} />
  );
  const header = container.querySelector('header[data-dawn-chrome="header"]');
  expect(header).not.toBeNull();
  expect(header.querySelector('a.dawn-header__brand').textContent).toBe('WORDMARK');
  expect(header.querySelector('.dawn-header__actions button').textContent).toBe('ACT');
});

test('footer renders the shared fleet band and legal line', () => {
  const { container } = render(<DawnFooter />);
  const footer = container.querySelector('footer[data-dawn-chrome="footer"]');
  expect(footer).not.toBeNull();
  for (const href of ['https://dawnstudio.app/', 'https://dawnstudio.app/apps', 'https://dawnstudio.app/privacy']) {
    expect(footer.querySelector(`.dawn-footer__fleet a[href="${href}"]`)).not.toBeNull();
  }
  expect(footer.textContent).toContain('© 2026 Dawn Studio');
});

test('footer tagline credits the AI co-builder, never a sole credit (conv-556)', () => {
  // History has Claude Code co-authors, so "built by one creator" alone contradicts it.
  const { container } = render(<DawnFooter />);
  const line = container.querySelector('.dawn-footer__product').textContent;
  expect(line).toMatch(/built by one creator with AI/);
  expect(line).not.toMatch(/built by one creator,/);
});

test('a missing region fails loudly, never renders nothing', () => {
  expect(() => region('<!--dawn-chrome:header--><!--/dawn-chrome:header-->', 'footer')).toThrow(/footer region missing/);
});

test('the app mounts exactly one shared header and footer, with its own controls in the header', async () => {
  const { container } = renderApp(<App />);
  await screen.findByText(/nothing here yet/i);
  expect(container.querySelectorAll('header[data-dawn-chrome="header"]')).toHaveLength(1);
  expect(container.querySelectorAll('footer[data-dawn-chrome="footer"]')).toHaveLength(1);
  expect(container.querySelectorAll('footer:not([data-dawn-chrome])')).toHaveLength(0);
  const header = container.querySelector('header[data-dawn-chrome="header"]');
  expect(header.querySelector('[aria-label="Clipbin"]')).not.toBeNull();
  expect(header.querySelectorAll('.dawn-header__actions button').length).toBeGreaterThanOrEqual(2);
}, 20000);
