import { MAX_DIRECT_AUDIO_BYTES } from '../shared/constants';
import { formatBytes } from '../shared/formatters';
import { normalizeCues, plainTextToEstimatedCues } from '../shared/transcript-utils';
import type {
  AsrConfig,
  AsrPortRequest,
  AsrProgressEvent,
  SubtitleCue,
  TranscriptSource,
} from '../shared/types';
import { estimateTextTokens } from '../shared/usage';
import { polishCuesWithLlm, type TokenUsageMetrics } from './llm';
import { withBilibiliAudioHeaderRule } from './bilibili-audio-rule';

export interface AsrUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimated: boolean;
  audioSeconds: number;
  audioBytes: number;
}

export interface AsrPipelineResult {
  cues: SubtitleCue[];
  source: TranscriptSource;
  estimatedTimestamps?: boolean;
  language?: string;
  asrUsage?: AsrUsageMetrics;
  polishUsage?: TokenUsageMetrics;
}

function buildAsrUsage(
  data: any,
  cues: SubtitleCue[],
  fallbackDurationSec = 0,
  audioBytes = 0,
): AsrUsageMetrics {
  const lastCueEnd = cues.length > 0 ? cues[cues.length - 1].end : 0;
  const audioSeconds = Math.max(
    0,
    Number(data?.duration) || Number(data?.usage?.seconds) || Number(fallbackDurationSec) || lastCueEnd || 0,
  );

  const u = data?.usage;
  if (u && typeof u === 'object') {
    const input = Number(u.input_tokens ?? u.prompt_tokens ?? 0);
    const output = Number(u.output_tokens ?? u.completion_tokens ?? 0);
    const total = Number(u.total_tokens ?? input + output);
    if (total > 0 || input > 0 || output > 0) {
      return {
        inputTokens: Math.max(0, Math.round(input)),
        outputTokens: Math.max(0, Math.round(output)),
        totalTokens: Math.max(Math.round(input + output), Math.round(total)),
        estimated: false,
        audioSeconds,
        audioBytes,
      };
    }
  }

  // Fallback: estimate output transcript tokens when ASR provider bills by duration and omits token usage
  const fullText = cues.map((c) => c.text).join('\n');
  const outputTokens = estimateTextTokens(fullText);
  return {
    inputTokens: 0,
    outputTokens,
    totalTokens: outputTokens,
    estimated: true,
    audioSeconds,
    audioBytes,
  };
}

function buildTranscriptionUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/audio/transcriptions')) return clean;
  return `${clean}/audio/transcriptions`;
}

async function downloadAudioWithProgress(
  urls: string[],
  onProgress: (ev: AsrProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  let lastError = '音频流下载失败';

  for (const url of urls) {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        lastError = `音频下载失败 (HTTP ${res.status})`;
        continue;
      }

      const contentLength = Number(res.headers.get('content-length')) || 0;
      if (contentLength > MAX_DIRECT_AUDIO_BYTES) {
        throw new Error(
          `音轨体积 ${formatBytes(contentLength)} 超过云端单次上限 (${formatBytes(MAX_DIRECT_AUDIO_BYTES)})，建议改用「本地 Companion 端点」处理超长视频`,
        );
      }

      if (!res.body) {
        const blob = await res.blob();
        if (blob.size > MAX_DIRECT_AUDIO_BYTES) {
          throw new Error(
            `音轨体积 ${formatBytes(blob.size)} 超过单次上传上限 (${formatBytes(MAX_DIRECT_AUDIO_BYTES)})`,
          );
        }
        return blob;
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      let lastEmitAt = 0;
      let lastPercent = -1;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          if (received > MAX_DIRECT_AUDIO_BYTES) {
            reader.cancel().catch(() => {});
            throw new Error(
              `音轨超过 ${formatBytes(MAX_DIRECT_AUDIO_BYTES)} 上限，请改用本地 Companion 端点处理超长视频`,
            );
          }
          chunks.push(value);
          const percent =
            contentLength > 0 ? Math.min(99, Math.round((received / contentLength) * 100)) : undefined;
          const now = Date.now();
          const percentChanged = percent !== undefined && Math.abs(percent - lastPercent) >= 2;
          const timeElapsed = lastEmitAt === 0 || now - lastEmitAt >= 120;
          if (percentChanged || timeElapsed) {
            lastEmitAt = now;
            if (percent !== undefined) lastPercent = percent;
            onProgress({
              stage: 'downloading',
              message: contentLength
                ? `下载纯音轨 ${formatBytes(received)} / ${formatBytes(contentLength)}`
                : `下载纯音轨 ${formatBytes(received)}`,
              percent,
            });
          }
        }
      }

      // Always report completion / 100% even if the last throttled update was skipped.
      onProgress({
        stage: 'downloading',
        message: contentLength
          ? `下载纯音轨 ${formatBytes(received)} / ${formatBytes(contentLength)}`
          : `下载纯音轨 ${formatBytes(received)}`,
        percent: 100,
      });

      return new Blob(chunks as BlobPart[], { type: 'audio/mp4' });
    } catch (err) {
      if (signal?.aborted) throw new Error('已取消语音识别');
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('超过')) throw err;
      lastError = msg;
    }
  }

  throw new Error(lastError);
}

export const DEFAULT_COMPANION_URL = 'http://127.0.0.1:18765/transcribe';

function getCompanionHealthUrl(transcribeUrl: string): string {
  return transcribeUrl.trim().replace(/\/transcribe\/?$/, '') + '/health';
}

function resolveCompanionEndpoint(req: AsrPortRequest): string {
  const savedLocal = req.settings.asrProfiles?.find(
    (p) => p.config.preset === 'local' && p.config.baseUrl.trim(),
  );
  return savedLocal?.config.baseUrl.trim() || DEFAULT_COMPANION_URL;
}

export async function isCompanionReachable(
  transcribeUrl = DEFAULT_COMPANION_URL,
  signal?: AbortSignal,
): Promise<boolean> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 750);
  try {
    const res = await fetch(getCompanionHealthUrl(transcribeUrl), {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const info = await res.json().catch(() => null);
    // Strictly verify identity so we never accidentally hit another app occupying the port
    return info?.service === 'sublite-companion' && info?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

async function runLocalCompanionAsr(
  req: AsrPortRequest,
  onProgress: (ev: AsrProgressEvent) => void,
  signal?: AbortSignal,
  options?: { endpointUrl?: string; upstreamAsr?: AsrConfig; progressMessage?: string },
): Promise<AsrPipelineResult> {
  const { asr } = req.settings;
  const endpoint = (options?.endpointUrl ?? asr.baseUrl).trim();
  if (!endpoint) {
    throw new Error('请在设置中填写本地 Companion ASR 服务地址');
  }

  onProgress({
    stage: 'transcribing',
    message: options?.progressMessage || '正在通过本地 Companion 提取音轨并识别…',
  });

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const authKey = (options?.upstreamAsr?.apiKey ?? asr.apiKey).trim();
  if (authKey) {
    headers.Authorization = `Bearer ${authKey}`;
  }

  const bodyPayload: Record<string, unknown> = {
    url: req.video.url,
    platform: req.video.platform,
    videoId: req.video.videoId,
    title: req.video.title,
    model: (options?.upstreamAsr?.model ?? asr.model).trim() || undefined,
    language: (options?.upstreamAsr?.language ?? asr.language).trim() || undefined,
  };
  if (options?.upstreamAsr) {
    bodyPayload.upstreamAsr = options.upstreamAsr;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyPayload),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let errMsg = errText.slice(0, 220);
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error) errMsg = String(parsed.error);
    } catch {
      // Use raw text
    }
    throw new Error(`本地 Companion 报错 (${res.status}): ${errMsg}`);
  }

  const data = await res.json();
  const audioBytes = Number(data?.audioBytes) || 0;
  const rawCues = Array.isArray(data?.cues)
    ? data.cues
    : Array.isArray(data?.segments)
      ? data.segments
      : null;

  if (rawCues && rawCues.length > 0) {
    const cues = normalizeCues(
      rawCues.map((s: any) => ({
        start: Number(s.start ?? s.from) || 0,
        end: Number(s.end ?? s.to) || 0,
        text: String(s.text ?? s.content ?? ''),
      })),
    );
    return {
      cues,
      source: 'asr',
      estimatedTimestamps: false,
      language: data?.language,
      asrUsage: buildAsrUsage(data, cues, req.video.duration, audioBytes),
    };
  }

  if (typeof data?.text === 'string' && data.text.trim()) {
    const cues = plainTextToEstimatedCues(data.text, req.video.duration);
    return {
      cues,
      source: 'asr',
      estimatedTimestamps: true,
      language: data?.language,
      asrUsage: buildAsrUsage(data, cues, req.video.duration, audioBytes),
    };
  }

  throw new Error('本地 Companion 返回内容为空');
}

async function callCloudAsr(
  asr: AsrConfig,
  audioBlob: Blob,
  titleHint: string,
  useVerboseJson: boolean,
  signal?: AbortSignal,
): Promise<Response> {
  const form = new FormData();
  form.append('file', new File([audioBlob], 'audio.m4a', { type: 'audio/mp4' }));
  form.append('model', asr.model.trim());

  if (useVerboseJson) {
    form.append('response_format', 'verbose_json');
  }
  if (asr.language.trim()) {
    form.append('language', asr.language.trim());
  }
  if (asr.preset !== 'siliconflow' && titleHint.trim()) {
    form.append('prompt', titleHint.trim().slice(0, 120));
  }

  const headers: Record<string, string> = {};
  if (asr.apiKey.trim()) {
    headers.Authorization = `Bearer ${asr.apiKey.trim()}`;
  }

  return fetch(buildTranscriptionUrl(asr.baseUrl), {
    method: 'POST',
    headers,
    body: form,
    signal,
  });
}

export async function runAsrPipeline(
  req: AsrPortRequest,
  onProgress: (ev: AsrProgressEvent) => void,
  signal?: AbortSignal,
): Promise<AsrPipelineResult> {
  const { settings, video } = req;
  const { asr, llm } = settings;

  let result: AsrPipelineResult | undefined;

  if (asr.preset === 'local') {
    // If user selected Local Companion directly without server-side key, pass first saved cloud profile if any
    const savedCloud = settings.asrProfiles?.find(
      (p) => p.config.preset !== 'local' && p.config.apiKey.trim(),
    );
    result = await runLocalCompanionAsr(req, onProgress, signal, {
      upstreamAsr: !asr.apiKey.trim() && savedCloud ? savedCloud.config : undefined,
    });
  } else {
    if (!asr.apiKey.trim()) {
      throw new Error('请先点击浏览器工具栏 Sublite 图标，配置语音识别 (ASR) API Key');
    }

    const audioUrls = [req.audioUrl, ...(req.backupAudioUrls ?? [])].filter(
      (u): u is string => Boolean(u),
    );

    const tryAutoCompanionBridge = async (): Promise<AsrPipelineResult | null> => {
      const endpoint = resolveCompanionEndpoint(req);
      if (!(await isCompanionReachable(endpoint, signal))) {
        return null;
      }
      return runLocalCompanionAsr(req, onProgress, signal, {
        endpointUrl: endpoint,
        upstreamAsr: asr,
        progressMessage: `已通过本地 Companion 桥接提取音轨并转发 ${asr.model}…`,
      });
    };

    let audioBlob: Blob | null = null;
    if (audioUrls.length === 0) {
      const bridged = await tryAutoCompanionBridge();
      if (bridged) {
        result = bridged;
      } else {
        throw new Error(
          video.platform === 'youtube'
            ? 'YouTube 限制了浏览器直取音轨。请启动本地轻量桥接服务后重试（无需切换当前 ASR 配置）'
            : '未能获取到视频纯音轨，请刷新页面后重试',
        );
      }
    } else {
      onProgress({ stage: 'downloading', message: '准备下载低码率纯音轨…', percent: 0 });
      try {
        const download = () => downloadAudioWithProgress(audioUrls, onProgress, signal);
        audioBlob =
          video.platform === 'bilibili'
            ? await withBilibiliAudioHeaderRule(download)
            : await download();
      } catch (downloadErr) {
        if (signal?.aborted) throw downloadErr;
        // Seamless auto-bridge via local Companion on YouTube 403 / oversized audio
        const bridged = await tryAutoCompanionBridge();
        if (bridged) {
          result = bridged;
        } else {
          throw downloadErr;
        }
      }
    }

    if (audioBlob) {
      onProgress({
        stage: 'transcribing',
        message: `正在语音识别 (${formatBytes(audioBlob.size)} · ${asr.model})…`,
      });

      const preferVerbose = asr.preset !== 'siliconflow';
      let res = await callCloudAsr(asr, audioBlob, video.title, preferVerbose, signal);

      // Some OpenAI-compatible servers reject response_format=verbose_json; retry cleanly
      if (!res.ok && preferVerbose && (res.status === 400 || res.status === 422)) {
        res = await callCloudAsr(asr, audioBlob, video.title, false, signal);
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`语音识别失败 (${res.status}): ${errText.slice(0, 220)}`);
      }

      const data = await res.json();
      if (Array.isArray(data?.segments) && data.segments.length > 0) {
        const cues = normalizeCues(
          data.segments.map((seg: any) => ({
            start: Number(seg.start) || 0,
            end: Number(seg.end) || 0,
            text: String(seg.text ?? ''),
          })),
        );
        result = {
          cues,
          source: 'asr',
          estimatedTimestamps: false,
          language: typeof data.language === 'string' ? data.language : undefined,
          asrUsage: buildAsrUsage(data, cues, video.duration, audioBlob.size),
        };
      } else if (typeof data?.text === 'string' && data.text.trim()) {
        const cues = plainTextToEstimatedCues(data.text, video.duration);
        result = {
          cues,
          source: 'asr',
          estimatedTimestamps: true,
          language: typeof data.language === 'string' ? data.language : undefined,
          asrUsage: buildAsrUsage(data, cues, video.duration, audioBlob.size),
        };
      } else {
        throw new Error('ASR 返回结果为空，请检查音频或模型配置');
      }
    }
  }

  if (!result) {
    throw new Error('语音识别未返回有效字幕');
  }

  // Optional context-aware polishing using video title + description
  const canPolish =
    settings.autoPolishAsr &&
    result.cues.length > 0 &&
    (llm.preset === 'ollama' || Boolean(llm.apiKey.trim()));

  if (canPolish) {
    onProgress({ stage: 'polishing', message: '结合视频标题与简介精校术语和断句…', percent: 0 });
    try {
      const polished = await polishCuesWithLlm(video, result.cues, llm, signal, (ev) => {
        onProgress({
          stage: 'polishing',
          message: ev.message,
          percent: ev.percent,
        });
      });
      result = {
        ...result,
        cues: polished.cues,
        source: polished.failedBatches === 0 ? 'asr-polished' : 'asr',
        polishUsage: polished.usage,
      };
    } catch {
      // Polishing is best-effort; keep raw ASR transcript on failure
    }
  }

  onProgress({ stage: 'done', message: `识别完成，共 ${result.cues.length} 条字幕`, percent: 100 });
  return result;
}

export async function testAsrConnection(config: AsrConfig): Promise<string> {
  if (!config.baseUrl.trim()) {
    throw new Error('请填写 ASR API 地址');
  }
  if (config.preset === 'local') {
    const healthUrl = getCompanionHealthUrl(config.baseUrl);
    const res = await fetch(healthUrl).catch(() => fetch(config.baseUrl.trim(), { method: 'OPTIONS' }));
    if (res.ok) {
      try {
        const info = await res.json();
        if (info?.service === 'sublite-companion') {
          if (!info.ytDlp) {
            throw new Error('Companion 已启动，但未检测到 yt-dlp，请先安装 yt-dlp');
          }
          const modeLabel = info.mode === 'local' ? '本地 faster-whisper' : '云端转发';
          const segLabel = info.ffmpeg ? '支持超长分段' : '未装 ffmpeg';
          return `Companion 就绪（${modeLabel} · yt-dlp ✓ · ${segLabel}）`;
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('yt-dlp')) throw err;
      }
      return '端口可达（非 Sublite 官方 Companion，请确认接口兼容）';
    }
    if (res.status === 405) {
      return '本地 Companion 服务可达';
    }
    throw new Error(`本地服务响应 HTTP ${res.status}`);
  }

  if (!config.apiKey.trim()) {
    throw new Error('请填写 ASR API Key');
  }

  const modelsUrl = `${config.baseUrl.trim().replace(/\/+$/, '')}/models`;
  const res = await fetch(modelsUrl, {
    headers: { Authorization: `Bearer ${config.apiKey.trim()}` },
  });
  if (res.ok) {
    return `认证通过 (${config.model})`;
  }
  const text = await res.text().catch(() => '');
  throw new Error(`认证失败 (${res.status}): ${text.slice(0, 140)}`);
}
