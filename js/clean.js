// clean.js — 檢查並整理「從外面來的」電影資料
//
// 備份檔和雲端的內容都可能被改過或格式不對，不能直接相信。
// 兩邊共用同一套檢查：只留下認得的欄位、限制長度、確認格式，之後才放進資料庫。

import { cleanGenres } from './genres.js?v=0.7.0';

// 把「科幻、冒險」或陣列整理成最多 6 個類型
export const splitGenres = s =>
  cleanGenres(String(Array.isArray(s) ? s.join('、') : s || '').split(/[、,，/／\s]+/).map(x => x.trim()).filter(Boolean)).slice(0, 6);

// 觀影紀錄和待映共用的欄位
const cleanInfo = raw => ({
  id: String(raw.id),
  title: String(raw.title || '').slice(0, 80),
  releaseYear: String(raw.releaseYear || '').slice(0, 4),
  director: String(raw.director || '').slice(0, 80),
  genres: splitGenres(raw.genres).map(g => g.slice(0, 80)),
  tmdbId: Number(raw.tmdbId) || null,
  // 只接受 TMDB 的海報路徑格式，避免被塞進別的網址
  posterPath: typeof raw.posterPath === 'string' && /^\/[\w.-]{1,120}$/.test(raw.posterPath) ? raw.posterPath : '',
  created: Number(raw.created) || Date.now(),
  updated: Number(raw.updated) || Number(raw.created) || 1,
});

// 已映：多了日期、評分和心得
export const cleanMovie = raw => ({
  ...cleanInfo(raw),
  date: String(raw.date || '').slice(0, 10),
  rating: Math.min(10, Math.max(0.5, Number(raw.rating) || 5)),
  review: String(raw.review || '').slice(0, 4000),
});

export const cleanWant = cleanInfo;
