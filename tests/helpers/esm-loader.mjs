// The Pages Functions under functions/ are ESM, but this package is a
// Create React App package (no "type": "module"), so Node would load
// those .js files as CommonJS and choke on their export syntax. This
// loader hook forces module format for anything under functions/ —
// the same trick the HuntSteals suite uses.
import { readFile } from 'node:fs/promises';

export async function load(url, context, nextLoad) {
  if (url.startsWith('file:') && url.includes('/functions/') && url.endsWith('.js')) {
    const source = await readFile(new URL(url), 'utf8');
    return { format: 'module', source, shortCircuit: true };
  }
  return nextLoad(url, context);
}
