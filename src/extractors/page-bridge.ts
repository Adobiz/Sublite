import type { PageProbeResponse } from '../shared/types';

function requestPageMessage<T>(
  type: string,
  responseType: string,
  timeoutMs: number,
  extra: Record<string, unknown>,
  extract: (data: any) => T,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;

    const finish = (payload: T) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(payload);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (data?.source === 'sublite-page' && data?.type === responseType && data?.id === id) {
        finish(extract(data));
      }
    };

    const timer = window.setTimeout(() => finish(fallback), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage(
      { ...extra, source: 'sublite-content', type, id },
      window.location.origin,
    );
  });
}

const PROBE_CACHE_TTL_MS = 1500;

interface ProbeCacheEntry {
  href: string;
  response: PageProbeResponse;
  timestamp: number;
}

let probeCache: ProbeCacheEntry | null = null;
let pendingProbe: { href: string; promise: Promise<PageProbeResponse> } | null = null;
let probeGeneration = 0;

function isUsableProbe(response: PageProbeResponse | null | undefined): response is PageProbeResponse {
  if (!response || typeof response !== 'object') return false;
  const values = Object.values(response);
  return values.length > 0 && values.some((value) => value != null);
}

function invalidatePageProbeCache(): void {
  probeGeneration += 1;
  probeCache = null;
  pendingProbe = null;
}

export function requestPageProbe(timeoutMs = 500): Promise<PageProbeResponse> {
  const href = window.location.href;
  const now = Date.now();
  if (
    probeCache &&
    probeCache.href === href &&
    now - probeCache.timestamp < PROBE_CACHE_TTL_MS
  ) {
    return Promise.resolve(probeCache.response);
  }
  if (pendingProbe && pendingProbe.href === href) {
    return pendingProbe.promise;
  }

  const generation = probeGeneration;
  let promise: Promise<PageProbeResponse>;
  promise = requestPageMessage<PageProbeResponse>(
    'PROBE',
    'PROBE_RES',
    timeoutMs,
    {},
    (data) => (data.payload as PageProbeResponse) ?? {},
    {},
  )
    .then((response) => {
      if (generation === probeGeneration && isUsableProbe(response)) {
        probeCache = { href, response, timestamp: Date.now() };
      }
      return response;
    })
    .finally(() => {
      if (pendingProbe && pendingProbe.promise === promise) {
        pendingProbe = null;
      }
    });
  pendingProbe = { href, promise };
  return promise;
}

/**
 * Ask the MAIN-world YouTube probe to briefly load/select captions so YouTube's
 * own player fires a live PO-token (`pot`) signed `api/timedtext` request, then
 * return any captured URLs for the current video.
 */
export function requestYouTubeTimedtextTrigger(
  videoId: string,
  languageCode?: string,
  timeoutMs = 1800,
): Promise<string[]> {
  invalidatePageProbeCache();
  return requestPageMessage<string[]>(
    'YT_TRIGGER_CAPTIONS',
    'YT_TIMEDTEXT_RES',
    timeoutMs,
    { videoId, languageCode },
    (data) => (Array.isArray(data.urls) ? data.urls : []),
    [],
  );
}
