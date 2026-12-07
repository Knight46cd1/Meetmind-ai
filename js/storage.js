const DB_NAME = 'MeetMindDB';
const DB_VERSION = 1;
const STORE_MEETINGS = 'meetings';

const KEY_API = 'meetmind_gemini_api_key';
const KEY_MODEL = 'meetmind_gemini_model';

export function getSettings() {
  return {
    apiKey: localStorage.getItem(KEY_API) || '',
    model: localStorage.getItem(KEY_MODEL) || 'gemini-2.5-flash'
  };
}

export function saveSettings({ apiKey, model }) {
  localStorage.setItem(KEY_API, apiKey.trim());
  localStorage.setItem(KEY_MODEL, model);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_MEETINGS)) {
        const store = db.createObjectStore(STORE_MEETINGS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveMeeting(meeting) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEETINGS, 'readwrite');
    tx.objectStore(STORE_MEETINGS).put(meeting);
    tx.oncomplete = () => resolve(meeting);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllMeetings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEETINGS, 'readonly');
    const req = tx.objectStore(STORE_MEETINGS).getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => b.createdAt - a.createdAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getMeetingById(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEETINGS, 'readonly');
    const req = tx.objectStore(STORE_MEETINGS).get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteMeeting(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEETINGS, 'readwrite');
    tx.objectStore(STORE_MEETINGS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
