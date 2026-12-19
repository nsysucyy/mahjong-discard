// 胡牌率模擬（獨立 worker：手牌一改就直接 terminate 重開）
// 各候選輪流跑一小批，逐步回報，讓畫面先看到大概的結果
import { simulateTable } from './sim3.js?v=6';

const CHUNK = 20;

self.onmessage = (e) => {
  const { reqId, target, budgetMs } = e.data;
  const acc = e.data.cands.map(() => null);
  const t0 = performance.now();
  let done = 0;
  try {
    while (done < target) {
      const r = simulateTable(e.data, CHUNK, done);
      r.forEach((x, i) => { if (!acc[i]) acc[i] = x; else for (const k in x) acc[i][k] += x[k]; });
      done += CHUNK;
      const elapsed = performance.now() - t0;
      const final = done >= target || elapsed > budgetMs;
      self.postMessage({ reqId, results: acc.map((a, i) => ({ id: e.data.cands[i], ...a })), done, target, ms: elapsed, final });
      if (final) break;
    }
  } catch (err) {
    self.postMessage({ reqId, error: String(err && err.message || err), final: true });
  }
};
