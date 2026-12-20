import { Updates, useUpdates } from './Updates';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ASR_PRESETS, DEFAULT_SETTINGS, LLM_PRESETS } from '../../shared/constants';
import { formatBytes } from '../../shared/formatters';
import { parseCustomHeaders } from '../../shared/llm-headers';
import { parseProviderOptions, parseTemperature } from '../../shared/llm-options';
import { loadSettings, saveSettings } from '../../shared/storage';
import type {
  AsrProfile,
  AsrProviderPreset,
  CacheStats,
  LlmProfile,
  LlmProviderPreset,
  Md3SeedColor,
  SubliteBackupPayload,
  SubliteSettings,
  UiStyle,
  UsageStore,
} from '../../shared/types';
import { createEmptyUsageStore, normalizeUsageStore } from '../../shared/usage';
import { SubliteLogo } from '../content/Icons';
import { GeneralTab } from './GeneralTab';
import { ProfilePills } from './ProfilePills';
import { UsageTab } from './UsageTab';

type Section = 'asr' | 'llm' | 'general' | 'usage';

const EMPTY_CACHE_STATS: CacheStats = {
  count: 0,
  bilibiliCount: 0,
  youtubeCount: 0,
  transcriptBytes: 0,
  settingsBytes: 0,
};

function makeDefaultProfileName(
  presetLabel: string,
  model: string,
  withProvider: boolean,
): string {
  const providerShort = presetLabel.split('（')[0].split('(')[0].trim();
  const modelShort = model.includes('/')
    ? model.slice(model.lastIndexOf('/') + 1)
    : model;
  if (!modelShort) return providerShort;
  return withProvider ? `${providerShort} · ${modelShort}` : modelShort;
}

export function PopupApp() {
  const updates = useUpdates();
  const [section, setSection] = useState<Section>('asr');
  const [settings, setSettings] = useState<SubliteSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');

  const [testingAsr, setTestingAsr] = useState(false);
  const [asrTestMsg, setAsrTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestMsg, setLlmTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [savingProfileFor, setSavingProfileFor] = useState<'asr' | 'llm' | null>(null);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const profileInputRef = useRef<HTMLInputElement | null>(null);

  const [cacheStats, setCacheStats] = useState<CacheStats>(EMPTY_CACHE_STATS);
  const [checkingCache, setCheckingCache] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [usage, setUsage] = useState<UsageStore>(createEmptyUsageStore);
  const [loadingUsage, setLoadingUsage] = useState(false);

  const refreshCacheStats = useCallback(async () => {
    setCheckingCache(true);
    try {
      const res = await chrome.runtime.sendMessage({ type: 'CACHE_STATS' });
      if (res?.ok && res.data && typeof res.data.count === 'number') {
        setCacheStats(res.data as CacheStats);
      }
    } catch {
      // Ignore
    } finally {
      setCheckingCache(false);
    }
  }, []);

  const refreshUsage = useCallback(async () => {
    setLoadingUsage(true);
    try {
      const res = await chrome.runtime.sendMessage({ type: 'USAGE_GET' });
      if (res?.ok && res.data) {
        setUsage(normalizeUsageStore(res.data));
      }
    } catch {
      // Ignore
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  useEffect(() => {
    loadSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
    void refreshCacheStats();
    void refreshUsage();
  }, [refreshCacheStats, refreshUsage]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.style = settings.uiStyle;
    root.dataset.md3Seed = settings.md3Seed;
    root.dataset.motion = settings.enableAnimations ? 'on' : 'off';
  }, [settings.uiStyle, settings.md3Seed, settings.enableAnimations]);

  useEffect(() => {
    if (!loaded) return;
    setSavingProfileFor(null);
    if (section === 'general') void refreshCacheStats();
    if (section === 'usage') void refreshUsage();
  }, [section, loaded, refreshCacheStats, refreshUsage]);

  useEffect(() => {
    if (savingProfileFor) {
      window.setTimeout(() => {
        profileInputRef.current?.focus();
        profileInputRef.current?.select();
      }, 0);
    }
  }, [savingProfileFor]);

  const flashNotice = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice((cur) => (cur === msg ? '' : cur)), 2000);
  };

  const commitSettings = async (next: SubliteSettings, notice?: string) => {
    setSettings(next);
    await saveSettings(next);
    if (notice) flashNotice(notice);
  };

  const handleSave = async () => {
    await saveSettings(settings);
    flashNotice('✓ 已保存并同步');
    void refreshCacheStats();
  };

  const handleStyleChange = (uiStyle: UiStyle) => {
    setSettings((prev) => {
      const next = { ...prev, uiStyle };
      void saveSettings(next).catch(() => {});
      return next;
    });
  };

  const handleSeedChange = (md3Seed: Md3SeedColor) => {
    setSettings((prev) => {
      const next = { ...prev, md3Seed };
      void saveSettings(next).catch(() => {});
      return next;
    });
  };

  const handleAsrPresetChange = (preset: AsrProviderPreset) => {
    const meta = ASR_PRESETS[preset];
    setAsrTestMsg(null);
    setSettings((prev) => ({
      ...prev,
      asr: { ...prev.asr, preset, baseUrl: meta.baseUrl, model: meta.defaultModel },
    }));
  };

  const handleLlmPresetChange = (preset: LlmProviderPreset) => {
    const meta = LLM_PRESETS[preset];
    setLlmTestMsg(null);
    setSettings((prev) => ({
      ...prev,
      llm: { ...prev.llm, preset, baseUrl: meta.baseUrl, model: meta.defaultModel },
    }));
  };

  const openSaveProfilePrompt = (kind: 'asr' | 'llm') => {
    if (kind === 'asr') {
      const current = settings.asrProfiles.find((p) => p.id === settings.activeAsrProfileId);
      setProfileNameDraft(current?.name || makeDefaultProfileName(ASR_PRESETS[settings.asr.preset].label, settings.asr.model, true));
    } else {
      const current = settings.llmProfiles.find((p) => p.id === settings.activeLlmProfileId);
      setProfileNameDraft(current?.name || makeDefaultProfileName(LLM_PRESETS[settings.llm.preset].label, settings.llm.model, false));
    }
    setSavingProfileFor(kind);
  };

  const handleConfirmSaveProfile = async (e: Event) => {
    e.preventDefault();
    if (!savingProfileFor) return;
    const now = Date.now();
    if (savingProfileFor === 'asr') {
      const name = (profileNameDraft.trim() || makeDefaultProfileName(ASR_PRESETS[settings.asr.preset].label, settings.asr.model, true)).slice(0, 40);
      const existing = settings.asrProfiles.find((p) => p.name === name);
      const id = existing?.id ?? `asr_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const profile: AsrProfile = { id, name, config: { ...settings.asr }, updatedAt: now };
      const asrProfiles = existing
        ? settings.asrProfiles.map((p) => (p.id === id ? profile : p))
        : [...settings.asrProfiles, profile];
      setSavingProfileFor(null);
      await commitSettings({ ...settings, asrProfiles, activeAsrProfileId: id }, `✓ 已保存「${name}」`);
    } else {
      const name = (profileNameDraft.trim() || makeDefaultProfileName(LLM_PRESETS[settings.llm.preset].label, settings.llm.model, false)).slice(0, 40);
      const existing = settings.llmProfiles.find((p) => p.name === name);
      const id = existing?.id ?? `llm_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const profile: LlmProfile = { id, name, config: { ...settings.llm }, updatedAt: now };
      const llmProfiles = existing
        ? settings.llmProfiles.map((p) => (p.id === id ? profile : p))
        : [...settings.llmProfiles, profile];
      setSavingProfileFor(null);
      await commitSettings({ ...settings, llmProfiles, activeLlmProfileId: id }, `✓ 已保存「${name}」`);
    }
  };

  const handleSelectProfile = async (kind: 'asr' | 'llm', id: string) => {
    if (kind === 'asr') {
      const p = settings.asrProfiles.find((item) => item.id === id);
      if (!p) return;
      setAsrTestMsg(null);
      await commitSettings(
        { ...settings, asr: { ...p.config }, activeAsrProfileId: p.id },
        `✓ 已切换「${p.name}」`,
      );
    } else {
      const p = settings.llmProfiles.find((item) => item.id === id);
      if (!p) return;
      setLlmTestMsg(null);
      await commitSettings(
        { ...settings, llm: { ...p.config }, activeLlmProfileId: p.id },
        `✓ 已切换「${p.name}」`,
      );
    }
  };

  const handleDeleteProfile = async (kind: 'asr' | 'llm', id: string) => {
    if (kind === 'asr') {
      await commitSettings({
        ...settings,
        asrProfiles: settings.asrProfiles.filter((p) => p.id !== id),
        activeAsrProfileId: settings.activeAsrProfileId === id ? undefined : settings.activeAsrProfileId,
      });
    } else {
      await commitSettings({
        ...settings,
        llmProfiles: settings.llmProfiles.filter((p) => p.id !== id),
        activeLlmProfileId: settings.activeLlmProfileId === id ? undefined : settings.activeLlmProfileId,
      });
    }
  };

  const handleTestAsr = async () => {
    setTestingAsr(true);
    setAsrTestMsg(null);
    try {
      await saveSettings(settings);
      const res = await chrome.runtime.sendMessage({ type: 'TEST_ASR', config: settings.asr });
      setAsrTestMsg(
        res?.ok ? { ok: true, text: String(res.data) } : { ok: false, text: String(res?.error || '测试失败') },
      );
    } catch (err) {
      setAsrTestMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestingAsr(false);
    }
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    setLlmTestMsg(null);
    try {
      await saveSettings(settings);
      const res = await chrome.runtime.sendMessage({ type: 'TEST_LLM', config: settings.llm });
      setLlmTestMsg(
        res?.ok ? { ok: true, text: String(res.data) } : { ok: false, text: String(res?.error || '测试失败') },
      );
    } catch (err) {
      setLlmTestMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestingLlm(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    setCacheNotice(null);
    const prevCount = cacheStats.count;
    const prevBytes = cacheStats.transcriptBytes;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'CACHE_CLEAR' });
      if (res?.ok && res.data) {
        setCacheStats(res.data as CacheStats);
      } else {
        await refreshCacheStats();
      }
      setCacheNotice({
        ok: true,
        text:
          prevCount > 0
            ? `已清除 ${prevCount} 条字幕缓存（释放 ${formatBytes(prevBytes)}）`
            : '已清理本地缓存与站点镜像',
      });
    } catch (err) {
      setCacheNotice({ ok: false, text: err instanceof Error ? err.message : '清除缓存失败' });
    } finally {
      setClearingCache(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupNotice(null);
    try {
      await saveSettings(settings);
      const res = await chrome.runtime.sendMessage({ type: 'BACKUP_EXPORT', includeSecrets: true });
      if (!res?.ok || !res.data) throw new Error(res?.error || '导出备份失败');
      const payload = res.data as SubliteBackupPayload;
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `sublite-backup-${stamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupNotice({ ok: true, text: `已导出配置与 ${payload.transcripts.length} 条字幕备份` });
    } catch (err) {
      setBackupNotice({ ok: false, text: err instanceof Error ? err.message : '导出失败' });
    }
  };

  const handleImportBackup = async (file: File) => {
    setBackupNotice(null);
    try {
      const parsed = JSON.parse(await file.text()) as SubliteBackupPayload;
      const res = await chrome.runtime.sendMessage({ type: 'BACKUP_IMPORT', payload: parsed });
      if (!res?.ok) throw new Error(res?.error || '导入失败');
      setSettings(await loadSettings());
      await Promise.all([refreshCacheStats(), refreshUsage()]);
      const imported = Number(res.data?.importedTranscripts) || 0;
      setBackupNotice({ ok: true, text: `已恢复配置与 ${imported} 条字幕记录` });
    } catch (err) {
      setBackupNotice({ ok: false, text: err instanceof Error ? err.message : '无法解析备份文件' });
    }
  };

  const handleClearUsage = async () => {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'USAGE_CLEAR' });
      setUsage(res?.ok && res.data ? normalizeUsageStore(res.data) : createEmptyUsageStore());
    } catch {
      // Ignore
    }
  };

  // Validate LLM free-form fields only when their own string value changes,
  // so typing unrelated fields doesn't re-parse JSON on every render.
  const llmTemperatureError = useMemo(() => {
    try {
      parseTemperature(settings.llm.temperature);
      return '';
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }, [settings.llm.temperature]);

  const llmProviderOptionsError = useMemo(() => {
    try {
      parseProviderOptions(settings.llm.providerOptions);
      return '';
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }, [settings.llm.providerOptions]);

  const llmHeadersError = useMemo(() => {
    try {
      parseCustomHeaders(settings.llm.customHeaders);
      return '';
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }, [settings.llm.customHeaders]);

  if (!loaded) return null;

  const asrPresetMeta = ASR_PRESETS[settings.asr.preset];
  const llmPresetMeta = LLM_PRESETS[settings.llm.preset];

  return (
    <div class="pop-wrap">
      <div class="pop-header">
        <div class="pop-brand">
          <SubliteLogo size={20} />
          <span class="pop-title">Sublite</span>
        </div>
        <button type="button" class="pop-version" title="查看版本与更新" onClick={() => {
          setSection('general');
          requestAnimationFrame(() => {
            const panel = document.querySelector<HTMLDetailsElement>('#updates');
            if (!panel) return;
            panel.open = true;
            panel.scrollIntoView({ block: 'start' });
          });
        }}>
          v{chrome.runtime.getManifest().version} · BYOK
          {updates.available && <span class="sl-version-dot" aria-label="有新版本" />}
        </button>
      </div>

      <div class="pop-tabs">
        {(
          [
            ['asr', '语音识别'],
            ['llm', 'AI 模型'],
            ['general', '设置'],
            ['usage', '用量'],
          ] as Array<[Section, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            class={`pop-tab ${section === id ? 'active' : ''}`}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div class="pop-body">
        {section === 'asr' && (
          <>
            <div class="field">
              <label>ASR 服务商</label>
              <select
                value={settings.asr.preset}
                onChange={(e) =>
                  handleAsrPresetChange((e.target as HTMLSelectElement).value as AsrProviderPreset)
                }
              >
                {Object.entries(ASR_PRESETS).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.label}
                  </option>
                ))}
              </select>
              <span class="hint">{asrPresetMeta.hint}</span>
            </div>

            <div class="field">
              <label>{settings.asr.preset === 'local' ? '服务端点 URL' : 'API Base URL'}</label>
              <input
                type="url"
                value={settings.asr.baseUrl}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    asr: { ...prev.asr, baseUrl: (e.target as HTMLInputElement).value },
                  }))
                }
              />
            </div>

            <div class="field">
              <label>API Key {asrPresetMeta.needsKey ? '' : '(可选)'}</label>
              <input
                type="password"
                placeholder={asrPresetMeta.needsKey ? 'sk-... / gsk_...' : '本地服务通常无需填写'}
                value={settings.asr.apiKey}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    asr: { ...prev.asr, apiKey: (e.target as HTMLInputElement).value },
                  }))
                }
              />
            </div>

            <div class="row">
              <div class="field" style={{ flex: 2 }}>
                <label>模型名称</label>
                <input
                  type="text"
                  value={settings.asr.model}
                  onInput={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      asr: { ...prev.asr, model: (e.target as HTMLInputElement).value },
                    }))
                  }
                />
              </div>
              <div class="field" style={{ flex: 1 }}>
                <label>语言提示</label>
                <input
                  type="text"
                  placeholder="自动 (如 zh)"
                  value={settings.asr.language}
                  onInput={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      asr: { ...prev.asr, language: (e.target as HTMLInputElement).value },
                    }))
                  }
                />
              </div>
            </div>

            <div class="row">
              <button type="button" class="btn" disabled={testingAsr} onClick={handleTestAsr}>
                {testingAsr ? '测试中…' : '测试 ASR 连接'}
              </button>
              {asrTestMsg && (
                <span class={`status ${asrTestMsg.ok ? 'ok' : 'err'}`}>{asrTestMsg.text}</span>
              )}
            </div>

            <ProfilePills
              kind="asr"
              ariaLabel="已保存 ASR 方案"
              items={settings.asrProfiles.map((p) => ({
                id: p.id,
                name: p.name,
                preset: p.config.preset,
                model: p.config.model,
              }))}
              activeId={settings.activeAsrProfileId}
              onSelect={(id) => void handleSelectProfile('asr', id)}
              onDelete={(id) => void handleDeleteProfile('asr', id)}
            />
          </>
        )}

        {section === 'llm' && (
          <>
            <div class="field">
              <label>LLM 服务商</label>
              <select
                value={settings.llm.preset}
                onChange={(e) =>
                  handleLlmPresetChange((e.target as HTMLSelectElement).value as LlmProviderPreset)
                }
              >
                {Object.entries(LLM_PRESETS).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.label}
                  </option>
                ))}
              </select>
              <span class="hint">{llmPresetMeta.hint}</span>
            </div>

            <div class="field">
              <label>API Base URL</label>
              <input
                type="url"
                value={settings.llm.baseUrl}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, baseUrl: (e.target as HTMLInputElement).value },
                  }))
                }
              />
            </div>

            <div class="field">
              <label>API Key {llmPresetMeta.needsKey ? '' : '(Ollama 留空即可)'}</label>
              <input
                type="password"
                placeholder={llmPresetMeta.needsKey ? 'sk-...' : '可选'}
                value={settings.llm.apiKey}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, apiKey: (e.target as HTMLInputElement).value },
                  }))
                }
              />
            </div>

            <div class="field">
              <label>模型名称</label>
              <input
                type="text"
                value={settings.llm.model}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, model: (e.target as HTMLInputElement).value },
                  }))
                }
              />
            </div>

            <div class="field">
              <label>温度（可选）</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="留空使用默认（总结/追问 0.3，精校 0.1）"
                value={settings.llm.temperature}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, temperature: (e.target as HTMLInputElement).value },
                  }))
                }
              />
              {llmTemperatureError ? (
                <span class="hint err">{llmTemperatureError}</span>
              ) : (
                <span class="hint">范围 0–2，留空时使用各功能的默认温度。</span>
              )}
            </div>

            <div class="field">
              <label>提供商选项（可选）</label>
              <textarea
                rows={4}
                spellcheck={false}
                placeholder={'{\n  "thinking": {\n    "type": "disabled"\n  }\n}'}
                value={settings.llm.providerOptions}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: {
                      ...prev.llm,
                      providerOptions: (e.target as HTMLTextAreaElement).value,
                    },
                  }))
                }
              />
              {llmProviderOptionsError ? (
                <span class="hint err">{llmProviderOptionsError}</span>
              ) : (
                <span class="hint">
                  JSON 对象，会合并到每次 LLM 请求体，例如关闭深度思考。
                </span>
              )}
            </div>

            <div class="field">
              <label>请求头（可选）</label>
              <textarea
                rows={3}
                spellcheck={false}
                placeholder={'{\n  "x-opencode-session": "x-opencode-session"\n}'}
                value={settings.llm.customHeaders}
                onInput={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: {
                      ...prev.llm,
                      customHeaders: (e.target as HTMLTextAreaElement).value,
                    },
                  }))
                }
              />
              {llmHeadersError ? (
                <span class="hint err">{llmHeadersError}</span>
              ) : (
                <span class="hint">
                  JSON 对象（也兼容每行「Name: value」），用于连接测试、总结、追问与精校；不会写入网页端镜像或脱敏备份。
                </span>
              )}
            </div>

            <div class="row">
              <button type="button" class="btn" disabled={testingLlm} onClick={handleTestLlm}>
                {testingLlm ? '测试中…' : '测试 LLM 连接'}
              </button>
              {llmTestMsg && (
                <span class={`status ${llmTestMsg.ok ? 'ok' : 'err'}`}>{llmTestMsg.text}</span>
              )}
            </div>

            <ProfilePills
              kind="llm"
              ariaLabel="已保存 AI 模型方案"
              items={settings.llmProfiles.map((p) => ({
                id: p.id,
                name: p.name,
                preset: p.config.preset,
                model: p.config.model,
              }))}
              activeId={settings.activeLlmProfileId}
              onSelect={(id) => void handleSelectProfile('llm', id)}
              onDelete={(id) => void handleDeleteProfile('llm', id)}
            />
          </>
        )}

        {section === 'general' && (
          <GeneralTab
            settings={settings}
            cacheStats={cacheStats}
            checkingCache={checkingCache}
            clearingCache={clearingCache}
            cacheNotice={cacheNotice}
            backupNotice={backupNotice}
            onStyleChange={handleStyleChange}
            onSeedChange={handleSeedChange}
            onPatchSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onRefreshCache={() => void refreshCacheStats()}
            onClearCache={() => void handleClearCache()}
            onExportBackup={() => void handleExportBackup()}
            onImportBackup={(file) => void handleImportBackup(file)}
          />
        )}

        {section === 'general' && <Updates state={updates} />}

        {section === 'usage' && (
          <UsageTab
            usage={usage}
            loading={loadingUsage}
            onRefresh={() => void refreshUsage()}
            onClear={() => void handleClearUsage()}
          />
        )}
      </div>

      {section !== 'usage' && (
        <div class="pop-footer">
          {savingProfileFor ? (
            <form class="footer-profile-form" onSubmit={handleConfirmSaveProfile}>
              <input
                ref={profileInputRef}
                type="text"
                class="footer-profile-input"
                placeholder="方案名称（留空自动命名）"
                value={profileNameDraft}
                onInput={(e) => setProfileNameDraft((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setSavingProfileFor(null);
                  }
                }}
              />
              <button type="submit" class="btn primary">
                确定
              </button>
              <button type="button" class="btn" onClick={() => setSavingProfileFor(null)}>
                取消
              </button>
            </form>
          ) : (
            <>
              <span class="saved-tag">{savedNotice}</span>
              <div class="footer-actions">
                {(section === 'asr' || section === 'llm') && (
                  <button
                    type="button"
                    class="btn"
                    onClick={() => openSaveProfilePrompt(section)}
                  >
                    方案保存
                  </button>
                )}
                <button type="button" class="btn primary" onClick={handleSave}>
                  保存设置
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
