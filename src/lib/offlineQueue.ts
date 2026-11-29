export interface OfflineQueueItem {
  clientActionId: string;
  teacherId: string;
  sessionId: string;
  studentId?: string;
  numericCode?: string;
  qrToken?: string;
  studentName?: string;
  method: 'qr' | 'manual';
  actionType: 'attendance';
  clientScannedAt: string;
  localStatus: 'pending' | 'syncing' | 'synced' | 'conflict' | 'failed';
  serverResult?: string;
}

export interface OfflineSessionSnapshot {
  key: string; // `${teacherId}:${sessionId}`
  teacherId: string;
  sessionId: string;
  groupName: string;
  sessionDate: string;
  savedAt: string;
  students: Array<{
    id: string;
    numeric_code: string;
    name: string;
    qr_token?: string | null;
    status: string;
  }>;
}

const DB_NAME = 'faslawy_offline_v1';
const DB_VERSION = 1;
const STORE_QUEUE = 'sync_queue';
const STORE_SNAPSHOTS = 'session_snapshots';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('INDEXEDDB_UNAVAILABLE'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, {keyPath: 'clientActionId'});
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, {keyPath: 'key'});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveSessionSnapshot(snapshot: OfflineSessionSnapshot): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).put(snapshot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadSessionSnapshot(
  teacherId: string,
  sessionId: string,
): Promise<OfflineSessionSnapshot | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).get(`${teacherId}:${sessionId}`);
      req.onsuccess = () => resolve((req.result as OfflineSessionSnapshot) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function enqueueAttendanceAction(item: OfflineQueueItem): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listQueueItems(teacherId?: string): Promise<OfflineQueueItem[]> {
  try {
    const db = await openDb();
    const all = await new Promise<OfflineQueueItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as OfflineQueueItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    return teacherId ? all.filter((i) => i.teacherId === teacherId) : all;
  } catch {
    return [];
  }
}

export async function updateQueueItem(item: OfflineQueueItem): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeQueueItem(clientActionId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(clientActionId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
