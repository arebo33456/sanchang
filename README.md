# 散場以後 🎟️

目前版本：**v0.7.0**（版本紀錄見 [CHANGELOG.md](CHANGELOG.md)）

個人觀影紀錄網站：把一整年看過的電影排成一面海報牆，記錄觀看日期、評分和心得，並依評分排行、統計最常看的題材。

全黑底、橘色重點色的電影院風格，開場有放映機倒數過場。可以在手機上「加入主畫面」，像 App 一樣使用。

## 功能

- **海報牆**：看過的電影以高低錯落的海報呈現，依觀看日期由新到舊，角落顯示評分
- **解鎖高分放大**：累積滿 12 部電影後解鎖，分數最高的 3 部會放大，並以不對稱的方式錯落排列（手機改用金邊標示）
- **待映片單**：海報牆左上切換「已映｜待映」；用 TMDB 搜尋後點一下加入，看完再轉成觀影紀錄
- **觀影日誌**：以日期和心得為主的日記風，可以切換成保留海報的票根風
- **年份切換**：預設顯示「全部」；海報牆、日誌、排行與回顧一起切換
- **新增心得**：右下角「＋」按鈕；輸入片名搜尋 TMDB，自動帶入海報、上映年份、導演與類型，再寫下評分（0.5–10）與心得
- **排行與回顧**：從海報牆右上角的「排行回顧」進入；依評分排名；題材分布、每月（選「全部」時為每年）觀影數量
- **設定**：匯出／匯入 JSON 備份檔（含海報和待映片單）
- **離線可用的資料儲存**：資料存在瀏覽器的 IndexedDB，沒有網路也能記錄
- **雲端同步（選用）**：用 Google 登入後，手機和電腦即時同步；提供共用裝置模式和刪除雲端資料

## 技術

- 純 HTML、CSS、JavaScript（ES Modules），不需要建置工具
- IndexedDB 儲存紀錄與海報圖片（Blob）
- 上傳的海報會先用 Canvas 縮小到寬 600px 再存，節省空間
- Web App Manifest：支援「加入主畫面」
- Firebase Authentication＋Cloud Firestore：選用的登入與同步，用安全規則限制每個人只能讀寫自己的資料
- TMDB API，透過 Cloudflare Worker 代理：前端只呼叫自己的 Worker，Token 存在 Worker 的 Secret，不會出現在瀏覽器或 GitHub

## 專案結構

```
index.html              頁面結構
css/style.css           全站樣式
js/app.js               主程式：分頁、表單、海報牆、日誌、排行與回顧、設定
js/layout.js            計算「高分放大」的大海報位置
js/db.js                IndexedDB 讀寫
js/env.js               判斷正式站或測試站，讓兩邊的資料分開
js/cloud.js             雲端同步：Google 登入、上傳下載、衝突處理
js/account.js           雲端同步的畫面：登入、登出、共用裝置閒置登出
js/clean.js             檢查備份檔和雲端來的資料
js/backup.js            備份匯出與匯入
js/intro.js             開場說明與放映機過場
js/tmdb.js              透過 Worker 查詢 TMDB
js/genres.js            電影類型統一成繁體
js/config.js            版本號、Worker 網址、Firebase 設定
worker/worker.js        Cloudflare Worker 原始碼（參考用）
firebase/firestore.rules  Firestore 安全規則（要貼到 Firebase 後台才會生效）
manifest.webmanifest    加入主畫面用的設定
icons/                  App 圖示
```

## 測試站與自動部署

| 分支 | 網站 | 用途 |
| --- | --- | --- |
| `test` | https://arebo33456.github.io/sanchang/test/ | 新版本先在這裡試用，畫面左下角有「測試版」標籤 |
| `main` | https://arebo33456.github.io/sanchang/ | 正式站 |

新版本先上傳到 `test`，試用沒問題再用 Pull Request 合併到 `main`。兩個分支有更新時，GitHub Actions（`.github/workflows/deploy.yml`）會自動部署。

- **兩邊用同一份程式**：程式依網址判斷環境，測試站使用另一組 IndexedDB 和 localStorage 名稱，不會動到正式站的紀錄
- **每次部署都重新組合兩個站**：GitHub Pages 每次部署都會取代整個網站，所以流程會同時取出兩個分支，再一起發布

## 雲端同步怎麼設計

- **本機優先**：畫面永遠讀寫 IndexedDB，同步在背景進行，所以離線或雲端故障時照常能用
- **只傳有改的**：本機用 `pending` 記下改過的紀錄；雲端依 `syncedAt` 只讀上次之後的變動，節省免費額度
- **衝突處理**：在 Firestore 交易裡比較 `updated`，最後修改的為準；刪除會留下不含內容的標記，其他裝置才知道要跟著刪
- **共用裝置**：從頭到尾只放在記憶體，不寫入硬碟，不依賴「關閉時再刪除」
- **權限**：由伺服器端的安全規則把關，前端的 `apiKey` 只是專案代號，不是密碼
- 測試站和正式站各用一個 Firebase 專案

## 在自己電腦上執行

ES Modules 不能直接用雙擊開啟 `index.html`，要透過本機伺服器：

```bash
# 在專案資料夾裡
python -m http.server 5173
```

然後打開 http://localhost:5173

## 開發規劃

- [x] 手動記錄、海報牆、排行、題材統計、備份
- [x] 串接 TMDB API：輸入片名自動帶入海報、年份、導演、類型（透過 Cloudflare Worker 代理，金鑰不放在前端）
- [x] 年份切換（含「全部」）
- [x] 待看片單：用 TMDB 找片加入，看完後轉成觀影紀錄
- [x] 海報牆高低錯落排列，滿 12 部解鎖高分放大
- [x] 觀影日誌改版（日記風、票根風）與導覽調整
- [x] 雲端同步（Google 登入，選用）
- [ ] Worker 程式碼改由 GitHub 自動部署
- [ ] AI 年度觀影回顧：根據一年的評分與心得產生回顧文章

## 聲明

本網站為個人非商業作品。This product uses the TMDB API but is not endorsed or certified by TMDB.

電影名稱、海報與相關圖像的著作權屬於各電影公司及權利人所有。
