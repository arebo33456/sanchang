// backup.js — 匯出、匯入備份檔
// 備份格式：{ app, version, exportedAt, movies: [...], watchlist: [...] }
// 海報會轉成 data URL（一串文字）放進每筆紀錄的 posterData 欄位，
// 所以一個 .json 檔就包含全部資料。
// watchlist（待映片單）是 v0.4.0 加的；舊備份沒有這個欄位，一樣可以匯入。

import { getAllMovies, getPoster, putPoster, moveToSeen, getWatchlist, putWatch } from './db.js?v=0.6.1';
import { IS_TEST } from './env.js?v=0.6.1';

const pad = n => String(n).padStart(2, '0');

const blobToDataURL = blob => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

function dataURLToBlob(dataURL) {
  const [head, b64] = dataURL.split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function exportBackup() {
  const movies = await getAllMovies();
  const out = [];
  for (const m of movies) {
    const copy = { ...m };
    delete copy.hasPoster;
    if (m.hasPoster) {
      const blob = await getPoster(m.id);
      if (blob) copy.posterData = await blobToDataURL(blob);
    }
    out.push(copy);
  }
  const watchlist = await getWatchlist();
  const json = JSON.stringify({ app: '散場以後', version: 2, exportedAt: new Date().toString(), movies: out, watchlist }, null, 1);

  // 產生一個暫時的下載連結並點擊它
  const d = new Date();
  // 測試站的備份檔名加上標記，避免之後誤匯入正式站
  const filename = `散場以後${IS_TEST ? '測試版' : ''}備份_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { movies: out.length, watch: watchlist.length };
}

// 觀影紀錄和待映共用的電影資料；檔案內容不能直接相信，逐欄檢查長度和格式
const cleanInfo = (raw, normalizeGenres) => ({
  id: String(raw.id),
  title: String(raw.title).slice(0, 80),
  releaseYear: String(raw.releaseYear || '').slice(0, 4),
  director: String(raw.director || '').slice(0, 80),
  genres: normalizeGenres(Array.isArray(raw.genres) ? raw.genres.join('、') : raw.genres),
  tmdbId: Number(raw.tmdbId) || null,
  posterPath: typeof raw.posterPath === 'string' && /^\/[\w.-]+$/.test(raw.posterPath) ? raw.posterPath : '',
  created: Number(raw.created) || Date.now(),
});

// 把備份檔內容逐筆檢查、清理後寫回資料庫；onProgress 用來更新畫面上的進度
export async function importBackup(file, normalizeGenres, onProgress) {
  const data = JSON.parse(await file.text());
  const list = Array.isArray(data) ? data : data.movies;
  if (!Array.isArray(list)) throw new Error('檔案格式不對');

  let count = 0;
  for (const raw of list) {
    if (!raw || !raw.id || !raw.title) continue;
    const movie = {
      ...cleanInfo(raw, normalizeGenres),
      date: String(raw.date || '').slice(0, 10),
      rating: Math.min(10, Math.max(0.5, Number(raw.rating) || 5)),
      review: String(raw.review || '').slice(0, 4000),
      hasPoster: false,
      updated: Date.now(),
    };
    const pd = typeof raw.posterData === 'string' && raw.posterData.startsWith('data:image/') ? raw.posterData : '';
    if (pd) {
      await putPoster(movie.id, dataURLToBlob(pd));
      movie.hasPoster = true;
    }
    // 待映轉成紀錄時會沿用同一個 id，所以同 id 的待映代表已經看完，一起移除
    await moveToSeen(movie, movie.id);
    count++;
    onProgress && onProgress(count, list.length);
  }
  return { movies: count, watch: await importWatchlist(data.watchlist, normalizeGenres) };
}

// 匯入待映片單。兩種情況會略過：
//   1. 這部已經看完、寫成紀錄了（id 相同），還原舊備份時不該讓它又跑回待映
//   2. 片單裡已經有同一部電影（TMDB 編號相同），避免重複
async function importWatchlist(list, normalizeGenres) {
  if (!Array.isArray(list)) return 0;
  const seenIds = new Set((await getAllMovies()).map(m => m.id));
  const current = await getWatchlist();
  let count = 0;
  for (const raw of list) {
    if (!raw || !raw.id || !raw.title) continue;
    const item = cleanInfo(raw, normalizeGenres);
    if (seenIds.has(item.id)) continue;
    if (current.some(w => w.id !== item.id && w.tmdbId && w.tmdbId === item.tmdbId)) continue;
    await putWatch(item);
    current.push(item);
    count++;
  }
  return count;
}
