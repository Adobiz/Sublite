import { DEFAULT_SETTINGS, STORAGE_KEY_META, STORAGE_KEY_SETTINGS } from './constants';
import type {
  AsrProfile,
  LlmProfile,
  Md3SeedColor,
  Platform,
  SubliteSettings,
} from './types';

export interface StorageMeta {
  restoredPlatforms?: Partial<Record<Platform, boolean>>;
  cacheClearedAt?: number;
  usageClearedAt?: number;
}

const VALID_MD3_SEEDS = new Set(['indigo', 'sage', 'ocean', 'terracotta', 'rose']);

function normalizeAsrProfiles(raw: unknown): AsrProfile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AsrProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<AsrProfile>;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
    if (!id || !name || seen.has(id) || !p.config || typeof p.config !== 'object') continue;
    seen.add(id);
    out.push({
      id,
      name: name.slice(0, 40),
      config: { ...DEFAULT_SETTINGS.asr, ...p.config },
      updatedAt: Number(p.updatedAt) || Date.now(),
    });
  }
  return out.slice(0, 20);
}

function normalizeLlmProfiles(raw: unknown): LlmProfile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LlmProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<LlmProfile>;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
    if (!id || !name || seen.has(id) || !p.config || typeof p.config !== 'object') continue;
    seen.add(id);
    out.push({
      id,
      name: name.slice(0, 40),
      config: { ...DEFAULT_SETTINGS.llm, ...p.config },
      updatedAt: Number(p.updatedAt) || Date.now(),
    });
  }
  return out.slice(0, 20);
}

export function mergeSettings(raw: Partial<SubliteSettings> | undefined): SubliteSettings {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const asrProfiles = normalizeAsrProfiles(raw.asrProfiles);
  const llmProfiles = normalizeLlmProfiles(raw.llmProfiles);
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
    asr: { ...DEFAULT_SETTINGS.asr, ...(raw.asr ?? {}) },
    llm: { ...DEFAULT_SETTINGS.llm, ...(raw.llm ?? {}) },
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
    llm: { ...settings.llm, apiKey: '' },
    asrProfiles: settings.asrProfiles.map((p) => ({
      ...p,
      config: { ...p.config, apiKey: '' },
    })),
    llmProfiles: settings.llmProfiles.map((p) => ({
      ...p,
      config: { ...p.config, apiKey: '' },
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

export async function loadSettings(): Promise<SubliteSettings> {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  const localRaw = result[STORAGE_KEY_SETTINGS] as Partial<SubliteSettings> | undefined;
  if (localRaw && typeof localRaw === 'object') {
    return mergeSettings(localRaw);
  }

  // Auto-restore from Chrome Sync when local storage is empty (e.g. after reinstall)
  const syncRaw = await getSyncSafe<Partial<SubliteSettings>>(STORAGE_KEY_SETTINGS);
  if (syncRaw && typeof syncRaw === 'object') {
    const restored = mergeSettings(syncRaw);
    await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: restored }).catch(() => {});
    return restored;
  }

  return mergeSettings(undefined);
}

export async function hasStoredSettings(): Promise<boolean> {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  if (result[STORAGE_KEY_SETTINGS] && typeof result[STORAGE_KEY_SETTINGS] === 'object') {
    return true;
  }
  const syncRaw = await getSyncSafe<Partial<SubliteSettings>>(STORAGE_KEY_SETTINGS);
  return Boolean(syncRaw && typeof syncRaw === 'object');
}

export async function saveSettings(settings: SubliteSettings): Promise<void> {
  const normalized = mergeSettings(settings);
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: normalized });
  await setSyncSafe({ [STORAGE_KEY_SETTINGS]: normalized });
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
  const localRes: Record<string, unknown> = await chrome.storage.local
    .get(STORAGE_KEY_META)
    .catch(() => ({}));
  const localMeta = (localRes[STORAGE_KEY_META] as StorageMeta | undefined) ?? {};
  const syncMeta = (await getSyncSafe<StorageMeta>(STORAGE_KEY_META)) ?? {};
  return {
    restoredPlatforms: { ...(localMeta.restoredPlatforms ?? {}) },
    cacheClearedAt: Math.max(localMeta.cacheClearedAt ?? 0, syncMeta.cacheClearedAt ?? 0) || undefined,
    usageClearedAt: Math.max(localMeta.usageClearedAt ?? 0, syncMeta.usageClearedAt ?? 0) || undefined,
  };
}

export async function updateStorageMeta(
  patch: Partial<StorageMeta>,
  syncTimestamps = false,
): Promise<StorageMeta> {
  const current = await loadStorageMeta();
  const next: StorageMeta = {
    ...current,
    ...patch,
    restoredPlatforms: {
      ...(current.restoredPlatforms ?? {}),
      ...(patch.restoredPlatforms ?? {}),
    },
  };
  await chrome.storage.local.set({ [STORAGE_KEY_META]: next }).catch(() => {});
  if (syncTimestamps) {
    await setSyncSafe({
      [STORAGE_KEY_META]: {
        cacheClearedAt: next.cacheClearedAt,
        usageClearedAt: next.usageClearedAt,
      },
    });
  }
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
