// 在背景執行緒計算，避免二階分析卡住畫面
import { analyze } from './analyze.js?v=6';

self.onmessage = (e) => {
  const t0 = performance.now();
  const result = analyze(e.data);
  self.postMessage({ reqId: e.data.reqId, mode: e.data.mode, result, ms: performance.now() - t0 });
};
