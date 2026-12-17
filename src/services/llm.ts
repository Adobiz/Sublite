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

export interface StreamChatOptions {
  temperature?: number;
  /** Abort if no bytes arrive for this duration (ms). Default: 45000 */
  idleTimeoutMs?: number;
  /** Called whenever any chunk/byte arrives from the stream (including reasoning tokens) */
  onActivity?: () => void;
  /** Called once when the completion finishes with real or estimated token usage */
  onUsage?: (usage: TokenUsageMetrics) => void;
}

export interface PolishResult {
  cues: SubtitleCue[];
  matchedCount: number;
  changedCount: number;
  failedBatches: number;
  usage: TokenUsageMetrics;
}

function buildChatUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
}

function buildHeaders(config: LlmConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }
  return headers;
}

function validateLlmConfig(config: LlmConfig): void {
  if (!config.baseUrl.trim()) {
    throw new Error('请先在插件设置中配置 LLM API 地址');
  }
  if (config.preset !== 'ollama' && !config.apiKey.trim()) {
    throw new Error('请先点击浏览器工具栏 Sublite 图标配置 LLM API Key');
  }
  if (!config.model.trim()) {
    throw new Error('请先在插件设置中填写 LLM 模型名称');
  }
}

async function extractErrorText(res: Response): Promise<string> {
  try {
    const raw = await res.text();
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

function createWatchdogController(parentSignal: AbortSignal | undefined, idleTimeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const reset = () => {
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

  reset();

  return {
    signal: controller.signal,
    reset,
    cleanup,
    isTimedOut: () => timedOut,
  };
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

export async function streamChatCompletion(
  config: LlmConfig,
  messages: ChatMessage[],
  onChunk: (delta: string) => void,
  signal?: AbortSignal,
  options?: StreamChatOptions,
): Promise<string> {
  validateLlmConfig(config);

  const temperature = options?.temperature ?? 0.3;
  const idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;
  const watchdog = createWatchdogController(signal, idleTimeoutMs);

  const sendRequest = (withStreamOptions: boolean) => {
    const payload: Record<string, unknown> = {
      model: config.model.trim(),
      messages,
      stream: true,
      temperature,
    };
    if (withStreamOptions) {
      payload.stream_options = { include_usage: true };
    }
    return fetch(buildChatUrl(config.baseUrl), {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify(payload),
      signal: watchdog.signal,
    });
  };

  try {
    let res = await sendRequest(true);
    // Some OpenAI-compatible gateways reject stream_options; retry seamlessly without it
    if (!res.ok && (res.status === 400 || res.status === 422)) {
      res = await sendRequest(false);
    }

    watchdog.reset();

    if (!res.ok) {
      throw new Error(`LLM 请求失败 (${res.status}): ${await extractErrorText(res)}`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json') || !res.body) {
      const data = await res.json();
      options?.onActivity?.();
      const content = String(data?.choices?.[0]?.message?.content ?? '');
      if (content) onChunk(content);
      const apiUsage = extractApiUsage(data);
      const inputEst = estimateMessagesTokens(messages);
      const outputEst = estimateTextTokens(content);
      options?.onUsage?.(
        apiUsage ?? {
          inputTokens: inputEst,
          outputTokens: outputEst,
          totalTokens: inputEst + outputEst,
          estimated: true,
        },
      );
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

    const inputEst = estimateMessagesTokens(messages);
    const outputEst = estimateTextTokens(fullText);
    options?.onUsage?.(
      apiUsage ?? {
        inputTokens: inputEst,
        outputTokens: outputEst,
        totalTokens: inputEst + outputEst,
        estimated: true,
      },
    );

    return fullText;
  } catch (err) {
    if (watchdog.isTimedOut()) {
      throw new Error('LLM 响应超时，请稍后重试或切换更快的模型');
    }
    if (signal?.aborted) {
      throw new Error('已取消');
    }
    throw err;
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
  validateLlmConfig(config);
  const watchdog = createWatchdogController(signal, timeoutMs);

  try {
    const res = await fetch(buildChatUrl(config.baseUrl), {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify({
        model: config.model.trim(),
        messages,
        stream: false,
        temperature: 0.1,
      }),
      signal: watchdog.signal,
    });

    if (!res.ok) {
      throw new Error(`LLM 请求失败 (${res.status}): ${await extractErrorText(res)}`);
    }

    const data = await res.json();
    return String(data?.choices?.[0]?.message?.content ?? '');
  } catch (err) {
    if (watchdog.isTimedOut()) {
      throw new Error('LLM 请求超时，请检查网络或 API 地址');
    }
    if (signal?.aborted) {
      throw new Error('已取消');
    }
    throw err;
  } finally {
    watchdog.cleanup();
  }
}

/**
 * Context-aware ASR transcript polishing using video title + description.
 * Uses streaming + small concurrent batches + progress heartbeats so it stays fast,
 * never hits MV3 Service Worker idle disconnects, and gives live progress updates.
 */
export async function polishCuesWithLlm(
  video: VideoContext,
  cues: SubtitleCue[],
  config: LlmConfig,
  signal?: AbortSignal,
  onProgress?: (event: PolishProgressEvent) => void,
): Promise<PolishResult> {
  validateLlmConfig(config);
  if (cues.length === 0) {
    return {
      cues: [],
      matchedCount: 0,
      changedCount: 0,
      failedBatches: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimated: false },
    };
  }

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

  const runBatch = async (slice: Array<{ index: number; text: string }>) => {
    const validIndices = new Set(slice.map((item) => item.index));
    const messages = buildPolishBatchMessages(video, slice);

    const output = await streamChatCompletion(
      config,
      messages,
      () => {},
      signal,
      {
        temperature: 0.1,
        idleTimeoutMs: 45_000,
        onActivity: emitHeartbeat,
        onUsage: (u) => {
          totalUsage.inputTokens += u.inputTokens;
          totalUsage.outputTokens += u.outputTokens;
          totalUsage.totalTokens += u.totalTokens;
          if (u.estimated) totalUsage.estimated = true;
        },
      },
    );

    const parsed = parsePolishedBatch(output, validIndices);
    let batchMatched = 0;
    for (const item of slice) {
      const corrected = parsed.get(item.index);
      if (corrected && corrected.trim().length > 0) {
        batchMatched++;
        const nextText = corrected.trim();
        if (nextText !== result[item.index].text) {
          result[item.index] = { ...result[item.index], text: nextText };
          changedCount++;
        }
      }
    }
    matchedCount += batchMatched;
  };

  const worker = async () => {
    while (true) {
      if (signal?.aborted) return;
      const idx = nextBatchIdx++;
      if (idx >= batches.length) return;

      try {
        await runBatch(batches[idx]);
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
            cues: result.map((c) => ({ ...c })),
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
    throw new Error('模型输出格式未按 [编号] 对齐，未能应用精校结果，建议更换更稳定的指令遵循模型');
  }

  return {
    cues: result,
    matchedCount,
    changedCount,
    failedBatches,
    usage: totalUsage,
  };
}

export async function testLlmConnection(config: LlmConfig): Promise<string> {
  const reply = await completeChat(config, [
    { role: 'user', content: 'Reply with OK only.' },
  ]);
  return reply.trim() ? `连接成功 (${config.model})` : '已响应但内容为空';
}
