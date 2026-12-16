const DB_NAME = 'offline-tracker-db';
const DB_VERSION = 1;

export function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('tasks')) { db.createObjectStore('tasks', { keyPath: 'id' }) }
      if (!db.objectStoreNames.contains('outbox')) { db.createObjectStore('outbox', { keyPath: 'opId', autoIncrement: true }) }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function runStore(storeName, mode, action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = action(store);

    let result;
    if (req) {
      req.onsuccess = () => { result = req.result };
    }

    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || req?.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export function getAllTasks() {
  return runStore('tasks', 'readonly', (store) => store.getAll());
}

export function getTaskById(id) {
  return runStore('tasks', 'readonly', (store) => store.get(id));
}

export function putTask(task) {
  return runStore('tasks', 'readwrite', (store) => store.put(task));
}

export function deleteTaskLocal(id) {
  return runStore('tasks', 'readwrite', (store) => store.delete(id));
}

export async function replaceAllSyncedTasks(serverTasks, protectedTaskIds = new Set()) {
  const currentLocal = await getAllTasks();
  const localMap = new Map(currentLocal.map((t) => [t.id, t]));
  const serverIds = new Set(serverTasks.map((t) => t.id));

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('tasks', 'readwrite');
    const store = tx.objectStore('tasks');

    for (const sTask of serverTasks) {
      const localTask = localMap.get(sTask.id);
      const isProtected = protectedTaskIds.has(sTask.id) || localTask?.syncStatus === 'pending';
      if (!isProtected) {
        store.put({
          ...sTask,
          syncStatus: 'synced',
        });
      }
    }

    for (const lTask of currentLocal) {
      const isProtected = protectedTaskIds.has(lTask.id) || lTask.syncStatus === 'pending';
      if (!serverIds.has(lTask.id) && !isProtected) { store.delete(lTask.id) }
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function enqueueOp(op) {
  return runStore('outbox', 'readwrite', (store) => store.add(op));
}

export function getOutbox() {
  return runStore('outbox', 'readonly', (store) => store.getAll());
}

export function removeOp(opId) {
  return runStore('outbox', 'readwrite', (store) => store.delete(opId));
}

export function updateOp(op) {
  return runStore('outbox', 'readwrite', (store) => store.put(op));
}