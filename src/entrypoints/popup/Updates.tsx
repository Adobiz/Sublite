import { useEffect, useState } from 'preact/hooks';
import { autoKey, browserPackage, downloadUrl, newer, releasesUrl, type Release } from '../../shared/releases';

const current = chrome.runtime.getManifest().version;
const platform = browserPackage(navigator.userAgent, location.protocol);

export function useUpdates() {
  const [release, setRelease] = useState<Release | null>(null);
  const [auto, setAuto] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function check(manual: boolean) {
    setBusy(true);
    setNotice('');
    try {
      const response = await chrome.runtime.sendMessage({ type: 'CHECK_UPDATES', manual });
      if (!response?.ok) throw new Error();
      setRelease(response.data);
      if (manual && response.data && !newer(response.data.version, current)) {
        setNotice('当前没有更高的正式版本');
      }
    } catch {
      if (manual) setNotice('检查失败，请稍后重试或查看 GitHub。');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void chrome.storage.local.get(autoKey).then(data => setAuto(data[autoKey] !== false));
    void check(false);
  }, []);

  async function toggle(value: boolean) {
    try {
      await chrome.storage.local.set({ [autoKey]: value });
      setAuto(value);
      if (value) void check(false);
    } catch {
      setNotice('无法保存更新偏好');
    }
  }

  return { release, auto, busy, notice, check, toggle, available: !!release && newer(release.version, current) };
}

export function Updates({ state }: { state: ReturnType<typeof useUpdates> }) {
  const [open, setOpen] = useState(false);
  return (
    <details class="card-box sl-advanced sl-updates" id="updates"
      onToggle={e => setOpen(e.currentTarget.open)}>
      <summary class="card-title">
        版本与更新
        {state.available && <span class="sl-version-dot" aria-label="有新版本" />}
      </summary>
      {open && <UpdateDetails state={state} />}
    </details>
  );
}

function UpdateDetails({ state }: { state: ReturnType<typeof useUpdates> }) {
  const { release, auto, busy, notice, check, toggle, available } = state;
  const [bridge, setBridge] = useState('检测中…');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    let active = true;
    fetch('http://127.0.0.1:18765/health', {
      signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    }).then(res => res.json()).then(data => {
      if (!data.ok || data.service !== 'sublite-companion') throw new Error();
      if (active) setBridge(/^\d+\.\d+\.\d+$/.test(data.version) ? data.version : '已连接 · 旧版');
    }).catch(() => { if (active) setBridge('未连接'); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [refresh]);

  const page = release ? `${releasesUrl}/tag/${release.tag}` : releasesUrl;
  const zip = release && downloadUrl(release, platform);
  const companion = release && downloadUrl(release, 'companion');
  const sources = release && downloadUrl(release, 'sources');
  const versioned = /^\d+\.\d+\.\d+$/.test(bridge);
  const bridgeUpdate = companion && (versioned ? newer(release!.version, bridge) : bridge.includes('旧版'));

  return (
    <div class="sl-update-body">
      <div class="row">
        <strong class="card-title">Sublite v{current}{available && release && ` → v${release.version}`}</strong>
        <button class="btn" type="button" disabled={busy} onClick={() => {
          setRefresh(n => n + 1);
          void check(true);
        }}>{busy ? '检查中…' : '检查更新'}</button>
      </div>
      <label class="row">
        <span>自动检查更新</span>
        <input type="checkbox" checked={auto ?? true} disabled={auto === undefined}
          onChange={e => void toggle(e.currentTarget.checked)} />
      </label>
      <div class="hint">打开扩展时每 24 小时最多检查一次 GitHub。开关即时生效，安装由你确认。</div>
      {notice && <div role="status" class="hint">{notice}</div>}
      {available && zip && (
        <>
          <a class="btn primary" href={zip} target="_blank" rel="noreferrer">下载 {platform === 'edge' ? 'Edge' : platform === 'firefox' ? 'Firefox' : 'Chrome'} 更新</a>
          <div class="hint">{platform === 'firefox' ? '解压后重新载入 manifest.json。' : '解压覆盖原安装目录，重新加载扩展并刷新视频页。'}</div>
        </>
      )}
      <div class="row">
        <span>Companion · {versioned ? 'v' : ''}{bridge}</span>
        <a href={companion || sources || releasesUrl} target="_blank" rel="noreferrer">
          {bridgeUpdate ? '下载新版' : companion ? '下载桥接' : sources ? '下载含桥接的源码包' : '查看发布包'} ↗
        </a>
      </div>
      <div class="row">
        <a href={page} target="_blank" rel="noreferrer">GitHub Releases ↗</a>
        {release?.notes && <details><summary>更新日志</summary><div>{release.notes}</div></details>}
      </div>
    </div>
  );
}
