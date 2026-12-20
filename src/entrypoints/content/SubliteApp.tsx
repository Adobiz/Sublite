import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  detectPlatform,
  extractAudioSource,
  extractVideoContext,
  fetchSubtitleTracks,
  fetchTrackCues,
  getVideoElement,
  seekVideo,
} from '../../extractors';
import { ASR_PRESETS, DEFAULT_SETTINGS } from '../../shared/constants';
import { toMarkdown, toPlainText, toSafeFilename, toSrt } from '../../shared/formatters';
import {
  mirrorClearTranscripts,
  mirrorClearUsage,
  mirrorSaveSettings,
  mirrorSaveTranscript,
  mirrorSaveUsage,
  syncSiteMirrorOnVisit,
} from '../../shared/site-mirror';
import { loadSettings, loadSettingsWithPresence, onSettingsChange, saveSettings } from '../../shared/storage';
import { findActiveCueIndex } from '../../shared/transcript-utils';
import type {
  AsrPortMessage,
  AsrProgressEvent,
  LlmPortMessage,
  PolishProgressEvent,
  SubliteSettings,
  SubtitleCue,
  SubtitleTrackInfo,
  SummaryPresetId,
  TranscriptRecord,
  TranscriptSource,
  VideoContext,
} from '../../shared/types';
import {
  ChevronDownIcon,
  ExportIcon,
  MicWaveIcon,
  SlidersIcon,
  SparkleIcon,
  SubliteLogo,
} from './Icons';
import { ProfileMenu } from './ProfileMenu';
import { SummaryPanel } from './SummaryPanel';
import { TranscriptPanel } from './TranscriptPanel';

interface SubliteAppProps {
  videoKey: string;
  pageUrl: string;
  layout?: 'inline' | 'overlay';
}

type ActiveTab = 'transcript' | 'summary';
type LoadStatus = 'idle' | 'loading' | 'ready' | 'no-subtitle' | 'asr-running' | 'error';

function createRafChunkBuffer(onFlush: (chunk: string) => void) {
  let pending = '';
  let rafId: number | null = null;
  const flush = () => {
    rafId = null;
    if (!pending) return;
    const chunk = pending;
    pending = '';
    onFlush(chunk);
  };
  return {
    push(delta: string) {
      pending += delta;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    },
    flushNow() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      flush();
    },
    cancel() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      pending = '';
    },
  };
}

function disconnectPortRef(ref: { current: chrome.runtime.Port | null }) {
  try {
    ref.current?.disconnect();
  } catch {
    // Ignore
  }
  ref.current = null;
}

function openPortSession<TMsg>(
  name: string,
  ref: { current: chrome.runtime.Port | null },
  payload: unknown,
  handlers: {
    onMessage: (msg: TMsg, finish: () => void) => void;
    onUnexpectedDisconnect: (reason?: string) => void;
  },
) {
  disconnectPortRef(ref);
  const port = chrome.runtime.connect({ name });
  ref.current = port;
  let settled = false;

  const finish = () => {
    if (settled) return;
    settled = true;
    try {
      port.disconnect();
    } catch {
      // Ignore
    }
    if (ref.current === port) ref.current = null;
  };

  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (ref.current === port) ref.current = null;
    if (!settled) {
      settled = true;
      handlers.onUnexpectedDisconnect(reason);
    }
  });

  port.onMessage.addListener((msg: TMsg) => {
    handlers.onMessage(msg, finish);
  });

  port.postMessage(payload);
}

function detectDarkTheme(): boolean {
  const html = document.documentElement;
  if (html.hasAttribute('dark') || html.getAttribute('data-theme') === 'dark') return true;
  if (document.body?.classList.contains('dark')) return true;
  try {
    const bg = getComputedStyle(document.body).backgroundColor;
    const match = bg.match(/\d+/g);
    if (match && match.length >= 3) {
      const [r, g, b] = match.map(Number);
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      return luminance < 100;
    }
  } catch {
    // Ignore
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function SubliteApp({ videoKey, pageUrl, layout = 'inline' }: SubliteAppProps) {
  const [expanded, setExpanded] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (detectDarkTheme() ? 'dark' : 'light'));
  const [settings, setSettings] = useState<SubliteSettings>(DEFAULT_SETTINGS);

  const [tab, setTab] = useState<ActiveTab>('transcript');
  const [status, setStatus] = useState<LoadStatus>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [video, setVideo] = useState<VideoContext | null>(null);

  // Transcript state
  const [tracks, setTracks] = useState<SubtitleTrackInfo[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string>('');
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [source, setSource] = useState<TranscriptSource>('native');
  const [estimatedTimestamps, setEstimatedTimestamps] = useState(false);
  const [asrProgress, setAsrProgress] = useState<AsrProgressEvent | null>(null);
  const [polishing, setPolishing] = useState(false);
  const [polishProgress, setPolishProgress] = useState<PolishProgressEvent | null>(null);

  // Search & playback sync
  const [searchQuery, setSearchQuery] = useState('');
  const [autoFollow, setAutoFollow] = useState(true);
  const [activeCueIdx, setActiveCueIdx] = useState(-1);

  // Summary & Q&A state
  const sessionId = useMemo(() => crypto.randomUUID(), [videoKey]);
  const [activePreset, setActivePreset] = useState<SummaryPresetId | null>(null);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [summaryStreaming, setSummaryStreaming] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [qaHistory, setQaHistory] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [qaInput, setQaInput] = useState('');
  const [qaStreaming, setQaStreaming] = useState(false);

  // UI overlays
  const [exportOpen, setExportOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [draftAsrProfileId, setDraftAsrProfileId] = useState<string>('');
  const [draftLlmProfileId, setDraftLlmProfileId] = useState<string>('');
  const [companionGuideOpen, setCompanionGuideOpen] = useState(false);
  const [waitingCompanion, setWaitingCompanion] = useState(false);
  const [toast, setToast] = useState('');

  // Active ports & DOM refs
  const asrPortRef = useRef<chrome.runtime.Port | null>(null);
  const llmPortRef = useRef<chrome.runtime.Port | null>(null);
  const polishPortRef = useRef<chrome.runtime.Port | null>(null);
  const cueListRef = useRef<HTMLDivElement | null>(null);
  const headerActionsRef = useRef<HTMLDivElement | null>(null);
  const companionTimerRef = useRef<number | null>(null);
  const loadedKeyRef = useRef<string>('');
  const mirrorSyncPromiseRef = useRef<Promise<void> | null>(null);

  const stopCompanionWait = useCallback(() => {
    if (companionTimerRef.current !== null) {
      window.clearInterval(companionTimerRef.current);
      companionTimerRef.current = null;
    }
    setWaitingCompanion(false);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2000);
  }, []);

  const disconnectPorts = useCallback(() => {
    disconnectPortRef(asrPortRef);
    disconnectPortRef(llmPortRef);
    disconnectPortRef(polishPortRef);
  }, []);

  // Read lightweight local preferences (zero network calls), auto-restore mirror after reinstall,
  // and stay synced with popup changes & background clear/usage broadcasts.
  useEffect(() => {
    const platform = detectPlatform(window.location.href);
    const boot = async () => {
      if (platform) {
        const res = await syncSiteMirrorOnVisit(platform).catch(() => ({
          restoredTranscripts: 0,
          restoredSettings: false,
          restoredUsage: false,
        }));
        if (res.restoredTranscripts > 0 || res.restoredSettings) {
          const parts: string[] = [];
          if (res.restoredTranscripts > 0) parts.push(`${res.restoredTranscripts} 条字幕记录`);
          if (res.restoredSettings) parts.push('基础配置');
          showToast(`已自动恢复本地${parts.join('与')}`);
        }
      }

      const { settings: loaded, hasStored } = await loadSettingsWithPresence().catch(() => ({
        settings: DEFAULT_SETTINGS,
        hasStored: false,
      }));
      setSettings(loaded);
      // Only mirror user-saved settings after restore has completed (never clobber mirror with defaults)
      if (hasStored) {
        void mirrorSaveSettings(loaded);
      }
    };

    mirrorSyncPromiseRef.current = boot();

    const unsubscribeSettings = onSettingsChange((next) => {
      setSettings(next);
      void mirrorSaveSettings(next);
    });

    const onBgMessage = (msg: any) => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'SUBLITE_CLEAR_SITE_MIRROR') {
        void mirrorClearTranscripts();
      } else if (msg.type === 'SUBLITE_CLEAR_SITE_USAGE') {
        void mirrorClearUsage();
      } else if (msg.type === 'SUBLITE_MIRROR_USAGE' && msg.usage) {
        void mirrorSaveUsage(msg.usage);
      }
    };
    chrome.runtime.onMessage.addListener(onBgMessage);

    return () => {
      unsubscribeSettings();
      chrome.runtime.onMessage.removeListener(onBgMessage);
    };
  }, [showToast]);

  // Reset state cleanly when navigating to a new video in SPA
  useEffect(() => {
    disconnectPorts();
    loadedKeyRef.current = '';
    setStatus('idle');
    setErrorMsg('');
    setVideo(null);
    setTracks([]);
    setSelectedTrackId('');
    setCues([]);
    setEstimatedTimestamps(false);
    setAsrProgress(null);
    setPolishing(false);
    setPolishProgress(null);
    setSearchQuery('');
    setActiveCueIdx(-1);
    setTab('transcript');
    setActivePreset(null);
    setSummaries({});
    setSummaryStreaming(false);
    setSummaryError('');
    setQaHistory([]);
    setQaInput('');
    setQaStreaming(false);
    setExportOpen(false);
    setProfileOpen(false);
    setCompanionGuideOpen(false);
    stopCompanionWait();
    setTheme(detectDarkTheme() ? 'dark' : 'light');
  }, [videoKey, disconnectPorts, stopCompanionWait]);

  useEffect(() => () => stopCompanionWait(), [stopCompanionWait]);

  // Close open header dropdowns when clicking outside or pressing Escape
  useEffect(() => {
    if (!exportOpen && !profileOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const actionsEl = headerActionsRef.current;
      if (!actionsEl) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (path.includes(actionsEl)) return;
      setExportOpen(false);
      setProfileOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [exportOpen, profileOpen]);

  // Persist record to unified background IndexedDB cache
  const persistCache = useCallback(
    async (
      ctx: VideoContext,
      nextCues: SubtitleCue[],
      nextSource: TranscriptSource,
      nextSummaries: Record<string, string>,
      estimated?: boolean,
    ) => {
      const record: TranscriptRecord = {
        key: ctx.key,
        platform: ctx.platform,
        videoId: ctx.videoId,
        title: ctx.title,
        url: ctx.url,
        source: nextSource,
        cues: nextCues,
        estimatedTimestamps: estimated,
        summaries: nextSummaries,
        updatedAt: Date.now(),
      };
      await chrome.runtime
        .sendMessage({
          type: 'CACHE_SET',
          record,
          maxEntries: settings.maxCacheEntries,
        })
        .catch(() => {});
      void mirrorSaveTranscript(record, settings.maxCacheEntries);
    },
    [settings.maxCacheEntries],
  );

  // Load video context, check cache, or fetch native subtitles (ONLY when expanded!)
  const loadTranscript = useCallback(
    async (forceRefresh = false) => {
      setStatus('loading');
      setErrorMsg('');
      try {
        if (mirrorSyncPromiseRef.current) {
          await mirrorSyncPromiseRef.current.catch(() => {});
        }
        const ctx = await extractVideoContext(pageUrl);
        if (!ctx) {
          setStatus('error');
          setErrorMsg('无法识别当前视频页面');
          return;
        }
        setVideo(ctx);
        loadedKeyRef.current = videoKey;

        // 1. Check unified IndexedDB cache first (instant load!)
        if (!forceRefresh) {
          const cacheRes = await chrome.runtime
            .sendMessage({ type: 'CACHE_GET', key: ctx.key })
            .catch(() => null);
          const cached = cacheRes?.ok ? (cacheRes.data as TranscriptRecord | null) : null;
          if (cached && cached.cues?.length > 0) {
            setCues(cached.cues);
            setSource(cached.source);
            setEstimatedTimestamps(Boolean(cached.estimatedTimestamps));
            setSummaries(cached.summaries ?? {});
            setStatus('ready');
            // Fetch track list lazily in background only if native, for switching
            if (cached.source === 'native') {
              fetchSubtitleTracks(ctx)
                .then((list) => {
                  setTracks(list);
                  if (list[0]) setSelectedTrackId(list[0].id);
                })
                .catch(() => {});
            }
            return;
          }
        }

        // 2. Try native subtitles
        const trackList = await fetchSubtitleTracks(ctx);
        setTracks(trackList);

        if (trackList.length === 0) {
          setStatus('no-subtitle');
          return;
        }

        const primaryTrack = trackList[0];
        setSelectedTrackId(primaryTrack.id);
        const loadedCues = await fetchTrackCues(ctx, primaryTrack);

        if (loadedCues.length === 0) {
          setStatus('no-subtitle');
          return;
        }

        setCues(loadedCues);
        setSource('native');
        setEstimatedTimestamps(false);
        setStatus('ready');
        await persistCache(ctx, loadedCues, 'native', {}, false);
      } catch (err) {
        setStatus('error');
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    },
    [pageUrl, videoKey, persistCache],
  );

  useEffect(() => {
    if (!expanded) return;
    if (loadedKeyRef.current !== videoKey && status === 'idle') {
      void loadTranscript(false);
    }
  }, [expanded, videoKey, status, loadTranscript]);

  // Attach lightweight <video> timeupdate listener ONLY when expanded and cues are ready.
  // Capture-phase listener survives SPA player remounts where the <video> node is swapped.
  useEffect(() => {
    if (!expanded || status !== 'ready' || cues.length === 0) return;
    let trackedVideo = getVideoElement();

    const syncCue = (videoEl: HTMLVideoElement | null) => {
      if (!videoEl) return;
      const idx = findActiveCueIndex(cues, videoEl.currentTime);
      setActiveCueIdx((prev) => (prev === idx ? prev : idx));
    };

    const onTimeUpdate = (e: Event) => {
      const target = e.target;
      if (!(target instanceof HTMLVideoElement)) return;
      if (!trackedVideo || !trackedVideo.isConnected) {
        trackedVideo = getVideoElement();
      }
      if (trackedVideo && target !== trackedVideo) return;
      syncCue(target);
    };

    syncCue(trackedVideo);
    document.addEventListener('timeupdate', onTimeUpdate, { capture: true, passive: true });
    return () => document.removeEventListener('timeupdate', onTimeUpdate, { capture: true });
  }, [expanded, status, cues]);

  // Auto-scroll active cue inside panel (never scrolls host page)
  useEffect(() => {
    if (!autoFollow || searchQuery.trim() || tab !== 'transcript' || activeCueIdx < 0) return;
    const container = cueListRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-cue-idx="${activeCueIdx}"]`) as HTMLElement | null;
    if (!el) return;
    const targetTop = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: settings.enableAnimations ? 'smooth' : 'auto',
    });
  }, [activeCueIdx, autoFollow, searchQuery, tab, settings.enableAnimations]);

  // Switch between multiple native tracks
  const handleTrackChange = async (trackId: string) => {
    if (!video) return;
    const target = tracks.find((t) => t.id === trackId);
    if (!target) return;
    setSelectedTrackId(trackId);
    setStatus('loading');
    try {
      const nextCues = await fetchTrackCues(video, target);
      setCues(nextCues);
      setSource('native');
      setEstimatedTimestamps(false);
      setStatus(nextCues.length > 0 ? 'ready' : 'no-subtitle');
      if (nextCues.length > 0) {
        await persistCache(video, nextCues, 'native', summaries, false);
      }
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  // Start ASR fallback pipeline
  const handleStartAsr = async () => {
    stopCompanionWait();
    setCompanionGuideOpen(false);
    disconnectPorts();
    setTab('transcript');
    setErrorMsg('');
    setStatus('asr-running');
    setAsrProgress({ stage: 'extracting', message: '正在提取视频纯音轨信息…' });

    try {
      const latestSettings = await loadSettings();
      setSettings(latestSettings);

      const ctx = video ?? (await extractVideoContext(pageUrl));
      if (!ctx) throw new Error('无法获取当前视频信息');
      setVideo(ctx);

      let audioUrl: string | undefined;
      let backupAudioUrls: string[] = [];

      if (latestSettings.asr.preset !== 'local') {
        const audio = await extractAudioSource(ctx);
        audioUrl = audio.primary;
        backupAudioUrls = audio.backups;
      }

      openPortSession<AsrPortMessage>(
        'sublite-asr',
        asrPortRef,
        {
          type: 'START_ASR',
          video: ctx,
          audioUrl,
          backupAudioUrls,
          settings: latestSettings,
        },
        {
          onUnexpectedDisconnect: (reason) => {
            setAsrProgress(null);
            setStatus(cues.length > 0 ? 'ready' : 'no-subtitle');
            setErrorMsg(
              reason
                ? `语音识别后台连接中断（${reason}）`
                : '语音识别后台连接中断，请刷新视频页面后重试',
            );
          },
          onMessage: (msg, finish) => {
            if (msg.type === 'PROGRESS') {
              setAsrProgress(msg.event);
            } else if (msg.type === 'RESULT') {
              finish();
              setCues(msg.cues);
              setSource(msg.source);
              setEstimatedTimestamps(Boolean(msg.estimatedTimestamps));
              setAsrProgress(null);
              setStatus('ready');
              void persistCache(ctx, msg.cues, msg.source, summaries, msg.estimatedTimestamps);
              showToast(`语音识别完成（${msg.cues.length} 条）`);
            } else if (msg.type === 'ERROR') {
              finish();
              setErrorMsg(msg.error);
              setAsrProgress(null);
              setStatus(cues.length > 0 ? 'ready' : 'no-subtitle');
            }
          },
        },
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setAsrProgress(null);
      setStatus(cues.length > 0 ? 'ready' : 'no-subtitle');
    }
  };

  const handleCancelAsr = () => {
    disconnectPortRef(asrPortRef);
    setAsrProgress(null);
    setStatus(cues.length > 0 ? 'ready' : 'no-subtitle');
  };

  const handleCancelPolish = () => {
    disconnectPortRef(polishPortRef);
    setPolishing(false);
    setPolishProgress(null);
    showToast('已取消精校');
  };

  // Manual context-aware polishing for ASR cues
  const handlePolish = async () => {
    if (!video || cues.length === 0 || polishing) return;

    setPolishing(true);
    setPolishProgress({ completedBatches: 0, totalBatches: 1, message: '正在连接 LLM 精校…', percent: 4 });
    setErrorMsg('');

    try {
      const latestSettings = await loadSettings();
      setSettings(latestSettings);

      openPortSession<LlmPortMessage>(
        'sublite-llm',
        polishPortRef,
        {
          type: 'START_POLISH',
          video,
          cues,
          settings: latestSettings,
        },
        {
          onUnexpectedDisconnect: () => {
            setPolishing(false);
            setPolishProgress(null);
            setErrorMsg('精校后台连接已断开，请重试（若刚更新插件请刷新页面）');
          },
          onMessage: (msg, finish) => {
            if (msg.type === 'POLISH_PROGRESS') {
              setPolishProgress(msg.event);
              if (msg.event.updates && msg.event.updates.length > 0) {
                const updates = msg.event.updates;
                setCues((prev) => {
                  const next = prev.slice();
                  for (const u of updates) {
                    if (next[u.index]) {
                      next[u.index] = { ...next[u.index], text: u.text };
                    }
                  }
                  return next;
                });
              } else if (msg.event.cues && msg.event.cues.length > 0) {
                setCues(msg.event.cues);
              }
            } else if (msg.type === 'POLISH_DONE') {
              finish();
              const nextSource: TranscriptSource = msg.failedBatches ? 'asr' : 'asr-polished';
              setCues(msg.cues);
              setSource(nextSource);
              setPolishing(false);
              setPolishProgress(null);
              void persistCache(video, msg.cues, nextSource, summaries, estimatedTimestamps);
              if (msg.failedBatches) {
                showToast(`部分精校完成（${msg.failedBatches} 批失败，可重试）`);
              } else if (typeof msg.changedCount === 'number' && msg.changedCount > 0) {
                showToast(`精校完成（修正 ${msg.changedCount} 处）`);
              } else {
                showToast('精校完成（字幕已较准确）');
              }
            } else if (msg.type === 'ERROR') {
              finish();
              setErrorMsg(msg.error);
              setPolishing(false);
              setPolishProgress(null);
            }
          },
        },
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setPolishing(false);
      setPolishProgress(null);
    }
  };

  // Generate AI Summary (rAF-buffered streaming)
  const handleGenerateSummary = async (preset: SummaryPresetId, force = false) => {
    if (!video || cues.length === 0) return;
    setActivePreset(preset);
    setSummaryError('');

    if (!force && summaries[preset]) return;

    disconnectPortRef(llmPortRef);
    setSummaryStreaming(true);
    setSummaries((prev) => ({ ...prev, [preset]: '' }));

    try {
      const latestSettings = await loadSettings();
      setSettings(latestSettings);

      const chunkBuffer = createRafChunkBuffer((chunk) => {
        setSummaries((prev) => ({
          ...prev,
          [preset]: (prev[preset] || '') + chunk,
        }));
      });

      openPortSession<LlmPortMessage>(
        'sublite-llm',
        llmPortRef,
        {
          type: 'START_SUMMARY',
          sessionId,
          video,
          cues,
          preset,
          settings: latestSettings,
        },
        {
          onUnexpectedDisconnect: () => {
            chunkBuffer.cancel();
            setSummaryStreaming(false);
            setSummaryError('总结后台连接中断，请点击重新生成');
          },
          onMessage: (msg, finish) => {
            if (msg.type === 'CHUNK') {
              chunkBuffer.push(msg.text);
            } else if (msg.type === 'DONE') {
              chunkBuffer.cancel();
              finish();
              setSummaryStreaming(false);
              setSummaries((prev) => {
                const next = { ...prev, [preset]: msg.fullText };
                void persistCache(video, cues, source, next, estimatedTimestamps);
                return next;
              });
            } else if (msg.type === 'ERROR') {
              chunkBuffer.cancel();
              finish();
              setSummaryStreaming(false);
              setSummaryError(msg.error);
            }
          },
        },
      );
    } catch (err) {
      setSummaryStreaming(false);
      setSummaryError(err instanceof Error ? err.message : String(err));
    }
  };

  // Follow-up Q&A over transcript (rAF-buffered streaming)
  const handleAskQuestion = async (e: Event) => {
    e.preventDefault();
    const q = qaInput.trim();
    if (!q || !video || cues.length === 0 || qaStreaming || summaryStreaming) return;

    setQaInput('');
    setSummaryError('');
    setQaStreaming(true);

    const prevHistory = qaHistory;
    setQaHistory([...prevHistory, { role: 'user', content: q }, { role: 'assistant', content: '' }]);

    try {
      const latestSettings = await loadSettings();
      setSettings(latestSettings);

      const chunkBuffer = createRafChunkBuffer((chunk) => {
        setQaHistory((cur) => {
          const copy = [...cur];
          const last = copy[copy.length - 1];
          if (last && last.role === 'assistant') {
            copy[copy.length - 1] = { ...last, content: last.content + chunk };
          }
          return copy;
        });
      });

      openPortSession<LlmPortMessage>(
        'sublite-llm',
        llmPortRef,
        {
          type: 'START_QA',
          sessionId,
          video,
          cues,
          history: prevHistory,
          question: q,
          settings: latestSettings,
        },
        {
          onUnexpectedDisconnect: () => {
            chunkBuffer.flushNow();
            setQaStreaming(false);
            setSummaryError('问答后台连接中断，请重试');
          },
          onMessage: (msg, finish) => {
            if (msg.type === 'CHUNK') {
              chunkBuffer.push(msg.text);
            } else if (msg.type === 'DONE') {
              chunkBuffer.flushNow();
              finish();
              setQaStreaming(false);
            } else if (msg.type === 'ERROR') {
              chunkBuffer.flushNow();
              finish();
              setQaStreaming(false);
              setSummaryError(msg.error);
            }
          },
        },
      );
    } catch (err) {
      setQaStreaming(false);
      setSummaryError(err instanceof Error ? err.message : String(err));
    }
  };

  // Export handlers
  const handleCopyPlain = async () => {
    setExportOpen(false);
    await navigator.clipboard.writeText(toPlainText(cues));
    showToast('已复制纯文本字幕');
  };

  const handleCopyMarkdown = async () => {
    setExportOpen(false);
    if (!video) return;
    const md = toMarkdown(video, cues, summaries[activePreset ?? 'summary']);
    await navigator.clipboard.writeText(md);
    showToast('已复制带时间戳 Markdown');
  };

  const handleDownloadSrt = () => {
    setExportOpen(false);
    const srt = toSrt(cues);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = toSafeFilename(video?.title || 'sublite', 'srt');
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出 .srt 字幕文件');
  };

  const filteredCues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cues
      .map((cue, index) => ({ cue, index }))
      .filter(({ cue }) => !q || cue.text.toLowerCase().includes(q));
  }, [cues, searchQuery]);

  const handleToggleProfileMenu = () => {
    setExportOpen(false);
    setProfileOpen((open) => {
      if (!open) {
        setDraftAsrProfileId(settings.activeAsrProfileId ?? '');
        setDraftLlmProfileId(settings.activeLlmProfileId ?? '');
      }
      return !open;
    });
  };

  const handleConfirmProfiles = async () => {
    const selectedAsr = settings.asrProfiles.find((p) => p.id === draftAsrProfileId);
    const selectedLlm = settings.llmProfiles.find((p) => p.id === draftLlmProfileId);

    const nextSettings: SubliteSettings = {
      ...settings,
      asr: selectedAsr ? { ...selectedAsr.config } : settings.asr,
      activeAsrProfileId: selectedAsr ? selectedAsr.id : settings.activeAsrProfileId,
      llm: selectedLlm ? { ...selectedLlm.config } : settings.llm,
      activeLlmProfileId: selectedLlm ? selectedLlm.id : settings.activeLlmProfileId,
    };

    setProfileOpen(false);
    if (!selectedAsr && !selectedLlm) {
      return;
    }

    setSettings(nextSettings);
    await saveSettings(nextSettings).catch(() => {});
    const appliedNames: string[] = [];
    if (selectedAsr) appliedNames.push(selectedAsr.name);
    if (selectedLlm) appliedNames.push(selectedLlm.name);
    showToast(`已切换方案：${appliedNames.join(' + ')}`);
  };

  const checkCompanionOnline = async (): Promise<boolean> => {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'COMPANION_CHECK' });
      return Boolean(res?.ok && res.data?.online);
    } catch {
      return false;
    }
  };

  const handleLaunchCompanionGuide = async () => {
    // If Companion is already running, start ASR immediately
    if (await checkCompanionOnline()) {
      showToast('已检测到本地桥接，立即开始识别');
      void handleStartAsr();
      return;
    }

    const launchCmd = 'python3 companion/server.py';
    try {
      await navigator.clipboard.writeText(launchCmd);
      showToast('已复制启动命令，启动后将自动开始识别');
    } catch {
      // Clipboard may be unavailable; guide still shows the command
    }

    setCompanionGuideOpen(true);
    stopCompanionWait();
    setWaitingCompanion(true);

    let checks = 0;
    companionTimerRef.current = window.setInterval(async () => {
      checks += 1;
      if (checks > 45) {
        stopCompanionWait();
        return;
      }
      if (await checkCompanionOnline()) {
        stopCompanionWait();
        showToast('检测到本地桥接已启动，自动继续识别…');
        void handleStartAsr();
      }
    }, 2000);
  };

  const handleRetryWithCompanionCheck = async () => {
    if (await checkCompanionOnline()) {
      void handleStartAsr();
      return;
    }
    showToast('暂未检测到本地桥接，请先双击启动脚本或运行命令');
  };

  const needsCompanionHelp =
    Boolean(errorMsg) &&
    (errorMsg.includes('本地轻量桥接') ||
      errorMsg.includes('本地 Companion') ||
      errorMsg.includes('超过云端单次上限'));

  const handleToggleFollow = useCallback(() => setAutoFollow((v) => !v), []);

  const motion = settings.enableAnimations ? 'on' : 'off';

  const toggleExpand = () => {
    setExportOpen(false);
    setProfileOpen(false);
    setExpanded((prev) => {
      const next = !prev;
      if (next) setHasOpened(true);
      return next;
    });
  };

  return (
    <div
      class="sl-root"
      data-theme={theme}
      data-motion={motion}
      data-layout={layout}
      data-style={settings.uiStyle}
      data-md3-seed={settings.md3Seed}
    >
      <div class={`sl-card ${expanded ? '' : 'collapsed'}`}>
        {/* Header (acts as minimal trigger bar when collapsed) */}
        <div
          class={`sl-header ${expanded ? '' : 'collapsed'}`}
          role={expanded ? undefined : 'button'}
          tabIndex={expanded ? undefined : 0}
          onClick={!expanded ? toggleExpand : undefined}
          onKeyDown={
            !expanded
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleExpand();
                  }
                }
              : undefined
          }
        >
          <div class="sl-header-left">
            <span class="sl-brand">
              <SubliteLogo size={18} />
              <span>字幕列表</span>
            </span>
          </div>

          <div class="sl-header-actions" ref={headerActionsRef}>
            {!expanded && (
              <span class="sl-collapsed-hint" title="字幕 · 语音识别 · AI 总结">
                <span class="sl-hint-full">字幕 · 语音识别 · AI 总结</span>
                <span class="sl-hint-compact">字幕 · 识别 · 总结</span>
              </span>
            )}

            {expanded && status === 'ready' && source === 'asr' && (
              <button
                type="button"
                class={`sl-icon-btn sl-polish-btn ${polishing ? 'active' : ''}`}
                title={polishing ? '点击取消精校' : '结合视频标题与简介精校术语和断句'}
                onClick={polishing ? handleCancelPolish : handlePolish}
              >
                <SparkleIcon />
                <span class="sl-polish-label">
                  {polishing
                    ? polishProgress && polishProgress.totalBatches > 0
                      ? `${polishProgress.completedBatches}/${polishProgress.totalBatches}`
                      : '精校中…'
                    : '精校'}
                </span>
              </button>
            )}

            {expanded && (
              <>
                <button
                  type="button"
                  class={`sl-icon-btn sl-profile-btn ${profileOpen ? 'active' : ''}`}
                  title={`切换 ASR / AI 模型方案（当前：${settings.asr.model} / ${settings.llm.model}）`}
                  onClick={handleToggleProfileMenu}
                >
                  <SlidersIcon />
                  <span class="sl-profile-label">方案</span>
                </button>
                {profileOpen && (
                  <ProfileMenu
                    asrProfiles={settings.asrProfiles}
                    llmProfiles={settings.llmProfiles}
                    draftAsrProfileId={draftAsrProfileId}
                    draftLlmProfileId={draftLlmProfileId}
                    onToggleAsr={(id) => setDraftAsrProfileId((cur) => (cur === id ? '' : id))}
                    onToggleLlm={(id) => setDraftLlmProfileId((cur) => (cur === id ? '' : id))}
                    onCancel={() => setProfileOpen(false)}
                    onConfirm={() => void handleConfirmProfiles()}
                  />
                )}
              </>
            )}

            {expanded && status === 'ready' && (
              <button
                type="button"
                class="sl-icon-btn"
                title="使用语音识别重新生成字幕"
                onClick={handleStartAsr}
              >
                <MicWaveIcon />
              </button>
            )}

            {expanded && status === 'ready' && (
              <>
                <button
                  type="button"
                  class={`sl-icon-btn ${exportOpen ? 'active' : ''}`}
                  title="导出与复制"
                  onClick={() => {
                    setProfileOpen(false);
                    setExportOpen((v) => !v);
                  }}
                >
                  <ExportIcon />
                </button>
                {exportOpen && (
                  <div class="sl-menu">
                    <button type="button" class="sl-menu-item" onClick={handleCopyMarkdown}>
                      复制 Markdown（含时间戳）
                    </button>
                    <button type="button" class="sl-menu-item" onClick={handleCopyPlain}>
                      复制纯文本
                    </button>
                    <button type="button" class="sl-menu-item" onClick={handleDownloadSrt}>
                      下载 .srt 字幕
                    </button>
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              class="sl-icon-btn"
              title={expanded ? '收起面板' : '展开面板'}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand();
              }}
            >
              <ChevronDownIcon rotated={expanded} />
            </button>
          </div>
        </div>

        {/* Smooth collapsible body (zero DOM/network work before first open) */}
        <div class={`sl-collapsible ${expanded ? 'open' : ''}`} aria-hidden={!expanded}>
          <div class="sl-collapsible-inner">
            {hasOpened && (
              <>
                {/* Tabs */}
        {status === 'ready' && (
          <div class="sl-tabs">
            <div class="sl-tab-group">
              <button
                type="button"
                class={`sl-tab ${tab === 'transcript' ? 'active' : ''}`}
                onClick={() => setTab('transcript')}
              >
                字幕
                <span class="sl-tab-count">{cues.length}</span>
              </button>
              <button
                type="button"
                class={`sl-tab ${tab === 'summary' ? 'active' : ''}`}
                onClick={() => {
                  if (tab === 'summary') return;
                  setTab('summary');
                  if (summaryStreaming || qaStreaming) return;
                  setSummaryError('');
                  if (settings.autoSummarizeOnOpen) void handleGenerateSummary('summary');
                  else setActivePreset(null);
                }}
              >
                AI
              </button>
            </div>

            {tab === 'transcript' && tracks.length > 1 && source === 'native' && (
              <select
                class="sl-track-select"
                value={selectedTrackId}
                onChange={(e) => handleTrackChange((e.target as HTMLSelectElement).value)}
              >
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {polishing && (
          <div class="sl-polish-bar">
            <div class="sl-polish-bar-row">
              <span class="sl-polish-bar-text">{polishProgress?.message || '正在精校字幕…'}</span>
              <button type="button" class="sl-polish-cancel" onClick={handleCancelPolish}>
                取消
              </button>
            </div>
            <div class="sl-progress-track sl-polish-track">
              <div
                class={`sl-progress-fill ${polishProgress?.percent === undefined ? 'indeterminate' : ''}`}
                style={
                  polishProgress?.percent !== undefined
                    ? { width: `${polishProgress.percent}%` }
                    : undefined
                }
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <div class="sl-error">
            <div>{errorMsg}</div>
            {needsCompanionHelp && (
              <div class="sl-companion-helper">
                <div class="sl-companion-actions">
                  <button
                    type="button"
                    class="sl-companion-btn primary"
                    onClick={handleLaunchCompanionGuide}
                  >
                    {waitingCompanion ? '等待启动中…' : '启动本地桥接'}
                  </button>
                  <button
                    type="button"
                    class="sl-companion-btn"
                    onClick={handleRetryWithCompanionCheck}
                  >
                    检测并重试
                  </button>
                  {waitingCompanion && (
                    <button
                      type="button"
                      class="sl-companion-btn ghost"
                      onClick={stopCompanionWait}
                    >
                      停止等待
                    </button>
                  )}
                </div>
                {companionGuideOpen && (
                  <div class="sl-companion-steps">
                    <div>
                      1. 从 <a href="https://github.com/Adobiz/Sublite/releases/latest" target="_blank" rel="noreferrer">GitHub 下载 Companion</a>，解压后双击{' '}
                      <code>companion/Start-Sublite-Companion.command</code>（Windows 双击{' '}
                      <code>.bat</code>）
                    </div>
                    <div>
                      2. 或打开终端粘贴已复制的命令回车：<code>python3 companion/server.py</code>
                    </div>
                    <div class="sl-companion-auto-tip">
                      {waitingCompanion
                        ? '已开启自动检测（127.0.0.1:18765），启动后会自动继续识别…'
                        : '启动完成后点击上方「检测并重试」即可继续'}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Loading state */}
        {status === 'loading' && (
          <div class="sl-state-box">
            <div class="sl-progress-track">
              <div class="sl-progress-fill indeterminate" />
            </div>
            <div class="sl-state-desc">正在检查缓存与平台字幕…</div>
          </div>
        )}

        {/* No native subtitle -> One-click ASR fallback */}
        {status === 'no-subtitle' && (
          <div class="sl-state-box">
            <div class="sl-state-title">当前视频暂无原生字幕</div>
            <div class="sl-state-desc">
              使用 {ASR_PRESETS[settings.asr.preset].label.split('（')[0]} ({settings.asr.model})
              自动提取音轨并识别生成字幕
            </div>
            <button type="button" class="sl-btn-primary" onClick={handleStartAsr}>
              <MicWaveIcon />
              <span>语音识别生成字幕</span>
            </button>
            <div class="sl-state-desc">
              首次使用请点击浏览器右上角 Sublite 图标配置 API Key
            </div>
          </div>
        )}

        {/* ASR running */}
        {status === 'asr-running' && (
          <div class="sl-state-box">
            <div class="sl-state-title">正在语音识别…</div>
            <div class="sl-progress-track">
              <div
                class={`sl-progress-fill ${asrProgress?.percent === undefined ? 'indeterminate' : ''}`}
                style={asrProgress?.percent !== undefined ? { width: `${asrProgress.percent}%` } : undefined}
              />
            </div>
            <div class="sl-state-desc">{asrProgress?.message || '处理中…'}</div>
            <button type="button" class="sl-btn-secondary" onClick={handleCancelAsr}>
              取消
            </button>
          </div>
        )}

        {/* Error state when no cues */}
        {status === 'error' && cues.length === 0 && (
          <div class="sl-state-box">
            <button type="button" class="sl-btn-secondary" onClick={() => loadTranscript(true)}>
              重试加载
            </button>
          </div>
        )}

        {/* Transcript View */}
        {status === 'ready' && tab === 'transcript' && (
          <TranscriptPanel
            filteredCues={filteredCues}
            activeCueIdx={activeCueIdx}
            estimatedTimestamps={estimatedTimestamps}
            searchQuery={searchQuery}
            autoFollow={autoFollow}
            cueListRef={cueListRef}
            onSearchChange={setSearchQuery}
            onToggleFollow={handleToggleFollow}
            onSeek={seekVideo}
          />
        )}

        {/* Summary & Q&A View */}
        {status === 'ready' && tab === 'summary' && (
          <SummaryPanel
            activePreset={activePreset}
            summaries={summaries}
            summaryStreaming={summaryStreaming}
            summaryError={summaryError}
            llmModel={settings.llm.model}
            qaHistory={qaHistory}
            qaInput={qaInput}
            qaStreaming={qaStreaming}
            onSelectPreset={(preset, force) => void handleGenerateSummary(preset, force)}
            onQaInputChange={setQaInput}
            onAskQuestion={handleAskQuestion}
            onSeek={seekVideo}
          />
        )}
              </>
            )}
          </div>
        </div>
      </div>

      {toast && <div class="sl-toast">{toast}</div>}
    </div>
  );
}
