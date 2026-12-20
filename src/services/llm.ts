import {
  hasCustomAuthHeader,
  hasHeader,
  parseCustomHeaders,
  setHeader,
} from '../shared/llm-headers';
import { parseProviderOptions, parseTemperature } from '../shared/llm-options';
import { buildPolishBatchMessages, parsePolishedBatch } from '../shared/transcript-utils';
import type { LlmConfig, PolishProgressEvent, SubtitleCue, VideoContext } from '../shared/types';
import { estimateMessagesTokens, estimateTextTokens } from '../shared/usage';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TokenUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimated: boolean;
}

interface StreamChatOptions {
  sessionId?: string;
  temperature?: number;
  /** Abort if no bytes arrive for this duration (ms). Default: 45000 */
  idleTimeoutMs?: number;
  /** Called whenever any chunk/byte arrives from the stream (including reasoning tokens) */
  onActivity?: () => void;
  /** Called once when the completion finishes with real or estimated token usage */
  onUsage?: (usage: TokenUsageMetrics) => void;
  /** Internal pre-parsed config to avoid re-parsing JSON/headers per polish batch */
  prepared?: PreparedLlmConfig;
}

export interface PolishResult {
  cues: SubtitleCue[];
  changedCount: number;
  failedBatches: number;
  usage: TokenUsageMetrics;
}

interface PreparedLlmConfig {
  url: string;
  isOpenCodeOrigin: boolean;
  model: string;
  baseHeaders: Record<string, string>;
  providerOptions: Record<string, unknown>;
  temperature: number | undefined;
}

function buildChatUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
}

function prepareLlmConfig(config: LlmConfig): PreparedLlmConfig {
  if (!config.baseUrl.trim()) {
    throw new Error('请先在插件设置中配置 LLM API 地址');
  }
  const customHeaders = parseCustomHeaders(config.customHeaders);
  const providerOptions = parseProviderOptions(config.providerOptions);
  const temperature = parseTemperature(config.temperature);
  if (
    config.preset !== 'ollama' &&
    !config.apiKey.trim() &&
    !hasCustomAuthHeader(customHeaders)
  ) {
    throw new Error('请先点击浏览器工具栏 Sublite 图标配置 LLM API Key');
  }
  const model = config.model.trim();
  if (!model) {
    throw new Error('请先在插件设置中填写 LLM 模型名称');
  }

  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${config.apiKey.trim()}`;
  }
  for (const [name, value] of Object.entries(customHeaders)) {
    setHeader(baseHeaders, name, value);
  }

  const url = buildChatUrl(config.baseUrl);
  let isOpenCodeOrigin = false;
  try {
    isOpenCodeOrigin = new URL(url).origin === 'https://opencode.ai';
  } catch {
    // Keep false for malformed URLs
  }

  return { url, isOpenCodeOrigin, model, baseHeaders, providerOptions, temperature };
}

function buildHtmlResponseError(status: number, requestUrl: string): string {
  let host = '';
  try {
    host = new URL(requestUrl).hostname.toLowerCase();
  } catch {
    // Keep generic guidance for malformed URLs
  }
  if (host === 'opencode.ai' || host.endsWith('.opencode.ai')) {
    return `接口地址返回了网页（HTTP ${status}）：${requestUrl} 不是 API 端点。OpenCode Go 请将 Base URL 改为 https://opencode.ai/inference/go/v1`;
  }
  return `接口地址返回了网页（HTTP ${status}）：${requestUrl} 不是 API 端点，请检查 LLM Base URL（通常以 /v1 结尾）`;
}

async function extractErrorText(res: Response, requestUrl: string): Promise<string> {
  try {
    const raw = await res.text();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(raw)) {
      return buildHtmlResponseError(res.status, requestUrl);
    }
    try {
      const json = JSON.parse(raw);
      return json?.error?.message || json?.message || raw.slice(0, 240);
    } catch {
      return raw.slice(0, 240) || `HTTP ${res.status}`;
    }
  } catch {
    return `HTTP ${res.status}`;
  }
}

// Go routes conversations by a stable opaque ID. Only send it to OpenCode
// or to a compatible gateway that explicitly requests this header.
async function postChat(
  prepared: PreparedLlmConfig,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  sessionId: string = crypto.randomUUID(),
): Promise<Response> {
  const headers: Record<string, string> = { ...prepared.baseHeaders };
  const sessionHeader = 'x-opencode-session';
  if (prepared.isOpenCodeOrigin && !hasHeader(headers, sessionHeader)) {
    setHeader(headers, sessionHeader, sessionId);
  }

  // Each retry changes one option at most once, regardless of rejection order.
  for (;;) {
    const response = await fetch(prepared.url, {
      method: 'POST',
      headers: { ...headers },
      body: JSON.stringify({ ...prepared.providerOptions, ...payload }),
      signal,
    });
    if (response.ok) {
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error(buildHtmlResponseError(response.status, prepared.url));
      }
      return response;
    }
    const detail = await extractErrorText(response, prepared.url);
    if (response.status === 400 || response.status === 422) {
      if (/missing x-opencode-session/i.test(detail)) {
        if (hasHeader(headers, sessionHeader)) {
          throw new Error(
            '请求已包含 x-opencode-session，但服务端仍提示缺少会话标识，请检查自定义请求头或代理是否被网关正确转发。',
          );
        }
        setHeader(headers, sessionHeader, sessionId);
        continue;
      }
      if (payload.stream_options) {
        delete payload.stream_options;
        continue;
      }
    }
    throw new Error(`LLM 请求失败 (${response.status}): ${detail}`);
  }
}

function createWatchdogController(parentSignal: AbortSignal | undefined, idleTimeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastResetAt = 0;

  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const reset = (force = false) => {
    const now = Date.now();
    // Avoid clearing & recreating timers on every high-frequency SSE token chunk
    if (!force && timer !== null && now - lastResetAt < 1000) return;
    lastResetAt = now;
    if (timer !== null) clearTimeout(timer);
    if (idleTimeoutMs > 0 && !controller.signal.aborted) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, idleTimeoutMs);
    }
  };

  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  };

  reset(true);

  return {
    signal: controller.signal,
    reset,
    cleanup,
    isTimedOut: () => timedOut,
  };
}

function mapLlmError(
  err: unknown,
  isTimedOut: () => boolean,
  signal: AbortSignal | undefined,
  timeoutMessage: string,
): never {
  if (isTimedOut()) throw new Error(timeoutMessage);
  if (signal?.aborted) throw new Error('已取消');
  throw err;
}

function extractApiUsage(obj: any): TokenUsageMetrics | null {
  const u = obj?.usage;
  if (!u || typeof u !== 'object') return null;
  const input = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
  const output = Number(u.completion_tokens ?? u.output_tokens ?? 0);
  const total = Number(u.total_tokens ?? input + output);
  if (total <= 0 && input <= 0 && output <= 0) return null;
  return {
    inputTokens: Math.max(0, Math.round(input)),
    outputTokens: Math.max(0, Math.round(output)),
    totalTokens: Math.max(Math.round(input + output), Math.round(total)),
    estimated: false,
  };
}

function resolveUsageMetrics(
  apiUsage: TokenUsageMetrics | null,
  messages: ChatMessage[],
  outputText: string,
): TokenUsageMetrics {
  if (apiUsage) return apiUsage;
  const inputTokens = estimateMessagesTokens(messages);
  const outputTokens = estimateTextTokens(outputText);
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    estimated: true,
  };
}

export async function streamChatCompletion(
  config: LlmConfig,
  messages: ChatMessage[],
  onChunk: (delta: string) => void,
  signal?: AbortSignal,
  options?: StreamChatOptions,
): Promise<string> {
  const prepared = options?.prepared ?? prepareLlmConfig(config);
  const temperature = prepared.temperature ?? options?.temperature ?? 0.3;
  const idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;
  const watchdog = createWatchdogController(signal, idleTimeoutMs);

  try {
    const res = await postChat(
      prepared,
      {
        model: prepared.model,
        messages,
        stream: true,
        temperature,
        stream_options: { include_usage: true },
      },
      watchdog.signal,
      options?.sessionId,
    );
    watchdog.reset(true);

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json') || !res.body) {
      const data = await res.json();
      options?.onActivity?.();
      const content = String(data?.choices?.[0]?.message?.content ?? '');
      if (content) onChunk(content);
      options?.onUsage?.(resolveUsageMetrics(extractApiUsage(data), messages, content));
      return content;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';
    let apiUsage: TokenUsageMetrics | null = null;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) return;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const parsed = JSON.parse(payload);
        const maybeUsage = extractApiUsage(parsed);
        if (maybeUsage) {
          apiUsage = maybeUsage;
        }
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta;
          onChunk(delta);
        }
      } catch {
        // Skip partial/non-JSON SSE comments
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        watchdog.reset();
        options?.onActivity?.();
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        processLine(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    options?.onUsage?.(resolveUsageMetrics(apiUsage, messages, fullText));
    return fullText;
  } catch (err) {
    mapLlmError(err, watchdog.isTimedOut, signal, 'LLM 响应超时，请稍后重试或切换更快的模型');
  } finally {
    watchdog.cleanup();
  }
}

export async function completeChat(
  config: LlmConfig,
  messages: ChatMessage[],
  signal?: AbortSignal,
  timeoutMs = 60_000,
): Promise<string> {
  const prepared = prepareLlmConfig(config);
  const watchdog = createWatchdogController(signal, timeoutMs);

  try {
    const res = await postChat(
      prepared,
      {
        model: prepared.model,
        messages,
        stream: false,
        temperature: prepared.temperature ?? 0.1,
      },
      watchdog.signal,
    );

    const data = await res.json();
    return String(data?.choices?.[0]?.message?.content ?? '');
  } catch (err) {
    mapLlmError(err, watchdog.isTimedOut, signal, 'LLM 请求超时，请检查网络或 API 地址');
  } finally {
    watchdog.cleanup();
  }
}

/**
 * Context-aware ASR transcript polishing using video title + description.
 * Uses streaming + small concurrent batches + delta progress updates so it stays fast,
 * avoids O(N×B) copying, and keeps MV3 Service Workers alive.
 */
export async function polishCuesWithLlm(
  video: VideoContext,
  cues: SubtitleCue[],
  config: LlmConfig,
  signal?: AbortSignal,
  onProgress?: (event: PolishProgressEvent) => void,
): Promise<PolishResult> {
  const prepared = prepareLlmConfig(config);
  if (cues.length === 0) {
    return {
      cues: [],
      changedCount: 0,
      failedBatches: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimated: false },
    };
  }

  const sessionId = crypto.randomUUID();
  const BATCH_SIZE = 35;
  const CONCURRENCY = 2;
  const result = cues.map((c) => ({ ...c }));

  const batches: Array<Array<{ index: number; text: string }>> = [];
  for (let start = 0; start < cues.length; start += BATCH_SIZE) {
    batches.push(
      cues.slice(start, start + BATCH_SIZE).map((c, offset) => ({
        index: start + offset,
        text: c.text,
      })),
    );
  }

  const totalBatches = batches.length;
  let completedBatches = 0;
  let failedBatches = 0;
  let matchedCount = 0;
  let changedCount = 0;
  let firstError = '';
  let nextBatchIdx = 0;
  let lastHeartbeatAt = Date.now();
  const totalUsage: TokenUsageMetrics = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimated: false,
  };

  onProgress?.({
    completedBatches: 0,
    totalBatches,
    percent: 4,
    message: `正在精校字幕 (0/${totalBatches} 批)…`,
  });

  const emitHeartbeat = () => {
    const now = Date.now();
    if (now - lastHeartbeatAt < 4000) return;
    lastHeartbeatAt = now;
    const basePct = Math.round((completedBatches / totalBatches) * 100);
    onProgress?.({
      completedBatches,
      totalBatches,
      percent: Math.min(96, Math.max(6, basePct)),
      message: `正在精校字幕 (${completedBatches}/${totalBatches} 批)…`,
    });
  };

  const runBatch = async (
    slice: Array<{ index: number; text: string }>,
  ): Promise<Array<{ index: number; text: string }>> => {
    const validIndices = new Set(slice.map((item) => item.index));
    const messages = buildPolishBatchMessages(video, slice);

    const output = await streamChatCompletion(config, messages, () => {}, signal, {
      temperature: 0.1,
      sessionId,
      idleTimeoutMs: 45_000,
      prepared,
      onActivity: emitHeartbeat,
      onUsage: (u) => {
        totalUsage.inputTokens += u.inputTokens;
        totalUsage.outputTokens += u.outputTokens;
        totalUsage.totalTokens += u.totalTokens;
        if (u.estimated) totalUsage.estimated = true;
      },
    });

    const parsed = parsePolishedBatch(output, validIndices);
    const updates: Array<{ index: number; text: string }> = [];
    let batchMatched = 0;
    for (const item of slice) {
      const corrected = parsed.get(item.index);
      if (corrected && corrected.trim().length > 0) {
        batchMatched++;
        const nextText = corrected.trim();
        if (nextText !== result[item.index].text) {
          result[item.index] = { ...result[item.index], text: nextText };
          updates.push({ index: item.index, text: nextText });
          changedCount++;
        }
      }
    }
    matchedCount += batchMatched;
    return updates;
  };

  const worker = async () => {
    while (true) {
      if (signal?.aborted) return;
      const idx = nextBatchIdx++;
      if (idx >= batches.length) return;

      let batchUpdates: Array<{ index: number; text: string }> | undefined;
      try {
        batchUpdates = await runBatch(batches[idx]);
      } catch (err) {
        if (signal?.aborted) return;
        failedBatches++;
        if (!firstError) {
          firstError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (!signal?.aborted) {
          completedBatches++;
          lastHeartbeatAt = Date.now();
          const percent = Math.min(99, Math.round((completedBatches / totalBatches) * 100));
          onProgress?.({
            completedBatches,
            totalBatches,
            percent,
            message: `正在精校字幕 (${completedBatches}/${totalBatches} 批)…`,
            updates: batchUpdates && batchUpdates.length > 0 ? batchUpdates : undefined,
          });
        }
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, totalBatches) }, () => worker()),
  );

  if (signal?.aborted) {
    throw new Error('已取消精校');
  }

  if (failedBatches === totalBatches) {
    throw new Error(firstError || '精校请求全部失败，请检查 LLM 配置');
  }

  if (matchedCount === 0) {
    throw new Error(
      '模型输出格式未按 [编号] 对齐，未能应用精校结果，建议更换更稳定的指令遵循模型',
    );
  }

  return {
    cues: result,
    changedCount,
    failedBatches,
    usage: totalUsage,
  };
}

export async function testLlmConnection(config: LlmConfig): Promise<string> {
  const reply = await completeChat(config, [{ role: 'user', content: 'Reply with OK only.' }]);
  return reply.trim() ? `连接成功 (${config.model})` : '已响应但内容为空';
}
