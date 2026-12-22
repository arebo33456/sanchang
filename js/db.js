// db.js — 用瀏覽器內建的 IndexedDB 儲存資料
// 為什麼不用 localStorage？localStorage 只能存約 5MB 的文字，放不下海報圖片；
// IndexedDB 可以直接存圖片（Blob），容量也大得多。
//
// 資料庫裡有三個「表」（object store）：
//   movies  — 每部電影一筆紀錄，用 id 當鑰匙
//   posters — 海報圖片，用電影的 id 當鑰匙
//   watchlist — 待映片單，每部想看的電影一筆（v0.4.0 新增）
//
// 為什麼待映另開一個表，不放進 movies？待映沒有評分和觀看日期，
// 分開存放，排行和統計就不可能不小心把它算進去。

import { storageName } from './env.js?v=0.6.1';

const DB_NAME = storageName('sanchang'); // 測試站會變成 'sanchang-test'，不碰正式站的資料
const DB_VERSION = 2; // 新增資料表時要 +1，瀏覽器才會執行下面的 onupgradeneeded

let dbPromise = null;

// 打開資料庫；第一次打開或版本變大時會觸發 onupgradeneeded，在這裡建立缺少的資料表。
// 只會新增、不會刪除，所以原本的紀錄和海報都會保留。
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('movies')) db.createObjectStore('movies', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('posters')) db.createObjectStore('posters');
      if (!db.objectStoreNames.contains('watchlist')) db.createObjectStore('watchlist', { keyPath: 'id' });
    };
    // 別的分頁還開著舊版網站時，升級要等它關閉；通知畫面顯示提醒
    req.onblocked = () => dispatchEvent(new Event('db-blocked'));
    req.onsuccess = () => {
      const db = req.result;
      // 以後別的分頁要升級資料庫時，主動讓開，不要卡住它
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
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

export const getWatchlist = () => run('watchlist', 'readonly', s => s.getAll());
export const putWatch = item => run('watchlist', 'readwrite', s => s.put(item));
export const deleteWatch = id => run('watchlist', 'readwrite', s => s.delete(id));

// 待映 → 已映：新增紀錄和移出待映放在同一個交易（transaction）裡，
// 兩件事要嘛一起成功、要嘛一起取消，不會發生電影兩邊都沒有的情況
export async function moveToSeen(movie, watchId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['movies', 'watchlist'], 'readwrite');
    tx.objectStore('movies').put(movie);
    tx.objectStore('watchlist').delete(watchId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// 請瀏覽器把資料標記為「持久保存」，降低空間不足時被自動清掉的機會
export async function requestPersist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; }
  catch { return false; }
}
