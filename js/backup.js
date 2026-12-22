// backup.js — 匯出、匯入備份檔
// 備份格式：{ app, version, exportedAt, movies: [...] }
// 海報會轉成 data URL（一串文字）放進每筆紀錄的 posterData 欄位，
// 所以一個 .json 檔就包含全部資料。

import { getAllMovies, getPoster, putMovie, putPoster } from './db.js?v=0.3.0';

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
  const json = JSON.stringify({ app: '散場以後', version: 1, exportedAt: new Date().toString(), movies: out }, null, 1);

  // 產生一個暫時的下載連結並點擊它
  const d = new Date();
  const filename = `散場以後備份_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return out.length;
}

// 把備份檔內容逐筆檢查、清理後寫回資料庫；onProgress 用來更新畫面上的進度
export async function importBackup(file, normalizeGenres, onProgress) {
  const data = JSON.parse(await file.text());
  const list = Array.isArray(data) ? data : data.movies;
  if (!Array.isArray(list)) throw new Error('檔案格式不對');

  let count = 0;
  for (const raw of list) {
    if (!raw || !raw.id || !raw.title) continue;
    const movie = {
      id: String(raw.id),
      title: String(raw.title).slice(0, 80),
      date: String(raw.date || '').slice(0, 10),
      rating: Math.min(10, Math.max(0.5, Number(raw.rating) || 5)),
      review: String(raw.review || '').slice(0, 4000),
      releaseYear: String(raw.releaseYear || '').slice(0, 4),
      director: String(raw.director || '').slice(0, 80),
      genres: normalizeGenres(Array.isArray(raw.genres) ? raw.genres.join('、') : raw.genres),
      tmdbId: Number(raw.tmdbId) || null,
      posterPath: typeof raw.posterPath === 'string' && /^\/[\w.-]+$/.test(raw.posterPath) ? raw.posterPath : '',
      hasPoster: false,
      created: Number(raw.created) || Date.now(),
      updated: Date.now(),
    };
    const pd = typeof raw.posterData === 'string' && raw.posterData.startsWith('data:image/') ? raw.posterData : '';
    if (pd) {
      await putPoster(movie.id, dataURLToBlob(pd));
      movie.hasPoster = true;
    }
    await putMovie(movie);
    count++;
    onProgress && onProgress(count, list.length);
  }
  return count;
}
