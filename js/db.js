// db.js — 用瀏覽器內建的 IndexedDB 儲存資料
// 為什麼不用 localStorage？localStorage 只能存約 5MB 的文字，放不下海報圖片；
// IndexedDB 可以直接存圖片（Blob），容量也大得多。
//
// 資料庫裡有兩個「表」（object store）：
//   movies  — 每部電影一筆紀錄，用 id 當鑰匙
//   posters — 海報圖片，用電影的 id 當鑰匙

const DB_NAME = 'sanchang';
const DB_VERSION = 1;

let dbPromise = null;

// 打開資料庫；第一次打開時會觸發 onupgradeneeded，在這裡建立資料表
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('movies')) db.createObjectStore('movies', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('posters')) db.createObjectStore('posters');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// 小工具：執行一次讀寫，並把 IndexedDB 的事件寫法包成 Promise，方便用 await
async function run(storeName, mode, action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const req = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const getAllMovies = () => run('movies', 'readonly', s => s.getAll());
export const putMovie = movie => run('movies', 'readwrite', s => s.put(movie));
export const deleteMovie = id => run('movies', 'readwrite', s => s.delete(id));

export const getPoster = id => run('posters', 'readonly', s => s.get(id));
export const putPoster = (id, blob) => run('posters', 'readwrite', s => s.put(blob, id));
export const deletePoster = id => run('posters', 'readwrite', s => s.delete(id));

// 請瀏覽器把資料標記為「持久保存」，降低空間不足時被自動清掉的機會
export async function requestPersist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; }
  catch { return false; }
}
