import { DEFAULT_SETTINGS, STORAGE_KEY_META, STORAGE_KEY_SETTINGS } from './constants';
import type {
  AsrConfig,
  AsrProfile,
  LlmConfig,
  LlmProfile,
  Md3SeedColor,
  Platform,
  SubliteSettings,
} from './types';

export interface PlatformMirrorClearState {
  cache?: number;
  usage?: number;
}

export interface StorageMeta {
  restoredPlatforms?: Partial<Record<Platform, boolean>>;
  mirrorClearedPlatforms?: Partial<Record<Platform, PlatformMirrorClearState>>;
  cacheClearedAt?: number;
  usageClearedAt?: number;
}

const VALID_MD3_SEEDS = new Set(['indigo', 'sage', 'ocean', 'terracotta', 'rose']);
const MAX_CUSTOM_HEADERS_LENGTH = 8192;
const MAX_PROVIDER_OPTIONS_LENGTH = 8192;
const MAX_TEMPERATURE_TEXT_LENGTH = 16;

function normalizeAsrConfig(raw: unknown): AsrConfig {
  const source = raw && typeof raw === 'object' ? (raw as Partial<AsrConfig>) : {};
  return { ...DEFAULT_SETTINGS.asr, ...source };
}

function normalizeLlmConfig(raw: unknown): LlmConfig {
  const source = raw && typeof raw === 'object' ? (raw as Partial<LlmConfig>) : {};
  const merged = { ...DEFAULT_SETTINGS.llm, ...source };
  return {
    ...merged,
    temperature:
      typeof merged.temperature === 'string'
        ? merged.temperature.slice(0, MAX_TEMPERATURE_TEXT_LENGTH)
        : '',
    providerOptions:
      typeof merged.providerOptions === 'string'
        ? merged.providerOptions.slice(0, MAX_PROVIDER_OPTIONS_LENGTH)
        : '',
    customHeaders:
      typeof merged.customHeaders === 'string'
        ? merged.customHeaders.slice(0, MAX_CUSTOM_HEADERS_LENGTH)
        : '',
  };
}

function normalizeProfiles<TConfig>(
  raw: unknown,
  normalizeConfig: (cfg: unknown) => TConfig,
): Array<{ id: string; name: string; config: TConfig; updatedAt: number }> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Array<{ id: string; name: string; config: TConfig; updatedAt: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as { id?: unknown; name?: unknown; config?: unknown; updatedAt?: unknown };
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
    if (!id || !name || seen.has(id) || !p.config || typeof p.config !== 'object') continue;
    seen.add(id);
    out.push({
      id,
      name: name.slice(0, 40),
      config: normalizeConfig(p.config),
      updatedAt: Number(p.updatedAt) || Date.now(),
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function mergeSettings(raw: Partial<SubliteSettings> | undefined): SubliteSettings {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const asrProfiles: AsrProfile[] = normalizeProfiles(raw.asrProfiles, normalizeAsrConfig);
  const llmProfiles: LlmProfile[] = normalizeProfiles(raw.llmProfiles, normalizeLlmConfig);
  const activeAsrProfileId =
    typeof raw.activeAsrProfileId === 'string' &&
    asrProfiles.some((p) => p.id === raw.activeAsrProfileId)
      ? raw.activeAsrProfileId
      : undefined;
  const activeLlmProfileId =
    typeof raw.activeLlmProfileId === 'string' &&
    llmProfiles.some((p) => p.id === raw.activeLlmProfileId)
      ? raw.activeLlmProfileId
      : undefined;

  return {
    asr: normalizeAsrConfig(raw.asr),
    llm: normalizeLlmConfig(raw.llm),
    asrProfiles,
    llmProfiles,
    activeAsrProfileId,
    activeLlmProfileId,
    autoSummarizeOnOpen: raw.autoSummarizeOnOpen === true,
    autoPolishAsr: raw.autoPolishAsr ?? DEFAULT_SETTINGS.autoPolishAsr,
    enableAnimations: raw.enableAnimations ?? DEFAULT_SETTINGS.enableAnimations,
    uiStyle: raw.uiStyle === 'md3' ? 'md3' : 'minimal',
    md3Seed:
      typeof raw.md3Seed === 'string' && VALID_MD3_SEEDS.has(raw.md3Seed)
        ? (raw.md3Seed as Md3SeedColor)
        : DEFAULT_SETTINGS.md3Seed,
    summaryLanguage: raw.summaryLanguage || DEFAULT_SETTINGS.summaryLanguage,
    maxCacheEntries:
      typeof raw.maxCacheEntries === 'number' && raw.maxCacheEntries >= 10
        ? raw.maxCacheEntries
        : DEFAULT_SETTINGS.maxCacheEntries,
  };
}

/** Return a copy of settings with API keys stripped (safe for host-page mirror or shareable export). */
export function stripSettingsSecrets(settings: SubliteSettings): SubliteSettings {
  return {
    ...settings,
    asr: { ...settings.asr, apiKey: '' },
    llm: { ...settings.llm, apiKey: '', customHeaders: '' },
    asrProfiles: settings.asrProfiles.map((p) => ({
      ...p,
      config: { ...p.config, apiKey: '' },
    })),
    llmProfiles: settings.llmProfiles.map((p) => ({
      ...p,
      config: { ...p.config, apiKey: '', customHeaders: '' },
    })),
  };
}

async function getSyncSafe<T>(key: string): Promise<T | undefined> {
  try {
    if (!chrome.storage?.sync) return undefined;
    const res = await chrome.storage.sync.get(key);
    return res?.[key] as T | undefined;
  } catch {
    return undefined;
  }
}

async function setSyncSafe(items: Record<string, unknown>): Promise<void> {
  try {
    if (!chrome.storage?.sync) return;
    await chrome.storage.sync.set(items);
  } catch {
    // Sync may be unavailable or over quota; never fail local save
  }
}

export async function loadSettingsWithPresence(): Promise<{
  settings: SubliteSettings;
  hasStored: boolean;
}> {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  const localRaw = result[STORAGE_KEY_SETTINGS] as Partial<SubliteSettings> | undefined;
  if (localRaw && typeof localRaw === 'object') {
    return { settings: mergeSettings(localRaw), hasStored: true };
  }

  // Auto-restore from Chrome Sync when local storage is empty (e.g. after reinstall)
  const syncRaw = await getSyncSafe<Partial<SubliteSettings>>(STORAGE_KEY_SETTINGS);
  if (syncRaw && typeof syncRaw === 'object') {
    const restored = mergeSettings(syncRaw);
    await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: restored }).catch(() => {});
    return { settings: restored, hasStored: true };
  }

  return { settings: mergeSettings(undefined), hasStored: false };
}

export async function loadSettings(): Promise<SubliteSettings> {
  const { settings } = await loadSettingsWithPresence();
  return settings;
}

export async function hasStoredSettings(): Promise<boolean> {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  if (result[STORAGE_KEY_SETTINGS] && typeof result[STORAGE_KEY_SETTINGS] === 'object') {
    return true;
  }
  const syncRaw = await getSyncSafe<Partial<SubliteSettings>>(STORAGE_KEY_SETTINGS);
  return Boolean(syncRaw && typeof syncRaw === 'object');
}

export async function saveSettings(settings: SubliteSettings): Promise<SubliteSettings> {
  const normalized = mergeSettings(settings);
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: normalized });
  // Sync mirror is best-effort and must not block local UI/background completion
  void setSyncSafe({ [STORAGE_KEY_SETTINGS]: normalized });
  return normalized;
}

/**
 * Restore non-secret settings from the host-site mirror ONLY if the extension has no saved settings yet.
 * Never overwrites existing user settings or API keys.
 */
export async function restoreSettingsFromMirrorIfEmpty(
  mirrored: Partial<SubliteSettings> | undefined,
): Promise<boolean> {
  if (!mirrored || typeof mirrored !== 'object') return false;
  if (await hasStoredSettings()) return false;

  const restored = stripSettingsSecrets(mergeSettings(mirrored));
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: restored });
  return true;
}

export async function loadStorageMeta(): Promise<StorageMeta> {
  const [localRes, syncMetaRaw] = await Promise.all([
    chrome.storage.local.get(STORAGE_KEY_META).catch(() => ({} as Record<string, unknown>)),
    getSyncSafe<StorageMeta>(STORAGE_KEY_META),
  ]);
  const localMeta = (localRes[STORAGE_KEY_META] as StorageMeta | undefined) ?? {};
  const syncMeta = syncMetaRaw ?? {};
  return {
    restoredPlatforms: { ...(localMeta.restoredPlatforms ?? {}) },
    mirrorClearedPlatforms: { ...(localMeta.mirrorClearedPlatforms ?? {}) },
    cacheClearedAt: Math.max(localMeta.cacheClearedAt ?? 0, syncMeta.cacheClearedAt ?? 0) || undefined,
    usageClearedAt: Math.max(localMeta.usageClearedAt ?? 0, syncMeta.usageClearedAt ?? 0) || undefined,
  };
}

export async function updateStorageMeta(
  patch: Partial<StorageMeta>,
  syncTimestamps = false,
): Promise<StorageMeta> {
  const current = await loadStorageMeta();
  const mergedMirrorCleared: Partial<Record<Platform, PlatformMirrorClearState>> = {
    ...(current.mirrorClearedPlatforms ?? {}),
  };
  if (patch.mirrorClearedPlatforms) {
    for (const [platform, state] of Object.entries(patch.mirrorClearedPlatforms) as Array<
      [Platform, PlatformMirrorClearState | undefined]
    >) {
      if (!state) continue;
      mergedMirrorCleared[platform] = {
        ...(mergedMirrorCleared[platform] ?? {}),
        ...state,
      };
    }
  }
  const next: StorageMeta = {
    ...current,
    ...patch,
    restoredPlatforms: {
      ...(current.restoredPlatforms ?? {}),
      ...(patch.restoredPlatforms ?? {}),
    },
    mirrorClearedPlatforms: mergedMirrorCleared,
  };
  const writes: Promise<unknown>[] = [
    chrome.storage.local.set({ [STORAGE_KEY_META]: next }).catch(() => {}),
  ];
  if (syncTimestamps) {
    writes.push(
      setSyncSafe({
        [STORAGE_KEY_META]: {
          cacheClearedAt: next.cacheClearedAt,
          usageClearedAt: next.usageClearedAt,
        },
      }),
    );
  }
  await Promise.all(writes);
  return next;
}

export function onSettingsChange(cb: (settings: SubliteSettings) => void): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName === 'local' && changes[STORAGE_KEY_SETTINGS]) {
      cb(mergeSettings(changes[STORAGE_KEY_SETTINGS].newValue as Partial<SubliteSettings>));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
