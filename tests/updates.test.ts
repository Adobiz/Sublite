import { afterEach, expect, it, vi } from 'vitest';
import { autoKey, browserPackage, day, downloadUrl, newer, parseRelease } from '../src/shared/releases';
import { checkUpdates } from '../src/services/updates';

const sample = { tag_name: 'v0.10.0', assets: [{ name: 'sublite-0.10.0-edge.zip', browser_download_url: 'https://other.invalid' }] };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('compares numbers and accepts only stable release tags', () => {
  expect(newer('0.10.0', '0.9.9')).toBe(true);
  expect(newer('0.2.0', '0.3.0')).toBe(false);
  expect(newer('0.3.0', '0.3.0')).toBe(false);
  for (const tag_name of ['v0.3.0-beta', 'v1/other', null]) expect(() => parseRelease({ tag_name })).toThrow();
  expect(() => parseRelease({ ...sample, prerelease: true })).toThrow();
});

it('links only to matching assets in the Sublite repository', () => {
  const release = parseRelease(sample);
  expect(browserPackage('Chrome/130 Edg/131','chrome-extension:')).toBe('edge');
  expect(browserPackage('Firefox','moz-extension:')).toBe('firefox');
  expect(browserPackage('Chrome','chrome-extension:')).toBe('chrome');
  expect(downloadUrl(release,'chrome')).toBeNull();
  expect(downloadUrl(release,'edge')).toBe('https://github.com/Adobiz/Sublite/releases/download/v0.10.0/sublite-0.10.0-edge.zip');
});

function setup() {
  const state: Record<string, unknown> = {};
  vi.stubGlobal('chrome', { storage: { local: { get: async () => state, set: async (v: object) => Object.assign(state, v) } } });
  const request = vi.fn(async () => Response.json(sample));
  vi.stubGlobal('fetch', request);
  return { state, request };
}

it('coalesces requests, caches for a day and respects opt-out and manual checks', async () => {
  vi.useFakeTimers();
  const { state, request } = setup();
  await Promise.all([checkUpdates(false),checkUpdates(false)]);
  expect((await checkUpdates(false))?.version).toBe('0.10.0');
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(day);
  await checkUpdates(false);
  expect(request).toHaveBeenCalledTimes(2);
  state[autoKey] = false;
  vi.advanceTimersByTime(day);
  await checkUpdates(false);
  expect(request).toHaveBeenCalledTimes(2);
  await checkUpdates(true);
  expect(request).toHaveBeenCalledTimes(3);
});

it('throttles offline attempts and reports manual failures', async () => {
  const { request } = setup();
  request.mockRejectedValue(new Error('offline'));
  expect(await checkUpdates(false)).toBeNull();
  expect(await checkUpdates(false)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  await expect(checkUpdates(true)).rejects.toThrow();
});
