import type { PageProbeResponse } from '../shared/types';

/**
 * Tiny MAIN-world passive probe.
 * Checks Bilibili mount readiness, but only reads player data when the user
 * actually opens Sublite and the isolated content script requests a probe.
 */
export default defineContentScript({
  matches: ['*://www.bilibili.com/video/*', '*://www.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_idle',
  main() {
    const win = window as unknown as Record<string, any>;
    if (win.__SUBLITE_PROBE_INSTALLED__) return;
    win.__SUBLITE_PROBE_INSTALLED__ = true;

    // The player and window.load can both precede Vue hydration on Bilibili.
    // Vue instance properties are only visible in MAIN, not the isolated world.
    if (location.hostname === 'www.bilibili.com') {
      const deadline = performance.now() + 30000;
      const checkMount = () => {
        const root = document.getElementById('app') as (HTMLElement & {
          __vue__?: { _isMounted?: boolean };
          __vue_app__?: unknown;
        }) | null;
        if (root && (root.__vue__?._isMounted || root.__vue_app__)) {
          root.setAttribute('data-sublite-ready', '');
          window.dispatchEvent(new Event('sublite:bili-ready'));
        } else if (performance.now() < deadline) {
          window.setTimeout(checkMount, 150);
        }
      };
      checkMount();
    }

    const collectYouTubeTimedtextUrls = (videoId?: string): string[] => {
      try {
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
        const found: string[] = [];
        for (let i = entries.length - 1; i >= 0; i--) {
          const name = entries[i]?.name;
          if (!name || !name.includes('/api/timedtext')) continue;
          if (videoId && !name.includes(`v=${encodeURIComponent(videoId)}`) && !name.includes(`v=${videoId}`)) {
            continue;
          }
          if (!found.includes(name)) found.push(name);
          if (found.length >= 6) break;
        }
        return found;
      } catch {
        return [];
      }
    };

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'sublite-content') return;

      // On-demand YouTube caption trigger to capture a live PO-token (`pot`) signed timedtext URL
      if (data.type === 'YT_TRIGGER_CAPTIONS') {
        const targetVideoId = typeof data.videoId === 'string' ? data.videoId : '';
        const targetLang = typeof data.languageCode === 'string' ? data.languageCode : '';
        const reply = (urls: string[]) => {
          window.postMessage(
            { source: 'sublite-page', type: 'YT_TIMEDTEXT_RES', id: data.id, urls },
            window.location.origin,
          );
        };

        try {
          const existing = collectYouTubeTimedtextUrls(targetVideoId);
          if (existing.some((u) => u.includes('pot=') && (!targetLang || u.includes(`lang=${targetLang}`)))) {
            reply(existing);
            return;
          }

          const playerEl = document.getElementById('movie_player') as any;
          const ccBtn = document.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
          const wasOn = ccBtn?.getAttribute('aria-pressed') === 'true';

          if (typeof playerEl?.loadModule === 'function') {
            playerEl.loadModule('captions');
          }
          if (!wasOn && ccBtn) {
            ccBtn.click();
          }
          if (targetLang && typeof playerEl?.setOption === 'function') {
            try {
              playerEl.setOption('captions', 'track', { languageCode: targetLang });
            } catch {
              // Ignore if player rejects track option
            }
          }

          let attempts = 0;
          const poll = () => {
            attempts += 1;
            const urls = collectYouTubeTimedtextUrls(targetVideoId);
            const matched = urls.some(
              (u) => (!targetLang || u.includes(`lang=${targetLang}`)) && (u.includes('pot=') || attempts >= 4),
            );
            if (matched || attempts >= 7) {
              // Restore CC button cleanly if we temporarily toggled it on
              if (!wasOn && ccBtn && ccBtn.getAttribute('aria-pressed') === 'true') {
                ccBtn.click();
              }
              reply(urls);
              return;
            }
            window.setTimeout(poll, 180);
          };
          window.setTimeout(poll, 220);
        } catch {
          reply([]);
        }
        return;
      }

      if (data.type !== 'PROBE') return;

      const payload: PageProbeResponse = {};

      try {
        const host = window.location.hostname;
        if (host.includes('bilibili.com')) {
          const initial = win.__INITIAL_STATE__;
          const vd = initial?.videoData;
          const pParam = Number(new URLSearchParams(window.location.search).get('p')) || 1;
          const pages = Array.isArray(vd?.pages) ? vd.pages : [];
          const pageInfo = pages.find((item: any) => Number(item?.page) === pParam) ?? pages[0];

          const playinfo = win.__playinfo__;
          const dashAudios = playinfo?.data?.dash?.audio;
          const audioUrls: Array<{ url: string; bandwidth: number; mimeType?: string; id?: number }> = [];
          if (Array.isArray(dashAudios)) {
            for (const item of dashAudios) {
              const url = item?.baseUrl || item?.base_url;
              if (url) {
                audioUrls.push({
                  url,
                  bandwidth: Number(item?.bandwidth) || 0,
                  mimeType: item?.mimeType || item?.mime_type,
                  id: item?.id,
                });
              }
              const backups = item?.backupUrl || item?.backup_url;
              if (Array.isArray(backups)) {
                for (const bUrl of backups) {
                  if (typeof bUrl === 'string' && bUrl) {
                    audioUrls.push({
                      url: bUrl,
                      bandwidth: (Number(item?.bandwidth) || 0) + 1,
                      mimeType: item?.mimeType || item?.mime_type,
                      id: item?.id,
                    });
                  }
                }
              }
            }
          }

          payload.bilibili = {
            bvid: vd?.bvid || initial?.bvid,
            aid: vd?.aid || initial?.aid,
            cid: pageInfo?.cid || vd?.cid || initial?.cid,
            page: pParam,
            title: vd?.title,
            desc: vd?.desc,
            author: vd?.owner?.name,
            duration: pageInfo?.duration || vd?.duration,
            audioUrls,
          };
        } else if (host.includes('youtube.com')) {
          const playerEl = document.getElementById('movie_player') as any;
          const liveResp =
            typeof playerEl?.getPlayerResponse === 'function' ? playerEl.getPlayerResponse() : null;
          const fallbackResp = win.ytInitialPlayerResponse;
          const urlVid = new URLSearchParams(window.location.search).get('v');

          const resp =
            liveResp?.videoDetails?.videoId === urlVid
              ? liveResp
              : fallbackResp?.videoDetails?.videoId === urlVid
                ? fallbackResp
                : liveResp || fallbackResp;

          if (resp) {
            const details = resp.videoDetails ?? {};
            const rawTracks = resp?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
            const captionTracks = Array.isArray(rawTracks)
              ? rawTracks
                  .filter((t: any) => t?.baseUrl)
                  .map((t: any) => ({
                    baseUrl: String(t.baseUrl),
                    name:
                      t?.name?.simpleText ||
                      (Array.isArray(t?.name?.runs)
                        ? t.name.runs.map((r: any) => r?.text ?? '').join('')
                        : t?.languageCode || 'Unknown'),
                    languageCode: String(t?.languageCode || ''),
                    kind: t?.kind ? String(t.kind) : undefined,
                  }))
              : [];

            const rawFormats = resp?.streamingData?.adaptiveFormats;
            const audioUrls = Array.isArray(rawFormats)
              ? rawFormats
                  .filter((f: any) => typeof f?.url === 'string' && String(f?.mimeType || '').startsWith('audio/'))
                  .map((f: any) => ({
                    url: String(f.url),
                    bitrate: Number(f.bitrate || f.averageBitrate || 0),
                    mimeType: String(f.mimeType || ''),
                  }))
              : [];

            payload.youtube = {
              videoId: details.videoId,
              title: details.title,
              description: details.shortDescription,
              author: details.author,
              duration: Number(details.lengthSeconds) || undefined,
              captionTracks,
              timedtextUrls: collectYouTubeTimedtextUrls(details.videoId || urlVid || undefined),
              audioUrls,
            };
          }
        }
      } catch {
        // Best-effort probe; fallback extractors handle missing fields
      }

      window.postMessage(
        {
          source: 'sublite-page',
          type: 'PROBE_RES',
          id: data.id,
          payload,
        },
        window.location.origin,
      );
    });
  },
});
