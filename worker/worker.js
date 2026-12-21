// worker/worker.js — 部署在 Cloudflare Workers 上的 TMDB 代理（這份是參考用的原始碼）
// 部署方式：Cloudflare 後台 → Workers & Pages → sanchang-tmdb → Edit code，貼上這段後 Deploy
// TMDB 的 API Read Access Token 存在 Worker 的 Secret「TMDB_TOKEN」，不在程式碼裡。

// 允許呼叫這個 Worker 的網站（只寫到網域）
const ALLOWED_ORIGINS = [
  "https://arebo33456.github.io",
  "http://localhost:5173",
];

export default {
  async fetch(request, env) {
    // 1. CORS：告訴瀏覽器哪些網站可以讀取回應
    const origin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "GET") return json({ error: "只接受 GET" }, 405, cors);

    // 2. 只開放兩種查詢，其他路徑一律拒絕
    const url = new URL(request.url);
    const params = new URLSearchParams({ language: "zh-TW" });
    let tmdbPath;

    if (url.pathname === "/search") {
      const q = (url.searchParams.get("query") || "").trim();
      if (!q) return json({ error: "缺少片名 query" }, 400, cors);
      params.set("query", q.slice(0, 100));
      tmdbPath = "/3/search/movie";
    } else if (/^\/movie\/\d+$/.test(url.pathname)) {
      params.set("append_to_response", "credits");
      tmdbPath = "/3" + url.pathname;
    } else {
      return json({ error: "找不到這個路徑" }, 404, cors);
    }

    // 3. 由 Worker 帶著秘密 Token 去問 TMDB
    const res = await fetch(`https://api.themoviedb.org${tmdbPath}?${params}`, {
      headers: {
        Authorization: `Bearer ${env.TMDB_TOKEN}`,
        accept: "application/json",
      },
    });

    // 4. 把 TMDB 的回應轉回給前端
    return new Response(await res.text(), {
      status: res.status,
      headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
    });
  },
};

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
  });
}
