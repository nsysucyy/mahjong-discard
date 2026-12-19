// 台灣麻將（16 張）何切引擎
// 牌編號 0–33：0–8 萬、9–17 筒、18–26 條、27–33 東南西北中發白
// 胡牌型：5 面子 + 1 雀頭（17 張）；每有 1 組副露，需要的面子數就少 1。
//
// 向聽數：每個花色獨立拆解，結果以 base-5 整數為 key 做記憶化查表，
// 再把四個花色的 (面子, 搭子, 雀頭) 組合做 DP 合併。
//   shanten = 2·(M − m) − min(t, M − m) − p      （−1 表示已胡）

export const SUITS = ['m', 'p', 's', 'z'];
export const HONOR_NAMES = ['東', '南', '西', '北', '中', '發', '白'];
export const NUM_NAMES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
export const SUIT_NAMES = { m: '萬', p: '筒', s: '條' };

export const FLOWER_NAMES = ['春', '夏', '秋', '冬', '梅', '蘭', '竹', '菊'];

export function tileName(id) {
  if (id < 0) return '牌背';
  if (id >= 34) return FLOWER_NAMES[id - 34];
  if (id >= 27) return HONOR_NAMES[id - 27];
  const suit = SUITS[Math.floor(id / 9)];
  return NUM_NAMES[id % 9] + SUIT_NAMES[suit];
}

export function tileCode(id) {
  return id >= 27 ? `${id - 26}z` : `${(id % 9) + 1}${SUITS[Math.floor(id / 9)]}`;
}

// ------------------------------------------------------------------ 解析與格式化

/** 解析 "123m456p789s1122z" → 牌 id 陣列（保留順序）。0 視為 5（赤五寫法相容）。 */
export function parseTiles(str) {
  const out = [];
  let digits = [];
  for (const ch of String(str).toLowerCase().replace(/\s+/g, '')) {
    if (/[0-9]/.test(ch)) { digits.push(ch === '0' ? 5 : Number(ch)); continue; }
    const si = SUITS.indexOf(ch);
    if (si < 0) throw new Error(`無法辨識的字元「${ch}」`);
    if (!digits.length) throw new Error(`「${ch}」前面沒有數字`);
    for (const d of digits) {
      if (si === 3 && (d < 1 || d > 7)) throw new Error(`字牌只有 1z–7z（東南西北中發白），收到 ${d}z`);
      out.push(si * 9 + d - 1);
    }
    digits = [];
  }
  if (digits.length) throw new Error('最後的數字缺少花色（m/p/s/z）');
  return out;
}

/** 牌 id 陣列 → 精簡代碼（排序後） */
export function formatTiles(ids) {
  const sorted = [...ids].sort((a, b) => a - b);
  let s = '';
  for (let si = 0; si < 4; si++) {
    const ds = sorted.filter(id => Math.floor(id / 9) === si).map(id => (id % 9) + 1);
    if (ds.length) s += ds.join('') + SUITS[si];
  }
  return s;
}

export function toCounts(ids) {
  const c = new Array(34).fill(0);
  for (const id of ids) c[id]++;
  return c;
}

export function countsToIds(c) {
  const out = [];
  for (let i = 0; i < 34; i++) for (let k = 0; k < c[i]; k++) out.push(i);
  return out;
}

// ------------------------------------------------------------------ 單一花色拆解

const suitCache = new Map();   // key(base-5) → { opts: [[m,t,p], ...] }
const honorCache = new Map();

function addOption(list, m, t, p) {
  // 保留不被支配的 (m, t)；p 不同視為不同類別
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o[2] !== p) continue;
    if (o[0] >= m && o[1] >= t) return;          // 已有更好的
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const o = list[i];
    if (o[2] === p && m >= o[0] && t >= o[1]) list.splice(i, 1);
  }
  list.push([m, t, p]);
}

function decomposeSuit(c, isHonor) {
  const list = [];
  const n = c.length;
  (function dfs(i, m, t, p) {
    while (i < n && c[i] === 0) i++;
    if (i === n) { addOption(list, m, t, p); return; }
    // 刻子
    if (c[i] >= 3) { c[i] -= 3; dfs(i, m + 1, t, p); c[i] += 3; }
    // 順子
    if (!isHonor && i + 2 < n && c[i + 1] && c[i + 2]) {
      c[i]--; c[i + 1]--; c[i + 2]--; dfs(i, m + 1, t, p); c[i]++; c[i + 1]++; c[i + 2]++;
    }
    if (c[i] >= 2) {
      // 對子當雀頭
      if (!p) { c[i] -= 2; dfs(i, m, t, 1); c[i] += 2; }
      // 對子當搭子
      c[i] -= 2; dfs(i, m, t + 1, p); c[i] += 2;
    }
    if (!isHonor) {
      // 兩面／邊張
      if (i + 1 < n && c[i + 1]) { c[i]--; c[i + 1]--; dfs(i, m, t + 1, p); c[i]++; c[i + 1]++; }
      // 嵌張
      if (i + 2 < n && c[i + 2]) { c[i]--; c[i + 2]--; dfs(i, m, t + 1, p); c[i]++; c[i + 2]++; }
    }
    // 孤張
    c[i]--; dfs(i, m, t, p); c[i]++;
  })(0, 0, 0, 0);
  return list;
}

function suitOptions(counts, start) {
  let key = 0;
  for (let i = 8; i >= 0; i--) key = key * 5 + counts[start + i];
  let v = suitCache.get(key);
  if (!v) { v = decomposeSuit(counts.slice(start, start + 9), false); suitCache.set(key, v); }
  return v;
}

function honorOptions(counts) {
  let key = 0;
  for (let i = 6; i >= 0; i--) key = key * 5 + counts[27 + i];
  let v = honorCache.get(key);
  if (!v) { v = decomposeSuit(counts.slice(27, 34), true); honorCache.set(key, v); }
  return v;
}

// ------------------------------------------------------------------ 向聽數

/**
 * @param {number[]} counts 長度 34 的張數陣列（手牌，不含副露）
 * @param {number} melds 已副露組數（0–5）
 * @returns {number} 向聽數；-1 = 胡牌，0 = 聽牌
 */
export function shanten(counts, melds = 0) {
  const M = 5 - melds;
  const groups = [suitOptions(counts, 0), suitOptions(counts, 9), suitOptions(counts, 18), honorOptions(counts)];
  // DP：逐花色合併，狀態 (m, t, p)
  let states = [[0, 0, 0]];
  for (const g of groups) {
    const next = [];
    for (const [m1, t1, p1] of states) {
      for (const [m2, t2, p2] of g) {
        if (p1 && p2) continue;
        addOption(next, Math.min(m1 + m2, M), t1 + t2, p1 | p2);
      }
    }
    states = next;
  }
  let best = 99;
  for (const [m, t, p] of states) {
    const s = 2 * (M - m) - Math.min(t, M - m) - p;
    if (s < best) best = s;
  }
  return best;
}

// ------------------------------------------------------------------ 進張

/** 剩餘張數 = 4 − 手牌 − 副露 − 已見牌 */
export function remainingOf(id, counts, seen) {
  return Math.max(0, 4 - counts[id] - (seen ? seen[id] : 0));
}

/**
 * 3n+1 張（摸牌前）的有效進張
 * @returns {{shanten:number, tiles:{id:number,left:number}[], total:number}}
 */
export function ukeire(counts, melds, seen, cur) {
  const s0 = cur ?? shanten(counts, melds);
  const tiles = [];
  let total = 0;
  for (let id = 0; id < 34; id++) {
    const left = remainingOf(id, counts, seen);
    if (!left || counts[id] >= 4) continue;
    counts[id]++;
    const s = shanten(counts, melds);
    counts[id]--;
    if (s < s0) { tiles.push({ id, left }); total += left; }
  }
  return { shanten: s0, tiles, total };
}

/**
 * 3n+2 張（摸牌後）每種打法的分析
 * @param {object} opt { melds, seen, depth2: 是否計算二階（改良後平均進張） }
 */
export function analyzeDiscards(counts, opt = {}) {
  const melds = opt.melds || 0;
  const seen = opt.seen || null;
  const base = shanten(counts, melds);
  const rows = [];
  for (let d = 0; d < 34; d++) {
    if (!counts[d]) continue;
    counts[d]--;
    const u = ukeire(counts, melds, seen);
    let second = null;
    if (opt.depth2 && u.shanten >= 1 && u.total > 0) second = secondOrder(counts, melds, seen, u);
    let waits = null;
    if (u.shanten === 0) waits = u.tiles;
    counts[d]++;
    rows.push({ discard: d, shanten: u.shanten, tiles: u.tiles, total: u.total, kinds: u.tiles.length, second, waits, worse: u.shanten > base });
  }
  rows.sort(compareRows);
  return { shanten: base, rows };
}

export function compareRows(a, b) {
  if (a.shanten !== b.shanten) return a.shanten - b.shanten;
  if (a.total !== b.total) return b.total - a.total;
  const sa = a.second ? a.second.avg : 0, sb = b.second ? b.second.avg : 0;
  if (sa !== sb) return sb - sa;
  return a.discard - b.discard;
}

/**
 * 二階：摸進每張有效牌後，再打出最佳的一張，得到下一階段的最大進張；
 * 以剩餘張數加權平均。用來分辨「進張多但之後形狀差」的陷阱。
 */
function secondOrder(counts, melds, seen, u) {
  let wsum = 0, acc = 0;
  for (const { id, left } of u.tiles) {
    counts[id]++;
    const seen2 = seen ? seen.slice() : new Array(34).fill(0);
    let best = 0;
    for (let d = 0; d < 34; d++) {
      if (!counts[d]) continue;
      counts[d]--;
      const s = shanten(counts, melds);
      if (s === u.shanten - 1) {
        const u2 = ukeire(counts, melds, seen2, s);
        if (u2.total > best) best = u2.total;
      }
      counts[d]++;
    }
    counts[id]--;
    acc += best * left;
    wsum += left;
  }
  return { avg: wsum ? acc / wsum : 0 };
}

// ------------------------------------------------------------------ 隨機出題

export function randomHand(tileCount = 17, rng = Math.random) {
  const wall = [];
  for (let i = 0; i < 34; i++) for (let k = 0; k < 4; k++) wall.push(i);
  for (let i = wall.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall.slice(0, tileCount);
}
