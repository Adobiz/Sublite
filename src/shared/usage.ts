import { STORAGE_KEY_USAGE } from './constants';
import { updateStorageMeta } from './storage';
import type {
  DailyUsageBucket,
  ModelUsageBucket,
  UsageAction,
  UsageEventRecord,
  UsageKind,
  UsageStore,
} from './types';

const MAX_RECENT_EVENTS = 50;
const MAX_DAILY_BUCKETS = 30;
const SYNC_KEY_USAGE_SUMMARY = 'sublite_usage_summary_v1';

// In-memory cache within the current runtime (e.g. background service worker)
// avoids re-reading and re-normalizing the entire store on every usage event.
let cachedUsageStore: UsageStore | null = null;
let storageChangeHooked = false;

function ensureStorageInvalidation() {
  if (storageChangeHooked || typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
  storageChangeHooked = true;
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[STORAGE_KEY_USAGE]) {
      cachedUsageStore = changes[STORAGE_KEY_USAGE].newValue
        ? normalizeUsageStore(changes[STORAGE_KEY_USAGE].newValue)
        : createEmptyUsageStore();
    }
  });
}

export function formatLocalDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createEmptyDailyBucket(date: string): DailyUsageBucket {
  return {
    date,
    llmTokens: 0,
    llmInputTokens: 0,
    llmOutputTokens: 0,
    asrTokens: 0,
    asrAudioSeconds: 0,
    llmRequests: 0,
    asrRequests: 0,
    byModel: {},
  };
}

export function createEmptyUsageStore(): UsageStore {
  return {
    updatedAt: 0,
    byModel: {},
    byDay: {},
    recent: [],
  };
}

/**
 * Lightweight, dependency-free token estimator for CJK + Latin text.
 * Used only as a fallback when an API provider omits `usage` in its response.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let nonCjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    } else {
      nonCjk += 1;
    }
  }
  return Math.max(1, Math.ceil(cjk * 0.9 + nonCjk * 0.28));
}

export function estimateMessagesTokens(
  messages: Array<{ role: string; content: string }>,
): number {
  let total = 3;
  for (const m of messages) {
    total += 4 + estimateTextTokens(m.content || '');
  }
  return total;
}

function pruneDailyBuckets(
  byDay: Record<string, DailyUsageBucket>,
  maxDays = MAX_DAILY_BUCKETS,
): Record<string, DailyUsageBucket> {
  const keys = Object.keys(byDay);
  if (keys.length <= maxDays) return byDay;
  keys.sort();
  const keep = keys.slice(keys.length - maxDays);
  const next: Record<string, DailyUsageBucket> = {};
  for (const k of keep) {
    next[k] = byDay[k];
  }
  return next;
}

export function normalizeUsageStore(raw: unknown): UsageStore {
  if (!raw || typeof raw !== 'object') return createEmptyUsageStore();
  const obj = raw as Partial<UsageStore>;
  const byModel: Record<string, ModelUsageBucket> = {};
  if (obj.byModel && typeof obj.byModel === 'object') {
    for (const [k, b] of Object.entries(obj.byModel)) {
      if (!b || typeof b !== 'object') continue;
      byModel[k] = {
        kind: b.kind === 'asr' ? 'asr' : 'llm',
        provider: String(b.provider || 'unknown'),
        model: String(b.model || 'unknown'),
        requests: Number(b.requests) || 0,
        inputTokens: Number(b.inputTokens) || 0,
        outputTokens: Number(b.outputTokens) || 0,
        totalTokens: Number(b.totalTokens) || 0,
        hasEstimated: Boolean(b.hasEstimated),
        audioSeconds: Number(b.audioSeconds) || 0,
        audioBytes: Number(b.audioBytes) || 0,
        lastUsedAt: Number(b.lastUsedAt) || 0,
      };
    }
  }

  const recent = Array.isArray(obj.recent)
    ? obj.recent
        .filter((e): e is UsageEventRecord => Boolean(e && typeof e === 'object' && e.model))
        .slice(0, MAX_RECENT_EVENTS)
    : [];

  const byDay: Record<string, DailyUsageBucket> = {};
  if (obj.byDay && typeof obj.byDay === 'object') {
    for (const [dateKey, d] of Object.entries(obj.byDay)) {
      if (!d || typeof d !== 'object') continue;
      const date = String(d.date || dateKey);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const dayByModel: Record<string, number> = {};
      if (d.byModel && typeof d.byModel === 'object') {
        for (const [mk, mv] of Object.entries(d.byModel)) {
          const n = Number(mv) || 0;
          if (mk && n > 0) dayByModel[mk] = n;
        }
      }
      byDay[date] = {
        date,
        llmTokens: Number(d.llmTokens) || 0,
        llmInputTokens: Number(d.llmInputTokens) || 0,
        llmOutputTokens: Number(d.llmOutputTokens) || 0,
        asrTokens: Number(d.asrTokens) || 0,
        asrAudioSeconds: Number(d.asrAudioSeconds) || 0,
        llmRequests: Number(d.llmRequests) || 0,
        asrRequests: Number(d.asrRequests) || 0,
        byModel: dayByModel,
      };
    }
    // Backfill per-model breakdown from recent events for any day that predates `byModel`
    if (recent.length > 0) {
      const recentPerDay: Record<string, Record<string, number>> = {};
      for (const ev of recent) {
        if (!ev.timestamp) continue;
        const date = formatLocalDateKey(ev.timestamp);
        const key = makeBucketKey(ev.kind, ev.provider, ev.model);
        const map = recentPerDay[date] ?? {};
        map[key] = (map[key] ?? 0) + (Number(ev.totalTokens) || 0);
        recentPerDay[date] = map;
      }
      for (const [date, map] of Object.entries(recentPerDay)) {
        const existing = byDay[date];
        if (existing && (!existing.byModel || Object.keys(existing.byModel).length === 0)) {
          existing.byModel = map;
        }
      }
    }
  } else if (recent.length > 0) {
    // Seamless migration: backfill daily buckets from existing recent history
    for (const ev of recent) {
      if (!ev.timestamp) continue;
      const date = formatLocalDateKey(ev.timestamp);
      const bucket = byDay[date] ?? createEmptyDailyBucket(date);
      const key = makeBucketKey(ev.kind, ev.provider, ev.model);
      const tok = Number(ev.totalTokens) || 0;
      if (tok > 0) {
        bucket.byModel = bucket.byModel ?? {};
        bucket.byModel[key] = (bucket.byModel[key] ?? 0) + tok;
      }
      if (ev.kind === 'asr') {
        bucket.asrTokens += tok;
        bucket.asrAudioSeconds += Number(ev.audioSeconds) || 0;
        bucket.asrRequests += 1;
      } else {
        bucket.llmTokens += tok;
        bucket.llmInputTokens += Number(ev.inputTokens) || 0;
        bucket.llmOutputTokens += Number(ev.outputTokens) || 0;
        bucket.llmRequests += 1;
      }
      byDay[date] = bucket;
    }
  }

  return {
    updatedAt: Number(obj.updatedAt) || 0,
    byModel,
    byDay: pruneDailyBuckets(byDay),
    recent,
  };
}

/**
 * Build a contiguous N-day series ending today (oldest -> newest) for charts.
 */
export function getDailyUsageSeries(
  store: UsageStore,
  days: number,
  nowTs = Date.now(),
): DailyUsageBucket[] {
  const count = Math.max(1, Math.min(30, Math.round(days)));
  const anchor = new Date(nowTs);
  anchor.setHours(12, 0, 0, 0);

  const series: DailyUsageBucket[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const d = new Date(anchor.getTime() - offset * 86_400_000);
    const key = formatLocalDateKey(d.getTime());
    series.push(store.byDay[key] ? { ...store.byDay[key] } : createEmptyDailyBucket(key));
  }
  return series;
}

function makeBucketKey(kind: UsageKind, provider: string, model: string): string {
  return `${kind}:${provider.trim().toLowerCase()}:${model.trim()}`;
}

export async function loadUsageStore(): Promise<UsageStore> {
  ensureStorageInvalidation();
  if (cachedUsageStore) return cachedUsageStore;

  try {
    const localRes = await chrome.storage.local.get(STORAGE_KEY_USAGE);
    const localRaw = localRes?.[STORAGE_KEY_USAGE];
    if (localRaw && typeof localRaw === 'object') {
      cachedUsageStore = normalizeUsageStore(localRaw);
      return cachedUsageStore;
    }

    // Auto-restore summary from Chrome Sync if local storage was wiped
    if (chrome.storage?.sync) {
      const syncRes: Record<string, unknown> = await chrome.storage.sync
        .get(SYNC_KEY_USAGE_SUMMARY)
        .catch(() => ({}));
      const syncRaw = syncRes[SYNC_KEY_USAGE_SUMMARY];
      if (syncRaw && typeof syncRaw === 'object') {
        const restored = normalizeUsageStore(syncRaw);
        cachedUsageStore = restored;
        await chrome.storage.local.set({ [STORAGE_KEY_USAGE]: restored }).catch(() => {});
        return restored;
      }
    }
  } catch {
    // Ignore
  }
  cachedUsageStore = createEmptyUsageStore();
  return cachedUsageStore;
}

async function persistUsageStore(store: UsageStore): Promise<void> {
  cachedUsageStore = store;
  await chrome.storage.local.set({ [STORAGE_KEY_USAGE]: store }).catch(() => {});
  // Fire-and-forget compact Chrome Sync backup (well under 8 KB quota) so it never adds latency
  if (chrome.storage?.sync) {
    const compact: UsageStore = {
      updatedAt: store.updatedAt,
      byModel: store.byModel,
      byDay: pruneDailyBuckets(store.byDay, 14),
      recent: [],
    };
    void chrome.storage.sync.set({ [SYNC_KEY_USAGE_SUMMARY]: compact }).catch(() => {});
  }
}

export interface RecordUsageInput {
  kind: UsageKind;
  action: UsageAction;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens?: number;
  estimated: boolean;
  audioSeconds?: number;
  audioBytes?: number;
  videoTitle?: string;
}

function applyUsageEvent(store: UsageStore, input: RecordUsageInput, now: number): void {
  const inputTokens = Math.max(0, Math.round(input.inputTokens || 0));
  const outputTokens = Math.max(0, Math.round(input.outputTokens || 0));
  const totalTokens = Math.max(
    inputTokens + outputTokens,
    Math.round(input.totalTokens ?? inputTokens + outputTokens),
  );
  const audioSeconds = Math.max(0, Number(input.audioSeconds) || 0);
  const audioBytes = Math.max(0, Math.round(input.audioBytes || 0));

  const key = makeBucketKey(input.kind, input.provider, input.model);
  const prev = store.byModel[key];
  store.byModel[key] = {
    kind: input.kind,
    provider: input.provider,
    model: input.model,
    requests: (prev?.requests ?? 0) + 1,
    inputTokens: (prev?.inputTokens ?? 0) + inputTokens,
    outputTokens: (prev?.outputTokens ?? 0) + outputTokens,
    totalTokens: (prev?.totalTokens ?? 0) + totalTokens,
    hasEstimated: Boolean(prev?.hasEstimated || input.estimated),
    audioSeconds: (prev?.audioSeconds ?? 0) + audioSeconds,
    audioBytes: (prev?.audioBytes ?? 0) + audioBytes,
    lastUsedAt: now,
  };

  const dateKey = formatLocalDateKey(now);
  const day = store.byDay[dateKey] ?? createEmptyDailyBucket(dateKey);
  if (totalTokens > 0) {
    day.byModel = { ...(day.byModel ?? {}) };
    day.byModel[key] = (day.byModel[key] ?? 0) + totalTokens;
  }
  if (input.kind === 'asr') {
    day.asrTokens += totalTokens;
    day.asrAudioSeconds = Number((day.asrAudioSeconds + audioSeconds).toFixed(1));
    day.asrRequests += 1;
  } else {
    day.llmTokens += totalTokens;
    day.llmInputTokens += inputTokens;
    day.llmOutputTokens += outputTokens;
    day.llmRequests += 1;
  }
  store.byDay[dateKey] = day;
  store.byDay = pruneDailyBuckets(store.byDay);

  const event: UsageEventRecord = {
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now,
    kind: input.kind,
    action: input.action,
    provider: input.provider,
    model: input.model,
    inputTokens,
    outputTokens,
    totalTokens,
    estimated: input.estimated,
    audioSeconds: audioSeconds > 0 ? Number(audioSeconds.toFixed(1)) : undefined,
    audioBytes: audioBytes > 0 ? audioBytes : undefined,
    videoTitle: input.videoTitle ? input.videoTitle.slice(0, 60) : undefined,
  };

  store.recent = [event, ...store.recent].slice(0, MAX_RECENT_EVENTS);
  store.updatedAt = now;
}

export async function recordUsageEvents(inputs: RecordUsageInput[]): Promise<UsageStore> {
  const store = await loadUsageStore();
  if (inputs.length === 0) return store;
  const now = Date.now();
  for (const input of inputs) {
    applyUsageEvent(store, input, now);
  }
  await persistUsageStore(store);
  return store;
}

export async function recordUsageEvent(input: RecordUsageInput): Promise<UsageStore> {
  return recordUsageEvents([input]);
}

/**
 * Restore usage from host-site mirror or backup file if current usage store is empty/older.
 */
export async function mergeUsageStore(incomingRaw: UsageStore | undefined): Promise<boolean> {
  if (!incomingRaw) return false;
  const incoming = normalizeUsageStore(incomingRaw);
  const incomingKeys = Object.keys(incoming.byModel);
  const incomingDays = Object.keys(incoming.byDay);
  if (incomingKeys.length === 0 && incomingDays.length === 0) return false;

  const current = await loadUsageStore();
  const currentKeys = Object.keys(current.byModel);

  // If current store is empty, adopt incoming cleanly
  if (currentKeys.length === 0 && Object.keys(current.byDay).length === 0) {
    await persistUsageStore(incoming);
    return true;
  }

  let changed = false;
  for (const [key, b] of Object.entries(incoming.byModel)) {
    const existing = current.byModel[key];
    if (!existing || b.requests > existing.requests || b.totalTokens > existing.totalTokens) {
      current.byModel[key] = {
        ...b,
        requests: Math.max(existing?.requests ?? 0, b.requests),
        inputTokens: Math.max(existing?.inputTokens ?? 0, b.inputTokens),
        outputTokens: Math.max(existing?.outputTokens ?? 0, b.outputTokens),
        totalTokens: Math.max(existing?.totalTokens ?? 0, b.totalTokens),
        audioSeconds: Math.max(existing?.audioSeconds ?? 0, b.audioSeconds),
        audioBytes: Math.max(existing?.audioBytes ?? 0, b.audioBytes),
        lastUsedAt: Math.max(existing?.lastUsedAt ?? 0, b.lastUsedAt),
        hasEstimated: Boolean(existing?.hasEstimated || b.hasEstimated),
      };
      changed = true;
    }
  }

  for (const [dateKey, d] of Object.entries(incoming.byDay)) {
    const existing = current.byDay[dateKey];
    const mergedModels: Record<string, number> = { ...(existing?.byModel ?? {}) };
    let modelChanged = false;
    if (d.byModel) {
      for (const [mk, mv] of Object.entries(d.byModel)) {
        if (mv > (mergedModels[mk] ?? 0)) {
          mergedModels[mk] = mv;
          modelChanged = true;
        }
      }
    }
    if (
      !existing ||
      modelChanged ||
      d.llmTokens > existing.llmTokens ||
      d.asrTokens > existing.asrTokens ||
      d.asrAudioSeconds > existing.asrAudioSeconds
    ) {
      current.byDay[dateKey] = {
        date: dateKey,
        llmTokens: Math.max(existing?.llmTokens ?? 0, d.llmTokens),
        llmInputTokens: Math.max(existing?.llmInputTokens ?? 0, d.llmInputTokens),
        llmOutputTokens: Math.max(existing?.llmOutputTokens ?? 0, d.llmOutputTokens),
        asrTokens: Math.max(existing?.asrTokens ?? 0, d.asrTokens),
        asrAudioSeconds: Math.max(existing?.asrAudioSeconds ?? 0, d.asrAudioSeconds),
        llmRequests: Math.max(existing?.llmRequests ?? 0, d.llmRequests),
        asrRequests: Math.max(existing?.asrRequests ?? 0, d.asrRequests),
        byModel: mergedModels,
      };
      changed = true;
    }
  }
  current.byDay = pruneDailyBuckets(current.byDay);

  if (incoming.recent.length > 0) {
    const seen = new Set(current.recent.map((e) => e.id));
    const mergedRecent = [...current.recent];
    for (const ev of incoming.recent) {
      if (!seen.has(ev.id)) {
        mergedRecent.push(ev);
        seen.add(ev.id);
        changed = true;
      }
    }
    mergedRecent.sort((a, b) => b.timestamp - a.timestamp);
    current.recent = mergedRecent.slice(0, MAX_RECENT_EVENTS);
  }

  if (changed) {
    current.updatedAt = Math.max(current.updatedAt, incoming.updatedAt, Date.now());
    await persistUsageStore(current);
  }
  return changed;
}

export async function clearUsageStore(): Promise<UsageStore> {
  const empty = createEmptyUsageStore();
  cachedUsageStore = empty;
  await Promise.all([
    chrome.storage.local.set({ [STORAGE_KEY_USAGE]: empty }).catch(() => {}),
    chrome.storage?.sync
      ? chrome.storage.sync.remove(SYNC_KEY_USAGE_SUMMARY).catch(() => {})
      : Promise.resolve(),
    updateStorageMeta({ usageClearedAt: Date.now() }, true),
  ]);
  return empty;
}

export function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return `${Math.round(tokens)}`;
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens >= 100_000 ? 0 : 1)}K`;
  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

export function formatDurationCompact(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m} 分 ${rem} 秒` : `${m} 分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h} 小时 ${remM} 分` : `${h} 小时`;
}
