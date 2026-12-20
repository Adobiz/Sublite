import { normalizeCues } from '../shared/transcript-utils';
import type { SubtitleCue, SubtitleTrackInfo, VideoContext } from '../shared/types';
import { extractWbiKeyFromUrl, signWbiParams } from '../shared/wbi';
import { requestPageProbe } from './page-bridge';

interface WbiKeyCache {
  imgKey: string;
  subKey: string;
  fetchedAt: number;
}

let wbiCache: WbiKeyCache | null = null;
let pendingWbiKeys: Promise<{ imgKey: string; subKey: string } | null> | null = null;
const WBI_TTL_MS = 30 * 60 * 1000;

export function parseBilibiliUrl(href: string): { bvid?: string; aid?: number; page: number } {
  try {
    const url = new URL(href);
    const bvMatch = url.pathname.match(/\/video\/(BV[a-zA-Z0-9]+)/i);
    const avMatch = url.pathname.match(/\/video\/av(\d+)/i);
    const p = Math.max(1, Number(url.searchParams.get('p')) || 1);
    return {
      bvid: bvMatch?.[1],
      aid: avMatch ? Number(avMatch[1]) : undefined,
      page: p,
    };
  } catch {
    return { page: 1 };
  }
}

export function normalizeProtocolUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('//')) return `https:${url}`;
  if (url.startsWith('http://')) return url.replace(/^http:\/\//, 'https://');
  return url;
}

async function fetchJsonWithCookies<T = any>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function fetchWbiKeys(): Promise<{ imgKey: string; subKey: string } | null> {
  try {
    const nav = await fetchJsonWithCookies<any>('https://api.bilibili.com/x/web-interface/nav');
    const imgUrl = nav?.data?.wbi_img?.img_url;
    const subUrl = nav?.data?.wbi_img?.sub_url;
    if (imgUrl && subUrl) {
      wbiCache = {
        imgKey: extractWbiKeyFromUrl(imgUrl),
        subKey: extractWbiKeyFromUrl(subUrl),
        fetchedAt: Date.now(),
      };
      return { imgKey: wbiCache.imgKey, subKey: wbiCache.subKey };
    }
  } catch {
    // Fallback to unsigned endpoint if nav fails
  }
  return null;
}

async function getWbiKeys(): Promise<{ imgKey: string; subKey: string } | null> {
  if (wbiCache && Date.now() - wbiCache.fetchedAt < WBI_TTL_MS) {
    return { imgKey: wbiCache.imgKey, subKey: wbiCache.subKey };
  }
  if (!pendingWbiKeys) {
    pendingWbiKeys = fetchWbiKeys().finally(() => {
      pendingWbiKeys = null;
    });
  }
  return pendingWbiKeys;
}

interface BilibiliContextInput {
  videoId: string;
  page: number;
  url?: string;
  title?: string;
  description?: string;
  author?: string;
  duration?: number;
  bvid?: string;
  aid?: number;
  cid?: number;
}

function buildBilibiliContext(input: BilibiliContextInput): VideoContext {
  const canonicalUrl = `https://www.bilibili.com/video/${input.videoId}${input.page > 1 ? `?p=${input.page}` : ''}`;
  return {
    platform: 'bilibili',
    key: `bilibili:${input.videoId}_p${input.page}`,
    videoId: input.videoId,
    url: input.url ?? canonicalUrl,
    title: input.title || document.title.replace(/_哔哩哔哩_bilibili$/, '').trim(),
    description: input.description || '',
    author: input.author,
    duration: input.duration,
    bvid: input.bvid,
    aid: input.aid,
    cid: input.cid,
    page: input.page,
  };
}

export async function extractBilibiliVideoContext(href: string): Promise<VideoContext> {
  const { bvid: urlBvid, aid: urlAid, page } = parseBilibiliUrl(href);
  const probe = (await requestPageProbe()).bilibili;

  // Verify probe matches current SPA route (Bilibili SPA can keep stale __INITIAL_STATE__)
  const probeMatches =
    probe &&
    ((urlBvid && probe.bvid?.toLowerCase() === urlBvid.toLowerCase()) ||
      (urlAid && probe.aid === urlAid)) &&
    probe.cid;

  if (probeMatches && probe) {
    const videoId = probe.bvid || `av${probe.aid}`;
    return buildBilibiliContext({
      videoId,
      page,
      title: probe.title,
      description: probe.desc,
      author: probe.author,
      duration: probe.duration,
      bvid: probe.bvid,
      aid: probe.aid,
      cid: probe.cid,
    });
  }

  // Fallback: fetch fresh metadata from Bilibili web API
  const query = urlBvid
    ? `bvid=${encodeURIComponent(urlBvid)}`
    : urlAid
      ? `aid=${urlAid}`
      : '';

  if (query) {
    try {
      const view = await fetchJsonWithCookies<any>(
        `https://api.bilibili.com/x/web-interface/view?${query}`,
      );
      const data = view?.data;
      if (data) {
        const pages = Array.isArray(data.pages) ? data.pages : [];
        const pageInfo = pages.find((p: any) => Number(p.page) === page) ?? pages[0];
        const videoId = data.bvid || `av${data.aid}`;
        return buildBilibiliContext({
          videoId,
          page,
          title: data.title,
          description: data.desc,
          author: data.owner?.name,
          duration: pageInfo?.duration || data.duration,
          bvid: data.bvid,
          aid: data.aid,
          cid: pageInfo?.cid || data.cid,
        });
      }
    } catch {
      // Fall through to DOM fallback
    }
  }

  const fallbackId = urlBvid || (urlAid ? `av${urlAid}` : 'unknown');
  return buildBilibiliContext({
    videoId: fallbackId,
    page,
    url: href,
    bvid: urlBvid,
    aid: urlAid,
  });
}

export async function fetchBilibiliSubtitleTracks(video: VideoContext): Promise<SubtitleTrackInfo[]> {
  if (!video.cid || (!video.aid && !video.bvid)) return [];

  const baseParams: Record<string, string | number> = { cid: video.cid };
  if (video.aid) baseParams.aid = video.aid;
  else if (video.bvid) baseParams.bvid = video.bvid;

  let playerData: any = null;

  // Prefer WBI-signed endpoint (required for AI subtitles on many videos)
  const wbiKeys = await getWbiKeys();
  if (wbiKeys) {
    try {
      const signed = signWbiParams(baseParams, wbiKeys.imgKey, wbiKeys.subKey);
      const res = await fetchJsonWithCookies<any>(
        `https://api.bilibili.com/x/player/wbi/v2?${signed}`,
      );
      if (res?.code === 0) playerData = res.data;
    } catch {
      // Fallback below
    }
  }

  if (!playerData) {
    try {
      const qs = new URLSearchParams(
        Object.entries(baseParams).map(([k, v]) => [k, String(v)]),
      ).toString();
      const res = await fetchJsonWithCookies<any>(`https://api.bilibili.com/x/player/v2?${qs}`);
      if (res?.code === 0) playerData = res.data;
    } catch {
      return [];
    }
  }

  const rawList = playerData?.subtitle?.subtitles;
  if (!Array.isArray(rawList)) return [];

  return rawList
    .filter((item: any) => item?.subtitle_url)
    .map((item: any) => ({
      id: String(item.id_str || item.id || item.lan),
      label: String(item.lan_doc || item.lan || '字幕'),
      language: String(item.lan || ''),
      url: normalizeProtocolUrl(String(item.subtitle_url)),
      isAuto: String(item.lan || '').startsWith('ai-'),
    }))
    .sort((a: SubtitleTrackInfo, b: SubtitleTrackInfo) => {
      // Prefer manual subtitles over AI subtitles, and Chinese first
      if (Boolean(a.isAuto) !== Boolean(b.isAuto)) return a.isAuto ? 1 : -1;
      const aZh = a.language.includes('zh') ? 0 : 1;
      const bZh = b.language.includes('zh') ? 0 : 1;
      return aZh - bZh;
    });
}

export function parseBilibiliSubtitleJson(json: any): SubtitleCue[] {
  const body = json?.body;
  if (!Array.isArray(body)) return [];
  const cues: SubtitleCue[] = body.map((item: any) => ({
    start: Number(item.from) || 0,
    end: Number(item.to) || 0,
    text: String(item.content ?? ''),
  }));
  return normalizeCues(cues);
}

export async function fetchBilibiliTrackCues(track: SubtitleTrackInfo): Promise<SubtitleCue[]> {
  // Subtitle JSON lives on aisubtitle.hdslb.com; fetch directly or via background if CORS blocks
  try {
    const res = await fetch(track.url);
    if (res.ok) {
      const json = await res.json();
      return parseBilibiliSubtitleJson(json);
    }
  } catch {
    // Fallback to background fetch
  }

  const bgRes = await chrome.runtime.sendMessage({
    type: 'FETCH_JSON',
    url: track.url,
  });
  if (bgRes?.ok) {
    return parseBilibiliSubtitleJson(bgRes.data);
  }
  throw new Error(bgRes?.error || '无法加载 B 站字幕文件');
}

/**
 * Extract the lowest-bitrate DASH pure audio stream URLs for fast, low-bandwidth ASR.
 */
export async function extractBilibiliAudioUrls(
  video: VideoContext,
): Promise<{ primary?: string; backups: string[] }> {
  const candidates: Array<{ url: string; bandwidth: number }> = [];

  // 1. Try fresh playurl API (always accurate even after SPA page navigation)
  if (video.cid && (video.bvid || video.aid)) {
    const params: Record<string, string | number> = {
      cid: video.cid,
      fnval: 16, // DASH format
      fnver: 0,
      fourk: 0,
    };
    if (video.bvid) params.bvid = video.bvid;
    else if (video.aid) params.aid = video.aid;

    try {
      const wbiKeys = await getWbiKeys();
      const url = wbiKeys
        ? `https://api.bilibili.com/x/player/wbi/playurl?${signWbiParams(params, wbiKeys.imgKey, wbiKeys.subKey)}`
        : `https://api.bilibili.com/x/player/playurl?${new URLSearchParams(
            Object.entries(params).map(([k, v]) => [k, String(v)]),
          ).toString()}`;

      const res = await fetchJsonWithCookies<any>(url);
      const audios = res?.data?.dash?.audio;
      if (Array.isArray(audios)) {
        for (const a of audios) {
          const bw = Number(a?.bandwidth) || 0;
          const mainUrl = a?.baseUrl || a?.base_url;
          if (mainUrl) candidates.push({ url: mainUrl, bandwidth: bw });
          const backups = a?.backupUrl || a?.backup_url;
          if (Array.isArray(backups)) {
            for (const b of backups) {
              if (typeof b === 'string' && b) {
                candidates.push({ url: b, bandwidth: bw + 1 });
              }
            }
          }
        }
      }
    } catch {
      // Fallback to page probe below
    }
  }

  // 2. Fallback to window.__playinfo__ from page probe
  if (candidates.length === 0) {
    const probe = (await requestPageProbe()).bilibili;
    if (probe?.audioUrls?.length) {
      for (const a of probe.audioUrls) {
        candidates.push({ url: a.url, bandwidth: a.bandwidth });
      }
    }
  }

  // Sort by lowest bandwidth first so audio upload is tiny & fast (e.g. 64kbps ~4.8MB/10min)
  candidates.sort((a, b) => a.bandwidth - b.bandwidth);
  const uniqueUrls = Array.from(new Set(candidates.map((c) => c.url)));
  return {
    primary: uniqueUrls[0],
    backups: uniqueUrls.slice(1, 4),
  };
}
