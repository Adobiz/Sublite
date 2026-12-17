import type { Platform, SubtitleCue, SubtitleTrackInfo, VideoContext } from '../shared/types';
import {
  extractBilibiliAudioUrls,
  extractBilibiliVideoContext,
  fetchBilibiliSubtitleTracks,
  fetchBilibiliTrackCues,
  parseBilibiliUrl,
} from './bilibili';
import {
  extractYouTubeAudioUrls,
  extractYouTubeVideoContext,
  fetchYouTubeSubtitleTracks,
  fetchYouTubeTrackCues,
  parseYouTubeVideoId,
} from './youtube';

export function detectPlatform(href: string): Platform | null {
  try {
    const url = new URL(href);
    if (url.hostname.includes('bilibili.com') && url.pathname.startsWith('/video/')) {
      return 'bilibili';
    }
    if (
      url.hostname.includes('youtube.com') &&
      (url.pathname === '/watch' || url.pathname.startsWith('/shorts/'))
    ) {
      return 'youtube';
    }
    return null;
  } catch {
    return null;
  }
}

export function getVideoKeyFromUrl(href: string): string | null {
  const platform = detectPlatform(href);
  if (platform === 'bilibili') {
    const { bvid, aid, page } = parseBilibiliUrl(href);
    const id = bvid || (aid ? `av${aid}` : null);
    return id ? `bilibili:${id}_p${page}` : null;
  }
  if (platform === 'youtube') {
    const id = parseYouTubeVideoId(href);
    return id ? `youtube:${id}` : null;
  }
  return null;
}

export async function extractVideoContext(href: string): Promise<VideoContext | null> {
  const platform = detectPlatform(href);
  if (platform === 'bilibili') return extractBilibiliVideoContext(href);
  if (platform === 'youtube') return extractYouTubeVideoContext(href);
  return null;
}

export async function fetchSubtitleTracks(video: VideoContext): Promise<SubtitleTrackInfo[]> {
  if (video.platform === 'bilibili') return fetchBilibiliSubtitleTracks(video);
  return fetchYouTubeSubtitleTracks(video);
}

export async function fetchTrackCues(
  video: VideoContext,
  track: SubtitleTrackInfo,
): Promise<SubtitleCue[]> {
  if (video.platform === 'bilibili') return fetchBilibiliTrackCues(track);
  return fetchYouTubeTrackCues(track);
}

export async function extractAudioSource(
  video: VideoContext,
): Promise<{ primary?: string; backups: string[] }> {
  if (video.platform === 'bilibili') return extractBilibiliAudioUrls(video);
  return extractYouTubeAudioUrls(video);
}

export function getVideoElement(): HTMLVideoElement | null {
  const videos = Array.from(document.querySelectorAll('video'));
  if (videos.length === 0) return null;
  return videos.find((v) => v.readyState > 0 || v.src || v.currentSrc) ?? videos[0];
}

export function seekVideo(seconds: number): void {
  const video = getVideoElement();
  if (!video) return;
  video.currentTime = Math.max(0, seconds);
  if (video.paused) {
    void video.play().catch(() => {});
  }
}
