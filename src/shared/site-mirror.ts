import { loadStorageMeta, stripSettingsSecrets, updateStorageMeta } from './storage';
import type { Platform, SubliteSettings, TranscriptRecord, UsageStore } from './types';

/**
 * Host-origin IndexedDB mirror (stored under bilibili.com / youtube.com origin).
 * Because Chrome wipes extension-origin storage on uninstall, mirroring transcripts,
 * non-secret settings (never API keys!), and usage metrics here lets Sublite
 * automatically recover local records after an uninstall/reinstall.
 */
const MIRROR_DB_NAME = 'sublite_site_mirror_v1';
const MIRROR_DB_VERSION = 1;
const STORE_TRANSCRIPTS = 'transcripts';
const STORE_META = 'meta';

let mirrorDbPromise: Promise<IDBDatabase> | null = null;

function openMirrorDb(): Promise<IDBDatabase> {
  if (mirrorDbPromise) return mirrorDbPromise;
  mirrorDbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(MIRROR_DB_NAME, MIRROR_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_TRANSCRIPTS)) {
          const store = db.createObjectStore(STORE_TRANSCRIPTS, { keyPath: 'key' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        mirrorDbPromise = null;
        reject(req.error);
      };
    } catch (err) {
      mirrorDbPromise = null;
      reject(err);
    }
  });
  return mirrorDbPromise;
}

export async function mirrorSaveTranscript(
  record: TranscriptRecord,
  maxEntries = 100,
): Promise<void> {
  try {
    const db = await openMirrorDb();
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_TRANSCRIPTS, STORE_META], 'readwrite');
      tx.objectStore(STORE_TRANSCRIPTS).put({ ...record, updatedAt: record.updatedAt || now });
      tx.objectStore(STORE_META).put({ id: 'transcripts_state', updatedAt: now });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Best-effort LRU pruning
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_TRANSCRIPTS, 'readwrite');
      const store = tx.objectStore(STORE_TRANSCRIPTS);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - maxEntries;
        if (excess <= 0) return;
        let deleted = 0;
        const cursorReq = store.index('updatedAt').openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= excess) return;
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Mirror is best-effort (e.g. private browsing restrictions)
  }
}

export async function mirrorSaveSettings(settings: SubliteSettings): Promise<void> {
  try {
    const db = await openMirrorDb();
    const sanitized = stripSettingsSecrets(settings);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({
        id: 'settings',
        data: sanitized,
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Best-effort
  }
}

export async function mirrorSaveUsage(usage: UsageStore): Promise<void> {
  try {
    const db = await openMirrorDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({
        id: 'usage',
        data: usage,
        updatedAt: usage.updatedAt || Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Best-effort
  }
}

export async function mirrorClearTranscripts(): Promise<void> {
  try {
    const db = await openMirrorDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_TRANSCRIPTS, STORE_META], 'readwrite');
      tx.objectStore(STORE_TRANSCRIPTS).clear();
      tx.objectStore(STORE_META).put({ id: 'transcripts_state', updatedAt: 0 });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Best-effort
  }
}

export async function mirrorClearUsage(): Promise<void> {
  try {
    const db = await openMirrorDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).delete('usage');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Best-effort
  }
}

interface MirrorSnapshot {
  records: TranscriptRecord[];
  transcriptsUpdatedAt: number;
  settings?: Partial<SubliteSettings>;
  usage?: UsageStore;
  usageUpdatedAt: number;
}

async function readMirrorSnapshot(): Promise<MirrorSnapshot> {
  const db = await openMirrorDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_TRANSCRIPTS, STORE_META], 'readonly');
    const recordsReq = tx.objectStore(STORE_TRANSCRIPTS).getAll();
    const stateReq = tx.objectStore(STORE_META).get('transcripts_state');
    const settingsReq = tx.objectStore(STORE_META).get('settings');
    const usageReq = tx.objectStore(STORE_META).get('usage');

    tx.oncomplete = () => {
      resolve({
        records: (recordsReq.result as TranscriptRecord[] | undefined) ?? [],
        transcriptsUpdatedAt: Number(stateReq.result?.updatedAt) || 0,
        settings: settingsReq.result?.data as Partial<SubliteSettings> | undefined,
        usage: usageReq.result?.data as UsageStore | undefined,
        usageUpdatedAt: Number(usageReq.result?.updatedAt) || 0,
      });
    };
    tx.onerror = () => reject(tx.error);
  });
}

export interface SiteMirrorRestoreResult {
  restoredTranscripts: number;
  restoredSettings: boolean;
  restoredUsage: boolean;
}

/**
 * Runs once per platform after extension install/reinstall (or after a cache clear)
 * to restore locally mirrored transcripts, non-secret settings, and usage stats.
 * Fast-paths in <1ms on normal visits without opening page IndexedDB.
 */
export async function syncSiteMirrorOnVisit(platform: Platform): Promise<SiteMirrorRestoreResult> {
  const empty: SiteMirrorRestoreResult = {
    restoredTranscripts: 0,
    restoredSettings: false,
    restoredUsage: false,
  };

  try {
    const meta = await loadStorageMeta();
    const alreadyRestored = Boolean(meta.restoredPlatforms?.[platform]);
    const cacheClearedAt = meta.cacheClearedAt ?? 0;
    const usageClearedAt = meta.usageClearedAt ?? 0;

    // Fast path: already synced for this platform and no pending clear timestamp check needed
    if (alreadyRestored && !cacheClearedAt && !usageClearedAt) {
      return empty;
    }

    const snapshot = await readMirrorSnapshot();

    // If user cleared cache more recently than this mirror was written, wipe stale mirror
    if (cacheClearedAt > 0 && snapshot.transcriptsUpdatedAt > 0 && snapshot.transcriptsUpdatedAt <= cacheClearedAt) {
      await mirrorClearTranscripts();
      snapshot.records = [];
    }

    if (usageClearedAt > 0 && snapshot.usageUpdatedAt > 0 && snapshot.usageUpdatedAt <= usageClearedAt) {
      await mirrorClearUsage();
      snapshot.usage = undefined;
    }

    if (alreadyRestored) {
      return empty;
    }

    let restoredTranscripts = 0;
    let restoredSettings = false;
    let restoredUsage = false;

    if (snapshot.records.length > 0) {
      const res = await chrome.runtime
        .sendMessage({
          type: 'CACHE_IMPORT_BULK',
          records: snapshot.records,
        })
        .catch(() => null);
      if (res?.ok && typeof res.data?.imported === 'number') {
        restoredTranscripts = res.data.imported;
      }
    }

    if (snapshot.settings) {
      const res = await chrome.runtime
        .sendMessage({
          type: 'RESTORE_MIRROR_SETTINGS',
          settings: snapshot.settings,
        })
        .catch(() => null);
      if (res?.ok && res.data === true) {
        restoredSettings = true;
      }
    }

    if (snapshot.usage) {
      const res = await chrome.runtime
        .sendMessage({
          type: 'USAGE_MERGE_MIRROR',
          usage: snapshot.usage,
        })
        .catch(() => null);
      if (res?.ok && res.data === true) {
        restoredUsage = true;
      }
    }

    await updateStorageMeta({
      restoredPlatforms: { [platform]: true },
    });

    return { restoredTranscripts, restoredSettings, restoredUsage };
  } catch {
    return empty;
  }
}
