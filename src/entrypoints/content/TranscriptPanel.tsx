import type { RefObject } from 'preact';
import { memo } from 'preact/compat';
import { useMemo } from 'preact/hooks';
import { formatTimestamp } from '../../shared/formatters';
import type { SubtitleCue } from '../../shared/types';
import { FollowIcon, SearchIcon } from './Icons';
import { TranscriptResize } from './TranscriptResize';

function renderHighlightedText(text: string, highlightRe: RegExp | null, lowerQuery: string) {
  if (!highlightRe) return text;
  const parts = text.split(highlightRe);
  return parts.map((part, i) =>
    part.toLowerCase() === lowerQuery ? (
      <mark key={i} class="sl-highlight">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

interface CueRowProps {
  cue: SubtitleCue;
  index: number;
  active: boolean;
  highlightRe: RegExp | null;
  lowerQuery: string;
  onSeek: (seconds: number) => void;
}

const CueRow = memo(function CueRow({
  cue,
  index,
  active,
  highlightRe,
  lowerQuery,
  onSeek,
}: CueRowProps) {
  return (
    <button
      type="button"
      data-cue-idx={index}
      class={`sl-cue-row ${active ? 'active' : ''}`}
      onClick={() => onSeek(cue.start)}
    >
      <span class="sl-cue-time">{formatTimestamp(cue.start)}</span>
      <span class="sl-cue-text">{renderHighlightedText(cue.text, highlightRe, lowerQuery)}</span>
    </button>
  );
});

interface TranscriptPanelProps {
  filteredCues: Array<{ cue: SubtitleCue; index: number }>;
  activeCueIdx: number;
  estimatedTimestamps: boolean;
  searchQuery: string;
  autoFollow: boolean;
  cueListRef: RefObject<HTMLDivElement>;
  onSearchChange: (q: string) => void;
  onToggleFollow: () => void;
  onSeek: (seconds: number) => void;
}

export const TranscriptPanel = memo(function TranscriptPanel({
  filteredCues,
  activeCueIdx,
  estimatedTimestamps,
  searchQuery,
  autoFollow,
  cueListRef,
  onSearchChange,
  onToggleFollow,
  onSeek,
}: TranscriptPanelProps) {
  const { highlightRe, lowerQuery } = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return { highlightRe: null, lowerQuery: '' };
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return {
      highlightRe: new RegExp(`(${escaped})`, 'gi'),
      lowerQuery: trimmed.toLowerCase(),
    };
  }, [searchQuery]);

  return (
    <div key="transcript" class="sl-tab-panel">
      {estimatedTimestamps && (
        <div class="sl-notice">
          <span>当前 ASR 引擎未返回逐句时间戳，时间点按语速估算</span>
        </div>
      )}

      <div class="sl-toolbar">
        <div class="sl-search-box">
          <SearchIcon />
          <input
            type="text"
            class="sl-search-input"
            placeholder="搜索字幕关键词…"
            value={searchQuery}
            onInput={(e) => onSearchChange((e.target as HTMLInputElement).value)}
          />
          {searchQuery && (
            <button
              type="button"
              class="sl-icon-btn"
              style={{ height: '20px', padding: '0 4px' }}
              onClick={() => onSearchChange('')}
            >
              ×
            </button>
          )}
        </div>

        <button
          type="button"
          class={`sl-icon-btn ${autoFollow ? 'active' : ''}`}
          title="自动跟随播放进度"
          onClick={onToggleFollow}
        >
          <FollowIcon />
          <span>跟随</span>
        </button>
      </div>

      <div class="sl-cue-list" ref={cueListRef}>
        {filteredCues.length === 0 ? (
          <div class="sl-state-box" style={{ padding: '20px' }}>
            <div class="sl-state-desc">未找到匹配「{searchQuery}」的字幕</div>
          </div>
        ) : (
          filteredCues.map(({ cue, index }) => (
            <CueRow
              key={index}
              cue={cue}
              index={index}
              active={index === activeCueIdx}
              highlightRe={highlightRe}
              lowerQuery={lowerQuery}
              onSeek={onSeek}
            />
          ))
        )}
      </div>
      <TranscriptResize listRef={cueListRef} />
    </div>
  );
});
