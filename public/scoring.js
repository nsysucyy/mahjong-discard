// 台灣麻將（16 張）台數計算：常見規則。
// 花牌（rules.flowers）、海底／河底／槓上開花（rules.ctx）只有對局模式會傳入；搶槓（ctx.chankan）只有多人對局會傳入；天地胡、七搶一不計。
// 一手胡牌可能有多種拆法、胡牌張也可能落在不同組，取台數最高的解讀。
import { shanten, tileName } from './engine.js?v=9';

export const WIND_NAMES = ['東', '南', '西', '北'];
export const DEFAULT_RULES = { roundWind: 0, seatWind: 0, dealer: false, base: 5 };

// ------------------------------------------------------------------ 拆解
/** 3k+2 張的手牌（張數陣列）→ 所有「雀頭 + 面子」拆法 */
export function decompositions(c) {
  const out = [];
  const groups = [];
  const c2 = c.slice();
  function sets() {
    let i = 0;
    while (i < 34 && !c2[i]) i++;
    if (i === 34) { out.push({ pair: pairId, groups: groups.slice() }); return; }
    if (c2[i] >= 3) {
      c2[i] -= 3; groups.push({ type: 'pung', t: i }); sets(); groups.pop(); c2[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && c2[i + 1] && c2[i + 2]) {
      c2[i]--; c2[i + 1]--; c2[i + 2]--; groups.push({ type: 'chow', t: i }); sets(); groups.pop(); c2[i]++; c2[i + 1]++; c2[i + 2]++;
    }
  }
  let pairId = -1;
  for (let p = 0; p < 34; p++) {
    if (c2[p] < 2) continue;
    c2[p] -= 2; pairId = p; sets(); c2[p] += 2;
  }
  return out;
}

/** 副露 → 面子。可傳牌 id 陣列（視為明的），或 { tiles, concealed }（暗槓 concealed = true） */
export function meldGroup(m) {
  const ids = Array.isArray(m) ? m : m.tiles;
  const open = Array.isArray(m) ? true : !m.concealed;
  const g = [...ids].sort((a, b) => a - b);
  return g[0] === g[g.length - 1] ? { type: 'pung', t: g[0], open, kong: g.length === 4 } : { type: 'chow', t: g[0], open };
}

/** 3n+1 張（聽牌前）的所有聽牌張（不管剩幾張） */
export function waitsOf(counts, melds = 0) {
  const w = [];
  for (let id = 0; id < 34; id++) {
    if (counts[id] >= 4) continue;
    counts[id]++;
    if (shanten(counts, melds) === -1) w.push(id);
    counts[id]--;
  }
  return w;
}

// ------------------------------------------------------------------ 計台
function waitShape(g, win) {
  if (g === 'pair') return '單吊';
  if (g.type === 'pung') return '雙碰';
  if (win === g.t + 1) return '嵌張';
  if ((win === g.t && g.t % 9 === 6) || (win === g.t + 2 && g.t % 9 === 0)) return '邊張';
  return '兩面';
}

function scoreOne(dec, meldGroups, win, winIn, tsumo, rules, waitKinds) {
  const items = [];
  const add = (name, n) => items.push([name, n]);
  const concealed = dec.groups.map(g => ({ ...g, open: false }));
  const all = [...concealed, ...meldGroups];
  const shape = waitShape(winIn === -1 ? 'pair' : concealed[winIn], win);
  const pair = dec.pair;
  const nMelds = meldGroups.filter(g => g.open).length;   // 暗槓不破門清
  const flowers = rules.flowers || [];
  const ctx = rules.ctx || {};

  if (rules.dealer) add('莊家', 1);
  if (rules.dealer && rules.renchan > 0) add(`連${rules.renchan}拉${rules.renchan}`, 2 * rules.renchan);
  if (nMelds === 0 && tsumo) add('門清自摸', 3);
  else if (nMelds === 0) add('門清', 1);
  else if (tsumo) add('自摸', 1);
  if (ctx.rinshan && tsumo) add('槓上開花', 1);
  if (ctx.chankan && !tsumo) add('搶槓', 1);
  if (ctx.haitei && tsumo) add('海底撈月', 1);
  if (ctx.houtei && !tsumo) add('河底撈魚', 1);
  if (flowers.length === 8) add('八仙過海', 8);
  else {
    const own = flowers.filter(f => (f - 34) % 4 === rules.seatWind).length;
    if (own) add('正花', own);
    if ([34, 35, 36, 37].every(f => flowers.includes(f))) add('花槓（春夏秋冬）', 2);
    if ([38, 39, 40, 41].every(f => flowers.includes(f))) add('花槓（梅蘭竹菊）', 2);
  }
  const quanqiu = nMelds === 5 && !tsumo;
  if (quanqiu) add('全求人', 2);
  if (!quanqiu && waitKinds === 1 && (shape === '單吊' || shape === '邊張' || shape === '嵌張')) add(`獨聽（${shape}）`, 1);

  const pungs = all.filter(g => g.type === 'pung');
  // 放槍胡在刻子上：那組算明刻
  const darkPungs = concealed.filter((g, i) => g.type === 'pung' && !(i === winIn && !tsumo)).length
    + meldGroups.filter(g => !g.open && g.type === 'pung').length;
  const dragonP = pungs.filter(g => g.t >= 31).map(g => g.t);
  const windP = pungs.filter(g => g.t >= 27 && g.t <= 30).map(g => g.t);

  if (dragonP.length === 3) add('大三元', 8);
  else if (dragonP.length === 2 && pair >= 31) add('小三元', 4);
  else for (const t of dragonP) add(`${tileName(t)}刻`, 1);

  if (windP.length === 4) add('大四喜', 16);
  else if (windP.length === 3 && pair >= 27 && pair <= 30) add('小四喜', 8);
  else {
    if (windP.includes(27 + rules.roundWind)) add(`圈風（${WIND_NAMES[rules.roundWind]}）`, 1);
    if (windP.includes(27 + rules.seatWind)) add(`門風（${WIND_NAMES[rules.seatWind]}）`, 1);
  }

  const suits = new Set();
  let honor = pair >= 27;
  if (pair < 27) suits.add(Math.floor(pair / 9));
  for (const g of all) { if (g.t >= 27) honor = true; else suits.add(Math.floor(g.t / 9)); }
  if (suits.size === 0) add('字一色', 16);
  else if (pungs.length === 5) add('碰碰胡', 4);
  if (suits.size === 1) add(honor ? '混一色' : '清一色', honor ? 4 : 8);

  if (darkPungs === 5) add('五暗刻', 8);
  else if (darkPungs === 4) add('四暗刻', 5);
  else if (darkPungs === 3) add('三暗刻', 2);

  if (!tsumo && !honor && !flowers.length && shape === '兩面' && all.every(g => g.type === 'chow')) add('平胡', 2);

  return { tai: items.reduce((s, [, n]) => s + n, 0), items, shape };
}

/**
 * 計算一手胡牌的台數（取最高的解讀）
 * @param {number[]} counts 手牌（不含副露，含胡的那張）張數陣列
 * @param {number[][]} melds 副露（牌 id 陣列）
 * @param {number} win 胡的那張
 * @param {boolean} tsumo 自摸
 * @param {object} rules { roundWind, seatWind, dealer, renchan（莊家連幾莊，0＝沒連）}
 * @param {number} [waitKinds] 聽幾種牌（判斷獨聽用；省略時自動計算）
 * @returns {{tai:number, items:[string,number][], shape:string} | null}
 */
export function scoreWin(counts, melds, win, tsumo, rules = DEFAULT_RULES, waitKinds) {
  const meldGroups = melds.map(meldGroup);
  if (waitKinds == null) {
    counts[win]--;
    waitKinds = waitsOf(counts, melds.length).length;
    counts[win]++;
  }
  let best = null;
  for (const dec of decompositions(counts)) {
    const places = new Set();
    if (dec.pair === win) places.add(-1);
    dec.groups.forEach((g, i) => {
      if (g.type === 'pung' ? g.t === win : win >= g.t && win <= g.t + 2) places.add(i);
    });
    for (const p of places) {
      const r = scoreOne(dec, meldGroups, win, p, tsumo, rules, waitKinds);
      if (!best || r.tai > best.tai) best = r;
    }
  }
  return best;
}

/** 聽牌時每張聽牌的台數（放槍／自摸） */
export function tenpaiTai(counts, melds, rules = DEFAULT_RULES) {
  const waits = waitsOf(counts, melds.length);
  return waits.map(id => {
    counts[id]++;
    const ron = scoreWin(counts, melds, id, false, rules, waits.length);
    const tsumo = scoreWin(counts, melds, id, true, rules, waits.length);
    counts[id]--;
    return { id, ron, tsumo };
  });
}
