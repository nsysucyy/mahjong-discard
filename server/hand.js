// 一局牌，四個座位都可以是真人。座位以風位編號（0＝東＝莊），跟 public/table.js 同一套狀態，
// 台數、向聽、AI 的判斷都用那邊的函式；這裡只管流程：摸、打、大家同時決定要不要吃碰槓胡、搶槓、過水、結算。
import { createGame, aiDiscard, aiWantsPon, aiChi, chiOptions, canWinWith, kongOptions, toMeld, claimTile, drawInto, liveLeft } from '../public/table.js';
import { scoreWin } from '../public/scoring.js';
import { shanten } from '../public/engine.js';

export { liveLeft };
export class Illegal extends Error {}
const need = (ok, msg) => { if (!ok) throw new Illegal(msg); };

export function newHand({ flowers, roundWind, renchan, rng }) {
  const g = createGame({ flowers, roundWind, renchan, rng, youAI: true, level: 'strong', defense: true });
  g.pass = [false, false, false, false];   // 過水：放過能胡的牌，要等自己再摸牌（或吃碰）之後才能胡別人
  g.claim = null; g.ev = null; g.log = [];
  return g;
}
export const begin = (g) => draw(g, 0, false);

function draw(g, s, fromTail) {
  const st = g.seats[s], flowers = st.flowers.length;
  g.pass[s] = false; g.claim = null; g.turn = s;
  const id = drawInto(g, s, fromTail);
  g.log = [];
  if (id == null) { g.phase = 'over'; g.drawn = null; g.canTsumo = false; g.kongs = []; g.result = { type: 'draw', flows: [] }; return; }
  if (st.flowers.length > flowers) g.ev = { k: 'flower', s, id: st.flowers.at(-1) };
  g.phase = 'discard'; g.drawn = id;
  g.canTsumo = shanten(st.hand, st.melds.length) === -1;
  g.kongs = liveLeft(g) > 0 ? kongOptions(g, s) : [];
}

const myTurn = (g, s) => need(g.phase === 'discard' && g.turn === s, '還沒輪到你');

export function discard(g, s, id) {
  myTurn(g, s);
  const st = g.seats[s];
  need(Number.isInteger(id) && id >= 0 && id < 34 && st.hand[id] > 0, '手上沒有這張牌');
  st.hand[id]--;
  st.river.push({ id, claimed: false });
  g.lastDiscard = { seat: s, id };
  g.drawn = null; g.canTsumo = false; g.kongs = []; g.afterKong = false; g.discards++;
  g.ev = { k: 'discard', s, id };
  ask(g, s, id, false);
}

/** 問另外三家：這張要不要。rob＝加槓的那張，只能搶槓胡 */
function ask(g, from, id, rob) {
  const opts = {};
  for (let k = 1; k < 4; k++) {
    const o = (from + k) % 4, { hand, melds } = g.seats[o];
    const x = { ron: !g.pass[o] && canWinWith(g, o, id), pon: false, kong: false, chis: [] };
    if (!rob && melds.length < 5 && liveLeft(g) > 0) {      // 最後一張打出來只能胡
      x.pon = hand[id] >= 2; x.kong = hand[id] >= 3;
      if (k === 1) x.chis = chiOptions(hand, id);
    }
    if (x.ron || x.pon || x.kong || x.chis.length) opts[o] = x;
  }
  g.phase = 'claim';
  g.claim = { from, id, rob, opts, ans: {} };
  resolve(g);
}

/** s 回答：'ron'｜'kong'｜'pon'｜'chi:a,b'｜'pass'。全部人不用都答完，只要結果已經確定就往下走 */
export function answer(g, s, choice) {
  need(g.phase === 'claim' && g.claim.opts[s] && g.claim.ans[s] == null, '現在沒有可以選的牌');
  const x = g.claim.opts[s];
  need(choice === 'pass' || (choice === 'ron' && x.ron) || (choice === 'pon' && x.pon) || (choice === 'kong' && x.kong)
    || x.chis.some(([a, b]) => choice === `chi:${a},${b}`), '不能這樣選');
  g.claim.ans[s] = choice;
  if (x.ron && choice !== 'ron') g.pass[s] = true;
  resolve(g);
}

/** 胡（照順序截胡）＞碰、槓＞吃。還沒回答的人如果可能蓋過已經回答的，就要等他 */
function resolve(g) {
  const { from, id, opts, ans, rob } = g.claim, order = [1, 2, 3].map(k => (from + k) % 4);
  const levels = [
    ...order.map(o => [o, x => x.ron, c => c === 'ron']),
    ...order.map(o => [o, x => x.pon || x.kong, c => c === 'pon' || c === 'kong']),
    [order[0], x => x.chis.length > 0, c => c.startsWith('chi:')],
  ];
  for (const [o, can, is] of levels) {
    if (!opts[o] || !can(opts[o])) continue;
    if (ans[o] == null) return;
    if (is(ans[o])) return take(g, o, ans[o]);
  }
  if (rob) return finishKakan(g, from, id);
  g.lastDiscard = null;
  draw(g, order[0], false);
}

function take(g, o, choice) {
  const { from, id, rob } = g.claim;
  if (choice === 'ron') return settle(g, o, id, false, from, rob);
  const st = g.seats[o];
  claimTile(g);
  g.lastDiscard = null; g.claim = null; g.turn = o; g.pass[o] = false;
  g.drawn = null; g.canTsumo = false; g.kongs = [];
  if (choice === 'kong') {
    st.hand[id] -= 3; st.melds.push(toMeld([id, id, id, id], from));
    g.ev = { k: 'kong', s: o, id }; g.afterKong = true;
    return draw(g, o, true);
  }
  if (choice === 'pon') { st.hand[id] -= 2; st.melds.push(toMeld([id, id, id], from)); g.ev = { k: 'pon', s: o, id }; }
  else {
    const [a, b] = choice.slice(4).split(',').map(Number);
    st.hand[a]--; st.hand[b]--; st.melds.push(toMeld([a, b, id], from)); g.ev = { k: 'chi', s: o, id };
  }
  g.phase = 'discard';
}

export function kong(g, s, id) {
  myTurn(g, s);
  const opt = g.kongs.find(k => k.id === id);
  need(opt, '不能槓這張');
  g.canTsumo = false; g.kongs = [];
  if (opt.kind === 'kakan') { g.ev = { k: 'kakan', s, id }; return ask(g, s, id, true); }
  const st = g.seats[s];
  st.hand[id] -= 4; st.melds.push(toMeld([id, id, id, id], null, true));
  g.ev = { k: 'ankan', s }; g.afterKong = true;
  draw(g, s, true);
}
function finishKakan(g, s, id) {
  const st = g.seats[s], m = st.melds.find(x => x.type === 'pung' && x.tiles[0] === id);
  st.hand[id]--; m.tiles.push(id); m.type = 'kong';
  g.afterKong = true;
  draw(g, s, true);
}

export function tsumo(g, s) {
  myTurn(g, s);
  need(g.canTsumo, '還不能胡');
  settle(g, s, g.drawn, true, null, false);
}

function settle(g, s, win, isTsumo, from, rob) {
  const st = g.seats[s], last = liveLeft(g) === 0;
  if (!isTsumo) { if (rob) g.seats[from].hand[win]--; else claimTile(g); st.hand[win]++; }
  const sc = scoreWin(st.hand, st.melds, win, isTsumo, {
    roundWind: g.roundWind, seatWind: s, dealer: s === 0, renchan: s === 0 ? g.renchan : 0, flowers: g.flowersOn ? st.flowers : [],
    ctx: { rinshan: isTsumo && g.afterKong, haitei: isTsumo && last, houtei: !isTsumo && !rob && last, chankan: rob },
  });
  g.result = {
    type: isTsumo ? 'tsumo' : 'ron', winner: s, from, win, rob, tai: sc.tai, items: sc.items,
    flows: payTai(isTsumo ? null : from, s, sc.tai, g.renchan),
  };
  g.phase = 'over'; g.claim = null; g.turn = s; g.canTsumo = false; g.kongs = [];
  g.ev = { k: isTsumo ? 'tsumo' : 'ron', s, id: win };
}

/** 誰要付給胡的人幾台（座位編號）。tai 已經含莊家胡的莊家台；閒家胡、莊家付錢時，莊家多付 1＋2N 台 */
export function payTai(from, winner, tai, renchan) {
  const losers = from == null ? [0, 1, 2, 3].filter(o => o !== winner) : [from];
  return losers.map(o => ({ from: o, to: winner, tai: tai + (o === 0 ? 1 + 2 * renchan : 0) }));
}

// ---- 電腦（補位或代打）
export function aiTurn(g, s) { if (g.canTsumo) tsumo(g, s); else discard(g, s, aiDiscard(g, s)); }
export function aiAnswer(g, s) {
  const { opts, id } = g.claim, x = opts[s];
  const chi = !x.ron && x.chis.length ? aiChi(g, s, id) : null;
  answer(g, s, x.ron ? 'ron' : x.pon && aiWantsPon(g, s, id) ? 'pon' : chi ? `chi:${chi[0]},${chi[1]}` : 'pass');
}
