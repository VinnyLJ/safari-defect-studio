import {
  createDefaultReportDraft,
  createId,
  type CaptureAsset,
  type CaptureSession,
  type ExportFolder,
  type QaGuide,
  type SitemapRun
} from './types';
import { getActiveSessionId, setActiveSessionId } from './settings';

const DB_NAME = 'defect-studio-db';
const DB_VERSION = 3;
const STORE_SESSIONS = 'sessions';
const STORE_ASSETS = 'assets';
const STORE_BLOBS = 'blobs';
const STORE_SITEMAPS = 'sitemaps';
const STORE_GUIDES = 'guides';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        const assetStore = db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
        assetStore.createIndex('sessionId', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
      if (!db.objectStoreNames.contains(STORE_SITEMAPS)) {
        const sitemapStore = db.createObjectStore(STORE_SITEMAPS, { keyPath: 'id' });
        sitemapStore.createIndex('sessionId', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_GUIDES)) {
        const guideStore = db.createObjectStore(STORE_GUIDES, { keyPath: 'id' });
        guideStore.createIndex('sessionId', 'sessionId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function listSessions(): Promise<CaptureSession[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_SESSIONS, 'readonly');
  const sessions = await reqToPromise(tx.objectStore(STORE_SESSIONS).getAll());
  return (sessions as CaptureSession[]).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getSession(sessionId: string): Promise<CaptureSession | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_SESSIONS, 'readonly');
  return reqToPromise(tx.objectStore(STORE_SESSIONS).get(sessionId)) as Promise<
    CaptureSession | undefined
  >;
}

export async function createSession(name?: string, description?: string): Promise<CaptureSession> {
  const now = Date.now();
  const label = name?.trim() || 'Untitled Project';
  const session: CaptureSession = {
    id: createId('sess'),
    name: label,
    description: description?.trim() || '',
    folders: [],
    createdAt: now,
    updatedAt: now,
    report: createDefaultReportDraft(),
    assetOrder: []
  };
  const db = await openDb();
  const tx = db.transaction(STORE_SESSIONS, 'readwrite');
  tx.objectStore(STORE_SESSIONS).put(session);
  await txDone(tx);
  await setActiveSessionId(session.id);
  return session;
}

export async function updateSession(session: CaptureSession): Promise<CaptureSession> {
  const updated: CaptureSession = { ...session, updatedAt: Date.now() };
  const db = await openDb();
  const tx = db.transaction(STORE_SESSIONS, 'readwrite');
  tx.objectStore(STORE_SESSIONS).put(updated);
  await txDone(tx);
  return updated;
}

export async function getOrCreateActiveSession(preferredId?: string | null): Promise<CaptureSession> {
  if (preferredId) {
    const found = await getSession(preferredId);
    if (found) {
      await setActiveSessionId(found.id);
      return found;
    }
  }
  const storedId = await getActiveSessionId();
  if (storedId) {
    const found = await getSession(storedId);
    if (found) return found;
  }
  const all = await listSessions();
  if (all.length > 0) {
    await setActiveSessionId(all[0].id);
    return all[0];
  }
  return createSession('Default Session');
}

export async function getSessionAssets(sessionId: string): Promise<CaptureAsset[]> {
  const db = await openDb();
  const tx = db.transaction([STORE_SESSIONS, STORE_ASSETS], 'readonly');
  const session = (await reqToPromise(tx.objectStore(STORE_SESSIONS).get(sessionId))) as
    | CaptureSession
    | undefined;
  const idx = tx.objectStore(STORE_ASSETS).index('sessionId');
  const assets = (await reqToPromise(idx.getAll(sessionId))) as CaptureAsset[];

  const orderMap = new Map<string, number>();
  (session?.assetOrder ?? []).forEach((id, i) => orderMap.set(id, i));

  return assets.sort((a, b) => {
    const ia = orderMap.has(a.id) ? orderMap.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const ib = orderMap.has(b.id) ? orderMap.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (ia !== ib) return ia - ib;
    return a.createdAt - b.createdAt;
  });
}

export async function countSessionAssets(sessionId: string): Promise<number> {
  const db = await openDb();
  const tx = db.transaction(STORE_ASSETS, 'readonly');
  const idx = tx.objectStore(STORE_ASSETS).index('sessionId');
  return reqToPromise(idx.count(sessionId));
}

export async function saveAssetWithBlob(asset: CaptureAsset, blob: Blob): Promise<CaptureAsset> {
  const db = await openDb();
  const tx = db.transaction([STORE_SESSIONS, STORE_ASSETS, STORE_BLOBS], 'readwrite');
  tx.objectStore(STORE_BLOBS).put(blob, asset.blobKey);
  tx.objectStore(STORE_ASSETS).put(asset);

  const sessionReq = tx.objectStore(STORE_SESSIONS).get(asset.sessionId);
  sessionReq.onsuccess = () => {
    const session = sessionReq.result as CaptureSession | undefined;
    if (session) {
      const order = session.assetOrder.includes(asset.id)
        ? session.assetOrder
        : [...session.assetOrder, asset.id];
      tx.objectStore(STORE_SESSIONS).put({
        ...session,
        assetOrder: order,
        updatedAt: Date.now()
      });
    }
  };
  await txDone(tx);
  return asset;
}

export async function updateAsset(asset: CaptureAsset): Promise<CaptureAsset> {
  const db = await openDb();
  const tx = db.transaction(STORE_ASSETS, 'readwrite');
  tx.objectStore(STORE_ASSETS).put(asset);
  await txDone(tx);
  return asset;
}

export async function getBlob(blobKey: string): Promise<Blob | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_BLOBS, 'readonly');
  return reqToPromise(tx.objectStore(STORE_BLOBS).get(blobKey)) as Promise<Blob | undefined>;
}

export async function deleteAsset(assetId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE_SESSIONS, STORE_ASSETS, STORE_BLOBS], 'readwrite');
  const assetReq = tx.objectStore(STORE_ASSETS).get(assetId);
  assetReq.onsuccess = () => {
    const asset = assetReq.result as CaptureAsset | undefined;
    if (!asset) return;
    tx.objectStore(STORE_BLOBS).delete(asset.blobKey);
    tx.objectStore(STORE_ASSETS).delete(assetId);
    const sReq = tx.objectStore(STORE_SESSIONS).get(asset.sessionId);
    sReq.onsuccess = () => {
      const session = sReq.result as CaptureSession | undefined;
      if (session) {
        tx.objectStore(STORE_SESSIONS).put({
          ...session,
          assetOrder: session.assetOrder.filter((id) => id !== assetId),
          updatedAt: Date.now()
        });
      }
    };
  };
  await txDone(tx);
}

export async function deleteSession(sessionId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(
    [STORE_SESSIONS, STORE_ASSETS, STORE_BLOBS, STORE_SITEMAPS, STORE_GUIDES],
    'readwrite'
  );
  const idx = tx.objectStore(STORE_ASSETS).index('sessionId');
  const assetsReq = idx.getAll(sessionId);
  assetsReq.onsuccess = () => {
    const assets = (assetsReq.result as CaptureAsset[]) ?? [];
    for (const a of assets) {
      tx.objectStore(STORE_BLOBS).delete(a.blobKey);
      tx.objectStore(STORE_ASSETS).delete(a.id);
    }
    const smIdx = tx.objectStore(STORE_SITEMAPS).index('sessionId');
    const smReq = smIdx.getAll(sessionId);
    smReq.onsuccess = () => {
      const runs = (smReq.result as SitemapRun[]) ?? [];
      for (const r of runs) {
        tx.objectStore(STORE_SITEMAPS).delete(r.id);
      }
    };
    const gIdx = tx.objectStore(STORE_GUIDES).index('sessionId');
    const gReq = gIdx.getAll(sessionId);
    gReq.onsuccess = () => {
      const guides = (gReq.result as QaGuide[]) ?? [];
      for (const g of guides) {
        tx.objectStore(STORE_GUIDES).delete(g.id);
      }
    };
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
  };
  await txDone(tx);
}

export async function listAllAssets(): Promise<CaptureAsset[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_ASSETS, 'readonly');
  const assets = await reqToPromise(tx.objectStore(STORE_ASSETS).getAll());
  return (assets as CaptureAsset[]).sort((a, b) => b.createdAt - a.createdAt);
}

export async function ensureFolder(sessionId: string, folderName: string): Promise<ExportFolder> {
  const trimmed = folderName.trim();
  const db = await openDb();
  const tx = db.transaction(STORE_SESSIONS, 'readwrite');
  const store = tx.objectStore(STORE_SESSIONS);
  const session = (await reqToPromise(store.get(sessionId))) as CaptureSession | undefined;
  if (!session) {
    throw new Error('Session not found.');
  }
  const folders = [...(session.folders ?? [])];
  const existing = folders.find((f) => f.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) {
    await txDone(tx);
    return existing;
  }
  const created: ExportFolder = {
    id: createId('fld'),
    name: trimmed || 'Folder',
    createdAt: Date.now()
  };
  folders.push(created);
  store.put({ ...session, folders, updatedAt: Date.now() });
  await txDone(tx);
  return created;
}

export async function saveSitemapRun(run: SitemapRun): Promise<SitemapRun> {
  const updated: SitemapRun = { ...run, updatedAt: Date.now() };
  const db = await openDb();
  const tx = db.transaction(STORE_SITEMAPS, 'readwrite');
  tx.objectStore(STORE_SITEMAPS).put(updated);
  await txDone(tx);
  return updated;
}

export async function getSessionSitemaps(sessionId: string): Promise<SitemapRun[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_SITEMAPS, 'readonly');
  const idx = tx.objectStore(STORE_SITEMAPS).index('sessionId');
  const runs = (await reqToPromise(idx.getAll(sessionId))) as SitemapRun[];
  return runs.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteSitemapRun(runId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_SITEMAPS, 'readwrite');
  tx.objectStore(STORE_SITEMAPS).delete(runId);
  await txDone(tx);
}

export async function saveQaGuide(guide: QaGuide): Promise<QaGuide> {
  const updated: QaGuide = { ...guide, updatedAt: Date.now() };
  const db = await openDb();
  const tx = db.transaction(STORE_GUIDES, 'readwrite');
  tx.objectStore(STORE_GUIDES).put(updated);
  await txDone(tx);
  return updated;
}

export async function getSessionQaGuides(sessionId: string): Promise<QaGuide[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_GUIDES, 'readonly');
  const idx = tx.objectStore(STORE_GUIDES).index('sessionId');
  const guides = (await reqToPromise(idx.getAll(sessionId))) as QaGuide[];
  return guides.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteQaGuide(guideId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_GUIDES, 'readwrite');
  tx.objectStore(STORE_GUIDES).delete(guideId);
  await txDone(tx);
}

export async function estimateStorage(): Promise<{ usageBytes: number; quotaBytes: number }> {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return { usageBytes: est.usage ?? 0, quotaBytes: est.quota ?? 0 };
    }
  } catch {
    // ignore
  }
  return { usageBytes: 0, quotaBytes: 0 };
}
