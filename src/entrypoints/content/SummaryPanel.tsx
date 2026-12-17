import { SUMMARY_PRESETS } from '../../shared/constants';
import type { SummaryPresetId } from '../../shared/types';
import { RefreshIcon, SendIcon, SparkleIcon } from './Icons';
import { MarkdownView } from './MarkdownView';

interface SummaryPanelProps {
  activePreset: SummaryPresetId;
  summaries: Record<string, string>;
  summaryStreaming: boolean;
  summaryError: string;
  llmModel: string;
  qaHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  qaInput: string;
  qaStreaming: boolean;
  onSelectPreset: (preset: SummaryPresetId, force: boolean) => void;
  onQaInputChange: (val: string) => void;
  onAskQuestion: (e: Event) => void;
  onSeek: (seconds: number) => void;
}

export function SummaryPanel({
  activePreset,
  summaries,
  summaryStreaming,
  summaryError,
  llmModel,
  qaHistory,
  qaInput,
  qaStreaming,
  onSelectPreset,
  onQaInputChange,
  onAskQuestion,
  onSeek,
}: SummaryPanelProps) {
  return (
    <div key="summary" class="sl-tab-panel">
      <div class="sl-preset-bar">
        <div class="sl-preset-pills">
          {SUMMARY_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              class={`sl-pill ${activePreset === p.id ? 'active' : ''}`}
              disabled={summaryStreaming}
              onClick={() => onSelectPreset(p.id, false)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          class="sl-icon-btn"
          title="重新生成"
          disabled={summaryStreaming}
          onClick={() => onSelectPreset(activePreset, true)}
        >
          <RefreshIcon />
        </button>
      </div>

      {summaryError && <div class="sl-error">{summaryError}</div>}

      <div class="sl-summary-body">
        {summaries[activePreset] ? (
          <MarkdownView text={summaries[activePreset]} onSeek={onSeek} />
        ) : summaryStreaming ? (
          <div class="sl-state-box" style={{ padding: '18px' }}>
            <div class="sl-progress-track">
              <div class="sl-progress-fill indeterminate" />
            </div>
            <div class="sl-state-desc">正在生成 {llmModel} 总结…</div>
          </div>
        ) : (
          <div class="sl-state-box" style={{ padding: '18px' }}>
            <button
              type="button"
              class="sl-btn-primary"
              onClick={() => onSelectPreset(activePreset, true)}
            >
              <SparkleIcon />
              <span>生成AI总结</span>
            </button>
          </div>
        )}

        {qaHistory.length > 0 && (
          <div class="sl-qa-history">
            {qaHistory.map((item, idx) => (
              <div key={idx} class={`sl-qa-msg ${item.role}`}>
                {item.role === 'user' ? (
                  item.content
                ) : item.content ? (
                  <MarkdownView text={item.content} onSeek={onSeek} />
                ) : (
                  <span style={{ color: 'var(--sl-text-muted)' }}>思考中…</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <form class="sl-qa-form" onSubmit={onAskQuestion}>
        <input
          type="text"
          class="sl-qa-input"
          placeholder="针对当前视频内容追问…"
          value={qaInput}
          disabled={qaStreaming}
          onInput={(e) => onQaInputChange((e.target as HTMLInputElement).value)}
        />
        <button
          type="submit"
          class="sl-icon-btn active"
          disabled={qaStreaming || !qaInput.trim()}
          title="发送"
        >
          <SendIcon />
        </button>
      </form>
    </div>
  );
}
