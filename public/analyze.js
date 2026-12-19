// 分析主流程（worker 與主執行緒共用）：牌效 + 聽牌台數 + 胡牌台數
import { analyzeDiscards, ukeire, shanten } from './engine.js?v=4';
import { tenpaiTai, scoreWin } from './scoring.js?v=4';

/**
 * @param {{counts:number[], meldGroups:number[][], seen:number[], mode:'discard'|'wait', drawn:number|null, rules:object}} req
 */
export function analyze(req) {
  const { counts, meldGroups, seen, mode, drawn, rules } = req;
  const melds = meldGroups.length;
  if (mode === 'discard') {
    const result = analyzeDiscards(counts, { melds, seen, depth2: true });
    for (const r of result.rows) {
      if (r.shanten !== 0) continue;
      counts[r.discard]--;
      r.tai = tenpaiTai(counts, meldGroups, rules);
      counts[r.discard]++;
    }
    if (result.shanten === -1 && drawn != null) {
      result.win = { tsumo: scoreWin(counts, meldGroups, drawn, true, rules), ron: scoreWin(counts, meldGroups, drawn, false, rules) };
    }
    return result;
  }
  const s = shanten(counts, melds);
  return { shanten: s, ukeire: s >= 0 ? ukeire(counts, melds, seen, s) : null, tai: s === 0 ? tenpaiTai(counts, meldGroups, rules) : null };
}
