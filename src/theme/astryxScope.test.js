import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Chakra's reset sets `border-width: 0; border-style: solid` on everything. Handing back only the
// width leaves a solid `medium` border around every element in a scope (seen live 2026-12-26).
test('the Chakra shield hands back border-style together with border-width', () => {
  const css = readFileSync('src/theme/astryx-scope.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const shields = css.match(/[^{}]*\{[^}]*border-width:\s*revert-layer[^}]*\}/g) || [];
  expect(shields.length).toBeGreaterThan(0);
  for (const rule of shields) expect(rule).toMatch(/border-style:\s*revert-layer/);
});
