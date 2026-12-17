import { normalizeCues } from '../shared/transcript-utils';
import type { SubtitleCue, SubtitleTrackInfo, VideoContext } from '../shared/types';
import { requestPageProbe, requestYouTubeTimedtextTrigger } from './page-bridge';

export function parseYouTubeVideoId(href: string): string | null {
  try {
    const url = new URL(href);
    const v = url.searchParams.get('v');
    if (v) return v;
    const shorts = url.pathname.match(/\/shorts\/([a-zA-Z0-9_-]+)/);
    return shorts?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function extractYouTubeVideoContext(href: string): Promise<VideoContext> {
  const videoId = parseYouTubeVideoId(href) || 'unknown';
  const probe = (await requestPageProbe()).youtube;
  const fresh = probe && probe.videoId === videoId ? probe : undefined;

  const domTitle =
    document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() ||
    document.title.replace(/\s*-\s*YouTube$/, '').trim();

  return {
    platform: 'youtube',
    key: `youtube:${videoId}`,
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: fresh?.title || domTitle || 'YouTube Video',
    description: fresh?.description || '',
    author: fresh?.author,
    duration: fresh?.duration,
  };
}

/** Extract a JSON array starting right after `"captionTracks":` using balanced brackets */
function extractJsonArrayAfterKey(source: string, key: string): unknown[] | null {
  const marker = `"${key}":`;
  const idx = source.indexOf(marker);
  if (idx < 0) return null;
  const start = source.indexOf('[', idx + marker.length);
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Extract captionTracks from watch page HTML if live probe didn't have them */
async function fetchYouTubeTracksFromHtml(videoId: string): Promise<SubtitleTrackInfo[]> {
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
      credentials: 'include',
    });
    if (!res.ok) return [];
    const html = await res.text();
    const rawTracks = extractJsonArrayAfterKey(html, 'captionTracks');
    if (!rawTracks) return [];
    return rawTracks
      .filter((t: any) => t?.baseUrl)
      .map((t: any, idx: number) => ({
        id: `${t.languageCode || 'track'}-${t.kind || 'manual'}-${idx}`,
        label:
          t?.name?.simpleText ||
          (Array.isArray(t?.name?.runs)
            ? t.name.runs.map((r: any) => r?.text ?? '').join('')
            : t.languageCode || 'Captions'),
        language: String(t.languageCode || ''),
        url: String(t.baseUrl),
        isAuto: t.kind === 'asr',
      }));
  } catch {
    return [];
  }
}

export async function fetchYouTubeSubtitleTracks(video: VideoContext): Promise<SubtitleTrackInfo[]> {
  const probe = (await requestPageProbe()).youtube;
  let tracks: SubtitleTrackInfo[] = [];

  if (probe && probe.videoId === video.videoId && probe.captionTracks?.length) {
    tracks = probe.captionTracks.map((t, idx) => ({
      id: `${t.languageCode || 'track'}-${t.kind || 'manual'}-${idx}`,
      label: t.name || t.languageCode || 'Captions',
      language: t.languageCode,
      url: t.baseUrl,
      isAuto: t.kind === 'asr',
    }));
  }

  if (tracks.length === 0 && video.videoId && video.videoId !== 'unknown') {
    tracks = await fetchYouTubeTracksFromHtml(video.videoId);
  }

  return tracks.sort((a, b) => {
    // Prefer manual captions over auto-generated ASR
    if (Boolean(a.isAuto) !== Boolean(b.isAuto)) return a.isAuto ? 1 : -1;
    const score = (lang: string) => {
      if (lang.startsWith('zh')) return 0;
      if (lang.startsWith('en')) return 1;
      return 2;
    };
    return score(a.language) - score(b.language);
  });
}

export function parseYouTubeJson3(json: any): SubtitleCue[] {
  const events = json?.events;
  if (!Array.isArray(events)) return [];

  const cues: SubtitleCue[] = [];
  for (const ev of events) {
    if (!Array.isArray(ev?.segs)) continue;
    const text = ev.segs
      .map((s: any) => String(s?.utf8 ?? ''))
      .join('')
      .replace(/\n+/g, ' ')
      .trim();
    if (!text) continue;
    const start = (Number(ev.tStartMs) || 0) / 1000;
    const dur = (Number(ev.dDurationMs) || 2500) / 1000;
    cues.push({
      start: Number(start.toFixed(2)),
      end: Number((start + dur).toFixed(2)),
      text,
    });
  }
  return normalizeCues(cues);
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

/**
 * Parse both classic `<text start="..." dur="...">` and newer srv3 `<p t="..." d="...">` XML.
 */
export function parseYouTubeXml(xml: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];

  const textRegex = /<text\s+[^>]*start="([\d.]+)"(?:[^>]*dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = textRegex.exec(xml)) !== null) {
    const start = Number(match[1]) || 0;
    const dur = Number(match[2]) || 2.5;
    const text = decodeHtmlEntities(match[3].replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      cues.push({
        start: Number(start.toFixed(2)),
        end: Number((start + dur).toFixed(2)),
        text,
      });
    }
  }
  if (cues.length > 0) return normalizeCues(cues);

  // srv3 format: <p t="1200" d="3400"><s>hello</s><s> world</s></p>
  const pRegex = /<p\s+[^>]*t="(\d+)"(?:[^>]*d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
  while ((match = pRegex.exec(xml)) !== null) {
    const start = (Number(match[1]) || 0) / 1000;
    const dur = (Number(match[2]) || 2500) / 1000;
    const text = decodeHtmlEntities(match[3].replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      cues.push({
        start: Number(start.toFixed(2)),
        end: Number((start + dur).toFixed(2)),
        text,
      });
    }
  }
  return normalizeCues(cues);
}

function parseVttTimestamp(ts: string): number {
  const parts = ts.trim().split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseYouTubeVtt(vtt: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const blocks = vtt.replace(/\r\n/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [startRaw, endRaw] = lines[timeIdx].split('-->');
    const start = parseVttTimestamp(startRaw);
    const end = parseVttTimestamp(endRaw.trim().split(/\s+/)[0]);
    const text = decodeHtmlEntities(
      lines
        .slice(timeIdx + 1)
        .join(' ')
        .replace(/<[^>]+>/g, ''),
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      cues.push({
        start: Number(start.toFixed(2)),
        end: Number(Math.max(end, start + 0.5).toFixed(2)),
        text,
      });
    }
  }
  return normalizeCues(cues);
}

function parseYouTubeCaptionBody(body: string): SubtitleCue[] {
  const trimmed = body.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{')) {
    try {
      return parseYouTubeJson3(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  if (trimmed.startsWith('WEBVTT')) {
    return parseYouTubeVtt(trimmed);
  }
  if (trimmed.includes('<text') || trimmed.includes('<p ')) {
    return parseYouTubeXml(trimmed);
  }
  return [];
}

function withFormatParam(rawUrl: string, fmt: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.set('fmt', fmt);
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function pickBestTimedtextUrl(urls: string[], language: string, isAuto?: boolean): string | null {
  if (urls.length === 0) return null;
  const scored = urls.map((u) => {
    let score = 0;
    try {
      const parsed = new URL(u);
      if (parsed.searchParams.get('pot')) score += 10;
      const lang = parsed.searchParams.get('lang') || '';
      if (language && lang.toLowerCase() === language.toLowerCase()) score += 6;
      else if (language && lang.toLowerCase().startsWith(language.slice(0, 2).toLowerCase())) score += 3;
      const kind = parsed.searchParams.get('kind') || '';
      if (Boolean(isAuto) === (kind === 'asr')) score += 2;
    } catch {
      // Ignore malformed URL
    }
    return { u, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.u ?? null;
}

async function tryFetchCaptionCues(url: string): Promise<SubtitleCue[]> {
  for (const candidate of [withFormatParam(url, 'json3'), url]) {
    try {
      const res = await fetch(candidate, { credentials: 'include' });
      if (!res.ok) continue;
      const body = await res.text();
      const cues = parseYouTubeCaptionBody(body);
      if (cues.length > 0) return cues;
    } catch {
      // Try next candidate
    }
  }
  return [];
}

export async function fetchYouTubeTrackCues(track: SubtitleTrackInfo): Promise<SubtitleCue[]> {
  let videoId = '';
  try {
    videoId = new URL(track.url).searchParams.get('v') || '';
  } catch {
    // Ignore
  }

  // 1. Prefer live PO-token (`pot`) signed timedtext URL already captured by the page player
  const probe = (await requestPageProbe()).youtube;
  const liveUrl = pickBestTimedtextUrl(probe?.timedtextUrls ?? [], track.language, track.isAuto);
  if (liveUrl) {
    const liveCues = await tryFetchCaptionCues(liveUrl);
    if (liveCues.length > 0) return liveCues;
  }

  // 2. Direct page-context fetch (json3 -> raw XML/srv3/VTT)
  const directCues = await tryFetchCaptionCues(track.url);
  if (directCues.length > 0) return directCues;

  // 3. PO-token recovery: briefly trigger the YouTube player's own caption request to mint a signed `pot` URL
  if (videoId) {
    const triggeredUrls = await requestYouTubeTimedtextTrigger(videoId, track.language);
    const signedUrl = pickBestTimedtextUrl(triggeredUrls, track.language, track.isAuto);
    if (signedUrl) {
      const signedCues = await tryFetchCaptionCues(signedUrl);
      if (signedCues.length > 0) return signedCues;
    }
  }

  // 4. Final fallback via extension background fetch
  const bgRes = await chrome.runtime.sendMessage({
    type: 'FETCH_TEXT',
    url: withFormatParam(track.url, 'json3'),
  });
  if (bgRes?.ok && typeof bgRes.data === 'string') {
    const cues = parseYouTubeCaptionBody(bgRes.data);
    if (cues.length > 0) return cues;
  }

  const bgRawRes = await chrome.runtime.sendMessage({
    type: 'FETCH_TEXT',
    url: track.url,
  });
  if (bgRawRes?.ok && typeof bgRawRes.data === 'string') {
    const cues = parseYouTubeCaptionBody(bgRawRes.data);
    if (cues.length > 0) return cues;
  }

  throw new Error(bgRawRes?.error || bgRes?.error || '无法加载 YouTube 字幕');
}

/**
 * Attempt to find direct audio stream URL from live player response.
 * Note: YouTube often protects streams via signatureCipher / PO Token,
 * in which case Sublite seamlessly bridges via the Local Companion server.
 */
export async function extractYouTubeAudioUrls(
  video: VideoContext,
): Promise<{ primary?: string; backups: string[] }> {
  const probe = (await requestPageProbe()).youtube;
  if (!probe || probe.videoId !== video.videoId || !probe.audioUrls?.length) {
    return { backups: [] };
  }

  const sorted = [...probe.audioUrls].sort((a, b) => {
    // Prefer audio/mp4 (m4a) over webm, and lower bitrate for smaller uploads
    const aMp4 = a.mimeType?.includes('audio/mp4') ? 0 : 1;
    const bMp4 = b.mimeType?.includes('audio/mp4') ? 0 : 1;
    if (aMp4 !== bMp4) return aMp4 - bMp4;
    return a.bitrate - b.bitrate;
  });

  const urls = Array.from(new Set(sorted.map((item) => item.url)));
  return {
    primary: urls[0],
    backups: urls.slice(1, 3),
  };
}
