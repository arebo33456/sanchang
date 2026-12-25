// app.js — 主程式：畫面切換、表單、海報牆、排行與回顧、設定

import * as db from './db.js?v=0.7.0';
import { initIntro, showIntro, resetIntro } from './intro.js?v=0.7.0';
import { exportBackup, importBackup } from './backup.js?v=0.7.0';
import { searchMovies, getMovieDetails, posterSrc } from './tmdb.js?v=0.7.0';
import { cleanGenres } from './genres.js?v=0.7.0';
import { splitGenres } from './clean.js?v=0.7.0';
import { initAccount, openSettings } from './account.js?v=0.7.0';
import { storageName, markTestSite } from './env.js?v=0.7.0';
import { planBig } from './layout.js?v=0.7.0';

// ---------- 小工具 ----------
const $ = id => document.getElementById(id);
// 使用者輸入的文字一律先跳脫，避免被當成 HTML 執行（防 XSS）
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmt = n => Number(n || 0).toFixed(1);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
// 所有畫面都從這裡拿類型，所以以前存下來的簡體類型也會顯示成繁體、一起統計
const genresOf = m => cleanGenres(m.genres);

// ---------- 狀態 ----------
const ALL = 'all';                       // 年份選單「全部」的值
let chosenYear = ALL;                    // 使用者選的年份（文字 '2026'，或 ALL）；每次打開預設「全部」
let year = ALL;                          // 畫面實際用的年份，由 renderYears 依紀錄決定
let movies = [];                         // 所有電影紀錄（已映）
let watchlist = [];                      // 待映片單
const UNLOCK_AT = 12;                    // 累積幾部已映電影後解鎖「高分放大」
let wallLayout = 'stagger';              // 海報排列：'stagger' 高低錯落 或 'top' 高分放大
let wallMode = 'seen';                   // 海報牆目前顯示 'seen' 已映 或 'want' 待映
const posterURLs = new Map();            // 電影 id → 海報的暫時網址（object URL）
let editing = null;                      // 正在編輯的那筆原本的內容
let editId = null;                       // 正在編輯哪一筆；null 代表新增
let openId = null;                       // 詳細資料視窗開著的是哪一筆
let pendingFile = null;                  // 使用者剛選、還沒存的海報檔
let openWantId = null;                   // 待映視窗開著的是哪一部
let formBack = 'wall';                   // 表單按「返回」或「取消」後要回到哪一頁
let picked = null;                       // 從 TMDB 選中的電影 { id, posterPath }

// 沒有海報時，依片名產生固定的漸層色塊
const HUES = [20, 340, 280, 210, 160, 300, 0, 250];
function placeholderStyle(m) {
  let h = 0;
  for (const c of m.title || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = HUES[h % HUES.length];
  return `background:linear-gradient(160deg,hsl(${a} 45% 26%),hsl(${(a + 40) % 360} 50% 9%))`;
}
// 海報優先順序：自己上傳的 → TMDB 的 → 沒有（用色塊）
const posterURL = m => posterURLs.get(m.id) || posterSrc(m.posterPath) || '';
function thumb(m) {
  const u = posterURL(m);
  return `<span class="th" style="${u ? `background-image:url('${u}')` : placeholderStyle(m)}">${u ? '' : esc(m.title)}</span>`;
}

// ---------- 載入資料 ----------
// 先全部讀好再一次換掉。雲端同步可能在任何時候觸發重新載入，
// 如果邊讀邊改，兩次載入交錯時畫面會缺海報；latest 用來丟掉比較舊的那次結果
let latest = 0;
async function loadAll() {
  const me = ++latest;
  const [m, w] = [await db.getAllMovies(), await db.getWatchlist()];
  const blobs = new Map();
  for (const x of m) {
    const blob = x.hasPoster && await db.getPoster(x.id);
    if (blob) blobs.set(x.id, blob);
  }
  if (me !== latest) return;
  movies = m;
  watchlist = w;
  for (const url of posterURLs.values()) URL.revokeObjectURL(url);
  posterURLs.clear();
  for (const [id, blob] of blobs) posterURLs.set(id, URL.createObjectURL(blob));
}
// 資料在背景改變（雲端同步、別的分頁）時重新載入畫面。正在填的表單不會被動到
async function reload() {
  await loadAll();
  render();
}

// ---------- 年份切換 ----------
// 從觀看日期取出年份；日期空白或格式不對時回傳空字串（這種紀錄只會出現在「全部」）
const yearOf = m => (/^\d{4}-/.test(m.date || '') ? m.date.slice(0, 4) : '');
const inYear = m => year === ALL || yearOf(m) === year;
const yearLabel = y => (y === ALL ? '全部' : y + ' 年');

// 更新畫面上三個年份選單。它們共用同一個 year 變數，所以換頁時數字不會對不上
function renderYears() {
  const now = String(new Date().getFullYear());
  // 有紀錄的年份加上今年，去掉重複後由新到舊排
  const years = [...new Set([now, ...movies.map(yearOf).filter(Boolean)])].sort().reverse();
  // 有日期不明的紀錄時也要能選「全部」，否則那些紀錄永遠看不到
  const options = years.length > 1 || movies.some(m => !yearOf(m)) ? [...years, ALL] : years;
  // 選到的年份已經沒有紀錄（例如刪掉最後一筆）就回到「全部」
  if (!options.includes(chosenYear)) chosenYear = ALL;
  // 只有一個年份時，「全部」就等於那一年：直接顯示年份，回顧也維持每月統計。
  // chosenYear 仍然是 ALL，所以一有第二個年份的紀錄，就會自動變成「全部」
  year = options.includes(chosenYear) ? chosenYear : options[0];
  document.querySelectorAll('.yr').forEach(box => {
    const text = box.querySelector('b'), select = box.querySelector('select');
    // 只有一個年份時顯示純文字，沒有箭頭
    text.hidden = options.length > 1;
    select.hidden = options.length === 1;
    text.textContent = yearLabel(year);
    select.innerHTML = options.map(y => `<option value="${y}">${yearLabel(y)}</option>`).join('');
    select.value = year;
  });
}
document.querySelectorAll('.yr select').forEach(s => s.addEventListener('change', () => { chosenYear = s.value; render(); }));

// ---------- 海報牆：已映與待映 ----------
const SLOGAN = { seen: '把想說的話，留在這裡。', want: '下一場，想看什麼？' };
function setWallMode(mode) {
  wallMode = mode;
  document.querySelectorAll('#wallseg button').forEach(b => b.setAttribute('aria-selected', b.dataset.wall === mode));
  $('slogan').textContent = SLOGAN[mode];
  $('wallyr').hidden = mode === 'want'; // 待映還沒有觀看日期，年份選單用不到
}
document.querySelectorAll('#wallseg button').forEach(b => b.addEventListener('click', () => { setWallMode(b.dataset.wall); render(); }));

// ---------- 海報排列：高低錯落與高分放大 ----------
// 這兩個設定只是畫面偏好，存 localStorage 就好，不放進電影資料庫。
// 讀寫失敗（例如瀏覽器禁止儲存）時照常使用，只是下次打開不會記得。
const LAYOUT_KEY = storageName('sanchang.wallLayout'), UNLOCK_KEY = storageName('sanchang.topUnlocked');
const readPref = k => { try { return localStorage.getItem(k); } catch { return null; } };
const savePref = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

let notified = readPref(UNLOCK_KEY) === '1'; // 已經跳過恭喜通知
// 通知過就永遠算解鎖，之後刪掉幾筆紀錄也不會被收回
const isUnlocked = () => notified || movies.length >= UNLOCK_AT;
if (notified && readPref(LAYOUT_KEY) === 'top') wallLayout = 'top';

function setLayout(layout) {
  wallLayout = layout;
  savePref(LAYOUT_KEY, layout);
  render();
}
document.querySelectorAll('#layseg button').forEach(b => b.addEventListener('click', () => setLayout(b.dataset.layout)));

// 要突顯幾部：最多 3 部，但不超過目前畫面的四分之一（至少 1 部）。
// 例如剛跨年只有 4 部時只突顯 1 部，不會整面都是主打片
const featCount = n => Math.max(1, Math.min(3, Math.floor(n / 4)));

// 空間夠不夠把海報放大成四格：至少要四欄，而且畫面夠高（手機橫放時不放大）
const canEnlarge = cols => cols >= 4 && innerHeight >= 600;

// 依實際欄數決定排列。欄數會隨螢幕寬度改變，CSS 沒辦法直接選「第幾欄」，所以由這裡計算
function layoutWall() {
  const wall = $('wall');
  if (!wall.clientWidth) return; // 海報牆分頁沒打開時量不到，等打開後 ResizeObserver 會再呼叫
  const tracks = getComputedStyle(wall).gridTemplateColumns.split(' ');
  const cols = tracks.length, enlarge = canEnlarge(cols);
  const seen = wallMode === 'seen', top = seen && wallLayout === 'top';
  const big = top && enlarge;
  const width = parseFloat(tracks[0]);
  wall.classList.toggle('big', big);
  wall.style.setProperty('--row', (width * 1.5).toFixed(1) + 'px'); // 一格的高度 = 寬 × 1.5
  wall.classList.toggle('gold', top && !enlarge);
  // 高低錯落用在：預設排列，以及手機的「高分金邊」。待映維持整齊的格狀
  const posters = wall.querySelectorAll('.post');
  const stagger = seen && !big && posters.length > 1;
  wall.classList.toggle('stagger', stagger);
  wall.style.setProperty('--drop', (width * 0.375).toFixed(1) + 'px'); // 海報高 = 寬 × 1.5，再取四分之一
  posters.forEach((p, i) => p.classList.toggle('down', stagger && i % cols % 2 === 1));
  placeBig(wall, posters, big ? cols : 0);
  // 手機不會放大，按鈕名稱也跟著改，避免使用者以為壞掉
  document.querySelector('#layseg [data-layout=top]').textContent = enlarge ? '高分放大' : '高分金邊';
}

// 只指定大海報的格子，小海報交給 CSS Grid 照順序補滿。cols 為 0 代表不放大，把位置清掉
function placeBig(wall, posters, cols) {
  posters.forEach(p => { p.classList.remove('xl'); p.style.gridArea = ''; });
  if (!cols) return;
  const feats = [...wall.querySelectorAll('.feat')]; // 依觀看日期由新到舊
  if (!feats.length) return;
  // 用主打片的 id 決定擺法：重新整理不會變，主打片、片數或年份改變時才可能重排
  const seed = feats.map(p => p.dataset.id).sort().join();
  planBig(posters.length, feats.length, cols, seed).forEach((s, i) => {
    // 位置不夠時會少放大幾部，優先放大分數高的
    const p = feats.find(f => +f.dataset.rank === i);
    p.classList.add('xl');
    p.style.gridArea = `${s.row + 1} / ${s.col + 1} / span 2 / span 2`;
  });
}
new ResizeObserver(layoutWall).observe($('wall'));

// 滿 12 部時跳出一次恭喜通知。只在看著「已映」海報牆時出現，
// 不會打斷填表單，也不會蓋在開場說明或倒數過場上；條件不符就等下次回到海報牆再檢查
const udlg = $('udlg');
function checkUnlock() {
  if (notified || movies.length < UNLOCK_AT || wallMode !== 'seen') return;
  if (!$('v-wall').classList.contains('on') || !$('intro').hidden || !$('proj').hidden) return;
  if (document.querySelector('dialog[open]')) return;
  notified = true;
  savePref(UNLOCK_KEY, '1');
  const enlarge = canEnlarge(getComputedStyle($('wall')).gridTemplateColumns.split(' ').length);
  $('utext').textContent = `你已經留下 ${movies.length} 場電影。現在可以讓分數最高的幾部${enlarge ? '放大' : '加上金邊'}，成為牆上的主打片。`;
  udlg.showModal();
}
$('utry').addEventListener('click', () => { udlg.close(); setLayout('top'); });
$('ulater').addEventListener('click', () => udlg.close());
addEventListener('intro-done', checkUnlock);

// 已映：依選擇的年份顯示，feat 是要突顯的電影 id，由高分到低分
function renderWall(list, avg, best, feat, emptyText, switchTip) {
  $('stats').innerHTML = list.length
    ? `<div><b>${list.length}</b>部電影</div><div><b>${fmt(avg)}</b>平均評分</div><div><b>${esc(best.title)}</b>最高分</div>` : '';
  $('wall').innerHTML = list.length ? list.map(m => {
    const rank = feat.indexOf(m.id), isFeat = rank >= 0; // 第幾名，0 是最高分
    // 放大的海報改用比較大的 TMDB 圖，才不會模糊
    const u = isFeat && !posterURLs.has(m.id) ? posterSrc(m.posterPath, 'w500') : posterURL(m);
    return `<button class="post${isFeat ? ' feat' : ''}" data-id="${esc(m.id)}"${isFeat ? ` data-rank="${rank}"` : ''} aria-label="${esc(m.title)}">
      ${u ? `<img src="${u}" alt="" loading="lazy">` : `<span class="ph" style="${placeholderStyle(m)}">${esc(m.title)}</span>`}
      <span class="badge">${fmt(m.rating)}</span><span class="cap">${esc(m.title)}</span></button>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">${emptyText}<br>${switchTip}寫下第一部電影，海報就會出現在這裡。<br><button class="btn" data-go="add">新增心得</button></div>`;
}

// 待映：最近加入的排前面，沒有評分標籤
function renderWant() {
  const list = [...watchlist].sort((a, b) => b.created - a.created);
  $('stats').innerHTML = list.length ? `<div><b>${list.length}</b>部待映</div>` : '';
  $('wall').innerHTML = list.length ? list.map(w => {
    const u = posterSrc(w.posterPath);
    return `<button class="post" data-want="${esc(w.id)}" aria-label="${esc(w.title)}">
      ${u ? `<img src="${u}" alt="" loading="lazy">` : `<span class="ph" style="${placeholderStyle(w)}">${esc(w.title)}</span>`}
      <span class="cap">${esc(w.title)}</span></button>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">待映片單還是空的。<br>先把想看的電影放進來，看完再寫心得。<br><button class="btn" data-go="want">加入待看</button></div>`;
}

// ---------- 觀影日誌：日記風與票根風 ----------
const LOG_KEY = storageName('sanchang.logStyle');
let logStyle = readPref(LOG_KEY) === 'ticket' ? 'ticket' : 'diary'; // 預設日記，記住上次的選擇
document.querySelectorAll('#logseg button').forEach(b => b.addEventListener('click', () => {
  logStyle = b.dataset.log;
  savePref(LOG_KEY, logStyle);
  render();
}));

// 把 '2026-12-22' 拆成顯示用的月份、日期和星期；格式不對時歸到「日期不明」
function dateParts(date) {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '') || [];
  if (!y) return { month: '日期不明', md: '—', day: '—', week: '' };
  const week = '日一二三四五六'[new Date(+y, +m - 1, +d).getDay()];
  return { month: `${y} 年 ${+m} 月`, md: `${+m}/${+d}`, day: String(+d), week: '週' + week };
}

// 心得：先顯示幾行（行數由 CSS 決定），真的超出時 measureWords 才會打開「繼續讀」。
// 沒寫心得時，整句話就是補寫的按鈕
const wordsHTML = m => m.review
  ? `<p class="words">${esc(m.review)}</p><button class="txt more" aria-expanded="false" hidden>繼續讀</button>`
  : `<button class="noword" data-edit="${esc(m.id)}" data-write>這一場，還沒寫下什麼。<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg><span class="sr">補寫心得</span></button>`;
const editHTML = m => `<button class="txt edit" data-edit="${esc(m.id)}" aria-label="編輯《${esc(m.title)}》">編輯</button>`;

// 日記風：左邊大日期，心得在前，電影資訊縮小放下面
function diaryEntry(m, d) {
  const info = [fmt(m.rating) + ' 分', m.director, genresOf(m).join('、')].filter(Boolean).map(esc).join(' · ');
  return `<article class="diary" data-entry="${esc(m.id)}">
    <time datetime="${esc(m.date)}"><b>${d.day}</b>${d.week}</time>
    <div class="body">${wordsHTML(m)}
      <div class="film"><button class="who" data-id="${esc(m.id)}">${thumb(m)}<span><b>${esc(m.title)}</b><small>${info}</small></span></button>${editHTML(m)}</div>
    </div></article>`;
}

// 票根風：左邊海報，中間片名和心得，右邊撕票處放日期和分數
function ticketEntry(m, d) {
  return `<article class="tkt" data-entry="${esc(m.id)}">
    <button class="pic" data-id="${esc(m.id)}" aria-label="查看《${esc(m.title)}》">${thumb(m)}</button>
    <div class="body"><h4>${esc(m.title)}</h4>${m.director ? `<small>${esc(m.director)}</small>` : ''}
      ${wordsHTML(m)}${editHTML(m)}</div>
    <div class="stub"><time datetime="${esc(m.date)}"><b>${d.md}</b>${d.week}</time><span class="sc">${fmt(m.rating)}</span></div>
  </article>`;
}

function renderLog(list, emptyText) {
  document.querySelectorAll('#logseg button').forEach(b => b.setAttribute('aria-selected', b.dataset.log === logStyle));
  const entry = logStyle === 'ticket' ? ticketEntry : diaryEntry;
  let month = ''; // list 已經由新到舊排好，月份改變時就插入一個新的標題
  $('log').innerHTML = list.length ? list.map(m => {
    const d = dateParts(m.date), head = d.month === month ? '' : `<h3 class="month">${d.month}</h3>`;
    month = d.month;
    return head + entry(m, d);
  }).join('') : `<div class="empty">${emptyText}<br>散場以後的感想，會一篇一篇留在這裡。<br><button class="btn" data-go="add">新增心得</button></div>`;
  measureWords();
}

// 檢查每篇心得有沒有被截斷，有才顯示「繼續讀」。日誌沒打開時量不到，等打開後 ResizeObserver 會再呼叫
function measureWords() {
  if (!$('log').clientWidth) return;
  document.querySelectorAll('#log .words:not(.open)').forEach(p => {
    p.nextElementSibling.hidden = p.scrollHeight <= p.clientHeight + 2;
  });
}
new ResizeObserver(measureWords).observe($('log'));
$('log').addEventListener('click', e => {
  const more = e.target.closest('.more');
  if (!more) return;
  const open = more.previousElementSibling.classList.toggle('open');
  more.textContent = open ? '收起' : '繼續讀';
  more.setAttribute('aria-expanded', open);
});

// ---------- 畫面 ----------
function render() {
  renderYears();
  // 沒有紀錄時的文字；別的年份有紀錄，就提醒可以切換（跨年後第一次打開會看到）
  const emptyText = year === ALL ? '還沒有紀錄。' : `${year} 年還沒有紀錄。`;
  const switchTip = movies.length ? '之前的紀錄都還在，可以從上方切換年份。<br>' : '';
  const list = movies.filter(inYear)
    // 觀看日期由新到舊；同一天看的，後新增的排前面
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
  const avg = list.length ? list.reduce((s, m) => s + (+m.rating || 0), 0) / list.length : 0;
  // 依評分排序，同分時最近看的優先。海報牆的主打片和排行頁共用，兩邊名次才會一致
  const ranked = [...list].sort((a, b) => b.rating - a.rating || (b.date || '').localeCompare(a.date || ''));
  const feat = wallLayout === 'top' ? ranked.slice(0, featCount(list.length)).map(m => m.id) : [];

  // 海報牆：待映不分年份，所以由 renderWant 另外處理
  if (wallMode === 'want') renderWant(); else renderWall(list, avg, ranked[0], feat, emptyText, switchTip);
  // 排列切換：解鎖後、而且畫面上有已映電影時才出現
  $('layseg').hidden = !(isUnlocked() && wallMode === 'seen' && list.length);
  document.querySelectorAll('#layseg button').forEach(b => b.setAttribute('aria-selected', b.dataset.layout === wallLayout));
  layoutWall();

  renderLog(list, emptyText);

  // 排名
  $('rank').innerHTML = ranked.length ? ranked.map((m, i) => `<button class="rr" data-id="${esc(m.id)}">
      <span class="n">${i + 1}</span>${thumb(m)}
      <span><span style="font-weight:700">${esc(m.title)}</span><span class="d"> · ${esc(m.date)}</span>
      <span class="bar"><i style="width:${(m.rating / 10 * 100).toFixed(0)}%"></i></span></span>
      <span class="sc">${fmt(m.rating)}</span></button>`).join('') : `<div class="empty">${year === ALL ? '' : year + ' 年'}還沒有可以排名的電影。</div>`;

  renderRecap(list, avg);
  checkUnlock();
}

function renderRecap(list, avg) {
  $('rvh').textContent = year === ALL ? '歷年回顧' : `${year} 年度回顧`;

  // 題材統計：每個類型看了幾部、平均幾分
  const g = {};
  list.forEach(m => genresOf(m).forEach(x => { (g[x] ||= { n: 0, s: 0 }).n++; g[x].s += +m.rating || 0; }));
  const sorted = Object.entries(g).sort((a, b) => b[1].n - a[1].n || b[1].s / b[1].n - a[1].s / a[1].n);
  const max = sorted.length ? sorted[0][1].n : 1;
  const untagged = list.filter(m => !genresOf(m).length).length;
  $('genres').innerHTML = sorted.length
    ? sorted.map(([k, v]) => `<div class="gr"><span>${esc(k)}</span><span class="track"><i style="width:${(v.n / max * 100).toFixed(0)}%"></i></span><span class="v">${v.n} 部 · ${fmt(v.s / v.n)}</span></div>`).join('')
      + (untagged ? `<p class="hint" style="margin-top:10px">還有 ${untagged} 部沒有填類型，可以到「日誌」編輯補上。</p>` : '')
    : `<p class="hint">還沒有類型資料。新增紀錄時填上類型（例如：科幻、冒險），這裡就會出現統計。</p>`;

  if (year === ALL) renderByYear(list); else renderByMonth(list);

  $('rvstats').innerHTML = list.length
    ? `<div><b>${list.length}</b>部電影</div><div><b>${fmt(avg)}</b>平均評分</div><div><b>${sorted[0] ? esc(sorted[0][0]) : '—'}</b>最愛題材</div>` : '';
}

// 長條高度：先扣掉上方數字和下方標籤佔的 40px，再按比例算，高低差才會正確
const barHeight = ratio => `height:calc((100% - 40px) * ${ratio.toFixed(3)})`;

// 每月觀影數量（選單一年份時）
function renderByMonth(list) {
  $('moh').textContent = '每月觀影';
  $('months').classList.remove('years');
  const months = Array(12).fill(0);
  list.forEach(m => { const k = +(m.date || '').slice(5, 7); if (k) months[k - 1]++; });
  const mm = Math.max(1, ...months);
  $('months').innerHTML = months.map((c, i) => `<div><em>${c || ''}</em><b style="${barHeight(c / mm)}"></b>${i + 1}</div>`).join('');
  const peak = months.indexOf(Math.max(...months));
  $('mohint').textContent = list.length ? `看最多的是 ${peak + 1} 月，共 ${months[peak]} 部。` : '還沒有紀錄。';
}

// 每年觀影數量（選「全部」時）。把不同年的同一個月加在一起沒有意義，所以改成一年一根
function renderByYear(list) {
  $('moh').textContent = '每年觀影';
  $('months').classList.add('years');
  const count = {};
  list.forEach(m => { const y = yearOf(m); if (y) count[y] = (count[y] || 0) + 1; });
  const rows = Object.entries(count).sort((a, b) => a[0].localeCompare(b[0])); // 由舊到新
  const max = Math.max(1, ...rows.map(r => r[1]));
  $('months').innerHTML = rows.map(([y, c]) => `<div><em>${c}</em><b style="${barHeight(c / max)}"></b>${y}</div>`).join('');
  const peak = rows.find(r => r[1] === max);
  $('mohint').textContent = peak ? `看最多的是 ${peak[0]} 年，共 ${peak[1]} 部。` : '還沒有紀錄。';
}

// ---------- 分頁切換（網址 #wall、#stats… 會跟著變，重新整理也會停在同一頁）----------
const VIEWS = ['wall', 'stats', 'set', 'add', 'want', 'log'];
const currentView = () => document.querySelector('.view.on').id.slice(2);
function show(v) {
  if (v === 'add' && currentView() !== 'add') formBase = formText(); // 記下剛打開時的內容，用來判斷有沒有改過
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  // 排行與回顧是從海報牆進去的，所以底部仍然亮「海報牆」，使用者才知道自己在哪
  const tab = v === 'stats' ? 'wall' : v;
  document.querySelectorAll('nav.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === tab));
  setFabMenu(false);
  $('fab').hidden = v === 'add' || v === 'want'; // 填表和搜尋時隱藏「＋」，避免蓋住表單
  if (v === 'set') { $('setmsg').textContent = ''; openSettings(); }
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  window.scrollTo(0, 0);
  checkUnlock();
}
function setFabMenu(open) {
  $('fabmenu').hidden = !open;
  $('fab').setAttribute('aria-expanded', open);
}

document.querySelectorAll('nav.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.v)));
$('fab').addEventListener('click', e => { e.stopPropagation(); setFabMenu($('fabmenu').hidden); });
// 只選排行頁的切換鈕；海報牆的「已映｜待映」用同樣的外觀，但各自運作
document.querySelectorAll('#v-stats .seg button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('#v-stats .seg button').forEach(x => x.setAttribute('aria-selected', x === b));
  $('p-rank').hidden = b.dataset.p !== 'rank';
  $('p-recap').hidden = b.dataset.p !== 'recap';
}));
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (VIEWS.includes(h)) show(h); });

// 用一個監聽器處理整頁的點擊（事件委派）
document.addEventListener('click', e => {
  if (!e.target.closest('#fabmenu,#fab')) setFabMenu(false);
  const go = e.target.closest('[data-go]');
  if (go) {
    // 從「新增心得」「加入待看」進來時都從空白開始，不留下上次沒存的內容
    if (go.dataset.go === 'add') { resetForm(); formBack = currentView(); }
    if (go.dataset.go === 'want') resetWant();
    show(go.dataset.go);
    return;
  }
  const ed = e.target.closest('[data-edit]');
  if (ed) {
    startEdit(ed.dataset.edit);
    if ('write' in ed.dataset) $('frev').focus(); // 點「還沒寫下什麼」進來，游標直接放在心得欄
    return;
  }
  const want = e.target.closest('[data-want]');
  if (want) { openWant(want.dataset.want); return; }
  const card = e.target.closest('[data-id]'); // 海報、排名、日誌裡的電影
  if (card) openDetail(card.dataset.id);
});

// ---------- 表單：新增與編輯 ----------
$('frate').addEventListener('input', e => { $('rout').textContent = fmt(e.target.value); });
$('ffile').addEventListener('change', e => {
  const f = e.target.files[0];
  pendingFile = f || null;
  $('prev').style.backgroundImage = f ? `url('${URL.createObjectURL(f)}')` : '';
});

// 表單有沒有還沒儲存的內容：和剛打開時比較
let formBase = '';
const formText = () => JSON.stringify(['fname', 'fdate', 'fyear', 'fdir', 'fgen', 'frate', 'frev'].map(id => $(id).value));
const formDirty = () => currentView() === 'add' && (!!pendingFile || formText() !== formBase);

function resetForm() {
  // 共用裝置不存圖片，所以不開放上傳
  $('ffile').hidden = db.isShared(); $('pshared').hidden = !db.isShared();
  editId = null; editing = null; pendingFile = null; picked = null; formBack = 'wall';
  $('form').reset();
  $('tres').innerHTML = ''; $('tmsg').textContent = '';
  $('fdate').value = today();
  $('rout').textContent = '7.0';
  $('prev').style.backgroundImage = '';
  $('ftitle').textContent = '寫一筆觀影紀錄';
  $('save').textContent = '儲存紀錄';
  $('cancel').hidden = true; $('cancel').textContent = '取消編輯';
  $('msg').textContent = '';
}
function leaveForm() { const back = formBack; resetForm(); show(back); }
$('cancel').addEventListener('click', leaveForm);
$('fback').addEventListener('click', leaveForm);

function startEdit(id) {
  const m = movies.find(x => x.id === id);
  if (!m) return;
  resetForm();
  editId = id; editing = m;
  formBack = currentView(); // 從哪一頁按編輯，存好或取消後就回到哪一頁
  $('fname').value = m.title;
  $('fdate').value = m.date;
  $('fyear').value = m.releaseYear || '';
  $('fdir').value = m.director || '';
  $('fgen').value = genresOf(m).join('、');
  $('frate').value = m.rating; $('rout').textContent = fmt(m.rating);
  $('frev').value = m.review || '';
  const u = posterURL(m);
  $('prev').style.backgroundImage = u ? `url('${u}')` : '';
  $('ftitle').textContent = '編輯紀錄';
  $('save').textContent = '更新紀錄';
  $('cancel').hidden = false;
  show('add');
}

// 從待映寫心得：把存好的電影資料帶進表單，不必再搜尋一次。
// 這裡只填表單，不動待映片單；要等按下儲存才會移走，所以中途取消，電影還在待映。
function startFromWant(id) {
  const w = watchlist.find(x => x.id === id);
  if (!w) return;
  resetForm();
  picked = { id: w.tmdbId, posterPath: w.posterPath };
  fillMovie({ title: w.title, year: w.releaseYear, director: w.director, genres: genresOf(w), posterPath: w.posterPath });
  $('ftitle').textContent = '看完了，寫心得';
  $('tmsg').textContent = `已帶入《${w.title}》的資料。儲存後會從待映移到已映。`;
  $('cancel').textContent = '取消'; $('cancel').hidden = false;
  formBack = 'wall';
  show('add');
}

// 把海報縮到寬 600px、轉成 JPEG，節省空間
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 600 / img.width);
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}

$('form').addEventListener('submit', async e => {
  e.preventDefault();
  const title = $('fname').value.trim();
  if (!title) { $('msg').textContent = '請填寫作品名稱'; return; }
  // 編輯途中這筆可能剛好在別的裝置被刪除，就用打開表單時的內容，儲存後會重新出現
  const old = editId ? movies.find(x => x.id === editId) || editing : null;
  // 新增的電影如果在待映片單裡，就視為看完了，儲存後移到已映。
  // 用 TMDB 編號比對：中途改選別部電影時，原本那部會留在待映。
  const want = !old && picked ? watchlist.find(w => w.tmdbId === picked.id) : null;
  const movie = {
    // 沿用待映的 id，之後匯入舊備份才認得出這部已經看完
    id: editId || (want ? want.id : newId()),
    title,
    date: $('fdate').value || today(),
    rating: +$('frate').value,
    review: $('frev').value.trim(),
    releaseYear: $('fyear').value.trim(),
    director: $('fdir').value.trim(),
    genres: splitGenres($('fgen').value),
    tmdbId: picked ? picked.id : (old ? old.tmdbId || null : null),
    posterPath: picked ? picked.posterPath : (old ? old.posterPath || '' : ''),
    // 選了 TMDB 的電影就改用 TMDB 海報；之後再上傳圖片則以上傳的為準
    hasPoster: picked ? false : (old ? !!old.hasPoster : false),
    created: old ? old.created : Date.now(),
    updated: db.nextTime(old || want), // 一定比原本的新，同步時才不會被當成舊的
  };
  $('save').disabled = true;
  $('msg').textContent = '儲存中…';
  try {
    if (pendingFile) {
      await db.putPoster(movie.id, await shrinkImage(pendingFile));
      movie.hasPoster = true;
    } else if (picked && old && old.hasPoster) {
      await db.deletePoster(movie.id);
    }
    if (want) await db.moveToSeen(movie, want.id); else await db.putMovie(movie);
    formBase = formText(); // 已經存好，不再算未儲存
    pendingFile = null;
    const wasEdit = !!editId, back = wasEdit ? formBack : 'wall'; // 新增的回海報牆，編輯的回原本那頁
    await loadAll();
    // 存的是別的年份時，跟著切過去，才看得到剛存的那部
    if (chosenYear !== ALL && !inYear(movie)) chosenYear = yearOf(movie);
    setWallMode('seen');
    render();
    resetForm();
    $('msg').textContent = wasEdit ? '已更新' : want ? '已儲存，從待映移到已映' : '已儲存，海報已放上牆';
    setTimeout(() => {
      $('msg').textContent = '';
      show(back);
      // 回到日誌時捲到剛剛那一篇，不用從頭找
      if (back === 'log') document.querySelector(`[data-entry="${CSS.escape(movie.id)}"]`)?.scrollIntoView({ block: 'center' });
    }, 900);
  } catch (err) {
    $('msg').textContent = '儲存失敗：' + (err && err.message || err);
  } finally {
    $('save').disabled = false;
  }
});

// ---------- TMDB 搜尋 ----------
// 寫心得和加入待看共用同一套搜尋；差別只在每筆結果要畫成什麼樣子（row）和提示文字
async function runSearch({ input, btn, msg, box, row, pickText, noneText }) {
  if (btn.disabled) return; // 上一次搜尋還沒回來，避免連按 Enter 重複查詢
  const q = input.value.trim();
  if (!q) { msg.textContent = '先輸入片名'; return; }
  btn.disabled = true;
  msg.textContent = '搜尋中…';
  box.innerHTML = '';
  try {
    const results = await searchMovies(q);
    msg.textContent = results.length ? pickText : noneText;
    box.innerHTML = results.map(row).join('');
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}
// 一筆搜尋結果的海報、片名、年份
const resultInner = r => `${r.posterPath ? `<img src="${posterSrc(r.posterPath, 'w92')}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
        <span><b>${esc(r.title)}</b><small>${esc(r.year || '年份不明')}${r.originalTitle && r.originalTitle !== r.title ? ' · ' + esc(r.originalTitle) : ''}</small></span>`;

const searchForReview = () => runSearch({
  input: $('fname'), btn: $('tsearch'), msg: $('tmsg'), box: $('tres'),
  row: r => `<button type="button" data-tmdb="${Number(r.id)}">${resultInner(r)}</button>`,
  pickText: '選一部正確的電影：',
  noneText: '找不到符合的電影，可以換個片名，或直接手動填寫。',
});

// 把電影資料填進表單（從 TMDB 選片、從待映寫心得都會用到）
function fillMovie(d) {
  $('fname').value = d.title;
  $('fyear').value = d.year;
  $('fdir').value = d.director;
  $('fgen').value = d.genres.join('、');
  $('prev').style.backgroundImage = d.posterPath ? `url('${posterSrc(d.posterPath)}')` : '';
}

async function pickMovie(id) {
  $('tmsg').textContent = '讀取電影資料中…';
  try {
    const d = await getMovieDetails(id);
    picked = { id: d.id, posterPath: d.posterPath };
    fillMovie(d);
    pendingFile = null; $('ffile').value = '';
    $('tres').innerHTML = '';
    $('tmsg').textContent = `已帶入《${d.title}》的資料，確認後填上評分和心得。`;
  } catch (err) {
    $('tmsg').textContent = err.message;
  }
}

$('tsearch').addEventListener('click', searchForReview);
// 在片名欄按 Enter 是搜尋，不是送出表單
$('fname').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); searchForReview(); } });
$('tres').addEventListener('click', e => { const b = e.target.closest('[data-tmdb]'); if (b) pickMovie(b.dataset.tmdb); });

// ---------- 加入待看 ----------
function resetWant() {
  $('wform').reset();
  $('wmsg').textContent = ''; $('wres').innerHTML = '';
  $('wgo').hidden = true;
}

$('wform').addEventListener('submit', e => {
  e.preventDefault();
  runSearch({
    input: $('wname'), btn: $('wsearch'), msg: $('wmsg'), box: $('wres'),
    row: r => {
      const added = watchlist.some(w => w.tmdbId === r.id);
      // 看過的仍然可以加（想重看），只是標示出來
      const seen = movies.some(m => m.tmdbId === r.id);
      return `<button type="button" data-add="${Number(r.id)}" ${added ? 'disabled' : ''}>${resultInner(r)}<span class="st">${added ? '已在待映' : seen ? '看過，再加入' : '＋ 加入'}</span></button>`;
    },
    pickText: '點一下就能加入，可以連續加好幾部：',
    noneText: '找不到符合的電影，可以換個片名，或用原文片名試試。',
  });
});

// 加入時就把導演、類型一起存好，之後寫心得直接帶入，不用再查一次
async function addWant(btn) {
  const status = btn.querySelector('.st'), before = status.textContent;
  btn.disabled = true;
  status.textContent = '加入中…';
  try {
    const d = await getMovieDetails(btn.dataset.add);
    if (!watchlist.some(w => w.tmdbId === d.id)) {
      const item = {
        id: newId(), title: d.title, releaseYear: d.year, director: d.director,
        genres: d.genres, tmdbId: d.id, posterPath: d.posterPath, created: Date.now(), updated: Date.now(),
      };
      await db.putWatch(item);
      watchlist.push(item);
    }
    status.textContent = '已在待映';
    $('wmsg').textContent = `已把《${d.title}》加入待映。`;
    $('wgo').hidden = false;
    // 加完後按返回，也會直接看到待映片單
    setWallMode('want');
    render();
  } catch (err) {
    btn.disabled = false;
    status.textContent = before;
    $('wmsg').textContent = '加入失敗：' + (err && err.message || err);
  }
}
$('wres').addEventListener('click', e => { const b = e.target.closest('[data-add]'); if (b) addWant(b); });
$('wgo').addEventListener('click', () => show('wall'));

// ---------- 待映視窗 ----------
const wdlg = $('wdlg');
function openWant(id) {
  const w = watchlist.find(x => x.id === id);
  if (!w) return;
  openWantId = id;
  const u = posterSrc(w.posterPath), pp = $('wpost');
  pp.setAttribute('style', u ? `background-image:url('${u}')` : placeholderStyle(w));
  pp.textContent = u ? '' : w.title;
  $('wtitle').textContent = w.title;
  $('wmeta').textContent = [w.releaseYear && w.releaseYear + ' 年', w.director && '導演 ' + w.director].filter(Boolean).join(' · ');
  $('wgen').innerHTML = genresOf(w).map(g => `<span>${esc(g)}</span>`).join('');
  $('wtmdb').hidden = !w.tmdbId;
  if (w.tmdbId) $('wtmdb').href = 'https://www.themoviedb.org/movie/' + Number(w.tmdbId);
  $('wdmsg').textContent = '';
  $('wdel').textContent = '移出待映';
  wdlg.showModal();
}
$('wclose').addEventListener('click', () => wdlg.close());
$('wdone').addEventListener('click', () => { wdlg.close(); startFromWant(openWantId); });
$('wdel').addEventListener('click', async () => {
  // 和刪除紀錄一樣，按兩次才會真的移除，避免誤觸
  if ($('wdel').textContent !== '確定移出') {
    $('wdel').textContent = '確定移出';
    $('wdmsg').textContent = '要把這部電影移出待映嗎？';
    return;
  }
  try {
    await db.deleteWatch(openWantId);
    watchlist = watchlist.filter(w => w.id !== openWantId);
    wdlg.close();
    render();
  } catch (err) {
    $('wdmsg').textContent = '移除失敗：' + (err && err.message || err);
  }
});

// ---------- 詳細資料視窗 ----------
const dlg = $('dlg');
function openDetail(id) {
  const m = movies.find(x => x.id === id);
  if (!m) return;
  openId = id;
  const u = posterURL(m), pp = $('dpost');
  pp.setAttribute('style', u ? `background-image:url('${u}')` : placeholderStyle(m));
  pp.textContent = u ? '' : m.title;
  $('dtitle').textContent = m.title;
  $('ddate').textContent = '觀看於 ' + m.date + (m.releaseYear ? ' · ' + m.releaseYear + ' 年' : '') + (m.director ? ' · 導演 ' + m.director : '');
  $('dgen').innerHTML = genresOf(m).map(g => `<span>${esc(g)}</span>`).join('');
  $('dscore').textContent = fmt(m.rating) + ' / 10';
  $('drev').textContent = m.review || '（沒有寫心得）';
  $('dtmdb').hidden = !m.tmdbId;
  if (m.tmdbId) $('dtmdb').href = 'https://www.themoviedb.org/movie/' + Number(m.tmdbId);
  $('confirm').hidden = true;
  $('confirm').textContent = '確定要刪除這筆紀錄嗎？刪除後無法復原。';
  $('ddel').textContent = '刪除';
  dlg.showModal();
}
$('dclose').addEventListener('click', () => dlg.close());
$('dedit').addEventListener('click', () => { dlg.close(); startEdit(openId); });
$('ddel').addEventListener('click', async () => {
  // 第一次按只顯示確認文字，第二次才真的刪除
  if ($('confirm').hidden) { $('confirm').hidden = false; $('ddel').textContent = '確定刪除'; return; }
  try {
    await db.deleteMovie(openId);
    await loadAll();
    dlg.close();
    render();
  } catch (err) {
    $('confirm').textContent = '刪除失敗：' + (err && err.message || err);
  }
});

// ---------- 設定 ----------
const countText = n => `${n.movies} 筆紀錄` + (n.watch ? `、${n.watch} 部待映` : '');
$('exp').addEventListener('click', async () => {
  $('exp').disabled = true;
  $('setmsg').textContent = '正在整理備份（包含海報）…';
  try {
    const n = await exportBackup();
    $('setmsg').textContent = `已匯出 ${countText(n)}。`;
  } catch (err) {
    $('setmsg').textContent = '匯出失敗：' + (err && err.message || err);
  } finally {
    $('exp').disabled = false;
  }
});

$('imp').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  $('setmsg').textContent = '讀取備份中…';
  try {
    const n = await importBackup(file, (i, total) => { $('setmsg').textContent = `匯入中… ${i}/${total}`; });
    await loadAll();
    render();
    $('setmsg').textContent = `已匯入 ${countText(n)}。`;
  } catch (err) {
    $('setmsg').textContent = '匯入失敗：' + (err && err.message || err);
  } finally {
    e.target.value = '';
  }
});

$('reintro').addEventListener('click', () => { resetIntro(); showIntro(); });

// ---------- 啟動 ----------
// 資料庫升級被別的分頁擋住時的提醒；對方關閉後會自動繼續
addEventListener('db-blocked', () => { $('note').textContent = '請先關閉其他開著「散場以後」的分頁，這裡就會繼續載入。'; });
async function start() {
  initAccount({ reload, formDirty }); // 要在讀資料之前：共用裝置重新整理時，要先決定資料放在哪裡
  markTestSite(); // 只有測試站會顯示「測試版」標籤
  initIntro();
  renderYears(); // 資料還沒讀完前先顯示年份
  resetForm();
  const h = location.hash.slice(1);
  if (VIEWS.includes(h)) show(h);
  try {
    await loadAll();
    $('note').textContent = '';
    db.requestPersist();
  } catch (err) {
    $('note').textContent = '無法讀取資料：' + (err && err.message || err) + '（無痕模式可能無法儲存）';
  }
  render();
}
start();
