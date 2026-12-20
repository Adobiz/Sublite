export type Platform = 'bilibili' | 'youtube';

export interface SubtitleCue {
  /** Start time in seconds */
  start: number;
  /** End time in seconds */
  end: number;
  /** Cue text content */
  text: string;
}

export type TranscriptSource = 'native' | 'asr' | 'asr-polished';

export interface VideoContext {
  platform: Platform;
  /** Unique cache key e.g. bilibili:BV1xx_p1 or youtube:dQw4w9WgXcQ */
  key: string;
  videoId: string;
  url: string;
  title: string;
  description: string;
  author?: string;
  duration?: number;
  /** Bilibili-specific fields */
  bvid?: string;
  aid?: number;
  cid?: number;
  page?: number;
}

export interface SubtitleTrackInfo {
  id: string;
  label: string;
  language: string;
  url: string;
  isAuto?: boolean;
}

export interface TranscriptRecord {
  key: string;
  platform: Platform;
  videoId: string;
  title: string;
  url: string;
  source: TranscriptSource;
  language?: string;
  cues: SubtitleCue[];
  /** Whether timestamps are estimated (e.g. from ASR returning plain text only) */
  estimatedTimestamps?: boolean;
  summaries?: Record<string, string>;
  /** Cached UTF-8 serialized byte size for O(1) cache stats */
  byteSize?: number;
  updatedAt: number;
}

export type AsrProviderPreset = 'groq' | 'siliconflow' | 'openai' | 'local';
export type LlmProviderPreset =
  | 'deepseek'
  | 'openai'
  | 'openrouter'
  | 'opencode-go'
  | 'gemini'
  | 'ollama'
  | 'custom';
export type UiStyle = 'minimal' | 'md3';
export type Md3SeedColor = 'indigo' | 'sage' | 'ocean' | 'terracotta' | 'rose';

export interface AsrConfig {
  preset: AsrProviderPreset;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Optional ISO-639-1 language hint e.g. zh, en, ja, or '' for auto */
  language: string;
}

export interface LlmConfig {
  preset: LlmProviderPreset;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Optional temperature override, stored as text; blank uses per-request defaults */
  temperature: string;
  /** Optional provider-specific request body options as JSON, e.g. {"thinking":{"type":"disabled"}} */
  providerOptions: string;
  /** Optional custom request headers (JSON object or `Name: value` lines) */
  customHeaders: string;
}

export interface AsrProfile {
  id: string;
  name: string;
  config: AsrConfig;
  updatedAt: number;
}

export interface LlmProfile {
  id: string;
  name: string;
  config: LlmConfig;
  updatedAt: number;
}

export interface SubliteSettings {
  asr: AsrConfig;
  llm: LlmConfig;
  /** User-saved ASR configuration presets */
  asrProfiles: AsrProfile[];
  /** User-saved LLM configuration presets */
  llmProfiles: LlmProfile[];
  /** Currently selected ASR profile ID (if any) */
  activeAsrProfileId?: string;
  /** Currently selected LLM profile ID (if any) */
  activeLlmProfileId?: string;
  /** Automatically polish ASR transcript using video title + description */
  autoPolishAsr: boolean;
  autoSummarizeOnOpen: boolean;
  /** Enable subtle UI transition animations (disable for instant zero-motion response) */
  enableAnimations: boolean;
  /** Visual style: 'minimal' for max performance, 'md3' for Material Design 3 (Material You) */
  uiStyle: UiStyle;
  /** Material You tonal seed color when uiStyle === 'md3' */
  md3Seed: Md3SeedColor;
  /** Preferred output language for AI summaries */
  summaryLanguage: string;
  /** Max cached videos in IndexedDB (LRU) */
  maxCacheEntries: number;
}

export type SummaryPresetId = 'summary' | 'outline' | 'keypoints';

export type AsrStage = 'extracting' | 'downloading' | 'transcribing' | 'polishing' | 'done' | 'error';

export interface AsrProgressEvent {
  stage: AsrStage;
  message: string;
  /** 0..100 when available */
  percent?: number;
}

export interface PolishProgressEvent {
  completedBatches: number;
  totalBatches: number;
  message: string;
  /** 0..100 when available */
  percent?: number;
  /** Incrementally updated cue deltas for the completed batch */
  updates?: Array<{ index: number; text: string }>;
  /** Optional full cues snapshot */
  cues?: SubtitleCue[];
}

export interface PageProbeResponse {
  bilibili?: {
    bvid?: string;
    aid?: number;
    cid?: number;
    page?: number;
    title?: string;
    desc?: string;
    author?: string;
    duration?: number;
    audioUrls?: Array<{ url: string; bandwidth: number; mimeType?: string; id?: number }>;
  };
  youtube?: {
    videoId?: string;
    title?: string;
    description?: string;
    author?: string;
    duration?: number;
    captionTracks?: Array<{
      baseUrl: string;
      name: string;
      languageCode: string;
      kind?: string;
    }>;
    /** Live signed api/timedtext URLs already observed on this page (carry live PO Token `pot`) */
    timedtextUrls?: string[];
    audioUrls?: Array<{ url: string; bitrate: number; mimeType?: string }>;
  };
}

export interface CacheStats {
  count: number;
  bilibiliCount: number;
  youtubeCount: number;
  /** Exact UTF-8 byte size of cached transcript & summary records in IndexedDB */
  transcriptBytes: number;
  /** Bytes used by settings/usage/meta in chrome.storage.local */
  settingsBytes: number;
  /** Browser-reported total extension origin storage usage (IndexedDB + caches) */
  originUsageBytes?: number;
  /** Browser-reported storage quota */
  originQuotaBytes?: number;
}

export type UsageKind = 'llm' | 'asr';
export type UsageAction = 'asr' | 'polish' | 'summary' | 'qa';

export interface ModelUsageBucket {
  kind: UsageKind;
  provider: string;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  hasEstimated?: boolean;
  audioSeconds: number;
  audioBytes: number;
  lastUsedAt: number;
}

export interface UsageEventRecord {
  id: string;
  timestamp: number;
  kind: UsageKind;
  action: UsageAction;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimated: boolean;
  audioSeconds?: number;
  audioBytes?: number;
  videoTitle?: string;
}

export interface DailyUsageBucket {
  /** Local calendar date YYYY-MM-DD */
  date: string;
  llmTokens: number;
  llmInputTokens: number;
  llmOutputTokens: number;
  asrTokens: number;
  asrAudioSeconds: number;
  llmRequests: number;
  asrRequests: number;
  /** Per-model token breakdown for this day (bucket key `kind:provider:model` -> total tokens) */
  byModel?: Record<string, number>;
}

export interface UsageStore {
  updatedAt: number;
  byModel: Record<string, ModelUsageBucket>;
  byDay: Record<string, DailyUsageBucket>;
  recent: UsageEventRecord[];
}

export interface SubliteBackupPayload {
  version: 1;
  exportedAt: number;
  includesSecrets: boolean;
  settings: SubliteSettings;
  transcripts: TranscriptRecord[];
  usage?: UsageStore;
}

/** Messages sent via chrome.runtime.sendMessage */
export type BgRequest =
  | { type: 'CHECK_UPDATES'; manual: boolean }
  | { type: 'FETCH_JSON'; url: string; credentials?: RequestCredentials }
  | { type: 'FETCH_TEXT'; url: string; credentials?: RequestCredentials }
  | { type: 'TEST_ASR'; config: AsrConfig }
  | { type: 'TEST_LLM'; config: LlmConfig }
  | { type: 'CACHE_GET'; key: string }
  | { type: 'CACHE_SET'; record: TranscriptRecord; maxEntries?: number }
  | { type: 'CACHE_IMPORT_BULK'; records: TranscriptRecord[]; maxEntries?: number }
  | { type: 'CACHE_STATS' }
  | { type: 'CACHE_CLEAR' }
  | { type: 'BACKUP_EXPORT'; includeSecrets?: boolean }
  | { type: 'BACKUP_IMPORT'; payload: SubliteBackupPayload }
  | { type: 'RESTORE_MIRROR_SETTINGS'; settings: Partial<SubliteSettings> }
  | { type: 'USAGE_GET' }
  | { type: 'USAGE_CLEAR' }
  | { type: 'USAGE_MERGE_MIRROR'; usage: UsageStore }
  | { type: 'COMPANION_CHECK'; endpointUrl?: string }
  | {
      type: 'MATH_RENDER';
      items: Array<{ source: string; tex: string; display: boolean }>;
    };

export type BgResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/** Messages over long-lived chrome.runtime.connect ports */
export type AsrPortRequest = {
  type: 'START_ASR';
  video: VideoContext;
  audioUrl?: string;
  backupAudioUrls?: string[];
  settings: SubliteSettings;
};

export type AsrPortMessage =
  | { type: 'HEARTBEAT' }
  | { type: 'PROGRESS'; event: AsrProgressEvent }
  | {
      type: 'RESULT';
      cues: SubtitleCue[];
      source: TranscriptSource;
      estimatedTimestamps?: boolean;
      language?: string;
    }
  | { type: 'ERROR'; error: string };

export type LlmPortRequest =
  | {
      type: 'START_SUMMARY';
      sessionId: string;
      video: VideoContext;
      cues: SubtitleCue[];
      preset: SummaryPresetId;
      settings: SubliteSettings;
    }
  | {
      type: 'START_QA';
      sessionId: string;
      video: VideoContext;
      cues: SubtitleCue[];
      history: Array<{ role: 'user' | 'assistant'; content: string }>;
      question: string;
      settings: SubliteSettings;
    }
  | {
      type: 'START_POLISH';
      video: VideoContext;
      cues: SubtitleCue[];
      settings: SubliteSettings;
    };

export type LlmPortMessage =
  | { type: 'HEARTBEAT' }
  | { type: 'CHUNK'; text: string }
  | { type: 'DONE'; fullText: string }
  | { type: 'POLISH_PROGRESS'; event: PolishProgressEvent }
  | { type: 'POLISH_DONE'; cues: SubtitleCue[]; changedCount?: number; failedBatches?: number }
  | { type: 'ERROR'; error: string };
