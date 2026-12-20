import {
  DEFAULT_COMPANION_URL,
  isCompanionReachable,
  runAsrPipeline,
  testAsrConnection,
} from '../services/asr';
import { clearBilibiliAudioHeaderRule } from '../services/bilibili-audio-rule';
import {
  polishCuesWithLlm,
  streamChatCompletion,
  testLlmConnection,
  type ChatMessage,
  type TokenUsageMetrics,
} from '../services/llm';
import { renderMathBatch } from '../services/math-render';
import { checkUpdates } from '../services/updates';
import {
  clearCache,
  getAllCachedTranscripts,
  getCachedTranscript,
  getCacheStats,
  getEmptyCacheStats,
  importCachedTranscripts,
  saveCachedTranscript,
} from '../shared/cache';
import {
  loadSettings,
  mergeSettings,
  restoreSettingsFromMirrorIfEmpty,
  saveSettings,
  stripSettingsSecrets,
  updateStorageMeta,
} from '../shared/storage';
import { buildQaMessages, buildSummaryMessages } from '../shared/transcript-utils';
import type {
  AsrPortMessage,
  AsrPortRequest,
  BgRequest,
  BgResponse,
  LlmConfig,
  LlmPortMessage,
  LlmPortRequest,
  SubliteBackupPayload,
  UsageAction,
} from '../shared/types';
import {
  clearUsageStore,
  loadUsageStore,
  mergeUsageStore,
  recordUsageEvents,
  type RecordUsageInput,
} from '../shared/usage';

async function broadcastToVideoTabs(message: Record<string, unknown>): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({
      url: ['*://*.bilibili.com/*', '*://*.youtube.com/*'],
    });
    await Promise.all(
      tabs.map((tab) =>
        tab.id !== undefined ? chrome.tabs.sendMessage(tab.id, message).catch(() => {}) : Promise.resolve(),
      ),
    );
  } catch {
    // Ignore if tabs API is unavailable
  }
}

function persistUsageAndMirrorAsync(inputs: RecordUsageInput[]): void {
  if (inputs.length === 0) return;
  void recordUsageEvents(inputs)
    .then((latestUsage) => {
      void broadcastToVideoTabs({ type: 'SUBLITE_MIRROR_USAGE', usage: latestUsage });
    })
    .catch(() => {});
}

function recordLlmUsageAndMirrorAsync(
  action: UsageAction,
  llm: LlmConfig,
  usage: TokenUsageMetrics | null,
  videoTitle?: string,
): void {
  if (!usage || usage.totalTokens <= 0) return;
  persistUsageAndMirrorAsync([
    {
      kind: 'llm',
      action,
      provider: llm.preset,
      model: llm.model || llm.preset,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      estimated: usage.estimated,
      videoTitle,
    },
  ]);
}

async function runTrackedLlmStream(
  action: UsageAction,
  llm: LlmConfig,
  messages: ChatMessage[],
  sessionId: string,
  videoTitle: string | undefined,
  signal: AbortSignal,
  safePost: (message: LlmPortMessage) => void,
): Promise<void> {
  let usageMetrics: TokenUsageMetrics | null = null;
  const fullText = await streamChatCompletion(
    llm,
    messages,
    (delta) => safePost({ type: 'CHUNK', text: delta }),
    signal,
    {
      sessionId,
      onUsage: (u) => {
        usageMetrics = u;
      },
    },
  );
  // Deliver DONE to UI immediately without blocking on storage/sync writes
  safePost({ type: 'DONE', fullText });
  recordLlmUsageAndMirrorAsync(action, llm, usageMetrics, videoTitle);
}

export default defineBackground(() => {
  // Remove any temporary audio header rule left over from a terminated worker.
  void clearBilibiliAudioHeaderRule();

  // Immediately attempt Chrome Sync auto-restore on install/reinstall
  chrome.runtime.onInstalled.addListener(() => {
    void loadSettings().catch(() => {});
    void loadUsageStore().catch(() => {});
  });

  // Pure event-driven request handler (no idle timers or background polling)
  chrome.runtime.onMessage.addListener(
    (msg: BgRequest, _sender, sendResponse: (res: BgResponse) => void) => {
      if (!msg || typeof msg.type !== 'string') return false;

      (async () => {
        try {
          switch (msg.type) {
            case 'MATH_RENDER': {
              sendResponse({ ok: true, data: renderMathBatch(msg.items) });
              return;
            }
            case 'CHECK_UPDATES': {
              sendResponse({ ok: true, data: await checkUpdates(msg.manual) });
              return;
            }
            case 'FETCH_JSON': {
              const res = await fetch(msg.url, { credentials: msg.credentials ?? 'omit' });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const data = await res.json();
              sendResponse({ ok: true, data });
              return;
            }
            case 'FETCH_TEXT': {
              const res = await fetch(msg.url, { credentials: msg.credentials ?? 'omit' });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const data = await res.text();
              sendResponse({ ok: true, data });
              return;
            }
            case 'TEST_ASR': {
              const info = await testAsrConnection(msg.config);
              sendResponse({ ok: true, data: info });
              return;
            }
            case 'TEST_LLM': {
              const info = await testLlmConnection(msg.config);
              sendResponse({ ok: true, data: info });
              return;
            }
            case 'CACHE_GET': {
              const record = await getCachedTranscript(msg.key);
              sendResponse({ ok: true, data: record });
              return;
            }
            case 'CACHE_SET': {
              await saveCachedTranscript(msg.record, msg.maxEntries);
              sendResponse({ ok: true, data: true });
              return;
            }
            case 'CACHE_IMPORT_BULK': {
              const maxEntries = msg.maxEntries ?? (await loadSettings()).maxCacheEntries;
              const imported = await importCachedTranscripts(msg.records, maxEntries);
              sendResponse({ ok: true, data: { imported } });
              return;
            }
            case 'CACHE_STATS': {
              const stats = await getCacheStats();
              sendResponse({ ok: true, data: stats });
              return;
            }
            case 'CACHE_CLEAR': {
              await Promise.all([
                clearCache(),
                updateStorageMeta({ cacheClearedAt: Date.now() }, true),
                broadcastToVideoTabs({ type: 'SUBLITE_CLEAR_SITE_MIRROR' }),
              ]);
              const stats = await getEmptyCacheStats();
              sendResponse({ ok: true, data: stats });
              return;
            }
            case 'RESTORE_MIRROR_SETTINGS': {
              const restored = await restoreSettingsFromMirrorIfEmpty(msg.settings);
              sendResponse({ ok: true, data: restored });
              return;
            }
            case 'BACKUP_EXPORT': {
              const [settings, transcripts, usage] = await Promise.all([
                loadSettings(),
                getAllCachedTranscripts(),
                loadUsageStore(),
              ]);
              const includeSecrets = msg.includeSecrets !== false;
              const payload: SubliteBackupPayload = {
                version: 1,
                exportedAt: Date.now(),
                includesSecrets: includeSecrets,
                settings: includeSecrets ? settings : stripSettingsSecrets(settings),
                transcripts,
                usage,
              };
              sendResponse({ ok: true, data: payload });
              return;
            }
            case 'BACKUP_IMPORT': {
              const payload = msg.payload;
              if (!payload || typeof payload !== 'object') {
                throw new Error('备份文件格式无效');
              }

              let restoredSettings = false;
              let effectiveSettings = await loadSettings();
              if (payload.settings && typeof payload.settings === 'object') {
                const current = effectiveSettings;
                const incoming = mergeSettings(payload.settings);
                // Keep existing API keys if imported backup stripped secrets
                if (!incoming.asr.apiKey && current.asr.apiKey && incoming.asr.preset === current.asr.preset) {
                  incoming.asr.apiKey = current.asr.apiKey;
                }
                if (!incoming.llm.apiKey && current.llm.apiKey && incoming.llm.preset === current.llm.preset) {
                  incoming.llm.apiKey = current.llm.apiKey;
                }
                if (
                  !incoming.llm.customHeaders &&
                  current.llm.customHeaders &&
                  incoming.llm.preset === current.llm.preset
                ) {
                  incoming.llm.customHeaders = current.llm.customHeaders;
                }
                if (incoming.asrProfiles.length > 0 && current.asrProfiles.length > 0) {
                  const existingMap = new Map(current.asrProfiles.map((p) => [p.id, p]));
                  incoming.asrProfiles = incoming.asrProfiles.map((p) => {
                    const prev = existingMap.get(p.id);
                    return !p.config.apiKey && prev?.config.apiKey
                      ? { ...p, config: { ...p.config, apiKey: prev.config.apiKey } }
                      : p;
                  });
                }
                if (incoming.llmProfiles.length > 0 && current.llmProfiles.length > 0) {
                  const existingMap = new Map(current.llmProfiles.map((p) => [p.id, p]));
                  incoming.llmProfiles = incoming.llmProfiles.map((p) => {
                    const prev = existingMap.get(p.id);
                    if (!prev) return p;
                    return {
                      ...p,
                      config: {
                        ...p.config,
                        apiKey: p.config.apiKey || prev.config.apiKey,
                        customHeaders: p.config.customHeaders || prev.config.customHeaders,
                      },
                    };
                  });
                }
                effectiveSettings = await saveSettings(incoming);
                restoredSettings = true;
              }

              const [importedTranscripts, restoredUsage] = await Promise.all([
                Array.isArray(payload.transcripts)
                  ? importCachedTranscripts(payload.transcripts, effectiveSettings.maxCacheEntries)
                  : Promise.resolve(0),
                payload.usage ? mergeUsageStore(payload.usage) : Promise.resolve(false),
              ]);

              sendResponse({
                ok: true,
                data: { importedTranscripts, restoredSettings, restoredUsage },
              });
              return;
            }
            case 'USAGE_GET': {
              const usage = await loadUsageStore();
              sendResponse({ ok: true, data: usage });
              return;
            }
            case 'USAGE_CLEAR': {
              const [usage] = await Promise.all([
                clearUsageStore(),
                broadcastToVideoTabs({ type: 'SUBLITE_CLEAR_SITE_USAGE' }),
              ]);
              sendResponse({ ok: true, data: usage });
              return;
            }
            case 'USAGE_MERGE_MIRROR': {
              const merged = await mergeUsageStore(msg.usage);
              sendResponse({ ok: true, data: merged });
              return;
            }
            case 'COMPANION_CHECK': {
              let endpoint = msg.endpointUrl?.trim();
              if (!endpoint) {
                const settings = await loadSettings();
                const savedLocal = settings.asrProfiles.find(
                  (p) => p.config.preset === 'local' && p.config.baseUrl.trim(),
                );
                endpoint = savedLocal?.config.baseUrl.trim() || DEFAULT_COMPANION_URL;
              }
              const online = await isCompanionReachable(endpoint);
              sendResponse({ ok: true, data: { online, endpoint } });
              return;
            }
            default:
              sendResponse({ ok: false, error: 'Unknown request type' });
          }
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })();

      return true; // keep channel open for async response
    },
  );

  // Streaming ports for ASR progress and LLM SSE output
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'sublite-asr') {
      const controller = new AbortController();
      let disconnected = false;
      port.onDisconnect.addListener(() => {
        disconnected = true;
        controller.abort();
      });

      const safePost = (message: AsrPortMessage) => {
        if (!disconnected) {
          try {
            port.postMessage(message);
          } catch {
            disconnected = true;
          }
        }
      };

      port.onMessage.addListener(async (msg: AsrPortRequest) => {
        if (msg?.type !== 'START_ASR') return;
        // Keep the MV3 worker active while the ASR server is processing audio.
        const heartbeat = setInterval(() => safePost({ type: 'HEARTBEAT' }), 15000);
        const stopHeartbeat = () => clearInterval(heartbeat);
        controller.signal.addEventListener('abort', stopHeartbeat, { once: true });
        try {
          const result = await runAsrPipeline(
            msg,
            (event) => safePost({ type: 'PROGRESS', event }),
            controller.signal,
          );

          // Deliver RESULT to UI immediately; persist usage in a single batched write
          safePost({
            type: 'RESULT',
            cues: result.cues,
            source: result.source,
            estimatedTimestamps: result.estimatedTimestamps,
            language: result.language,
          });

          const usageBatch: RecordUsageInput[] = [];
          if (result.asrUsage) {
            usageBatch.push({
              kind: 'asr',
              action: 'asr',
              provider: msg.settings.asr.preset,
              model: msg.settings.asr.model || msg.settings.asr.preset,
              inputTokens: result.asrUsage.inputTokens,
              outputTokens: result.asrUsage.outputTokens,
              totalTokens: result.asrUsage.totalTokens,
              estimated: result.asrUsage.estimated,
              audioSeconds: result.asrUsage.audioSeconds,
              audioBytes: result.asrUsage.audioBytes,
              videoTitle: msg.video.title,
            });
          }
          if (result.polishUsage && result.polishUsage.totalTokens > 0) {
            usageBatch.push({
              kind: 'llm',
              action: 'polish',
              provider: msg.settings.llm.preset,
              model: msg.settings.llm.model || msg.settings.llm.preset,
              inputTokens: result.polishUsage.inputTokens,
              outputTokens: result.polishUsage.outputTokens,
              totalTokens: result.polishUsage.totalTokens,
              estimated: result.polishUsage.estimated,
              videoTitle: msg.video.title,
            });
          }
          persistUsageAndMirrorAsync(usageBatch);
        } catch (err) {
          safePost({
            type: 'ERROR',
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          stopHeartbeat();
          controller.signal.removeEventListener('abort', stopHeartbeat);
        }
      });
    } else if (port.name === 'sublite-llm') {
      const controller = new AbortController();
      let disconnected = false;
      port.onDisconnect.addListener(() => {
        disconnected = true;
        controller.abort();
      });

      const safePost = (message: LlmPortMessage) => {
        if (!disconnected) {
          try {
            port.postMessage(message);
          } catch {
            disconnected = true;
          }
        }
      };

      port.onMessage.addListener(async (msg: LlmPortRequest) => {
        // Keep the MV3 Service Worker active during slow TTFB or multi-batch polishing
        const heartbeat = setInterval(() => safePost({ type: 'HEARTBEAT' }), 15000);
        const stopHeartbeat = () => clearInterval(heartbeat);
        controller.signal.addEventListener('abort', stopHeartbeat, { once: true });
        try {
          if (msg.type === 'START_SUMMARY') {
            const messages = buildSummaryMessages(
              msg.video,
              msg.cues,
              msg.preset,
              msg.settings.summaryLanguage,
            );
            await runTrackedLlmStream(
              'summary',
              msg.settings.llm,
              messages,
              msg.sessionId,
              msg.video.title,
              controller.signal,
              safePost,
            );
          } else if (msg.type === 'START_QA') {
            const messages = buildQaMessages(
              msg.video,
              msg.cues,
              msg.history,
              msg.question,
              msg.settings.summaryLanguage,
            );
            await runTrackedLlmStream(
              'qa',
              msg.settings.llm,
              messages,
              msg.sessionId,
              msg.video.title,
              controller.signal,
              safePost,
            );
          } else if (msg.type === 'START_POLISH') {
            const polished = await polishCuesWithLlm(
              msg.video,
              msg.cues,
              msg.settings.llm,
              controller.signal,
              (event) => safePost({ type: 'POLISH_PROGRESS', event }),
            );
            safePost({
              type: 'POLISH_DONE',
              cues: polished.cues,
              changedCount: polished.changedCount,
              failedBatches: polished.failedBatches,
            });
            recordLlmUsageAndMirrorAsync(
              'polish',
              msg.settings.llm,
              polished.usage,
              msg.video.title,
            );
          }
        } catch (err) {
          safePost({
            type: 'ERROR',
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          stopHeartbeat();
          controller.signal.removeEventListener('abort', stopHeartbeat);
        }
      });
    }
  });
});
