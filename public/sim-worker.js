// 胡牌率模擬（獨立 worker：手牌一改就直接 terminate 重開）
// 各候選輪流跑一小批，逐步回報，讓畫面先看到大概的結果
import { simulate } from './sim.js';

const CHUNK = 40;

self.onmessage = (e) => {
  const { reqId, cands, melds, seen, turns, rules, target, budgetMs, seed } = e.data;
  const acc = cands.map(() => ({ trials: 0, wins: 0, tsumo: 0, ron: 0, taiSum: 0, gain: 0, turnSum: 0, rivalWins: 0 }));
  const t0 = performance.now();
  let done = 0;
  while (done < target) {
    cands.forEach((c, i) => {
      const r = simulate(c.counts, melds, seen, { turns, trials: CHUNK, start: done, seed, rules });
      for (const k in acc[i]) acc[i][k] += r[k];
    });
    done += CHUNK;
    const elapsed = performance.now() - t0;
    const final = done >= target || elapsed > budgetMs;
    self.postMessage({ reqId, results: acc.map((a, i) => ({ id: cands[i].id, ...a })), done, target, ms: elapsed, final });
    if (final) break;
  }
};
