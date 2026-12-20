import type { SubtitleCue, VideoContext } from './types';

/** Format seconds into MM:SS or H:MM:SS */
export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) {
    return `${h}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

/** Format seconds into SRT timestamp 00:00:00,000 */
export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

/** Build a deep link URL with timestamp parameter for Bilibili or YouTube */
export function buildTimestampUrl(video: Pick<VideoContext, 'platform' | 'url'>, seconds: number): string {
  const t = Math.max(0, Math.floor(seconds));
  try {
    const parsed = new URL(video.url);
    parsed.searchParams.set('t', String(t));
    return parsed.toString();
  } catch {
    const sep = video.url.includes('?') ? '&' : '?';
    return `${video.url}${sep}t=${t}`;
  }
}

/** Format a timestamp as HH:mm for today, otherwise MM-DD HH:mm */
export function formatShortTime(ts: number): string {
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

/** Export cues as standard .srt file content */
export function toSrt(cues: SubtitleCue[]): string {
  return cues
    .map((cue, idx) => {
      const start = formatSrtTime(cue.start);
      const end = formatSrtTime(Math.max(cue.end, cue.start + 0.5));
      return `${idx + 1}\n${start} --> ${end}\n${cue.text.trim()}`;
    })
    .join('\n\n');
}

/** Export cues as clean plain text */
export function toPlainText(cues: SubtitleCue[]): string {
  return cues
    .map((cue) => cue.text.trim())
    .filter(Boolean)
    .join('\n');
}

/** Export cues (and optional summary) as Obsidian/Notion-ready Markdown with clickable timestamps */
export function toMarkdown(
  video: Pick<VideoContext, 'platform' | 'title' | 'url' | 'author'>,
  cues: SubtitleCue[],
  summary?: string,
): string {
  const lines: string[] = [];
  lines.push(`# ${video.title || 'Untitled Video'}`);
  lines.push('');
  lines.push(`- **来源**: [${video.url}](${video.url})`);
  if (video.author) {
    lines.push(`- **作者**: ${video.author}`);
  }
  lines.push('');

  if (summary && summary.trim()) {
    lines.push('## AI 总结');
    lines.push('');
    lines.push(summary.trim());
    lines.push('');
  }

  lines.push('## 字幕全文');
  lines.push('');
  let baseUrl: URL | null = null;
  try {
    baseUrl = new URL(video.url);
  } catch {
    baseUrl = null;
  }
  const hasQuery = !baseUrl && video.url.includes('?');
  for (const cue of cues) {
    const text = cue.text.trim();
    if (!text) continue;
    const ts = formatTimestamp(cue.start);
    const t = Math.max(0, Math.floor(cue.start));
    let link: string;
    if (baseUrl) {
      baseUrl.searchParams.set('t', String(t));
      link = baseUrl.toString();
    } else {
      link = `${video.url}${hasQuery ? '&' : '?'}t=${t}`;
    }
    lines.push(`- [${ts}](${link}) ${text}`);
  }
  return lines.join('\n');
}

/** Parse a timestamp token like "01:23" or "1:02:03" into seconds */
export function parseTimestampToSeconds(token: string): number | null {
  const cleaned = token.trim().replace(/^\[|\]$/g, '');
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

/** Format byte size into readable string */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Build a safe filename from video title */
export function toSafeFilename(title: string, ext: string): string {
  const base = (title || 'sublite-transcript')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${base || 'sublite-transcript'}.${ext}`;
}
