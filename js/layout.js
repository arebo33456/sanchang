// layout.js — 決定「高分放大」的大海報要放在哪幾格
//
// 為什麼不用真正的亂數？亂數每次打開都會換位置，會很難找片。
// 這裡先列出所有可行的擺法，替每一種打分數（越不整齊、越錯落越好），
// 再用電影 id 算出的固定數字從最好的幾種裡挑一個。
// 所以看起來隨興，但同一批電影每次算出來的位置都一樣。
//
// 這個檔案只做計算，不碰畫面，可以單獨測試。

// 大海報最晚從第幾排開始（從 0 算）。電影很多時，主打片才不會被排到最下面
const LAST_START_ROW = 4;

// 把文字變成固定的數字：同樣的文字永遠得到同樣的結果
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// 一張大海報可以放的所有位置。大海報佔 2×2 格，小海報由左到右、由上到下補滿其他格子，
// 所以空格只會出現在最後一排的右邊；大海報碰到最後一排時不能壓到那些空格，否則中間會破洞
function spots(count, bigs, cols) {
  const cells = count + bigs * 3;                   // 每張大海報比小海報多佔 3 格
  const rows = Math.max(2, Math.ceil(cells / cols));
  const filled = cols - (rows * cols - cells);      // 最後一排有幾格會放東西
  const out = [];
  for (let row = 0; row <= Math.min(rows - 2, LAST_START_ROW); row++) {
    for (let col = 0; col <= cols - 2; col++) {
      if (row === rows - 2 && col + 2 > filled) continue;
      out.push({ row, col });
    }
  }
  return out;
}

const overlaps = (a, b) => Math.abs(a.row - b.row) < 2 && Math.abs(a.col - b.col) < 2;

// 扣分越少代表越錯落
function penalty(set, cols) {
  let p = 0;
  for (let i = 0; i < set.length; i++) {
    for (let j = i + 1; j < set.length; j++) {
      const a = set[i], b = set[j], dr = Math.abs(a.row - b.row), dc = Math.abs(a.col - b.col);
      if (dr === 0) p += dc < 4 ? 12 : 6;           // 從同一排開始，靠得近時更明顯
      if (a.col + b.col + 2 === cols) p += 4;       // 左右對稱
      if (dc === 0) p += 5;                         // 上下對齊成一直線
      if ((dc === 2 && dr < 2) || (dr === 2 && dc < 2)) p += 3; // 兩張大海報貼在一起
      if (dr === 2 && dc === 2) p += 2;             // 角碰角，連起來會像樓梯
    }
  }
  const rs = set.map(s => s.row), cs = set.map(s => s.col);
  // 三張間隔相等，會排成一條整齊的斜線
  if (set.length === 3 && rs[1] - rs[0] === rs[2] - rs[1] && cs[1] - cs[0] === cs[2] - cs[1]) p += 4;
  const spread = Math.max(...rs) - Math.min(...rs);
  p += Math.max(0, spread - (2 * set.length - 2)) * 1.5;        // 彼此離太遠，畫面會散掉
  if (Math.min(...rs) > 1) p += 3;                              // 一打開就要看得到主打片
  if (set.length > 1 && Math.max(...cs) - Math.min(...cs) < (cols - 2) / 2) p += 3; // 全擠在同一邊
  if (set.length === 1 && set[0].col * 2 + 2 === cols) p += 4;  // 只有一張時不要放正中間
  return p;
}

// 從 list 挑出 k 個不重疊的位置的所有組合
function combos(list, k, start = 0, chosen = [], out = []) {
  if (chosen.length === k) { out.push(chosen); return out; }
  for (let i = start; i < list.length; i++) {
    if (chosen.some(s => overlaps(s, list[i]))) continue;
    combos(list, k, i + 1, [...chosen, list[i]], out);
  }
  return out;
}

// count：牆上共幾部；want：最多放大幾部；cols：目前幾欄；seed：決定挑哪一種擺法的文字
// 回傳大海報的位置（由上到下），數量可能比 want 少：片子太少、錯不開時，寧可少放大一部
export function planBig(count, want, cols, seed) {
  for (let k = want; k > 0; k--) {
    const scored = combos(spots(count, k, cols), k)
      .filter(set => k === 1 || new Set(set.map(s => s.row)).size > 1) // 不能全部從同一排開始
      .map(set => ({ set, p: penalty(set, cols) }));
    if (!scored.length) continue;
    let best = Infinity;
    for (const s of scored) best = Math.min(best, s.p);
    const good = scored.filter(s => s.p <= best + 1);
    return good[hash(seed) % good.length].set;
  }
  return [{ row: 0, col: 0 }]; // 只有一兩部電影，放左上角就好
}
