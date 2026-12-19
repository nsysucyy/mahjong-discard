// 在背景執行緒計算，避免二階分析卡住畫面
import { analyzeDiscards, ukeire, shanten } from './engine.js';

self.onmessage = (e) => {
  const { reqId, counts, melds, seen, mode } = e.data;
  const t0 = performance.now();
  let result;
  if (mode === 'discard') {
    result = analyzeDiscards(counts, { melds, seen, depth2: true });
  } else {
    const s = shanten(counts, melds);
    result = { shanten: s, ukeire: s >= 0 ? ukeire(counts, melds, seen, s) : null };
  }
  self.postMessage({ reqId, mode, result, ms: performance.now() - t0 });
};
