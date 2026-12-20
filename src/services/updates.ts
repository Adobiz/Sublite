import { autoKey, day, parseRelease, type Release } from '../shared/releases';

const lastAttempt = 'sublite.releaseAttempt';
const cache = 'sublite.latestRelease';
let pendingAuto: Promise<Release | null> | undefined;
let pendingManual: Promise<Release | null> | undefined;

async function check(manual: boolean) {
  const store = chrome.storage.local;
  const state = await store.get([autoKey, lastAttempt, cache]);
  const now = Date.now();
  const age = now - state[lastAttempt];
  const cached: Release | null = state[cache] ?? null;
  if (!manual && (state[autoKey] === false || (age >= 0 && age < day))) return cached;
  // Throttle failed attempts too. A user-initiated retry always bypasses this limit.
  await store.set({ [lastAttempt]: now });
  try {
    const response = await fetch('https://api.github.com/repos/Adobiz/Sublite/releases/latest', {
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('GitHub ' + response.status);
    const release = parseRelease(await response.json());
    await store.set({ [cache]: release });
    return release;
  } catch {
    if (manual) throw new Error('暂时无法检查更新，请稍后重试或查看 GitHub。');
    return cached;
  }
}

export function checkUpdates(manual: boolean) {
  if (manual) {
    if (!pendingManual) {
      pendingManual = check(true).finally(() => { pendingManual = undefined; });
    }
    return pendingManual;
  }
  if (!pendingAuto) {
    pendingAuto = check(false).finally(() => { pendingAuto = undefined; });
  }
  return pendingAuto;
}
