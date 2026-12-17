import { useMemo, useState } from 'preact/hooks';
import {
  getModelBrandTheme,
  parseUsageBucketKey,
  type ModelBrandTheme,
} from '../../shared/model-colors';
import type { DailyUsageBucket, ModelUsageBucket, UsageKind } from '../../shared/types';
import { formatDurationCompact, formatTokenCount } from '../../shared/usage';

type ChartMode = 'bar' | 'line';
type DayRange = 7 | 14;

interface DailyTrendChartProps {
  series7: DailyUsageBucket[];
  series14: DailyUsageBucket[];
  modelBuckets: ModelUsageBucket[];
}

interface ChartSeries {
  id: string;
  gradId: string;
  label: string;
  kind: UsageKind;
  theme: ModelBrandTheme;
  values: number[];
  total: number;
}

function niceMax(rawMax: number): number {
  if (rawMax <= 0) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const frac = rawMax / exp;
  let niceFrac = 1;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 2.5) niceFrac = 2.5;
  else if (frac <= 5) niceFrac = 5;
  else niceFrac = 10;
  return niceFrac * exp;
}

function shortDateLabel(isoDate: string): string {
  return isoDate.slice(5).replace('-', '/');
}

function shortModelLabel(model: string, brandLabel: string, known: boolean): string {
  const clean = model.includes('/') ? model.slice(model.lastIndexOf('/') + 1) : model;
  if (clean.length <= 16) return clean;
  if (known) return brandLabel;
  return `${clean.slice(0, 14)}…`;
}

function buildLinePath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    d += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }
  return d;
}

function buildAreaPath(
  points: Array<{ x: number; y: number }>,
  baselineY: number,
): string {
  if (points.length === 0) return '';
  const line = buildLinePath(points);
  const last = points[points.length - 1];
  const first = points[0];
  return `${line} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

export function DailyTrendChart({ series7, series14, modelBuckets }: DailyTrendChartProps) {
  const [mode, setMode] = useState<ChartMode>('bar');
  const [range, setRange] = useState<DayRange>(7);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const data = range === 7 ? series7 : series14;

  // Build per-model (or fallback primary-brand) daily series
  const { seriesList, maxVal, totalTokens, hasData } = useMemo(() => {
    const primaryLlm = modelBuckets
      .filter((b) => b.kind === 'llm')
      .sort((a, b) => b.totalTokens - a.totalTokens)[0];
    const primaryAsr = modelBuckets
      .filter((b) => b.kind === 'asr')
      .sort((a, b) => b.totalTokens - a.totalTokens)[0];

    const fallbackLlmKey = primaryLlm
      ? `llm:${primaryLlm.provider}:${primaryLlm.model}`
      : 'llm::LLM';
    const fallbackAsrKey = primaryAsr
      ? `asr:${primaryAsr.provider}:${primaryAsr.model}`
      : 'asr::ASR';

    const perDayMaps: Array<Record<string, number>> = data.map((d) => {
      const map: Record<string, number> = {};
      if (d.byModel && Object.keys(d.byModel).length > 0) {
        for (const [k, v] of Object.entries(d.byModel)) {
          if (v > 0) map[k] = v;
        }
      } else {
        // Legacy bucket without per-model map: attribute to top model so brand color still applies
        if (d.llmTokens > 0) map[fallbackLlmKey] = d.llmTokens;
        if (d.asrTokens > 0) map[fallbackAsrKey] = d.asrTokens;
      }
      return map;
    });

    const totalsByKey = new Map<string, number>();
    for (const dayMap of perDayMaps) {
      for (const [k, v] of Object.entries(dayMap)) {
        totalsByKey.set(k, (totalsByKey.get(k) ?? 0) + v);
      }
    }

    const sortedKeys = Array.from(totalsByKey.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    const list: ChartSeries[] = sortedKeys.map(([key, total], idx) => {
      const { kind, provider, model } = parseUsageBucketKey(key);
      const theme = getModelBrandTheme(model, provider, kind);
      return {
        id: key,
        gradId: `sl-brand-grad-${idx}`,
        label: shortModelLabel(model || provider || kind.toUpperCase(), theme.brandLabel, theme.known),
        kind,
        theme,
        values: perDayMaps.map((m) => m[key] ?? 0),
        total,
      };
    });

    let rawMax = 0;
    let sumTokens = 0;
    for (let i = 0; i < data.length; i++) {
      let dayStack = 0;
      let dayMax = 0;
      for (const s of list) {
        const v = s.values[i] ?? 0;
        dayStack += v;
        if (v > dayMax) dayMax = v;
      }
      sumTokens += dayStack;
      const peak = mode === 'bar' ? dayStack : dayMax;
      if (peak > rawMax) rawMax = peak;
    }

    return {
      seriesList: list,
      maxVal: niceMax(rawMax),
      totalTokens: sumTokens,
      hasData: sumTokens > 0,
    };
  }, [data, modelBuckets, mode]);

  // SVG coordinate system
  const W = 340;
  const H = 132;
  const padL = 36;
  const padR = 8;
  const padT = 10;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baselineY = padT + plotH;

  const slotW = plotW / Math.max(1, data.length);
  const toY = (val: number) =>
    baselineY - Math.min(1, Math.max(0, val / maxVal)) * plotH;

  const seriesPoints = seriesList.map((s) =>
    s.values.map((v, i) => ({
      x: padL + slotW * (i + 0.5),
      y: toY(v),
      val: v,
    })),
  );

  const hovered = hoverIdx !== null && data[hoverIdx] ? data[hoverIdx] : null;
  const hoveredBreakdown =
    hoverIdx !== null
      ? seriesList
          .map((s) => ({ series: s, value: s.values[hoverIdx] ?? 0 }))
          .filter((item) => item.value > 0)
      : [];

  const yTicks = [0, maxVal / 2, maxVal];
  const xLabelStep = range === 7 ? 1 : 3;

  return (
    <div class="card-box chart-card">
      <div class="row">
        <div class="card-title">每日消耗趋势</div>
        <div class="chart-controls">
          <div class="seg-group" role="group" aria-label="图表类型">
            <button
              type="button"
              class={`seg-btn ${mode === 'bar' ? 'active' : ''}`}
              onClick={() => setMode('bar')}
            >
              柱状图
            </button>
            <button
              type="button"
              class={`seg-btn ${mode === 'line' ? 'active' : ''}`}
              onClick={() => setMode('line')}
            >
              折线图
            </button>
          </div>
          <div class="seg-group" role="group" aria-label="时间范围">
            <button
              type="button"
              class={`seg-btn ${range === 7 ? 'active' : ''}`}
              onClick={() => {
                setRange(7);
                setHoverIdx(null);
              }}
            >
              7天
            </button>
            <button
              type="button"
              class={`seg-btn ${range === 14 ? 'active' : ''}`}
              onClick={() => {
                setRange(14);
                setHoverIdx(null);
              }}
            >
              14天
            </button>
          </div>
        </div>
      </div>

      {/* Inline brand legend or active-day hover readout */}
      <div class="chart-readout">
        {hovered ? (
          <div class="chart-hover-info">
            <span class="chart-hover-date">{shortDateLabel(hovered.date)}</span>
            {hoveredBreakdown.length > 0 ? (
              hoveredBreakdown.slice(0, 3).map(({ series, value }) => (
                <span key={series.id} class="legend-item">
                  <i
                    class={`legend-dot ${series.theme.known ? '' : 'unfilled'}`}
                    style={
                      series.theme.known
                        ? { backgroundColor: series.theme.color }
                        : { borderColor: series.theme.color }
                    }
                  />
                  {series.label} {formatTokenCount(value)}
                </span>
              ))
            ) : (
              <span class="chart-period-total">无消耗</span>
            )}
            {hovered.asrAudioSeconds > 0 && (
              <span class="chart-period-total">
                ({formatDurationCompact(hovered.asrAudioSeconds)})
              </span>
            )}
            <span class="chart-hover-req">
              {hovered.llmRequests + hovered.asrRequests} 次
            </span>
          </div>
        ) : (
          <div class="chart-legend-row">
            <div class="chart-legend">
              {seriesList.length > 0 ? (
                seriesList.slice(0, 4).map((s) => (
                  <span key={s.id} class="legend-item" title={`${s.label}${s.theme.known ? '' : '（未知模型 · 不填充）'}`}>
                    <i
                      class={`legend-dot ${s.theme.known ? '' : 'unfilled'}`}
                      style={
                        s.theme.known
                          ? { backgroundColor: s.theme.color }
                          : { borderColor: s.theme.color }
                      }
                    />
                    {s.label}
                  </span>
                ))
              ) : (
                <span class="chart-period-total">按模型品牌自动配色</span>
              )}
            </div>
            <span class="chart-period-total">
              近 {range} 天 {formatTokenCount(totalTokens)}
            </span>
          </div>
        )}
      </div>

      <div class="chart-svg-wrap" onMouseLeave={() => setHoverIdx(null)}>
        <svg
          class="chart-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`近 ${range} 天用量${mode === 'bar' ? '柱状图' : '折线图'}`}
        >
          {/* Concrete hex gradients ONLY for known brands; unknown models stay strictly unfilled */}
          <defs>
            {seriesList.map(
              (s) =>
                s.theme.known && (
                  <linearGradient key={s.gradId} id={s.gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color={s.theme.color} stop-opacity="0.22" />
                    <stop offset="100%" stop-color={s.theme.color} stop-opacity="0.02" />
                  </linearGradient>
                ),
            )}
          </defs>

          {/* Horizontal gridlines + Y labels */}
          {yTicks.map((tick, idx) => {
            const y = toY(tick);
            return (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  class={idx === 0 ? 'chart-axis-base' : 'chart-grid-line'}
                />
                <text x={padL - 5} y={y + 3} text-anchor="end" class="chart-axis-text">
                  {tick === 0 ? '0' : formatTokenCount(tick)}
                </text>
              </g>
            );
          })}

          {/* Hover highlight column */}
          {hoverIdx !== null && (
            <rect
              x={padL + slotW * hoverIdx + 1}
              y={padT}
              width={Math.max(2, slotW - 2)}
              height={plotH}
              rx={4}
              class="chart-hover-band"
            />
          )}

          {/* BAR MODE: stacked per-model brand-colored bars */}
          {mode === 'bar' &&
            data.map((d, dayIdx) => {
              const barW = Math.max(5, Math.min(20, slotW * 0.54));
              const x = padL + slotW * (dayIdx + 0.5) - barW / 2;
              const isHover = hoverIdx === dayIdx;

              const segments = seriesList
                .map((s) => ({
                  series: s,
                  val: s.values[dayIdx] ?? 0,
                }))
                .filter((seg) => seg.val > 0);

              if (segments.length === 0) {
                return (
                  <g key={d.date} class={isHover ? 'chart-bar-group active' : 'chart-bar-group'}>
                    <rect
                      x={x}
                      y={baselineY - 2}
                      width={barW}
                      height={2}
                      rx={1}
                      class="chart-bar-empty"
                    />
                  </g>
                );
              }

              let accY = baselineY;
              return (
                <g key={d.date} class={isHover ? 'chart-bar-group active' : 'chart-bar-group'}>
                  {segments.map((seg, segIdx) => {
                    const rawH = Math.max(2, (seg.val / maxVal) * plotH);
                    const remaining = Math.max(0, accY - padT);
                    const h = Math.min(remaining, rawH);
                    accY -= h;
                    const isTop = segIdx === segments.length - 1;
                    return (
                      <rect
                        key={seg.series.id}
                        x={x}
                        y={accY}
                        width={barW}
                        height={h}
                        rx={isTop ? 2.5 : 1}
                        fill={seg.series.theme.known ? seg.series.theme.color : 'none'}
                        stroke={seg.series.theme.known ? 'none' : seg.series.theme.color}
                        stroke-width={seg.series.theme.known ? 0 : 1.4}
                        fill-opacity={isHover ? 1 : 0.88}
                      />
                    );
                  })}
                </g>
              );
            })}

          {/* LINE MODE: brand-colored curves (known brands get soft tinted fill; unknown models get NO fill) */}
          {mode === 'line' && (
            <g>
              {hasData &&
                seriesList.map((s, sIdx) =>
                  s.theme.known ? (
                    <path
                      key={`area-${s.id}`}
                      d={buildAreaPath(seriesPoints[sIdx], baselineY)}
                      fill={`url(#${s.gradId})`}
                    />
                  ) : null,
                )}

              {seriesList.map((s, sIdx) => (
                <path
                  key={`line-${s.id}`}
                  d={buildLinePath(seriesPoints[sIdx])}
                  class="chart-line-brand"
                  stroke={s.theme.color}
                  stroke-dasharray={s.theme.known ? undefined : '4 2.5'}
                />
              ))}

              {hoverIdx !== null && (
                <line
                  x1={padL + slotW * (hoverIdx + 0.5)}
                  y1={padT}
                  x2={padL + slotW * (hoverIdx + 0.5)}
                  y2={baselineY}
                  class="chart-guide-line"
                />
              )}

              {seriesList.map((s, sIdx) =>
                seriesPoints[sIdx].map((pt, i) => {
                  const isHover = hoverIdx === i;
                  if (!isHover && pt.val === 0 && (range === 14 || sIdx > 0)) return null;
                  return (
                    <circle
                      key={`dot-${s.id}-${data[i].date}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={isHover ? 4 : pt.val > 0 ? 2.5 : 1.4}
                      fill={s.theme.known ? s.theme.color : 'var(--bg)'}
                      stroke={s.theme.known ? 'var(--bg)' : s.theme.color}
                      stroke-width={1.3}
                    />
                  );
                }),
              )}
            </g>
          )}

          {/* X-axis date labels */}
          {data.map((d, i) => {
            const showLabel = i === 0 || i === data.length - 1 || i % xLabelStep === 0;
            if (!showLabel) return null;
            if (range === 14 && i === data.length - 2) return null;
            const x = padL + slotW * (i + 0.5);
            return (
              <text
                key={`x-${d.date}`}
                x={x}
                y={H - 5}
                text-anchor="middle"
                class={`chart-axis-text ${hoverIdx === i ? 'active' : ''}`}
              >
                {shortDateLabel(d.date)}
              </text>
            );
          })}

          {/* Empty state subtle centered label */}
          {!hasData && (
            <text
              x={padL + plotW / 2}
              y={padT + plotH / 2 + 3}
              text-anchor="middle"
              class="chart-empty-text"
            >
              近 {range} 天暂无消耗记录
            </text>
          )}

          {/* Full-column invisible hit targets for smooth hover */}
          {data.map((d, i) => (
            <rect
              key={`hit-${d.date}`}
              x={padL + slotW * i}
              y={padT}
              width={slotW}
              height={plotH + padB}
              fill="transparent"
              class="chart-hit-target"
              onMouseEnter={() => setHoverIdx(i)}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}
