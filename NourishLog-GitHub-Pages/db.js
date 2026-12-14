const DB_NAME = 'nourishlog-local';
const DB_VERSION = 1;
const STORES = ['foods', 'recipes', 'entries', 'weights', 'activityDays', 'activities', 'savedMeals', 'settings'];
let dbPromise;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('This browser does not provide IndexedDB.'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => { dbPromise = null; reject(request.error || new Error('Could not open the local database.')); };
    request.onblocked = () => { dbPromise = null; reject(new Error('The local database is busy in another tab. Close other NourishLog tabs and retry.')); };
  });
  return dbPromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('The local database request failed.'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('The local database transaction was cancelled.'));
    tx.onerror = () => reject(tx.error || new Error('The local database transaction failed.'));
  });
}

export async function getAll(storeName) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  const result = await requestResult(tx.objectStore(storeName).getAll());
  await transactionDone(tx);
  return result || [];
}

export async function get(storeName, id) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  const result = await requestResult(tx.objectStore(storeName).get(id));
  await transactionDone(tx);
  return result;
}

export async function put(storeName, record) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  const result = await requestResult(tx.objectStore(storeName).put(record));
  await transactionDone(tx);
  return result;
}

export async function remove(storeName, id) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(id);
  await transactionDone(tx);
}

export async function clearStore(storeName) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).clear();
  await transactionDone(tx);
}

export async function saveSettings(settings) {
  return put('settings', { ...settings, id: 'main' });
}

export async function loadSettings() {
  return (await get('settings', 'main')) || null;
}

export async function exportAll() {
  const result = {};
  for (const store of STORES) result[store] = await getAll(store);
  return result;
}

export async function replaceAll(data) {
  if (!data || typeof data !== 'object') throw new Error('Backup data is not valid.');
  const db = await openDb();
  const tx = db.transaction(STORES, 'readwrite');
  try {
    for (const name of STORES) {
      const store = tx.objectStore(name);
      store.clear();
      const records = Array.isArray(data[name]) ? data[name] : [];
      for (const record of records) {
        if (record && typeof record === 'object' && Object.hasOwn(record, 'id')) store.put(record);
      }
    }
    await transactionDone(tx);
  } catch (error) {
    try { tx.abort(); } catch (_) { /* transaction may already be inactive */ }
    throw error;
  }
}

export async function clearAll() {
  return replaceAll(Object.fromEntries(STORES.map(name => [name, []])));
}

export async function estimateStorage() {
  if (!globalThis.navigator?.storage?.estimate) return null;
  try { return await globalThis.navigator.storage.estimate(); } catch (_) { return null; }
}

export async function storagePersistenceStatus() {
  const storage = globalThis.navigator?.storage;
  if (!storage) return { available: false, supported: false, persisted: null };
  let persisted = null;
  if (typeof storage.persisted === 'function') {
    try { persisted = Boolean(await storage.persisted()); } catch (_) { /* status is best-effort */ }
  }
  return { available: true, supported: typeof storage.persist === 'function', persisted };
}

export async function requestPersistentStorage() {
  const storage = globalThis.navigator?.storage;
  if (typeof storage?.persist !== 'function') return false;
  try { return Boolean(await storage.persist()); } catch (_) { return false; }
}

export const storeNames = [...STORES];
