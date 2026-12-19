import { useState } from 'preact/hooks';

const firefox = chrome.runtime.getURL('/').startsWith('moz-extension:');
const edge = /Edg\//.test(navigator.userAgent);
const build = edge ? 'edge-mv3' : 'chrome-mv3';

export function AdvancedSettings() {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function showLocation() {
    try {
      await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
    } catch {
      setNotice('请在浏览器扩展管理页打开 Sublite 详情，查看加载来源。');
    }
  }

  async function openDirectory(target: string) {
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(`http://127.0.0.1:18765/open-folder/${target}`, {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(4000),
      });
      const result = await response.json();
      if (response.status === 404) {
        setNotice('请使用新版 companion/server.py 重启本地桥接。');
      } else if (!response.ok || result.service !== 'sublite-companion' || !result.ok) {
        setNotice(result.error || '无法打开目录，请检查本地 Companion。');
      }
    } catch {
      setNotice('请先启动项目中的 companion/server.py（端口 18765），或通过「查看加载来源」定位插件。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details class="card-box sl-advanced">
      <summary class="card-title">高级设置</summary>
      <div class="row">
        <span>插件目录</span>
        {firefox ? <code>about:debugging</code> :
          <button type="button" class="btn" onClick={showLocation}>查看加载来源 ↗</button>}
      </div>
      <div class="hint">
        {firefox ? '在「此 Firefox」中查看临时扩展 Sublite 的位置。' :
          '在扩展详情页点击「加载来源」旁的路径，打开实际加载的文件夹。'}
      </div>
      {!firefox && (
        <>
          <div class="row">
            <span>本地项目</span>
            <div class="sl-directory-actions">
              <button type="button" class="btn" disabled={busy} onClick={() => openDirectory('project')}>源码</button>
              <button type="button" class="btn" disabled={busy} onClick={() => openDirectory(build)}>构建</button>
              <button type="button" class="btn" disabled={busy} onClick={() => openDirectory('companion')}>桥接</button>
            </div>
          </div>
          <div class="hint">
            需启动 Companion。构建目录为 .output/{build}，可能与安装目录不同。修改源码后运行 {edge ? 'pnpm build:edge' : 'pnpm build'}，重新构建会覆盖产物。
          </div>
        </>
      )}
      {notice && <div class="status err" role="alert">{notice}</div>}
      <div class="row">
        <span class="hint">重新加载后请刷新视频页。</span>
        <button type="button" class="btn" onClick={() => {
          if (window.confirm('重新加载会中断当前任务并丢弃未保存的设置。继续吗？')) chrome.runtime.reload();
        }}>重新加载插件</button>
      </div>
    </details>
  );
}
