# 散場以後 — 專案說明（給 Claude 讀的背景資料）

> 每次發布新版本後，更新這份檔案的「目前版本」「版本歷史」「開發規劃」三處，再重新上傳到 Claude 專案。

## 專案是什麼

個人觀影紀錄網站：把一年看過的電影排成海報牆，記錄觀看日期、評分（0.5–10）、心得，依評分排行、統計題材。
用途：個人使用＋求職作品集（目標職位：AI 應用工程師／AI Agent 工程師）。

- 開發者：Mark（以 AI 協作開發，Python／JS 為基礎程度，需要逐段說明程式在做什麼）
- 目前版本：**v0.3.0**
- 網站：https://arebo33456.github.io/sanchang/
- GitHub：https://github.com/arebo33456/sanchang
- Worker：https://sanchang-tmdb.mark60810.workers.dev

## 架構

```
網站（GitHub Pages，純前端）→ Cloudflare Worker（保管 TMDB Token）→ TMDB API
                ↓
      瀏覽器 IndexedDB（紀錄＋海報圖片，只存在使用者自己的裝置）
```

- 純 HTML／CSS／JavaScript（ES Modules），**沒有建置工具**，檔案直接上傳 GitHub 就能運作
- 繁體中文介面、台灣用語

## 檔案結構

```
index.html              頁面結構（所有分頁、表單、對話框）
css/style.css           全站樣式
js/config.js            VERSION、WORKER_URL
js/app.js               主程式：分頁切換、表單、海報牆、排行與回顧、設定
js/db.js                IndexedDB（movies、posters 兩個 store）
js/backup.js            JSON 備份匯出／匯入（海報轉 data URL 放進 posterData）
js/tmdb.js              透過 Worker 搜尋電影、取得詳細資料
js/intro.js             開場說明＋放映機倒數過場
worker/worker.js        Cloudflare Worker 原始碼（參考用，實際部署在 Cloudflare 後台）
manifest.webmanifest    加入主畫面設定
icons/                  App 圖示（票根）、tmdb-logo.svg
README.md / CHANGELOG.md
```

## 資料格式（movies store 每筆）

```js
{
  id, title, date: 'YYYY-MM-DD', rating: 0.5~10,
  review, releaseYear, director, genres: ['科幻','冒險'],
  tmdbId, posterPath,      // 來自 TMDB；海報網址 = https://image.tmdb.org/t/p/w342 + posterPath
  hasPoster,               // true = 使用者自己上傳的海報（存在 posters store，優先顯示）
  created, updated
}
```

## 設計規範

- 底色全黑 `#000`；重點色橘 `#ff7a1a`（橘色底上的字用白色）；評分與提示用金色 `#f0b84a`
- 字體：標題 Noto Serif TC、內文 Noto Sans TC
- LOGO：橘色電影票根（微傾斜、齒孔虛線、星星）
- 導覽：底部三個分頁「海報牆／排行與回顧／設定」；右下角橘色「＋」展開「瀏覽紀錄／新增心得」
- 頂部不固定，標題放在海報牆內容裡，會跟著捲動
- 年份切換：標題下的「2026 年 ▾」選單（日誌、排行與回顧頁也有，共用同一個選擇）。列出今年和有紀錄的年份，加上「全部」；每次打開預設今年；只有一個年份時顯示純文字、沒有箭頭
- 選「全部」時，回顧標題為「歷年回顧」，每月觀影改為每年觀影（不把不同年的同月份相加）
- 海報欄是選填，名稱用「自訂海報（選填）」，要讓人知道 TMDB 會自動帶入海報
- 開場說明（只在第一次）→ 放映機 3-2-1 倒數過場 → 主畫面

## 已決定的事（不要改回去）

- **TMDB Token 絕不放前端或 GitHub**，只存在 Worker 的 Secret `TMDB_TOKEN`
- Worker 只開放 `/search?query=` 和 `/movie/{id}` 兩個路徑；`ALLOWED_ORIGINS` 為 `https://arebo33456.github.io`、`http://localhost:5173`
- 只在按「搜尋」和選片時呼叫 API；選好的資料存進自己的紀錄，瀏覽時不再呼叫
- 用 IndexedDB 不用 localStorage（要存圖片）
- 必須保留 TMDB 標誌與聲明：「This product uses the TMDB API but is not endorsed or certified by TMDB.」
- 遊戲作品不使用「數碼寶貝」名稱

## 改版流程與慣例

1. 版號：`v主.次.修正`，新功能次版本 +1，只修 bug 修正 +1
2. 每次改版要一起改：`js/config.js` 的 VERSION、所有 `?v=` 版號（index.html 的 css／js 連結、各 js 檔的 import）、設定頁「關於」的版本標籤、CHANGELOG.md、README.md
3. Mark 用 GitHub 網頁「Add file → Upload files」拖曳上傳（不用 git 指令）；資料夾要用拖曳
4. Commit 標題格式：`v0.x.0：做了什麼`
5. 上線後到 GitHub Releases 建立對應 tag
6. 交付方式：給完整專案 zip，並列出這次改了哪些檔案

## 版本歷史

- **v0.1.0**：手動記錄、海報牆、排行、題材與每月統計、備份匯出匯入、開場與過場、加入主畫面
- **v0.2.0**：串接 TMDB 搜尋（自動帶入片名、海報、年份、導演、類型）、Cloudflare Worker 代理、TMDB 聲明與標誌、「在 TMDB 查看」連結
- **v0.3.0**：年份切換（含「全部」）、海報欄改為選填並加上自動帶入的提醒、修正每月觀影長條比例

## 開發規劃

- [ ] v0.4.0：待看片單（用 TMDB 找片加入；海報牆左上切換，「看過｜待看」的名稱待定；入口放「＋」選單；待看的電影可「看完了，寫心得」轉成觀影紀錄；不受年份影響、不計入排行和統計、包含在備份裡）
- [ ] v0.5.0：AI 年度觀影回顧（透過 Worker 呼叫 LLM API；需先比較各家費用與免費額度）
- [ ] 未排版號：Worker 程式碼改由 GitHub 自動部署（CI/CD，`wrangler.jsonc`；原訂 v0.2.1）
- [ ] 之後可考慮：搜尋／篩選紀錄、心得匯出成圖片分享

## 合作方式

- 用繁體中文溝通
- Mark 是轉職中的求職者：每個新功能都說明「為什麼這樣設計」，方便他在面試時講解
- 程式要加中文註解；改動後要實際測試再交付
