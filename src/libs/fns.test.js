// Logged-out data path (coverage burn 2026-12-07): with no userId every
// clip and setting lives in localStorage. These tests pin that path —
// most visitors never sign in, so a regression here loses their data.
import {
  deleteData,
  getData,
  getSettingData,
  patchData,
  pickSetting,
  postData,
  saveSettingData,
} from './fns';
import { DEFAULT_SETTING } from './states';

beforeEach(() => localStorage.clear());

const stored = () => JSON.parse(localStorage.getItem('clipbin-data'));

test('postData saves trimmed text newest first with incrementing ids', async () => {
  await postData('  one  ', null);
  await postData('two', null);
  const rows = stored();
  expect(rows.map((r) => r.val)).toEqual(['two', 'one']);
  expect(rows.map((r) => r.id)).toEqual([1, 0]);
  expect(localStorage.getItem('clipbin-id')).toBe('2');
  expect(Number.isNaN(new Date(rows[0].created_at).getTime())).toBe(false);
});

test('postData / patchData refuse empty text and change nothing', async () => {
  await expect(postData('   ', null)).rejects.toThrow(/empty/);
  await expect(postData(undefined, null)).rejects.toThrow(/empty/);
  expect(localStorage.getItem('clipbin-data')).toBeNull();
  await postData('keep', null);
  await expect(patchData({ id: 0, val: ' ' }, null)).rejects.toThrow(/empty/);
  expect(stored()[0].val).toBe('keep');
});

test('getData pages with a one-row lookahead and never reports a phantom next page', async () => {
  for (let i = 1; i <= 7; i++) await postData(`c${i}`, null);
  const p1 = await getData({ currentPage: 1, pageSize: 3, userId: null });
  expect(p1.items.map((r) => r.val)).toEqual(['c7', 'c6', 'c5']);
  expect(p1.hasMore).toBe(true);
  const p3 = await getData({ currentPage: 3, pageSize: 3, userId: null });
  expect(p3.items.map((r) => r.val)).toEqual(['c1']);
  expect(p3.hasMore).toBe(false);
  const exact = await getData({ currentPage: 1, pageSize: 7, userId: null });
  expect(exact.hasMore).toBe(false);
  // Bad page / size fall back to page 1 / default size.
  const fallback = await getData({ currentPage: 0, pageSize: 0, userId: null });
  expect(fallback.items).toHaveLength(7);
  expect(fallback.items[0].val).toBe('c7');
});

test('patchData edits only the matching row; deleteData removes only it', async () => {
  await postData('a', null);
  await postData('b', null);
  await patchData({ id: 0, val: ' A! ' }, null);
  expect(stored().map((r) => r.val)).toEqual(['b', 'A!']);
  await deleteData(1, null);
  expect(stored().map((r) => r.val)).toEqual(['A!']);
});

test('corrupt localStorage is treated as empty instead of crashing', async () => {
  localStorage.setItem('clipbin-data', '{not json');
  localStorage.setItem('clipbin-setting', '{also bad');
  await expect(getData({ currentPage: 1, pageSize: 10, userId: null })).resolves.toEqual({ items: [], hasMore: false });
  await expect(getSettingData(null)).resolves.toEqual(DEFAULT_SETTING);
});

test('settings: only known keys are persisted; missing keys keep their defaults', async () => {
  expect(pickSetting({ pageSize: 20, id: 'x', isAuthHidden: true })).toEqual({ pageSize: 20 });
  expect(await saveSettingData({ pageSize: 20, id: 'db-row', junk: 1 }, null)).toBe('local');
  expect(JSON.parse(localStorage.getItem('clipbin-setting'))).toEqual({ pageSize: 20 });
  expect(await getSettingData(null)).toEqual({ ...DEFAULT_SETTING, pageSize: 20 });
});
