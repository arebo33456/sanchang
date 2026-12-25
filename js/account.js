// account.js — 雲端同步的畫面：設定頁的登入區塊、詢問視窗、共用裝置的閒置登出
// 真正的登入和同步在 cloud.js，這裡只負責顯示和詢問使用者。

import * as cloud from './cloud.js?v=0.7.0';
import * as db from './db.js?v=0.7.0';

const $ = id => document.getElementById(id);
let formDirty = () => false;

// 跳出一個詢問視窗，回傳使用者按的按鈕代號；按 Esc 等於取消（null）
// 文字一律用 textContent 放進去，不會被當成 HTML
function ask(title, paragraphs, buttons) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog'), box = document.createElement('div');
    dlg.className = 'askdlg';
    box.className = 'ask';
    const add = (tag, text, cls) => {
      const el = document.createElement(tag);
      el.textContent = text;
      if (cls) el.className = cls;
      box.append(el);
      return el;
    };
    const h = add('h3', title);
    h.id = 'askt';
    dlg.setAttribute('aria-labelledby', 'askt');
    paragraphs.filter(Boolean).forEach(p => add('p', p));
    let answer = null;
    for (const [value, label, cls] of buttons) {
      add('button', label, 'btn ' + (cls || '')).addEventListener('click', () => { answer = value; dlg.close(); });
    }
    dlg.addEventListener('close', () => { dlg.remove(); resolve(answer); });
    dlg.append(box);
    document.body.append(dlg);
    dlg.showModal();
  });
}

const countText = n => [n.movies && `${n.movies} 筆紀錄`, n.watch && `${n.watch} 部待映`].filter(Boolean).join('、');
const confirmMerge = async n => await ask('要把這台裝置的紀錄合併到你的帳號嗎？', [
  `這台裝置上有 ${countText(n)}，會和你雲端的紀錄合併，之後兩邊保持一致。`,
  '同一筆紀錄以最後修改的為準。自訂海報會留在這台裝置，不會上傳。',
  '如果這些不是你的紀錄，請取消，改勾選「這是共用裝置」再登入。',
], [['yes', '合併並開始同步'], [null, '先不要，取消登入', 'ghost']]) === 'yes';

// ---------- 設定頁的顯示 ----------
const time = t => new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
function draw(s) {
  const signedIn = !!s.user;
  $('cout').hidden = signedIn;
  $('cin').hidden = !signedIn;
  $('clogin').disabled = s.phase === 'loading' || s.phase === 'off' || working;
  $('clogin').textContent = s.phase === 'loading' ? '準備中…' : '使用 Google 帳號登入';
  $('cmsg').textContent = s.message;
  // 共用裝置每次都要從雲端讀，讀完之前先說明，避免看起來像紀錄不見了
  if (db.isShared()) $('note').textContent = s.lastSync || s.phase === 'error' ? '' : s.phase === 'offline' ? '目前離線，連上網路後才能讀取雲端的紀錄。' : '正在從雲端讀取紀錄…';
  if (!signedIn) return;
  const wait = s.pending ? `還有 ${s.pending} 筆等著上傳。` : '';
  $('cwho').textContent = s.user.email + (db.isShared() ? '（共用裝置）' : '');
  $('cinfo').textContent = {
    unlinked: '已經登入，但還沒有開始同步。',
    syncing: s.pending ? `同步中，還有 ${s.pending} 筆…` : '同步中…',
    synced: `已同步（${time(s.lastSync)}）`,
    offline: '目前離線，連上網路後會自動同步。' + wait,
    error: wait,
  }[s.phase] || '';
  $('clink').hidden = s.phase !== 'unlinked';
  $('cwipe').hidden = s.phase === 'unlinked';
  $('clogout').disabled = $('cwipe').disabled = working;
}

let working = false; // 避免連按
async function guard(action) {
  if (working) return;
  working = true;
  draw(cloud.state);
  let message = '';
  try { await action(); } catch (err) { message = err?.message || String(err); }
  working = false;
  draw(cloud.state);
  if (message) $('cmsg').textContent = message;
}

// 打開設定頁時先把 Firebase 準備好，按下登入才能馬上開視窗
export function openSettings() {
  if (cloud.ENABLED) cloud.load().catch(() => {});
}

const signIn = () => guard(async () => {
  await cloud.signIn($('cshared').checked, confirmMerge);
  $('cshared').checked = false;
  if (db.isShared()) startIdle();
});

// ---------- 登出 ----------
async function signOutFlow() {
  if (formDirty() && !await ask('有還沒儲存的心得', ['現在登出，剛才填寫的內容會消失。'], [['yes', '還是要登出', 'warn'], [null, '取消', 'ghost']])) return;
  if (db.isShared()) {
    $('cinfo').textContent = '登出前先確認都上傳了…';
    const left = await cloud.drain();
    if (left && !await ask(`還有 ${left} 筆沒有上傳`, ['這台是共用裝置，現在登出，這些改動就會消失。建議先連上網路。'], [['yes', '還是要登出', 'warn'], [null, '取消', 'ghost']])) return;
    leaving = true;
    return cloud.signOut(true);
  }
  const posters = (await db.getAllMovies()).filter(m => m.hasPoster).length;
  const choice = await ask('登出後，要把紀錄留在這台裝置嗎？', [
    '保留：之後不登入也看得到，再次登入會繼續同步。',
    '清除：這台裝置上的紀錄會刪除，雲端的紀錄不受影響。',
    posters && `注意：${posters} 張自訂海報沒有存到雲端，清除後就會消失。想留著的話，請先匯出備份。`,
  ], [['keep', '保留並登出'], ['clear', '清除並登出', 'warn'], [null, '取消', 'ghost']]);
  if (!choice) return;
  if (choice === 'clear') {
    $('cinfo').textContent = '清除前先確認都上傳了…';
    const left = await cloud.drain();
    // 沒上傳就清除會永久遺失，所以這裡直接擋下，不讓使用者選
    if (left) throw new Error(`還有 ${left} 筆沒有上傳，現在清除會永久遺失，所以先不登出。請連上網路後再試，或選擇「保留並登出」。`);
  }
  await cloud.signOut(choice === 'clear');
}

// ---------- 刪除雲端資料 ----------
async function wipeFlow() {
  const shared = db.isShared();
  const n = { movies: (await db.getAllMovies()).length, watch: (await db.getWatchlist()).length };
  const yes = await ask('確定要刪除雲端資料嗎？', [
    '你存在雲端的所有紀錄、心得和待映片單都會刪除，無法復原。所有裝置都會停止同步。',
    shared
      ? `這台是共用裝置，沒有另外保存。刪除後，畫面上的 ${countText(n) || '紀錄'}在這裡就看不到了。建議先匯出備份。`
      : '這台裝置和其他裝置上已經存著的紀錄會保留。',
  ], [['yes', '刪除雲端資料', 'warn'], [null, '取消', 'ghost']]);
  if (!yes) return;
  if (shared) leaving = true;
  try {
    await cloud.wipeCloud((i, all) => { $('cinfo').textContent = `刪除中… ${i}/${all}`; });
  } catch (err) {
    leaving = false;
    throw new Error(cloud.state.message || '刪除失敗，請確認網路後再試一次。');
  }
}

// ---------- 共用裝置：閒置 15 分鐘自動登出 ----------
// 用「上次操作的時間」計算，不用單純倒數。電腦睡眠時倒數會暫停，醒來就來不及登出
const IDLE_MS = 15 * 60000, WARN_MS = 60000;
let lastActive = 0, idleTimer = 0, leaving = false;
function startIdle() {
  if (idleTimer) return;
  lastActive = Date.now();
  const active = () => { if (!$('idlg').open) lastActive = Date.now(); }; // 提醒出現後，要按「繼續使用」才算
  ['pointerdown', 'keydown', 'wheel', 'touchmove', 'input'].forEach(t => addEventListener(t, active, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', checkIdle);
  // 上一頁回來時，頁面可能是從瀏覽器的暫存原樣恢復的，這種情況直接登出
  addEventListener('pageshow', e => { if (e.persisted) leave(); });
  // 還有沒存好或沒上傳的內容時，關分頁前先提醒
  addEventListener('beforeunload', e => { if (!leaving && (formDirty() || cloud.state.pending)) e.preventDefault(); });
  idleTimer = setInterval(checkIdle, 1000);
}
function leave() {
  if (leaving) return;
  leaving = true;
  clearInterval(idleTimer);
  document.querySelector('main').hidden = true; // 先把內容藏起來，再做登出
  cloud.load().then(() => cloud.drain()).catch(() => {}).then(() => cloud.signOut(true)).catch(() => location.reload());
}
function checkIdle() {
  if (leaving) return;
  const left = IDLE_MS - (Date.now() - lastActive);
  if (left <= 0) return leave();
  if (left > WARN_MS) return;
  $('itext').textContent = `這是共用裝置，${Math.ceil(left / 1000)} 秒後會自動登出。`
    + (formDirty() ? '你有還沒儲存的心得，登出後會消失，請按「繼續使用」回去儲存。' : '');
  if (!$('idlg').open) $('idlg').showModal();
}

// ---------- 啟動 ----------
export function initAccount(app) {
  if (!cloud.ENABLED) return; // 還沒填 Firebase 設定，整個區塊不顯示
  formDirty = app.formDirty;
  $('cloud').hidden = false;
  $('cprivacy').hidden = false;
  cloud.init({ onState: draw, onData: app.reload });
  const shared = cloud.resumeShared(); // 共用裝置重新整理：改用記憶體，再從雲端讀回來

  $('clogin').addEventListener('click', signIn);
  $('clink').addEventListener('click', () => guard(() => cloud.link(confirmMerge)));
  $('clogout').addEventListener('click', () => guard(signOutFlow));
  $('cwipe').addEventListener('click', () => guard(wipeFlow));
  $('cshared').addEventListener('change', async e => {
    // 切換儲存方式完成前先不能按登入
    $('clogin').disabled = true;
    try { await cloud.setSharedLogin(e.target.checked); } catch {}
    draw(cloud.state);
  });
  $('istay').addEventListener('click', () => { lastActive = Date.now(); $('idlg').close(); });
  $('idlg').addEventListener('cancel', () => { lastActive = Date.now(); });
  $('iout').addEventListener('click', leave);

  // 之前登入過的裝置，一打開就開始同步；其他人不會載入 Firebase
  if (shared || cloud.wasSignedIn()) cloud.load().catch(() => {});
  if (shared) startIdle();
}
