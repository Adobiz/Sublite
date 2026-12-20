import { AdvancedSettings } from './AdvancedSettings';
import { useRef } from 'preact/hooks';
import { MD3_SEED_OPTIONS } from '../../shared/constants';
import { formatBytes } from '../../shared/formatters';
import type { CacheStats, Md3SeedColor, SubliteSettings, UiStyle } from '../../shared/types';

interface GeneralTabProps {
  settings: SubliteSettings;
  cacheStats: CacheStats;
  checkingCache: boolean;
  clearingCache: boolean;
  cacheNotice: { ok: boolean; text: string } | null;
  backupNotice: { ok: boolean; text: string } | null;
  onStyleChange: (style: UiStyle) => void;
  onSeedChange: (seed: Md3SeedColor) => void;
  onPatchSettings: (patch: Partial<SubliteSettings>) => void;
  onRefreshCache: () => void;
  onClearCache: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}

export function GeneralTab({
  settings,
  cacheStats,
  checkingCache,
  clearingCache,
  cacheNotice,
  backupNotice,
  onStyleChange,
  onSeedChange,
  onPatchSettings,
  onRefreshCache,
  onClearCache,
  onExportBackup,
  onImportBackup,
}: GeneralTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const totalLocalBytes = cacheStats.transcriptBytes + cacheStats.settingsBytes;

  return (
    <>
      <div class="card-box">
        <div class="row">
          <div class="card-title">界面视觉风格</div>
          <span class="hint">
            {settings.uiStyle === 'md3' ? 'Material You · 即时生效' : '极简性能 · 零额外开销'}
          </span>
        </div>

        <div class="style-grid" role="radiogroup" aria-label="界面视觉风格">
          <button
            type="button"
            role="radio"
            aria-checked={settings.uiStyle === 'minimal'}
            class={`style-option ${settings.uiStyle === 'minimal' ? 'active' : ''}`}
            onClick={() => onStyleChange('minimal')}
          >
            <div class="style-option-head">
              <span class="style-option-name">极简性能</span>
              <span class="style-tag">默认</span>
            </div>
            <div class="style-option-desc">原生零负担，极致流畅不卡顿</div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={settings.uiStyle === 'md3'}
            class={`style-option ${settings.uiStyle === 'md3' ? 'active' : ''}`}
            onClick={() => onStyleChange('md3')}
          >
            <div class="style-option-head">
              <span class="style-option-name">Material You</span>
              <span class="style-tag md3">MD3</span>
            </div>
            <div class="style-option-desc">柔和色调与胶囊动效（轻度开销）</div>
          </button>
        </div>

        {settings.uiStyle === 'md3' && (
          <div class="seed-row">
            <span class="seed-label">Material You 主题色</span>
            <div class="seed-swatches" role="radiogroup" aria-label="Material You 主题色">
              {MD3_SEED_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={settings.md3Seed === opt.id}
                  class={`seed-swatch ${settings.md3Seed === opt.id ? 'active' : ''}`}
                  title={opt.label}
                  onClick={() => onSeedChange(opt.id)}
                >
                  <span
                    class="seed-swatch-dot"
                    style={{
                      background: `linear-gradient(135deg, ${opt.swatch} 55%, ${opt.swatchSecondary} 55%)`,
                    }}
                  />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <label class="toggle-row">
        <div>
          <div class="card-title">界面过渡动画</div>
          <div class="hint">
            开启面板展开、标签切换与字幕自动跟随的轻量过渡动效；关闭后全部即时响应
          </div>
        </div>
        <input
          type="checkbox"
          checked={settings.enableAnimations}
          onChange={(e) =>
            onPatchSettings({ enableAnimations: (e.target as HTMLInputElement).checked })
          }
        />
      </label>

      <label class="toggle-row">
        <div>
          <div class="card-title">ASR 自动上下文精校</div>
          <div class="hint">
            语音识别完成后，自动结合视频标题与简介修正同音错词和专有名词（需配置 LLM）
          </div>
        </div>
        <input
          type="checkbox"
          checked={settings.autoPolishAsr}
          onChange={(e) =>
            onPatchSettings({ autoPolishAsr: (e.target as HTMLInputElement).checked })
          }
        />
      </label>

      <label class="toggle-row">
        <div>
          <div class="card-title">进入 AI 时自动总结</div>
          <div class="hint">点击「AI」时优先显示已有核心摘要，没有时才调用模型生成。</div>
        </div>
        <input
          type="checkbox"
          checked={settings.autoSummarizeOnOpen}
          onChange={e => onPatchSettings({ autoSummarizeOnOpen: e.currentTarget.checked })}
        />
      </label>

      <div class="field">
        <label>AI 总结输出语言</label>
        <input
          type="text"
          value={settings.summaryLanguage}
          onInput={(e) =>
            onPatchSettings({ summaryLanguage: (e.target as HTMLInputElement).value })
          }
        />
      </div>

      <div class="card-box">
        <div class="row">
          <div class="card-title">本地缓存容量检测与清理</div>
          <span class="pill-metric">{formatBytes(totalLocalBytes)}</span>
        </div>
        <div class="metric-lines">
          <div>
            字幕记录：<strong>{cacheStats.count}</strong> 条（B站 {cacheStats.bilibiliCount} · YouTube{' '}
            {cacheStats.youtubeCount}，上限 {settings.maxCacheEntries} 条）
          </div>
          <div>
            字幕占用：<strong>{formatBytes(cacheStats.transcriptBytes)}</strong> · 配置与用量：
            <strong>{formatBytes(cacheStats.settingsBytes)}</strong>
          </div>
          {typeof cacheStats.originUsageBytes === 'number' && cacheStats.originUsageBytes > 0 && (
            <div>
              扩展存储总计：<strong>{formatBytes(cacheStats.originUsageBytes)}</strong>
              {typeof cacheStats.originQuotaBytes === 'number' && cacheStats.originQuotaBytes > 0
                ? ` / ${formatBytes(cacheStats.originQuotaBytes)}`
                : ''}
            </div>
          )}
        </div>
        <div class="row" style={{ marginTop: '4px' }}>
          <button type="button" class="btn" disabled={checkingCache} onClick={onRefreshCache}>
            {checkingCache ? '检测中…' : '重新检测'}
          </button>
          <button
            type="button"
            class="btn danger"
            disabled={clearingCache}
            onClick={onClearCache}
          >
            {clearingCache ? '清理中…' : '清除本地缓存'}
          </button>
        </div>
        {cacheNotice && (
          <div class={`status ${cacheNotice.ok ? 'ok' : 'err'}`}>{cacheNotice.text}</div>
        )}
      </div>

      <div class="card-box">
        <div class="card-title">卸载重装自动恢复 & 本地备份</div>
        <div class="hint">
          已启用固定扩展 ID、Chrome 同步与站点本地镜像：重装后打开 B站/YouTube 会自动恢复字幕记录与基础配置（出于安全，API Key 与自定义请求头不存入网页端，建议登录 Chrome 同步或导出 JSON 完整备份）。
        </div>
        <div class="row" style={{ marginTop: '4px' }}>
          <button type="button" class="btn" onClick={onExportBackup}>
            导出备份 (.json)
          </button>
          <button type="button" class="btn" onClick={() => fileInputRef.current?.click()}>
            导入恢复
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const input = e.target as HTMLInputElement;
              const file = input.files?.[0];
              if (file) {
                onImportBackup(file);
                input.value = '';
              }
            }}
          />
        </div>
        {backupNotice && (
          <div class={`status ${backupNotice.ok ? 'ok' : 'err'}`}>{backupNotice.text}</div>
        )}
      </div>
      <AdvancedSettings />
    </>
  );
}
