// V3 模擬：用四人牌桌引擎把每種打法「打到這局結束」。
// 對手手牌與牌山每局重新隨機（只動你看不到的牌），你和三家都由 AI（快速版、會防守）接手。
// 收支直接來自結算：自己胡 +、放槍 −、別人自摸也要付，所以防守的價值會自然算進期望值。
import { createGame, youDiscard, runUntilInput } from './table.js?v=4';
import { mulberry32 } from './sim.js?v=4';

/** 重新分配看不到的牌：三家手牌 + 牌山（花牌只會回到牌山） */
export function resampleHidden(g, rng) {
  const regular = [], flowers = [];
  const opp = [];
  for (let s = 0; s < 4; s++) {
    if (s === g.you) continue;
    const h = g.seats[s].hand;
    let n = 0;
    for (let i = 0; i < 34; i++) { for (let k = 0; k < h[i]; k++) regular.push(i); n += h[i]; h[i] = 0; }
    opp.push([s, n]);
  }
  const wallN = g.tail - g.head;
  for (let i = g.head; i < g.tail; i++) (g.wall[i] >= 34 ? flowers : regular).push(g.wall[i]);
  for (let i = regular.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [regular[i], regular[j]] = [regular[j], regular[i]]; }
  let k = 0;
  for (const [s, n] of opp) for (let c = 0; c < n; c++) g.seats[s].hand[regular[k++]]++;
  const rest = regular.slice(k).concat(flowers);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  if (rest.length !== wallN) throw new Error('牌數不一致');
  for (let i = 0; i < wallN; i++) g.wall[g.head + i] = rest[i];
}

const empty = () => ({ trials: 0, wins: 0, tsumo: 0, ron: 0, dealIn: 0, paidTsumo: 0, draw: 0, taiSum: 0, gain: 0, gain2: 0 });

/**
 * @param {object} req
 *   game: 對局狀態 JSON（對局模式）或 null
 *   from: { hand, melds, seen }（分析模式）
 *   opts: { you, roundWind, flowers, base, defense }
 *   cands: 要比較的打法（牌 id；-1 = 不打，16 張時）
 *   seed
 */
export function simulateTable(req, trials, start = 0) {
  const out = req.cands.map(empty);
  for (let tr = start; tr < start + trials; tr++) {
    const seed = (req.seed ^ Math.imul(tr + 1, 0x9E3779B1)) >>> 0;
    req.cands.forEach((cand, ci) => {
      let g;
      if (req.game) {
        g = JSON.parse(req.game);
        resampleHidden(g, mulberry32(seed));
        g.youAI = true; g.level = 'fast'; g.defense = req.opts.defense !== false; g.log = [];
        if (g.phase === 'youclaim') { g.phase = 'claim'; g.offer = null; }
      } else {
        g = createGame({ ...req.opts, from: req.from, seed, youAI: true, level: 'fast' });
      }
      if (cand >= 0) youDiscard(g, cand);
      runUntilInput(g, 3000);
      const r = out[ci], res = g.result || { type: 'draw' };
      r.trials++;
      const me = g.you;
      if (res.type === 'draw') r.draw++;
      else if (res.winner === me) { r.wins++; r[res.type]++; r.taiSum += res.tai; }
      else if (res.type === 'ron' && res.from === me) r.dealIn++;
      else if (res.type === 'tsumo') r.paidTsumo++;
      const p = res.pay ? res.pay[me] : 0;
      r.gain += p; r.gain2 += p * p;
    });
  }
  return out;
}
