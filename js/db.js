// db.js — 用瀏覽器內建的 IndexedDB 儲存資料
// 為什麼不用 localStorage？localStorage 只能存約 5MB 的文字，放不下海報圖片；
// IndexedDB 可以直接存圖片（Blob），容量也大得多。
//
// 資料庫裡有四個「表」（object store）：
//   movies  — 每部電影一筆紀錄，用 id 當鑰匙
//   posters — 海報圖片，用電影的 id 當鑰匙
//   watchlist — 待映片單，每部想看的電影一筆（v0.4.0 新增）
//   pending — 還沒上傳到雲端的改動，只記「哪一筆改了、什麼時候」（v0.7.0 新增）
//
// 為什麼待映另開一個表，不放進 movies？待映沒有評分和觀看日期，
// 分開存放，排行和統計就不可能不小心把它算進去。

import { storageName } from './env.js?v=0.7.0';

const DB_NAME = storageName('sanchang'); // 測試站會變成 'sanchang-test'，不碰正式站的資料
const DB_VERSION = 3; // 新增資料表時要 +1，瀏覽器才會執行下面的 onupgradeneeded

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
      if (!db.objectStoreNames.contains('pending')) db.createObjectStore('pending', { keyPath: 'id' });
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

// ---------- 共用裝置模式：資料只放在記憶體 ----------
// 勾選「這是共用裝置」登入時，紀錄不寫進 IndexedDB，只放在這個分頁的記憶體裡。
// 為什麼不先存、登出再刪？關掉分頁的瞬間，瀏覽器不保證刪除程式跑得完；
// 從頭到尾都沒有寫進硬碟，才能確定不會留下來。裝置上原本的紀錄也完全不會被動到。
let memory = null;
export const isShared = () => !!memory;
export const useMemory = () => { memory = { movies: new Map(), posters: new Map(), watchlist: new Map(), pending: new Map() }; };

// 讓記憶體版的用法和 IndexedDB 的 store 一樣，下面的函式就不用寫兩套
const memStore = map => ({
  get: id => ({ result: structuredClone(map.get(id)) }),
  getAll: () => ({ result: structuredClone([...map.values()]) }),
  put: (value, key) => ({ result: void map.set(key ?? value.id, structuredClone(value)) }),
  delete: id => ({ result: void map.delete(id) }),
  clear: () => ({ result: void map.clear() }),
});

// 把一次讀取包成 Promise，方便用 await
const ask = req => (typeof IDBRequest !== 'undefined' && req instanceof IDBRequest
  ? new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); })
  : Promise.resolve(req.result));

// 執行一次「交易」（transaction）：裡面的動作要嘛全部成功、要嘛全部取消。
// action 會拿到 s，用 s('movies') 取得資料表
const ALL_STORES = ['movies', 'posters', 'watchlist', 'pending'];
async function run(names, mode, action) {
  if (memory) return action(name => memStore(memory[name]));
  const db = await openDB();
  const tx = db.transaction(names, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('資料庫寫入被取消'));
  });
  done.catch(() => {}); // action 先失敗時，避免多跳一個沒有處理的錯誤
  let result;
  try {
    result = await action(name => tx.objectStore(name));
  } catch (err) {
    try { tx.abort(); } catch {}
    throw err;
  }
  await done;
  return result;
}

// 使用者自己的改動：除了存資料，同一個交易裡也記下「這筆還沒上傳」。
// 沒有登入時也會記，之後登入才知道哪些要上傳、哪些已經刪除
async function change(action) {
  await run(ALL_STORES, 'readwrite', s => action(s, (id, at, gone = false) => s('pending').put({ id, at, gone })));
  dispatchEvent(new Event('local-change')); // 通知 cloud.js 可以上傳了
}

const timeOf = x => x.updated || x.created || 1;
// 改動時間一定要比原本的大。這樣就算這台裝置的時鐘慢了幾分鐘，剛改的內容也不會被當成舊的
export const nextTime = old => Math.max(Date.now(), old ? timeOf(old) + 1 : 0);

export const getAllMovies = () => run(['movies'], 'readonly', s => ask(s('movies').getAll()));
export const getWatchlist = () => run(['watchlist'], 'readonly', s => ask(s('watchlist').getAll()));
export const getPoster = id => run(['posters'], 'readonly', s => ask(s('posters').get(id)));
// 自訂海報只留在這台裝置，不同步，所以不用記到 pending
export const putPoster = (id, blob) => run(['posters'], 'readwrite', s => { s('posters').put(blob, id); });
export const deletePoster = id => run(['posters'], 'readwrite', s => { s('posters').delete(id); });

export const putMovie = movie => change((s, mark) => { s('movies').put(movie); mark(movie.id, timeOf(movie)); });
export const putWatch = item => change((s, mark) => { s('watchlist').put(item); mark(item.id, timeOf(item)); });

export const deleteMovie = id => change(async (s, mark) => {
  const old = await ask(s('movies').get(id));
  s('movies').delete(id);
  s('posters').delete(id);
  mark(id, nextTime(old), true);
});
export const deleteWatch = id => change(async (s, mark) => {
  const old = await ask(s('watchlist').get(id));
  s('watchlist').delete(id);
  mark(id, nextTime(old), true);
});

// 待映 → 已映：新增紀錄和移出待映放在同一個交易裡，
// 兩件事要嘛一起成功、要嘛一起取消，不會發生電影兩邊都沒有的情況
export const moveToSeen = (movie, watchId) => change(async (s, mark) => {
  if (watchId !== movie.id && await ask(s('watchlist').get(watchId))) mark(watchId, Date.now(), true);
  s('watchlist').delete(watchId);
  s('movies').put(movie);
  mark(movie.id, timeOf(movie));
});

// ---------- 給雲端同步用 ----------
export const getPending = () => run(['pending'], 'readonly', s => ask(s('pending').getAll()));

// 這一筆在本機的狀態：已映 seen、待映 want、已刪除 deleted；都沒有就回傳 null
async function stateIn(s, id) {
  const movie = await ask(s('movies').get(id));
  if (movie) return { ...movie, kind: 'seen', updated: timeOf(movie) };
  const want = await ask(s('watchlist').get(id));
  if (want) return { ...want, kind: 'want', updated: timeOf(want) };
  const p = await ask(s('pending').get(id));
  return p && p.gone ? { id, kind: 'deleted', updated: p.at } : null;
}
export const localState = id => run(ALL_STORES, 'readonly', s => stateIn(s, id));

// 上傳成功後取消標記。上傳途中又改了一次的話 at 會不同，要留著等下一輪
export const clearPending = (id, at) => run(['pending'], 'readwrite', async s => {
  const p = await ask(s('pending').get(id));
  if (p && p.at === at) s('pending').delete(id);
});

// 第一次合併前，把本機所有紀錄標記成要上傳
export const markAllPending = () => run(ALL_STORES, 'readwrite', async s => {
  for (const name of ['movies', 'watchlist']) {
    for (const x of await ask(s(name).getAll())) s('pending').put({ id: x.id, at: timeOf(x), gone: false });
  }
});

// 把雲端來的內容寫進本機：同一筆以最後修改的為準，回傳實際改了幾筆。
// 時間相同時預設不動；tie 為 true 時採用雲端的（上傳時發現雲端已經有同時間的版本）
export const applyRemote = (items, tie = false) => run(ALL_STORES, 'readwrite', async s => {
  let changed = 0;
  for (const { kind, ...item } of items) {
    const local = await stateIn(s, item.id);
    if (local && (tie ? local.updated > item.updated : local.updated >= item.updated)) continue;
    if (kind === 'seen') {
      const old = await ask(s('movies').get(item.id));
      s('movies').put({ ...item, hasPoster: !!(old && old.hasPoster) }); // 自訂海報留在本機，不受雲端影響
      s('watchlist').delete(item.id);
    } else {
      s('movies').delete(item.id);
      s('posters').delete(item.id);
      if (kind === 'want') s('watchlist').put(item); else s('watchlist').delete(item.id);
    }
    s('pending').delete(item.id);
    if (local || kind !== 'deleted') changed++;
  }
  return changed;
});

// 首次合併時處理重複：手機和電腦各自記過同一場電影，id 會不同，直接合併就會出現兩筆。
// 只處理「內容不會遺失」的情況：同一部電影、同一天、同分數，而且心得相同或其中一邊沒寫。
// 其他情況兩筆都保留，讓使用者自己決定。remoteIds 是雲端已經有的紀錄
export const dropDuplicates = remoteIds => run(ALL_STORES, 'readwrite', async s => {
  let dropped = 0;
  const forget = (name, id) => { s(name).delete(id); s('pending').delete(id); dropped++; };

  const movies = await ask(s('movies').getAll());
  const cloud = movies.filter(m => remoteIds.has(m.id));
  for (const m of movies) {
    if (remoteIds.has(m.id) || !m.tmdbId) continue;
    const twin = cloud.find(c => c.tmdbId === m.tmdbId && c.date === m.date && c.rating === m.rating
      && (c.review === m.review || !c.review || !m.review));
    if (!twin) continue;
    // 雲端那筆沒寫心得，就把本機的心得補過去
    if (m.review && !twin.review) {
      twin.review = m.review;
      twin.updated = nextTime(twin);
      s('pending').put({ id: twin.id, at: twin.updated, gone: false });
    }
    if (m.hasPoster && !twin.hasPoster) {
      s('posters').put(await ask(s('posters').get(m.id)), twin.id);
      twin.hasPoster = true;
    }
    s('movies').put(twin);
    s('posters').delete(m.id);
    forget('movies', m.id);
  }

  const wants = await ask(s('watchlist').getAll());
  for (const w of wants) {
    if (remoteIds.has(w.id) || !w.tmdbId) continue;
    if (wants.some(c => remoteIds.has(c.id) && c.tmdbId === w.tmdbId)) forget('watchlist', w.id);
  }
  return dropped;
});

// 登出並選擇「清除」時使用。直接清空，不會留下刪除標記，所以不影響雲端
export const clearAll = () => run(ALL_STORES, 'readwrite', s => { ALL_STORES.forEach(name => s(name).clear()); });

// 請瀏覽器把資料標記為「持久保存」，降低空間不足時被自動清掉的機會
export async function requestPersist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; }
  catch { return false; }
}
