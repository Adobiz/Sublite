import { render } from 'preact';
import { detectPlatform, getVideoKeyFromUrl } from '../../extractors';
import { SubliteApp } from './SubliteApp';
import './styles.css';

interface MountTarget {
  element: HTMLElement;
  append: 'before' | 'after' | 'first';
}

function findMountTarget(
  platform: 'bilibili' | 'youtube',
  allowFallback: boolean,
): MountTarget | null {
  if (platform === 'bilibili') {
    const playerReady = Boolean(
      document.querySelector(
        '.bpx-player-ctrl-web, .bpx-player-video-wrap, .bpx-player-container video',
      ),
    );

    // On multi-part pages #danmukuBox lives inside the playlist's measured
    // header. Keep the panel outside that subtree, including during hydration.
    if (!allowFallback && !playerReady) return null;
    const playlistHeader = document.querySelector<HTMLElement>(
      '.right-container-inner > .video-pod-above-modules',
    );
    if (playlistHeader) return { element: playlistHeader, append: 'before' };

    const danmaku = document.querySelector<HTMLElement>('#danmukuBox, .danmaku-box');
    if (danmaku) {
      const anchor = danmaku.closest<HTMLElement>('.video-pod-above-modules, .video-pod') ?? danmaku;
      return { element: anchor, append: 'before' };
    }

    const upInfoSelectors = ['.up-panel-container', '#v_upinfo', '.up-info-container'];
    for (const sel of upInfoSelectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) {
        return { element: el, append: 'after' };
      }
    }

    if (!allowFallback) return null;

    const fallbackSelectors = ['.right-container-inner', '.right-container', '.r-con'];
    for (const sel of fallbackSelectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) return { element: el, append: 'first' };
    }
    return null;
  }

  const ytSelectors = [
    '#secondary-inner',
    '#secondary',
    'ytd-watch-flexy #secondary',
  ];
  for (const sel of ytSelectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) return { element: el, append: 'first' };
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function waitForDocumentComplete(timeoutMs = 3500): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('load', done);
      resolve();
    };
    window.addEventListener('load', done, { once: true });
    const timer = window.setTimeout(done, timeoutMs);
  });
}

async function waitForMountTarget(
  platform: 'bilibili' | 'youtube',
  timeoutMs = 5000,
): Promise<MountTarget | null> {
  if (platform === 'bilibili') {
    await waitForDocumentComplete(3500);
  }

  let target = findMountTarget(platform, false);

  if (!target) {
    target = await new Promise<MountTarget | null>((resolve) => {
      const observer = new MutationObserver(() => {
        const found = findMountTarget(platform, false);
        if (found) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(found);
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
      const timer = window.setTimeout(() => {
        observer.disconnect();
        resolve(findMountTarget(platform, true));
      }, timeoutMs);
    });
  }

  // Give Bilibili's Vue 3 SSR hydration & bpx-player screen controller a settle window,
  // then re-query to ensure we attach to the live post-hydration node.
  if (platform === 'bilibili') {
    await sleep(400);
    return findMountTarget(platform, true);
  }

  return target;
}

export default defineContentScript({
  matches: ['*://www.bilibili.com/video/*', '*://www.youtube.com/*'],
  cssInjectionMode: 'ui',
  runAt: 'document_idle',
  async main(ctx) {
    let ui: Awaited<ReturnType<typeof createShadowRootUi>> | null = null;
    let mountedContainer: HTMLElement | null = null;
    let currentKey: string | null = null;
    let mountingKey: string | null = null;
    let syncSeq = 0;

    const unmountUi = () => {
      if (mountedContainer) {
        render(null, mountedContainer);
        mountedContainer = null;
      }
      if (ui) {
        ui.remove();
        ui = null;
      }
      currentKey = null;
    };

    const syncForLocation = async (): Promise<void> => {
      const href = window.location.href;
      const platform = detectPlatform(href);
      const videoKey = getVideoKeyFromUrl(href);

      if (!platform || !videoKey) {
        syncSeq++;
        mountingKey = null;
        unmountUi();
        return;
      }

      // If already mounted in DOM, just re-render Preact with the new videoKey
      if (ui && mountedContainer && document.contains(ui.shadowHost)) {
        if (currentKey !== videoKey) {
          currentKey = videoKey;
          const layout = ui.shadowHost.dataset.subliteLayout === 'overlay' ? 'overlay' : 'inline';
          render(<SubliteApp videoKey={videoKey} pageUrl={href} layout={layout} />, mountedContainer);
        }
        return;
      }

      // Ignore query-string-only replaceState events while already waiting to mount this video
      if (mountingKey === videoKey) {
        return;
      }

      const seq = ++syncSeq;
      mountingKey = videoKey;
      unmountUi();

      const target = await waitForMountTarget(platform);
      const latestHref = window.location.href;
      if (ctx.isInvalid || seq !== syncSeq || getVideoKeyFromUrl(latestHref) !== videoKey) {
        if (seq === syncSeq) mountingKey = null;
        return;
      }

      const layout: 'inline' | 'overlay' = target ? 'inline' : 'overlay';
      const nextUi = await createShadowRootUi(ctx, {
        name: 'sublite-panel',
        position: layout,
        anchor: target ? target.element : document.body,
        append: target ? target.append : 'first',
        onMount(container, _shadow, shadowHost) {
          shadowHost.dataset.subliteLayout = layout;
          if (layout === 'inline') {
            shadowHost.style.display = 'block';
            shadowHost.style.width = '100%';
            shadowHost.style.maxWidth = '100%';
            shadowHost.style.minWidth = '0';
            shadowHost.style.boxSizing = 'border-box';
          }
          mountedContainer = container;
          render(<SubliteApp videoKey={videoKey} pageUrl={latestHref} layout={layout} />, container);
        },
        onRemove(container) {
          if (container) render(null, container);
          mountedContainer = null;
        },
      });
      // Loading shadow CSS is asynchronous. Discard superseded mounts.
      if (ctx.isInvalid || seq !== syncSeq) return;
      if (getVideoKeyFromUrl(location.href) !== videoKey || (target && !target.element.isConnected)) {
        mountingKey = null;
        return syncForLocation();
      }
      currentKey = videoKey;
      ui = nextUi;
      ui.mount();
      mountingKey = null;
    };

    // Watch before awaiting the initial mount so a quick episode switch is not missed.
    ctx.addEventListener(window, 'wxt:locationchange', () => {
      void syncForLocation();
    });
    ctx.addEventListener(window, 'yt-navigate-finish', () => {
      void syncForLocation();
    });
    await syncForLocation();
  },
});
