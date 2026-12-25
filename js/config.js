// config.js — 網站設定
// Worker 網址可以公開，TMDB 的 Token 存在 Cloudflare 的 Secret 裡，不在這裡。

import { IS_TEST } from './env.js?v=0.7.0';

export const VERSION = '0.7.0';
export const WORKER_URL = 'https://sanchang-tmdb.mark60810.workers.dev';

// Firebase 設定（雲端同步用）。正式站和測試站各用一個專案，雲端資料完全分開。
//
// 為什麼 apiKey 可以公開？它只是用來辨認「這是哪一個 Firebase 專案」，不是密碼。
// 誰能讀寫資料，由 Firebase 上的安全規則決定（見 firebase/firestore.rules）。
//
// 還沒填（null）時，設定頁不會出現「雲端同步」，其他功能照常使用。
const FIREBASE_PROD = {
  apiKey: 'AIzaSyDmhQWKKc8qmYS3WnUemjrKO4N6scogH_A',
  authDomain: 'sanchang-prod.firebaseapp.com',
  projectId: 'sanchang-prod',
  storageBucket: 'sanchang-prod.firebasestorage.app',
  messagingSenderId: '518167358695',
  appId: '1:518167358695:web:d6074b2b64062750978642',
};
const FIREBASE_TEST = {
  apiKey: 'AIzaSyA6Lq9AkkdGz6FwPn_Ub7nq-JqBYW5rA5E',
  authDomain: 'sanchang-test.firebaseapp.com',
  projectId: 'sanchang-test',
  storageBucket: 'sanchang-test.firebasestorage.app',
  messagingSenderId: '714013762729',
  appId: '1:714013762729:web:67da3e87bee5e4360735b8',
}; // measurementId 是 Google Analytics 用的，網站沒有使用，所以不放

// 在自己電腦上開發（localhost）時也用測試專案，避免動到正式資料
export const FIREBASE_CONFIG = IS_TEST || location.hostname === 'localhost' ? FIREBASE_TEST : FIREBASE_PROD;
