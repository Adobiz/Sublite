import type { CacheStats, TranscriptRecord } from './types';

const DB_NAME = 'sublite_cache_v1';
const STORE_NAME = 'transcripts';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;
const textEncoder = new TextEncoder();

function measureRecordBytes(record: TranscriptRecord): number {
  try {
    return textEncoder.encode(JSON.stringify(record)).byteLength;
  } catch {
    return 0;
  }
}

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

function pruneStoreInTx(store: IDBObjectStore, maxEntries: number): void {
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
    const withTs: TranscriptRecord = { ...record, updatedAt: Date.now() };
    withTs.byteSize = measureRecordBytes(withTs);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(withTs);
      pruneStoreInTx(store, maxEntries);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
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
            const next: TranscriptRecord = { ...rec, updatedAt: incomingTs };
            if (typeof next.byteSize !== 'number' || next.byteSize <= 0) {
              next.byteSize = measureRecordBytes(next);
            }
            store.put(next);
            imported += 1;
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    if (imported > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        pruneStoreInTx(tx.objectStore(STORE_NAME), maxEntries);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    return imported;
  } catch {
    return 0;
  }
}

async function readStorageOverhead(): Promise<{
  settingsBytes: number;
  originUsageBytes?: number;
  originQuotaBytes?: number;
}> {
  const [settingsBytes, estimate] = await Promise.all([
    (async () => {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local?.getBytesInUse) {
          return await chrome.storage.local.getBytesInUse(null);
        }
      } catch {
        // Ignore
      }
      return 0;
    })(),
    (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
          return await navigator.storage.estimate();
        }
      } catch {
        // Optional API
      }
      return null;
    })(),
  ]);

  return {
    settingsBytes,
    originUsageBytes: typeof estimate?.usage === 'number' ? estimate.usage : undefined,
    originQuotaBytes: typeof estimate?.quota === 'number' ? estimate.quota : undefined,
  };
}

export async function getEmptyCacheStats(): Promise<CacheStats> {
  const overhead = await readStorageOverhead();
  return {
    count: 0,
    bilibiliCount: 0,
    youtubeCount: 0,
    transcriptBytes: 0,
    ...overhead,
  };
}

export async function getCacheStats(): Promise<CacheStats> {
  const [summary, overhead] = await Promise.all([
    (async () => {
      let count = 0;
      let bilibiliCount = 0;
      let youtubeCount = 0;
      let transcriptBytes = 0;
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return;
            const rec = cursor.value as TranscriptRecord;
            count += 1;
            if (rec.platform === 'bilibili') bilibiliCount += 1;
            else if (rec.platform === 'youtube') youtubeCount += 1;
            transcriptBytes +=
              typeof rec.byteSize === 'number' && rec.byteSize > 0
                ? rec.byteSize
                : measureRecordBytes(rec);
            cursor.continue();
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch {
        // Ignore
      }
      return { count, bilibiliCount, youtubeCount, transcriptBytes };
    })(),
    readStorageOverhead(),
  ]);

  return {
    ...summary,
    ...overhead,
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
