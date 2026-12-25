// cloud.js — 雲端同步：Google 登入（Firebase Authentication）和資料庫（Firestore）
//
// 為什麼本機資料還是主角？畫面永遠讀寫本機資料庫，同步在背景進行，
// 所以沒網路、雲端額度用完或 Firebase 故障時，網站照常能用，之後再補上傳。
//
// 同步怎麼運作？
//   下載：監聽雲端的變動，只讀「上次同步之後改過的」，不用每次重讀全部，節省免費額度
//   上傳：db.js 會記下哪些紀錄改過（pending），這裡逐筆上傳，成功後取消標記
//   衝突：同一筆以最後修改（updated）為準；上傳前先看雲端的時間，不會用舊的蓋掉新的
//   刪除：雲端留一個「已刪除」標記（不含內容），其他裝置才知道要跟著刪
//
// 雲端的位置：users/{uid}/items/{電影 id}。已映和待映放在同一個集合、用 kind 區分，
// 「待映 → 已映」就只是改同一筆，不會在兩台裝置之間出現兩邊都有的狀況。

import { FIREBASE_CONFIG } from './config.js?v=0.7.0';
import { storageName } from './env.js?v=0.7.0';
import * as db from './db.js?v=0.7.0';
import { cleanMovie, cleanWant } from './clean.js?v=0.7.0';

// 固定版本號，避免 Firebase 更新時網站突然壞掉
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
export const ENABLED = !!FIREBASE_CONFIG;

// ---------- 狀態 ----------
// phase：off 還沒載入、loading 載入中、out 未登入、unlinked 登入了但還沒同意合併、
//        syncing 同步中、synced 已同步、offline 離線、error 有問題
export const state = { phase: 'off', user: null, pending: 0, lastSync: 0, message: '' };
let onState = () => {}, onData = () => {};
function set(patch) { Object.assign(state, patch); onState(state); }

// 這台裝置上的紀錄屬於哪個帳號、同步到哪裡
// { uid, epoch, cursor, merging }，共用裝置時只放在記憶體
const OWNER_KEY = storageName('sanchang.sync');
let owner = null;
// 別的分頁可能剛改過，所以要用之前都重新讀一次
function readOwner() { try { owner = JSON.parse(localStorage.getItem(OWNER_KEY)); } catch { owner = null; } }
readOwner();
function saveOwner(next) {
  owner = next;
  if (db.isShared()) return;
  try { next ? localStorage.setItem(OWNER_KEY, JSON.stringify(next)) : localStorage.removeItem(OWNER_KEY); } catch {}
}
// 選過「保留並登出」的裝置也有 owner，但不用一打開就連 Firebase
export const wasSignedIn = () => !!owner && !owner.out;

// ---------- 共用裝置的標記 ----------
// 放在 sessionStorage：只屬於這個分頁，關掉分頁就消失
const SHARED_KEY = storageName('sanchang.shared'), LEFT_KEY = storageName('sanchang.sharedLeft');
const REFRESH_MS = 10000;

// 重新整理時分頁還在，可以繼續使用。但「重新開啟剛關閉的分頁」也會把 sessionStorage 帶回來，
// 所以離開超過 10 秒才回來的，一律當成已經登出，連同登入憑證一起清掉
export function resumeShared() {
  if (!ENABLED) return false;
  try {
    if (sessionStorage.getItem(SHARED_KEY) !== '1') return false;
    const left = Number(sessionStorage.getItem(LEFT_KEY));
    sessionStorage.removeItem(LEFT_KEY);
    if (!left || Date.now() - left > REFRESH_MS) { forgetShared(); return false; }
  } catch { return false; }
  owner = null; // 這台裝置原本的同步紀錄和共用登入無關
  db.useMemory();
  return true;
}
function forgetShared() {
  try {
    Object.keys(sessionStorage).filter(k => k.startsWith('firebase:') || k === SHARED_KEY || k === LEFT_KEY)
      .forEach(k => sessionStorage.removeItem(k));
  } catch {}
}
addEventListener('pagehide', () => {
  if (db.isShared()) try { sessionStorage.setItem(LEFT_KEY, String(Date.now())); } catch {}
});

// ---------- 載入 Firebase ----------
// 需要時才下載：沒有登入的人看海報牆時，完全不會連到 Firebase
let A, F, auth, fs, loading = null, busy = false;
export function load() {
  if (!ENABLED) return Promise.resolve();
  return loading ||= (async () => {
    set({ phase: 'loading', message: '' });
    try {
      const [app, a, f] = await Promise.all(['app', 'auth', 'firestore'].map(n => import(`${SDK}firebase-${n}.js`)));
      A = a; F = f;
      const fb = app.initializeApp(FIREBASE_CONFIG);
      auth = A.initializeAuth(fb, {
        persistence: db.isShared() ? [A.browserSessionPersistence] : [A.indexedDBLocalPersistence, A.browserLocalPersistence],
        popupRedirectResolver: A.browserPopupRedirectResolver,
      });
      auth.languageCode = 'zh-TW';
      fs = F.getFirestore(fb);
      await auth.authStateReady();
      // 其他分頁登入或登出時，這裡也會收到通知；自己正在處理登入登出時先不理會
      A.onAuthStateChanged(auth, user => { if (!busy) follow(user).catch(fail); });
    } catch (err) {
      loading = null;
      set({ phase: 'error', message: '無法連到登入服務，請檢查網路後重新整理。' });
      throw err;
    }
  })();
}

// 依目前的登入狀態決定要做什麼
let following = null; // 目前正在同步的帳號，避免同一個帳號重複啟動
async function follow(user) {
  if (following && user && following === user.uid) return;
  if (!user) {
    // 共用裝置的登入憑證失效了：回到這台裝置原本的狀態，不能繼續用記憶體，否則新寫的內容會不見
    if (db.isShared()) { forgetShared(); location.reload(); return; }
    await stop();
    set({ phase: 'out', user: null, pending: 0 }); // 沒登入，或在別的分頁登出了
    return;
  }
  set({ user: { uid: user.uid, email: user.email || '' } });
  if (db.isShared()) return start(owner || { uid: user.uid, epoch: null, cursor: 0 });
  readOwner();
  if (owner && owner.uid === user.uid) return start(owner);
  set({ phase: 'unlinked' }); // 還沒同意合併，先不動任何資料
}

// ---------- 登入 ----------
// 勾選或取消「共用裝置」時就先設定好。按下登入後要馬上開視窗，中間不能等，
// 否則 Safari 會當成不是使用者開的而擋掉
let sharedLogin = false; // 目前設定成哪一種，登入前再核對一次，避免共用裝置誤存成長期登入
export const setSharedLogin = async shared => {
  await load();
  await A.setPersistence(auth, shared ? A.browserSessionPersistence : A.indexedDBLocalPersistence);
  sharedLogin = shared;
};

const LOGIN_ERRORS = {
  'auth/popup-blocked': '瀏覽器擋住了登入視窗，請允許彈出式視窗後再試一次。',
  'auth/popup-closed-by-user': '登入視窗關閉了，還沒有登入。',
  'auth/cancelled-popup-request': '登入視窗關閉了，還沒有登入。',
  'auth/network-request-failed': '無法連線，請檢查網路後再試一次。',
  'auth/unauthorized-domain': '這個網址還沒有加入 Firebase 的授權網域。',
};

// confirmMerge(數量) 由畫面提供：跳出說明並回傳使用者同不同意
export async function signIn(shared, confirmMerge) {
  if (!auth || sharedLogin !== shared) await setSharedLogin(shared);
  busy = true;
  try {
    const provider = new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' }); // 每次都讓使用者選帳號，共用裝置才不會直接用到別人的
    const { user } = await A.signInWithPopup(auth, provider);
    set({ user: { uid: user.uid, email: user.email || '' } });
    if (shared) {
      try { sessionStorage.setItem(SHARED_KEY, '1'); } catch {}
      owner = null;
      db.useMemory(); // 從這裡開始，讀寫都只在記憶體，不碰這台裝置原本的紀錄
      await onData();
      await start({ uid: user.uid, epoch: null, cursor: 0 });
      return true;
    }
    return await link(confirmMerge);
  } catch (err) {
    if (LOGIN_ERRORS[err?.code]) throw new Error(LOGIN_ERRORS[err.code]);
    throw err;
  } finally {
    busy = false;
  }
}

// 把這台裝置和帳號連起來。之前就是同一個帳號時直接繼續；否則本機有紀錄就要先問過
export async function link(confirmMerge) {
  const uid = state.user.uid;
  readOwner();
  if (!owner || owner.uid !== uid) {
    const n = { movies: (await db.getAllMovies()).length, watch: (await db.getWatchlist()).length };
    if ((n.movies || n.watch) && !(await confirmMerge(n))) {
      busy = true;
      try { await A.signOut(auth); } finally { busy = false; }
      set({ phase: 'out', user: null, message: '沒有登入，紀錄維持原樣。' });
      return false;
    }
    await db.markAllPending();
    saveOwner({ uid, epoch: null, cursor: 0, merging: true });
  }
  await start(owner);
  channel?.postMessage('linked');
  return true;
}

// ---------- 同步 ----------
const OVERLAP = 5 * 60000; // 往前多讀 5 分鐘，避免漏掉剛好同時寫入的紀錄
let round = 0;             // 每次開始或停止都 +1；舊的動作發現號碼不同就不再寫入資料
let unsubs = [], ready = false, seenIds = null, retry = 0, retryTimer = 0;
let work = Promise.resolve(); // 所有會寫本機資料的動作排隊執行，停止時才能確定都做完了

// 電影 id 轉成雲端的文件名稱。Firestore 不接受斜線、單獨的點和 __開頭結尾__
const docName = id => encodeURIComponent(id).replace(/[._]/g, c => (c === '.' ? '%2E' : '%5F'));
const itemsRef = uid => F.collection(fs, 'users', uid, 'items');

async function start(next) {
  await stop();
  const me = round;
  following = next.uid;
  saveOwner({ ...next, out: false });
  ready = false;
  seenIds = next.cursor ? null : new Set(); // 第一次會讀到雲端全部，順便記下有哪些
  set({ phase: 'syncing', message: '', pending: (await db.getPending()).length });
  if (me !== round) return;
  let listening = false;
  // 先看 epoch（資料代號）：別的裝置按過「刪除雲端資料」，代號就會改變，這裡要停止同步，
  // 不能把刪掉的紀錄又傳回去。確認代號之後才開始讀寫紀錄
  unsubs.push(F.onSnapshot(F.doc(fs, 'users', next.uid), { includeMetadataChanges: true }, snap => {
    if (me !== round) return;
    if (snap.metadata.fromCache) { set({ phase: 'offline' }); return; }
    const epoch = snap.data()?.epoch || '';
    if (owner.epoch === null) saveOwner({ ...owner, epoch });
    if (owner.epoch !== epoch) { wiped().catch(fail); return; }
    if (!listening) { listening = true; listen(me); }
  }, err => me === round && fail(err)));
}

function listen(me) {
  const since = F.Timestamp.fromMillis(Math.max(0, owner.cursor - OVERLAP));
  const q = F.query(itemsRef(owner.uid), F.where('syncedAt', '>', since), F.orderBy('syncedAt'));
  unsubs.push(F.onSnapshot(q, { includeMetadataChanges: true }, snap => {
    work = work.then(() => (me === round ? receive(snap, me) : null)).catch(err => me === round && fail(err));
  }, err => me === round && fail(err)));
}

// 雲端文件 → 本機格式。就算是自己的雲端，內容也重新檢查一次再放進資料庫
function fromCloud(name, d) {
  let id;
  try { id = decodeURIComponent(name); } catch { return null; }
  const updated = Number(d.updated) || 1;
  if (d.kind === 'deleted') return { id, kind: 'deleted', updated };
  if (d.kind === 'seen') return { ...cleanMovie({ ...d, id }), kind: 'seen', updated };
  if (d.kind === 'want') return { ...cleanWant({ ...d, id }), kind: 'want', updated };
  return null; // 以後新版加的類型，舊版先略過
}
// 本機 → 雲端文件。只送需要的欄位；hasPoster 和自訂海報不上傳
function toCloud(x) {
  const syncedAt = F.serverTimestamp();
  if (x.kind === 'deleted') return { kind: 'deleted', updated: x.updated, syncedAt };
  const { id, ...rest } = x.kind === 'seen' ? cleanMovie(x) : cleanWant(x);
  return { ...rest, title: rest.title || '（未命名）', kind: x.kind, updated: x.updated, syncedAt };
}

async function receive(snap, me) {
  const items = [];
  let cursor = owner.cursor;
  for (const c of snap.docChanges()) {
    if (c.type === 'removed') continue; // 真的刪除只會發生在「刪除雲端資料」，由 epoch 處理
    const d = c.doc.data(), item = fromCloud(c.doc.id, d);
    if (item) { items.push(item); seenIds?.add(item.id); }
    cursor = Math.max(cursor, d.syncedAt?.toMillis?.() || 0);
  }
  let changed = items.length ? await db.applyRemote(items) : 0;
  if (me !== round) return;
  if (!snap.metadata.fromCache) {
    if (owner.merging && seenIds) changed += await db.dropDuplicates(seenIds);
    if (me !== round) return;
    // 資料都寫好了才記錄進度；中途關掉的話，下次會從上一個進度重讀，不會漏
    if (cursor !== owner.cursor || owner.merging) saveOwner({ ...owner, cursor, merging: false });
    seenIds = null;
    ready = true;
  }
  if (changed) { await onData(); channel?.postMessage('data'); }
  if (snap.metadata.fromCache) set({ phase: 'offline' }); else flush();
}

// 上傳一筆。在雲端的交易裡先讀再寫，雲端的比較新就不寫，改成採用雲端的
async function push(p, me) {
  const local = await db.localState(p.id);
  if (!local) return db.clearPending(p.id, p.at);
  const name = docName(p.id);
  if (name.length > 200) return db.clearPending(p.id, p.at); // 不正常的 id（例如改過的備份檔），只留在本機
  const ref = F.doc(itemsRef(owner.uid), name);
  const newer = await F.runTransaction(fs, async tx => {
    const snap = await tx.get(ref);
    if (snap.exists() ? snap.data().updated >= local.updated : local.kind === 'deleted') return snap.exists() ? snap.data() : null;
    tx.set(ref, toCloud(local));
    return null;
  });
  if (me !== round) return;
  if (newer) {
    const item = fromCloud(name, newer);
    if (item && await db.applyRemote([item], true)) await onData();
  }
  await db.clearPending(p.id, p.at);
}

let flushing = null, again = false;
export function flush() {
  if (!ready) return Promise.resolve();
  if (!navigator.onLine) { set({ phase: 'offline' }); return Promise.resolve(); }
  if (flushing) { again = true; return flushing; }
  const me = round;
  clearTimeout(retryTimer);
  return flushing = (async () => {
    let failed = null;
    do {
      again = false;
      const list = await db.getPending();
      if (list.length) set({ phase: 'syncing', pending: list.length });
      let next = 0;
      const worker = async () => {
        while (next < list.length && me === round) {
          const p = list[next++];
          try {
            await push(p, me);
            if (me === round) set({ pending: Math.max(0, state.pending - 1) });
          } catch (err) {
            failed = err;
            if (err.code !== 'permission-denied' && err.code !== 'invalid-argument') return; // 網路或額度問題，其他筆也不用試了
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker)); // 同時傳 8 筆，第一次合併才不會等太久
    } while (again && !failed && me === round);
    if (me !== round) return;
    const pending = (await db.getPending()).length;
    if (me !== round) return;
    set({ pending });
    if (failed) return fail(failed);
    retry = 0;
    set({ phase: navigator.onLine ? 'synced' : 'offline', message: '', lastSync: Date.now() });
  })().catch(err => { if (me === round) fail(err); }).finally(() => { flushing = null; });
}

// 出問題時顯示原因，並隔一段時間自動再試（30 秒、1 分鐘、2 分鐘……最多 15 分鐘）
function fail(err) {
  console.warn('雲端同步：', err?.code || err);
  const code = err?.code || '';
  if (!navigator.onLine || code === 'unavailable') set({ phase: 'offline', message: '' });
  else if (code === 'resource-exhausted') set({ phase: 'error', message: '今天的免費雲端額度用完了，恢復後會自動繼續。紀錄都還在這台裝置。' });
  else if (code === 'permission-denied') set({ phase: 'error', message: '雲端拒絕了這次同步，請登出後再登入一次。紀錄都還在這台裝置。' });
  else set({ phase: 'error', message: '同步遇到問題，稍後會自動再試。紀錄都還在這台裝置。' });
  clearTimeout(retryTimer);
  retryTimer = setTimeout(resume, Math.min(15 * 60000, 30000 * 2 ** retry++));
}
// 監聽還在就只補上傳；監聽已經中斷（例如額度用完）就重新開始
function resume() {
  if (!following || !owner) return;
  if (ready && state.phase !== 'error') flush();
  else start(owner).catch(fail);
}
addEventListener('online', resume);
addEventListener('offline', () => { if (following) set({ phase: 'offline' }); });

// 本機有改動就上傳。等 0.6 秒，連續加好幾部待映時可以一起處理
let soon = 0;
addEventListener('local-change', () => {
  channel?.postMessage('data');
  if (!following) return;
  clearTimeout(soon);
  soon = setTimeout(flush, 600);
});

// 停止同步，並等正在進行的寫入做完
async function stop() {
  round++;
  following = null;
  ready = false;
  clearTimeout(retryTimer);
  clearTimeout(soon);
  unsubs.forEach(f => f());
  unsubs = [];
  await work.catch(() => {});
  // 離線時雲端的交易可能很久才放棄，最多等 3 秒；之後它就算完成，也會因為 round 不同而不寫入
  await Promise.race([flushing, new Promise(r => setTimeout(r, 3000))]);
  flushing = null;
}

// ---------- 登出 ----------
// 還有多少筆沒上傳。登出前先試著傳一次，最多等 8 秒
export async function drain() {
  if (navigator.onLine) await Promise.race([flush(), new Promise(r => setTimeout(r, 8000))]);
  return (await db.getPending()).length;
}

// clear：同時清除這台裝置上的紀錄。共用裝置本來就沒有存，直接重新載入頁面把記憶體清空
export async function signOut(clear) {
  busy = true;
  try {
    await stop();
    if (db.isShared()) {
      channel?.postMessage('shared-signout:' + state.user?.uid);
      await Promise.race([A.signOut(auth).catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
      forgetShared();
      db.useMemory(); // 換成空的，重新載入前也看不到剛才的紀錄
      location.reload();
      return;
    }
    if (clear) { await db.clearAll(); saveOwner(null); } else if (owner) saveOwner({ ...owner, out: true });
    await A.signOut(auth);
    set({ phase: 'out', user: null, pending: 0, message: clear ? '已登出，這台裝置上的紀錄已清除。' : '已登出，紀錄還留在這台裝置。' });
    await onData();
    channel?.postMessage('data');
  } finally { busy = false; }
}

// ---------- 刪除雲端資料 ----------
// 先換 epoch 再刪。順序很重要：其他裝置看到代號改變就會停止同步，不會把舊紀錄又傳上來。
// 這台和其他裝置上的紀錄都會保留
export async function wipeCloud(onProgress) {
  const uid = state.user.uid;
  busy = true;
  try {
    const before = owner;
    // 同一台裝置的其他分頁共用登入狀態，要先請它們停下來。
    // 否則它們發現代號改變就會登出，連帶讓這裡刪到一半失去權限
    if (!db.isShared()) { channel?.postMessage('pause'); await new Promise(r => setTimeout(r, 200)); }
    await stop();
    const epoch = crypto.randomUUID();
    try {
      await F.setDoc(F.doc(fs, 'users', uid), { epoch });
    } catch (err) {
      await start(before); // 什麼都還沒刪，恢復原本的同步
      channel?.postMessage('linked');
      throw err;
    }
    try {
      const docs = (await F.getDocsFromServer(itemsRef(uid))).docs;
      for (let i = 0; i < docs.length; i += 400) { // 一批最多 500 筆
        const batch = F.writeBatch(fs);
        docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
        await batch.commit();
        onProgress?.(Math.min(i + 400, docs.length), docs.length);
      }
    } catch (err) {
      saveOwner({ ...before, epoch }); // 還沒刪完：維持登入，讓使用者可以再按一次
      set({ phase: 'error', message: '雲端資料還沒刪完，請確認網路後再按一次「刪除雲端資料」。' });
      throw err;
    }
    await endAfterWipe('雲端資料已刪除，並停止同步。這台裝置上的紀錄還在。');
  } finally { busy = false; }
}
async function wiped() { // 別的裝置刪除了雲端資料
  busy = true;
  try { await stop(); await endAfterWipe('雲端資料已從另一台裝置刪除，所以停止同步。這台裝置上的紀錄還在。'); }
  finally { busy = false; }
}
async function endAfterWipe(message) {
  if (db.isShared()) return signOut(true);
  saveOwner(null);
  await A.signOut(auth);
  set({ phase: 'out', user: null, pending: 0, message });
}

// ---------- 同一台裝置開兩個分頁 ----------
// 其中一個分頁改了資料，另一個也重新讀取，不會停在舊畫面
const channel = 'BroadcastChannel' in self ? new BroadcastChannel(storageName('sanchang')) : null;
if (channel) channel.onmessage = ({ data }) => {
  if (db.isShared()) {
    if (data === 'shared-signout:' + state.user?.uid) signOut(true); // 複製出來的分頁也一起登出
    return;
  }
  if (data === 'data') onData();
  if (data === 'pause') stop();
  if (data === 'linked') {
    if (auth?.currentUser && !following) follow(auth.currentUser).catch(fail);
  }
};

export function init(handlers) { ({ onState, onData } = handlers); }
