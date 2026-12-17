import { getModelBrandTheme } from '../../shared/model-colors';
import type { AsrProfile, LlmProfile } from '../../shared/types';
import { CheckIcon } from './Icons';

interface ProfileMenuProps {
  asrProfiles: AsrProfile[];
  llmProfiles: LlmProfile[];
  draftAsrProfileId: string;
  draftLlmProfileId: string;
  onToggleAsr: (id: string) => void;
  onToggleLlm: (id: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ProfileMenu({
  asrProfiles,
  llmProfiles,
  draftAsrProfileId,
  draftLlmProfileId,
  onToggleAsr,
  onToggleLlm,
  onCancel,
  onConfirm,
}: ProfileMenuProps) {
  const hasSavedProfiles = asrProfiles.length > 0 || llmProfiles.length > 0;
  const draftSelectedCount =
    (draftAsrProfileId && asrProfiles.some((p) => p.id === draftAsrProfileId) ? 1 : 0) +
    (draftLlmProfileId && llmProfiles.some((p) => p.id === draftLlmProfileId) ? 1 : 0);

  return (
    <div class="sl-menu sl-profile-menu" role="dialog" aria-label="选择已保存方案">
      <div class="sl-profile-section">
        <div class="sl-profile-sec-title">
          <span>语音识别 (ASR)</span>
          <span class="sl-profile-sec-count">{asrProfiles.length}</span>
        </div>
        {asrProfiles.length === 0 ? (
          <div class="sl-profile-empty">暂无保存方案，可在插件设置中点击「方案保存」</div>
        ) : (
          <div class="sl-profile-options">
            {asrProfiles.map((p) => {
              const checked = draftAsrProfileId === p.id;
              const brand = getModelBrandTheme(p.config.model, p.config.preset, 'asr');
              return (
                <button
                  key={p.id}
                  type="button"
                  class={`sl-profile-item ${checked ? 'selected' : ''}`}
                  onClick={() => onToggleAsr(p.id)}
                >
                  <span class={`sl-check-box ${checked ? 'checked' : ''}`}>
                    {checked && <CheckIcon />}
                  </span>
                  <i
                    class={`sl-brand-dot ${brand.known ? '' : 'unfilled'}`}
                    style={
                      brand.known
                        ? { backgroundColor: brand.color }
                        : { borderColor: brand.color }
                    }
                  />
                  <span class="sl-profile-item-text">
                    <span class="sl-profile-item-name">{p.name}</span>
                    <span class="sl-profile-item-sub">{p.config.model}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div class="sl-profile-divider" />

      <div class="sl-profile-section">
        <div class="sl-profile-sec-title">
          <span>AI 模型 (LLM)</span>
          <span class="sl-profile-sec-count">{llmProfiles.length}</span>
        </div>
        {llmProfiles.length === 0 ? (
          <div class="sl-profile-empty">暂无保存方案，可在插件设置中点击「方案保存」</div>
        ) : (
          <div class="sl-profile-options">
            {llmProfiles.map((p) => {
              const checked = draftLlmProfileId === p.id;
              const brand = getModelBrandTheme(p.config.model, p.config.preset, 'llm');
              return (
                <button
                  key={p.id}
                  type="button"
                  class={`sl-profile-item ${checked ? 'selected' : ''}`}
                  onClick={() => onToggleLlm(p.id)}
                >
                  <span class={`sl-check-box ${checked ? 'checked' : ''}`}>
                    {checked && <CheckIcon />}
                  </span>
                  <i
                    class={`sl-brand-dot ${brand.known ? '' : 'unfilled'}`}
                    style={
                      brand.known
                        ? { backgroundColor: brand.color }
                        : { borderColor: brand.color }
                    }
                  />
                  <span class="sl-profile-item-text">
                    <span class="sl-profile-item-name">{p.name}</span>
                    <span class="sl-profile-item-sub">{p.config.model}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div class="sl-profile-footer">
        <span class="sl-profile-footer-hint">
          {hasSavedProfiles
            ? draftSelectedCount > 0
              ? `已选 ${draftSelectedCount} 项`
              : '可同时勾选 ASR 与 LLM'
            : '请先在设置中保存方案'}
        </span>
        <div class="sl-profile-footer-btns">
          <button type="button" class="sl-profile-cancel" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            class="sl-profile-confirm"
            disabled={!hasSavedProfiles || draftSelectedCount === 0}
            onClick={onConfirm}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}
