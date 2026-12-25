// tmdb.js — 透過自己的 Cloudflare Worker 查詢 TMDB
// 前端只呼叫 Worker，Worker 再帶著 Token 去問 TMDB，所以 Token 不會出現在瀏覽器裡。
//
// 什麼時候會發出請求？
//   1. 使用者按「搜尋」或在片名欄按 Enter → 呼叫一次 /search
//   2. 使用者從結果中選一部電影（寫心得或加入待看）→ 呼叫一次 /movie/{id}
// 選好之後資料就存進自己的紀錄，之後看海報牆不會再呼叫 API。

import { WORKER_URL } from './config.js?v=0.7.0';
import { cleanGenres } from './genres.js?v=0.7.0';

const IMAGE_BASE = 'https://image.tmdb.org/t/p/';

// TMDB 只回傳海報的路徑（例如 /abc.jpg），要自己組成完整網址；size 決定圖片大小
export const posterSrc = (path, size = 'w342') => (path ? IMAGE_BASE + size + path : '');

async function call(path) {
  let res;
  try {
    res = await fetch(WORKER_URL + path);
  } catch {
    throw new Error('無法連線到搜尋服務，請檢查網路');
  }
  if (res.status === 429) throw new Error('查詢太頻繁，請稍等幾秒再試');
  if (!res.ok) throw new Error(`搜尋服務回傳錯誤（${res.status}）`);
  return res.json();
}

// 用片名搜尋，回傳前 8 筆結果
export async function searchMovies(query) {
  const data = await call('/search?query=' + encodeURIComponent(query));
  return (data.results || []).slice(0, 8).map(r => ({
    id: r.id,
    title: r.title || r.original_title || '',
    originalTitle: r.original_title || '',
    year: (r.release_date || '').slice(0, 4),
    posterPath: r.poster_path || '',
  }));
}

// 取得單部電影的詳細資料：類型與導演
export async function getMovieDetails(id) {
  const d = await call('/movie/' + Number(id));
  const directors = ((d.credits && d.credits.crew) || [])
    .filter(c => c.job === 'Director')
    .map(c => c.name);
  return {
    id: d.id,
    title: d.title || d.original_title || '',
    year: (d.release_date || '').slice(0, 4),
    posterPath: d.poster_path || '',
    genres: cleanGenres((d.genres || []).map(g => g.name).filter(Boolean)), // TMDB 有些類型是簡體，先轉成繁體
    director: directors.join('、'),
  };
}
