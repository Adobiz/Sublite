import type { CacheStats, TranscriptRecord } from './types';

const DB_NAME = 'sublite_cache_v1';
const STORE_NAME = 'transcripts';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;
const textEncoder = new TextEncoder();

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function getCachedTranscript(key: string): Promise<TranscriptRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as TranscriptRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getAllCachedTranscripts(): Promise<TranscriptRecord[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as TranscriptRecord[] | undefined) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCachedTranscript(
  record: TranscriptRecord,
  maxEntries = 100,
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({ ...record, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await pruneCache(maxEntries);
  } catch {
    // Cache is best-effort; never break user flow
  }
}

/**
 * Bulk-import transcript records (from host-site mirror or JSON backup).
 * Preserves whichever copy has the newer updatedAt timestamp.
 */
export async function importCachedTranscripts(
  records: TranscriptRecord[],
  maxEntries = 100,
): Promise<number> {
  if (!Array.isArray(records) || records.length === 0) return 0;
  try {
    const db = await openDb();
    let imported = 0;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      for (const rec of records) {
        if (!rec || typeof rec.key !== 'string' || !Array.isArray(rec.cues) || rec.cues.length === 0) {
          continue;
        }
        const getReq = store.get(rec.key);
        getReq.onsuccess = () => {
          const existing = getReq.result as TranscriptRecord | undefined;
          const incomingTs = Number(rec.updatedAt) || Date.now();
          if (!existing || incomingTs > (Number(existing.updatedAt) || 0)) {
            store.put({ ...rec, updatedAt: incomingTs });
            imported += 1;
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    if (imported > 0) {
      await pruneCache(maxEntries);
    }
    return imported;
  } catch {
    return 0;
  }
}

export async function pruneCache(maxEntries: number): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - maxEntries;
        if (excess <= 0) {
          resolve();
          return;
        }
        const index = store.index('updatedAt');
        let deleted = 0;
        const cursorReq = index.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= excess) {
            return;
          }
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore pruning errors
  }
}

export async function getCacheCount(): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

export async function getCacheStats(): Promise<CacheStats> {
  const records = await getAllCachedTranscripts();
  let bilibiliCount = 0;
  let youtubeCount = 0;
  let transcriptBytes = 0;

  for (const rec of records) {
    if (rec.platform === 'bilibili') bilibiliCount += 1;
    else if (rec.platform === 'youtube') youtubeCount += 1;
    try {
      transcriptBytes += textEncoder.encode(JSON.stringify(rec)).byteLength;
    } catch {
      // Ignore single record serialization issue
    }
  }

  let settingsBytes = 0;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.getBytesInUse) {
      settingsBytes = await chrome.storage.local.getBytesInUse(null);
    }
  } catch {
    settingsBytes = 0;
  }

  let originUsageBytes: number | undefined;
  let originQuotaBytes: number | undefined;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      if (typeof estimate.usage === 'number') originUsageBytes = estimate.usage;
      if (typeof estimate.quota === 'number') originQuotaBytes = estimate.quota;
    }
  } catch {
    // Optional API
  }

  return {
    count: records.length,
    bilibiliCount,
    youtubeCount,
    transcriptBytes,
    settingsBytes,
    originUsageBytes,
    originQuotaBytes,
  };
}

export async function clearCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}
