import type { PageProbeResponse } from '../shared/types';

export function requestPageProbe(timeoutMs = 500): Promise<PageProbeResponse> {
  return new Promise((resolve) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;

    const finish = (payload: PageProbeResponse) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(payload);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (data?.source === 'sublite-page' && data?.type === 'PROBE_RES' && data?.id === id) {
        finish((data.payload as PageProbeResponse) ?? {});
      }
    };

    const timer = window.setTimeout(() => finish({}), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: 'sublite-content', type: 'PROBE', id },
      window.location.origin,
    );
  });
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
  return new Promise((resolve) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;

    const finish = (urls: string[]) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(urls);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (
        data?.source === 'sublite-page' &&
        data?.type === 'YT_TIMEDTEXT_RES' &&
        data?.id === id
      ) {
        finish(Array.isArray(data.urls) ? data.urls : []);
      }
    };

    const timer = window.setTimeout(() => finish([]), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage(
      {
        source: 'sublite-content',
        type: 'YT_TRIGGER_CAPTIONS',
        id,
        videoId,
        languageCode,
      },
      window.location.origin,
    );
  });
}
