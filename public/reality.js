// 現實模式：照實際牌桌輸入「我的手牌」和三家各自打出／吃碰的牌，
// 估計每張牌的放槍危險度，再和牌效一起給出「該打哪張」的建議。
//
// 危險度沿用對局 AI 的估法（table.js 的 dangerOf／threatOf）：
// 現物、筋、壁、字牌見張數，乘上各家「大概聽牌了」的程度（吃碰幾組、打了幾張；可手動標「聽了」）。
// 這是經驗估計，不是讀牌。
import { dangerOf, threatOf } from './table.js?v=9';

// 對手索引：0 下家、1 對家、2 上家（和牌桌上「你之後第 1、2、3 家」一致）
export const OPP_NAMES = ['下家', '對家', '上家'];
export const OPP_ORDER = [2, 1, 0];          // 畫面順序：上家、對家、下家（照出牌順序）
export const emptyOpp = () => ({ river: [], melds: [], draft: [], tenpai: false });

export const hasOppInfo = (opp) => opp.some(o => o.river.length || o.melds.length || o.tenpai);

/** 三家看得到的牌（牌河＋吃碰，含輸入中的未完成組） */
export function oppTiles(opp) {
  const ids = [];
  for (const o of opp) { ids.push(...o.river); for (const m of o.melds) ids.push(...m); ids.push(...o.draft); }
  return ids;
}

/** 組一個只含看得到資訊的「牌桌」給 dangerOf／threatOf 用：座位 0 是你，1–3 是下家、對家、上家 */
function pseudoTable(opp) {
  const seat = (o) => ({ river: [...o.river.map(id => ({ id, claimed: false })), ...(o.safe || []).map(id => ({ id, claimed: true }))], melds: o.melds.map(m => ({ tiles: m, concealed: false })), hand: [], flowers: [] });
  return { seats: [{ river: [], melds: [], hand: [], flowers: [] }, ...opp.map(seat)] };
}

/** 每家大概聽牌的程度（0–1） */
export function threats(opp) {
  const g = pseudoTable(opp);
  return opp.map((o, i) => (o.tenpai ? 0.9 : threatOf(g, i + 1)));
}

/**
 * 每種牌打出去的放槍危險度
 * @param {object} st { hand, melds, seen, opp }
 * @returns {(id:number)=>{ total:number, by:number[] }}
 */
export function dangerFn(st) {
  const g = pseudoTable(st.opp);
  const vis = new Array(34).fill(0);
  for (const id of st.hand) vis[id]++;
  for (const m of st.melds) for (const id of m) vis[id]++;
  for (const id of st.seen) vis[id]++;
  for (const id of oppTiles(st.opp)) vis[id]++;
  const th = threats(st.opp);
  const cache = new Map();
  return (t) => {
    if (cache.has(t)) return cache.get(t);
    const by = [0, 1, 2].map(i => th[i] * dangerOf(g, i + 1, t, vis));
    const r = { total: Math.min(1, by.reduce((a, b) => a + b, 0)), by };
    cache.set(t, r);
    return r;
  };
}

export const dangerClass = (d) => (d < 0.08 ? 'd0' : d < 0.25 ? 'd1' : d < 0.5 ? 'd2' : 'd3');
export const dangerWord = (d) => (d < 0.08 ? '安全' : d < 0.25 ? '稍危險' : d < 0.5 ? '危險' : '很危險');

/**
 * 綜合建議：牌效損失＋放槍風險取最小。
 * 離聽牌越遠，防守越重要（一張牌放槍的代價不變，但自己胡的機會小）。
 * @param rows 牌效排名（engine 的 analyzeDiscards 結果，已排序）
 * @param danger dangerFn 的結果
 * @param maxThreat 三家最高的聽牌程度
 */
export function advise(rows, danger, maxThreat) {
  const top = rows[0];
  if (!top) return null;
  const w = top.shanten <= 0 ? 0.6 : top.shanten === 1 ? 1.0 : 1.6;
  const loss = (r) => (r.shanten - top.shanten) * 1.0 + (top.total ? Math.max(0, 1 - r.total / top.total) * 0.6 : 0);
  const score = (r) => loss(r) + danger(r.discard).total * w;
  let pick = top, best = score(top);
  for (const r of rows) { const s = score(r); if (s < best - 1e-9) { best = s; pick = r; } }
  const dTop = danger(top.discard).total, dPick = danger(pick.discard).total;
  let kind;
  if (pick === top) kind = dTop >= 0.25 && maxThreat >= 0.45 ? 'push' : 'attack';
  else if (pick.shanten > top.shanten) kind = 'fold';
  else kind = 'balance';
  return { pick, top, kind, dTop, dPick, maxThreat };
}
