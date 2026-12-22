// env.js — 判斷現在是正式站還是測試站
//
// 正式站：https://arebo33456.github.io/sanchang/
// 測試站：https://arebo33456.github.io/sanchang/test/
//
// 為什麼要分開資料？瀏覽器用「網域」來區分網站的資料，不看後面的路徑。
// 兩個站的網域相同，如果都用同一個名稱存資料，在測試站刪除或匯入，就會動到正式站真正的紀錄。
// 所以測試站的 IndexedDB 和 localStorage 都改用另一組名稱。
//
// 為什麼用網址判斷，不另外寫一份設定？兩邊用同一份程式，測試通過的檔案就是上線的檔案，
// 不會發生「上線前忘記把設定改回來」的問題。

// 網址路徑裡有 /test/ 這一層就是測試站
export const IS_TEST = /\/test(\/|$)/.test(location.pathname);

// 幫資料名稱分家：正式站維持原名（舊紀錄才讀得到），測試站把開頭換成 sanchang-test
// 例如 'sanchang' → 'sanchang-test'、'sanchang.logStyle' → 'sanchang-test.logStyle'
export const storageName = name => (IS_TEST ? name.replace(/^sanchang/, 'sanchang-test') : name);

// 測試站才執行：左下角固定顯示「測試版」，分頁標題也加上標記。
// 標籤浮在畫面上、不佔版面，所以測試站的排版和正式站完全一樣。
export function markTestSite() {
  if (!IS_TEST) return;
  document.title = '【測試版】' + document.title;
  const appTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appTitle) appTitle.content = '散場測試版'; // iPhone 加入主畫面時預設的名稱
  const badge = document.createElement('div');
  badge.id = 'testbadge';
  badge.textContent = '測試版';
  document.body.append(badge);
}
