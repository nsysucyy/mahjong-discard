// 蒙地卡羅模擬：估計「打出某張後」在剩餘巡數內的胡牌率、平均台數與期望收入。
//
// 模型（簡化）：
//  - 牌山 = 自己看不到的牌（4 − 手牌 − 副露 − 場上牌），每局隨機洗牌。
//  - 每巡：自己摸 1 張（可自摸），接著三家各打出 1 張（可放槍胡）。
//    對手打出的牌視為從看不到的牌裡隨機出現；不模擬對手吃碰與防守。
//  - 對手先胡：每家每巡有一定機率胡牌結束這局，越後面機率越高（rivalHazard）。
//  - 自己的打法：先求向聽數最少；聽牌時選剩餘聽牌張最多的；其餘用牌的連接度決定。
//  - 收入（以台為單位）：放槍 = 底 + 台；自摸 = 3 × (底 + 台)。
//  - 每個候選打法使用相同的亂數種子（共同隨機數），讓比較的誤差更小。
import { shanten } from './engine.js?v=7';
import { scoreWin, waitsOf, DEFAULT_RULES } from './scoring.js?v=7';

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 單一對手在第 T 巡（1 起算，全局約 14 巡）胡牌的機率：第 5 巡起逐漸升高，上限 8% */
export function rivalHazard(T) {
  return T <= 4 ? 0 : Math.min(0.08, 0.015 * (T - 4));
}

/** 估計剩餘巡數：台麻牌牆扣掉配牌與尾牌，每人約 14 巡；場上每 4 張約過 1 巡 */
export function autoTurns(seenCount) {
  return Math.max(2, Math.min(14, 14 - Math.floor(seenCount / 4)));
}

// 牌的連接度：越低越該先打
function keepValue(h, d) {
  let v = (h[d] - 1) * 4;
  if (d >= 27) return v;
  const r = d % 9;
  for (const [o, w] of [[-2, 1], [-1, 2], [1, 2], [2, 1]]) {
    const x = r + o;
    if (x >= 0 && x <= 8) v += h[d + o] ? w * 2 : 0;
  }
  if (r === 0 || r === 8) v -= 0.5;
  else if (r >= 2 && r <= 6) v += 0.5;
  return v + 0.1;
}

function chooseDiscard(h, melds, vis) {
  let bestS = 99, cands = [];
  for (let d = 0; d < 34; d++) {
    if (!h[d]) continue;
    h[d]--;
    const s = shanten(h, melds);
    h[d]++;
    if (s < bestS) { bestS = s; cands = [d]; } else if (s === bestS) cands.push(d);
  }
  if (cands.length === 1) return { d: cands[0], s: bestS };
  let best = cands[0], bestV = -Infinity;
  for (const d of cands) {
    let v;
    if (bestS === 0) {
      h[d]--;
      v = 0;
      for (const w of waitsOf(h, melds)) v += Math.max(0, 4 - h[w] - vis[w]);
      h[d]++;
    } else v = -keepValue(h, d);
    if (v > bestV) { bestV = v; best = d; }
  }
  return { d: best, s: bestS };
}

/**
 * @param {number[]} counts 3n+1 張（已打出候選牌之後）的手牌張數
 * @param {number[][]} melds 副露
 * @param {number[]} seen 長度 34：副露 + 場上牌（自己看得到、不在手上的牌）
 * @param {{turns:number, trials:number, seed:number, start?:number, rules?:object}} opt
 */
export function simulate(counts, melds, seen, opt) {
  const rules = opt.rules || DEFAULT_RULES;
  const nm = melds.length;
  const base = rules.base ?? 5;
  const pool = [];
  for (let id = 0; id < 34; id++) for (let k = Math.max(0, 4 - counts[id] - seen[id]); k > 0; k--) pool.push(id);
  const res = { trials: 0, wins: 0, tsumo: 0, ron: 0, taiSum: 0, gain: 0, turnSum: 0, rivalWins: 0 };
  const rivals = opt.rivals !== false;
  const elapsed = Math.max(0, 14 - opt.turns);
  const need = opt.turns * 4;
  const start = opt.start || 0;
  for (let tr = start; tr < start + opt.trials; tr++) {
    const rng = mulberry32((opt.seed ^ Math.imul(tr + 1, 0x9E3779B1)) >>> 0);
    const p = pool.slice();
    const lim = Math.min(need, p.length);
    for (let i = 0; i < lim; i++) {
      const j = i + Math.floor(rng() * (p.length - i));
      const tmp = p[i]; p[i] = p[j]; p[j] = tmp;
    }
    const h = counts.slice();
    const vis = seen.slice();
    let st = shanten(h, nm);
    let waits = st === 0 ? new Set(waitsOf(h, nm)) : null;
    let k = 0, won = null, lost = false;
    for (let t = 0; t < opt.turns && k < lim && !won && !lost; t++) {
      const x = p[k++];
      if (waits && waits.has(x)) { h[x]++; won = { win: x, tsumo: true, t }; break; }
      h[x]++;
      const c = chooseDiscard(h, nm, vis);
      h[c.d]--; vis[c.d]++;
      if (c.s !== st || c.s === 0) { st = c.s; waits = st === 0 ? new Set(waitsOf(h, nm)) : null; }
      for (let o = 0; o < 3 && k < lim; o++) {
        if (rivals && rng() < rivalHazard(elapsed + t + 1)) { lost = true; break; }
        const y = p[k++];
        vis[y]++;
        if (waits && waits.has(y)) { h[y]++; won = { win: y, tsumo: false, t }; break; }
      }
    }
    res.trials++;
    if (lost) res.rivalWins++;
    if (won) {
      const sc = scoreWin(h, melds, won.win, won.tsumo, rules, waits.size);
      const tai = sc ? sc.tai : 0;
      res.wins++;
      if (won.tsumo) res.tsumo++; else res.ron++;
      res.taiSum += tai;
      res.gain += (base + tai) * (won.tsumo ? 3 : 1);
      res.turnSum += won.t + 1;
    }
  }
  return res;
}
