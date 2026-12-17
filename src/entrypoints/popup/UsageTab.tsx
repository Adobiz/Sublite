import { useMemo } from 'preact/hooks';
import { formatBytes } from '../../shared/formatters';
import { getModelBrandTheme } from '../../shared/model-colors';
import type { ModelUsageBucket, UsageAction, UsageStore } from '../../shared/types';
import {
  formatDurationCompact,
  formatTokenCount,
  getDailyUsageSeries,
} from '../../shared/usage';
import { DailyTrendChart } from './UsageCharts';

const ACTION_LABELS: Record<UsageAction, string> = {
  asr: '语音识别',
  polish: '字幕精校',
  summary: 'AI 总结',
  qa: '视频追问',
};

function formatShortTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface UsageTabProps {
  usage: UsageStore;
  loading: boolean;
  onRefresh: () => void;
  onClear: () => void;
}

export function UsageTab({ usage, loading, onRefresh, onClear }: UsageTabProps) {
  const summary = useMemo(() => {
    const buckets: ModelUsageBucket[] = Object.values(usage.byModel).sort(
      (a, b) => b.lastUsedAt - a.lastUsedAt,
    );
    let llmRequests = 0;
    let llmInputTokens = 0;
    let llmOutputTokens = 0;
    let llmTotalTokens = 0;
    let llmHasEstimated = false;

    let asrRequests = 0;
    let asrTotalTokens = 0;
    let asrAudioSeconds = 0;
    let asrAudioBytes = 0;

    for (const b of buckets) {
      if (b.kind === 'asr') {
        asrRequests += b.requests;
        asrTotalTokens += b.totalTokens;
        asrAudioSeconds += b.audioSeconds;
        asrAudioBytes += b.audioBytes;
      } else {
        llmRequests += b.requests;
        llmInputTokens += b.inputTokens;
        llmOutputTokens += b.outputTokens;
        llmTotalTokens += b.totalTokens;
        if (b.hasEstimated) llmHasEstimated = true;
      }
    }

    return {
      buckets,
      llmRequests,
      llmInputTokens,
      llmOutputTokens,
      llmTotalTokens,
      llmHasEstimated,
      asrRequests,
      asrTotalTokens,
      asrAudioSeconds,
      asrAudioBytes,
      maxModelTokens: buckets.reduce((m, b) => Math.max(m, b.totalTokens), 0),
      series7: getDailyUsageSeries(usage, 7),
      series14: getDailyUsageSeries(usage, 14),
    };
  }, [usage]);

  return (
    <>
      <div class="usage-grid">
        <div class="usage-kpi">
          <div class="usage-kpi-label">LLM 总 Token</div>
          <div class="usage-kpi-val">
            {formatTokenCount(summary.llmTotalTokens)}
            {summary.llmHasEstimated && <span class="est-tag">含估算</span>}
          </div>
          <div class="usage-kpi-sub">
            入 {formatTokenCount(summary.llmInputTokens)} · 出{' '}
            {formatTokenCount(summary.llmOutputTokens)}
          </div>
        </div>

        <div class="usage-kpi">
          <div class="usage-kpi-label">ASR 识别消耗</div>
          <div class="usage-kpi-val">
            {summary.asrAudioSeconds > 0 ? formatDurationCompact(summary.asrAudioSeconds) : '0 秒'}
          </div>
          <div class="usage-kpi-sub">
            Token {formatTokenCount(summary.asrTotalTokens)}
            {summary.asrAudioBytes > 0 ? ` · ${formatBytes(summary.asrAudioBytes)}` : ''}
          </div>
        </div>

        <div class="usage-kpi compact">
          <div class="usage-kpi-label">LLM 调用次数</div>
          <div class="usage-kpi-val sm">{summary.llmRequests} 次</div>
        </div>

        <div class="usage-kpi compact">
          <div class="usage-kpi-label">ASR 识别次数</div>
          <div class="usage-kpi-val sm">{summary.asrRequests} 次</div>
        </div>
      </div>

      <DailyTrendChart
        series7={summary.series7}
        series14={summary.series14}
        modelBuckets={summary.buckets}
      />

      <div class="card-box">
        <div class="row">
          <div class="card-title">按模型用量分布</div>
          <span class="hint">{summary.buckets.length} 个模型</span>
        </div>

        {summary.buckets.length === 0 ? (
          <div class="empty-usage">
            暂无用量记录。完成一次语音识别、字幕精校或 AI 总结后将自动统计。
          </div>
        ) : (
          <div class="usage-list">
            {summary.buckets.map((b) => {
              const ratio =
                summary.maxModelTokens > 0
                  ? Math.max(3, Math.round((b.totalTokens / summary.maxModelTokens) * 100))
                  : 0;
              const inputRatio =
                b.kind === 'llm' && b.totalTokens > 0
                  ? Math.round((b.inputTokens / b.totalTokens) * 100)
                  : 0;
              const brand = getModelBrandTheme(b.model, b.provider, b.kind);
              return (
                <div key={`${b.kind}:${b.provider}:${b.model}`} class="usage-model-row">
                  <div class="row">
                    <div class="usage-model-head">
                      <span
                        class={`kind-badge ${b.kind}`}
                        style={
                          brand.known
                            ? { backgroundColor: brand.softBg, color: brand.color }
                            : undefined
                        }
                      >
                        {b.kind.toUpperCase()}
                      </span>
                      <span class="usage-model-name" title={`${b.provider} / ${b.model}`}>
                        {b.model}
                      </span>
                      {b.hasEstimated && <span class="est-tag">估算</span>}
                    </div>
                    <span class="usage-req-count">{b.requests} 次</span>
                  </div>

                  <div class="model-bar-track" aria-hidden="true">
                    <div
                      class={`model-bar-fill ${brand.known ? 'known' : 'unknown'}`}
                      style={{
                        width: `${ratio}%`,
                        backgroundColor: brand.known ? brand.softBg : 'transparent',
                        borderColor: brand.known ? 'transparent' : brand.color,
                      }}
                    >
                      {brand.known && (
                        <div
                          class="model-bar-input"
                          style={{
                            width:
                              b.kind === 'llm' && inputRatio > 0 && inputRatio < 100
                                ? `${inputRatio}%`
                                : '100%',
                            backgroundColor: brand.color,
                          }}
                        />
                      )}
                    </div>
                  </div>

                  <div class="usage-model-meta">
                    <span class="provider-tag">{b.provider}</span>
                    {b.kind === 'llm' ? (
                      <span>
                        总 {formatTokenCount(b.totalTokens)}（入 {formatTokenCount(b.inputTokens)} / 出{' '}
                        {formatTokenCount(b.outputTokens)}）
                      </span>
                    ) : (
                      <span>
                        时长 {formatDurationCompact(b.audioSeconds)} · Token{' '}
                        {formatTokenCount(b.totalTokens)}
                        {b.audioBytes > 0 ? ` · ${formatBytes(b.audioBytes)}` : ''}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {usage.recent.length > 0 && (
        <div class="card-box">
          <div class="row">
            <div class="card-title">最近调用记录</div>
            <span class="hint">最近 {Math.min(usage.recent.length, 8)} 条</span>
          </div>
          <div class="recent-list">
            {usage.recent.slice(0, 8).map((ev) => (
              <div key={ev.id} class="recent-item">
                <div class="row">
                  <span class="recent-action">
                    <strong>{ACTION_LABELS[ev.action]}</strong> · {ev.model}
                  </span>
                  <span class="recent-time">{formatShortTime(ev.timestamp)}</span>
                </div>
                <div class="recent-meta">
                  <span>
                    {ev.kind === 'asr' && ev.audioSeconds
                      ? `${formatDurationCompact(ev.audioSeconds)} · ${formatTokenCount(ev.totalTokens)} tok`
                      : `${formatTokenCount(ev.totalTokens)} tok (${formatTokenCount(ev.inputTokens)}→${formatTokenCount(ev.outputTokens)})`}
                    {ev.estimated ? ' · 估算' : ''}
                  </span>
                  {ev.videoTitle && <span class="recent-title">{ev.videoTitle}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div class="row">
        <button type="button" class="btn" disabled={loading} onClick={onRefresh}>
          {loading ? '刷新中…' : '刷新用量'}
        </button>
        <button
          type="button"
          class="btn danger"
          disabled={summary.buckets.length === 0 && usage.recent.length === 0}
          onClick={onClear}
        >
          清空用量记录
        </button>
      </div>
    </>
  );
}
