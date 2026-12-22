// app.js — 主程式：畫面切換、表單、海報牆、排行與回顧、設定

import * as db from './db.js?v=0.3.0';
import { initIntro, showIntro, resetIntro } from './intro.js?v=0.3.0';
import { exportBackup, importBackup } from './backup.js?v=0.3.0';
import { searchMovies, getMovieDetails, posterSrc } from './tmdb.js?v=0.3.0';

// ---------- 小工具 ----------
const $ = id => document.getElementById(id);
// 使用者輸入的文字一律先跳脫，避免被當成 HTML 執行（防 XSS）
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmt = n => Number(n || 0).toFixed(1);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
const splitGenres = s => [...new Set(String(s || '').split(/[、,，/／\s]+/).map(x => x.trim()).filter(Boolean))].slice(0, 6);
const genresOf = m => (Array.isArray(m.genres) ? m.genres : []);

// ---------- 狀態 ----------
const ALL = 'all';                       // 年份選單「全部」的值
let year = String(new Date().getFullYear()); // 目前選的年份（文字 '2026'，或 ALL）；每次打開預設今年
let movies = [];                         // 所有電影紀錄
const posterURLs = new Map();            // 電影 id → 海報的暫時網址（object URL）
let editId = null;                       // 正在編輯哪一筆；null 代表新增
let openId = null;                       // 詳細資料視窗開著的是哪一筆
let pendingFile = null;                  // 使用者剛選、還沒存的海報檔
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
async function loadAll() {
  movies = await db.getAllMovies();
  for (const url of posterURLs.values()) URL.revokeObjectURL(url);
  posterURLs.clear();
  for (const m of movies) {
    if (!m.hasPoster) continue;
    const blob = await db.getPoster(m.id);
    if (blob) posterURLs.set(m.id, URL.createObjectURL(blob));
  }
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
  // 選到的年份已經沒有紀錄（例如刪掉最後一筆）就回到今年
  if (!options.includes(year)) year = now;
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
document.querySelectorAll('.yr select').forEach(s => s.addEventListener('change', () => { year = s.value; render(); }));

// ---------- 畫面 ----------
function render() {
  renderYears();
  // 沒有紀錄時的文字；別的年份有紀錄，就提醒可以切換（跨年後第一次打開會看到）
  const emptyText = year === ALL ? '還沒有紀錄。' : `${year} 年還沒有紀錄。`;
  const switchTip = movies.length ? '之前的紀錄都還在，可以從上方切換年份。<br>' : '';
  const list = movies.filter(inYear)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const avg = list.length ? list.reduce((s, m) => s + (+m.rating || 0), 0) / list.length : 0;
  const best = [...list].sort((a, b) => b.rating - a.rating)[0];

  // 海報牆
  $('stats').innerHTML = list.length
    ? `<div><b>${list.length}</b>部電影</div><div><b>${fmt(avg)}</b>平均評分</div><div><b>${esc(best.title)}</b>最高分</div>` : '';
  $('wall').innerHTML = list.length ? list.map(m => {
    const u = posterURL(m);
    return `<button class="post" data-id="${esc(m.id)}" aria-label="${esc(m.title)}">
      ${u ? `<img src="${u}" alt="" loading="lazy">` : `<span class="ph" style="${placeholderStyle(m)}">${esc(m.title)}</span>`}
      <span class="badge">${fmt(m.rating)}</span><span class="cap">${esc(m.title)}</span></button>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">${emptyText}<br>${switchTip}寫下第一部電影，海報就會出現在這裡。<br><button class="btn" data-go="add">新增心得</button></div>`;

  // 觀影日誌
  $('log').innerHTML = list.length ? list.map(m => `<div class="item">${thumb(m)}<div class="tx">
      <div class="t">${esc(m.title)}</div>
      <div class="m">${esc(m.date)} · ${fmt(m.rating)} 分${m.director ? ' · ' + esc(m.director) : ''}</div>
      ${genresOf(m).length ? `<div class="chips">${genresOf(m).map(g => `<span>${esc(g)}</span>`).join('')}</div>` : ''}
      ${m.review ? `<div class="r">${esc(m.review)}</div>` : ''}
    </div><button data-edit="${esc(m.id)}">編輯</button></div>`).join('') : `<p style="color:var(--dim)">${emptyText}</p>`;

  // 排名
  const ranked = [...list].sort((a, b) => b.rating - a.rating || (b.date || '').localeCompare(a.date || ''));
  $('rank').innerHTML = ranked.length ? ranked.map((m, i) => `<button class="rr" data-id="${esc(m.id)}">
      <span class="n">${i + 1}</span>${thumb(m)}
      <span><span style="font-weight:700">${esc(m.title)}</span><span class="d"> · ${esc(m.date)}</span>
      <span class="bar"><i style="width:${(m.rating / 10 * 100).toFixed(0)}%"></i></span></span>
      <span class="sc">${fmt(m.rating)}</span></button>`).join('') : `<div class="empty">${year === ALL ? '' : year + ' 年'}還沒有可以排名的電影。</div>`;

  renderRecap(list, avg);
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
      + (untagged ? `<p class="hint" style="margin-top:10px">還有 ${untagged} 部沒有填類型，可以到「瀏覽紀錄」編輯補上。</p>` : '')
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
const VIEWS = ['wall', 'stats', 'set', 'add', 'log'];
function show(v) {
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  document.querySelectorAll('nav.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  setFabMenu(false);
  $('fab').hidden = v === 'add'; // 填表時隱藏「＋」，避免蓋住表單
  if (v === 'set') $('setmsg').textContent = '';
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  window.scrollTo(0, 0);
}
function setFabMenu(open) {
  $('fabmenu').hidden = !open;
  $('fab').setAttribute('aria-expanded', open);
}

document.querySelectorAll('nav.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.v)));
$('fab').addEventListener('click', e => { e.stopPropagation(); setFabMenu($('fabmenu').hidden); });
document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-selected', x === b));
  $('p-rank').hidden = b.dataset.p !== 'rank';
  $('p-recap').hidden = b.dataset.p !== 'recap';
}));
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (VIEWS.includes(h)) show(h); });

// 用一個監聽器處理整頁的點擊（事件委派）
document.addEventListener('click', e => {
  if (!e.target.closest('#fabmenu,#fab')) setFabMenu(false);
  const go = e.target.closest('[data-go]');
  if (go) { if (go.dataset.go === 'add' && go.closest('#fabmenu')) resetForm(); show(go.dataset.go); return; }
  const ed = e.target.closest('[data-edit]');
  if (ed) { startEdit(ed.dataset.edit); return; }
  const card = e.target.closest('.post,.rr');
  if (card) openDetail(card.dataset.id);
});

// ---------- 表單：新增與編輯 ----------
$('frate').addEventListener('input', e => { $('rout').textContent = fmt(e.target.value); });
$('ffile').addEventListener('change', e => {
  const f = e.target.files[0];
  pendingFile = f || null;
  $('prev').style.backgroundImage = f ? `url('${URL.createObjectURL(f)}')` : '';
});

function resetForm() {
  editId = null; pendingFile = null; picked = null;
  $('form').reset();
  $('tres').innerHTML = ''; $('tmsg').textContent = '';
  $('fdate').value = today();
  $('rout').textContent = '7.0';
  $('prev').style.backgroundImage = '';
  $('ftitle').textContent = '寫一筆觀影紀錄';
  $('save').textContent = '儲存紀錄';
  $('cancel').hidden = true;
  $('msg').textContent = '';
}
$('cancel').addEventListener('click', () => { resetForm(); show('log'); });

function startEdit(id) {
  const m = movies.find(x => x.id === id);
  if (!m) return;
  editId = id; pendingFile = null; picked = null; $('ffile').value = '';
  $('tres').innerHTML = ''; $('tmsg').textContent = '';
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
  $('msg').textContent = '';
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
  const old = editId ? movies.find(x => x.id === editId) : null;
  const movie = {
    id: editId || newId(),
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
    updated: Date.now(),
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
    await db.putMovie(movie);
    const wasEdit = !!editId;
    await loadAll();
    // 存的是別的年份時，跟著切過去，才看得到剛存的那部
    if (!inYear(movie)) year = yearOf(movie);
    render();
    resetForm();
    $('msg').textContent = wasEdit ? '已更新' : '已儲存，海報已放上牆';
    setTimeout(() => { $('msg').textContent = ''; show('wall'); }, 900);
  } catch (err) {
    $('msg').textContent = '儲存失敗：' + (err && err.message || err);
  } finally {
    $('save').disabled = false;
  }
});

// ---------- TMDB 搜尋 ----------
async function runSearch() {
  const q = $('fname').value.trim();
  if (!q) { $('tmsg').textContent = '先輸入片名'; return; }
  $('tsearch').disabled = true;
  $('tmsg').textContent = '搜尋中…';
  $('tres').innerHTML = '';
  try {
    const results = await searchMovies(q);
    if (!results.length) { $('tmsg').textContent = '找不到符合的電影，可以換個片名，或直接手動填寫。'; return; }
    $('tmsg').textContent = '選一部正確的電影：';
    $('tres').innerHTML = results.map(r => `<button type="button" data-tmdb="${r.id}">
        ${r.posterPath ? `<img src="${posterSrc(r.posterPath, 'w92')}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
        <span><b>${esc(r.title)}</b><small>${esc(r.year || '年份不明')}${r.originalTitle && r.originalTitle !== r.title ? ' · ' + esc(r.originalTitle) : ''}</small></span>
      </button>`).join('');
  } catch (err) {
    $('tmsg').textContent = err.message;
  } finally {
    $('tsearch').disabled = false;
  }
}

async function pickMovie(id) {
  $('tmsg').textContent = '讀取電影資料中…';
  try {
    const d = await getMovieDetails(id);
    picked = { id: d.id, posterPath: d.posterPath };
    $('fname').value = d.title;
    $('fyear').value = d.year;
    $('fdir').value = d.director;
    $('fgen').value = d.genres.join('、');
    pendingFile = null; $('ffile').value = '';
    $('prev').style.backgroundImage = d.posterPath ? `url('${posterSrc(d.posterPath)}')` : '';
    $('tres').innerHTML = '';
    $('tmsg').textContent = `已帶入《${d.title}》的資料，確認後填上評分和心得。`;
  } catch (err) {
    $('tmsg').textContent = err.message;
  }
}

$('tsearch').addEventListener('click', runSearch);
// 在片名欄按 Enter 是搜尋，不是送出表單
$('fname').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
$('tres').addEventListener('click', e => { const b = e.target.closest('[data-tmdb]'); if (b) pickMovie(b.dataset.tmdb); });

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
    await db.deletePoster(openId);
    await loadAll();
    dlg.close();
    render();
  } catch (err) {
    $('confirm').textContent = '刪除失敗：' + (err && err.message || err);
  }
});

// ---------- 設定 ----------
$('exp').addEventListener('click', async () => {
  $('exp').disabled = true;
  $('setmsg').textContent = '正在整理備份（包含海報）…';
  try {
    const n = await exportBackup();
    $('setmsg').textContent = `已匯出 ${n} 筆紀錄。`;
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
    const n = await importBackup(file, splitGenres, (i, total) => { $('setmsg').textContent = `匯入中… ${i}/${total}`; });
    await loadAll();
    render();
    $('setmsg').textContent = `已匯入 ${n} 筆紀錄。`;
  } catch (err) {
    $('setmsg').textContent = '匯入失敗：' + (err && err.message || err);
  } finally {
    e.target.value = '';
  }
});

$('reintro').addEventListener('click', () => { resetIntro(); showIntro(); });

// ---------- 啟動 ----------
async function start() {
  initIntro();
  renderYears(); // 資料還沒讀完前先顯示今年
  resetForm();
  const h = location.hash.slice(1);
  if (VIEWS.includes(h)) show(h);
  try {
    await loadAll();
    db.requestPersist();
  } catch (err) {
    $('note').textContent = '無法讀取資料：' + (err && err.message || err) + '（無痕模式可能無法儲存）';
  }
  render();
}
start();
