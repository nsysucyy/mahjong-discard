// 四人牌桌引擎 + AI（台灣 16 張）
//
// 座位以風位編號：0 東（莊）、1 南、2 西、3 北，依序輪流。
// 牌 0–33 一般牌，34–41 花牌（春夏秋冬梅蘭竹菊，開啟花牌時才有）。
// 遊戲狀態是純資料（可 JSON 複製），方便「上一步」與背景模擬。
//
// 連莊：renchan＝莊家連了幾莊。莊家胡＝台數多「連N拉N」2N 台；閒家胡而莊家付錢＝莊家多付 莊家1台＋2N 台。
// 輪莊與圈數由對局層（game.js 打四圈）管理。
// 簡化：不做搶槓、過水、七搶一；AI 不暗槓／加槓（明槓也不做，改用碰）。
import { shanten, tileName } from './engine.js?v=9';
import { scoreWin } from './scoring.js?v=9';
import { mulberry32 } from './sim.js?v=9';

export const SEAT_NAMES = ['東', '南', '西', '北'];
const DEAD_DEFAULT = 16;          // 台麻留 16 張不摸（海底）

// ------------------------------------------------------------------ 建立
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

function emptySeat() {
  return { hand: new Array(34).fill(0), melds: [], river: [], flowers: [] };
}

/**
 * @param {object} opt
 *  flowers: 是否使用花牌；you: 你的座位；roundWind；seed；
 *  renchan: 莊家連莊數（0＝沒連）；defense: AI 是否防守；level: 'strong' | 'fast'；base: 底（台）
 *  from: { hand, melds, seen, opp?:[{river, melds}]×3（下家、對家、上家）}（用目前手牌開局；省略＝隨機新局）
 *  youAI: 你也交給 AI（背景模擬用）；rng: 自備亂數函式 () => [0,1)
 */
export function createGame(opt) {
  const rng = opt.rng || mulberry32((opt.seed >>> 0) || 1);   // 多人對局由伺服器傳入密碼學亂數，猜不出牌山
  const g = {
    flowersOn: !!opt.flowers, you: opt.you ?? 0, roundWind: opt.roundWind ?? 0,
    defense: opt.defense !== false, level: opt.level || 'strong', base: opt.base ?? 5, youAI: !!opt.youAI,
    renchan: opt.renchan | 0,
    seats: [emptySeat(), emptySeat(), emptySeat(), emptySeat()],
    wall: [], head: 0, tail: 0, dead: DEAD_DEFAULT,
    turn: 0, phase: 'draw', drawn: null, lastDiscard: null, afterKong: false,
    offer: null, canTsumo: false, kongs: [], log: [], result: null, discards: 0,
  };
  const all = [];
  for (let i = 0; i < 34; i++) for (let k = 0; k < 4; k++) all.push(i);
  if (g.flowersOn) for (let f = 34; f < 42; f++) all.push(f);

  if (!opt.from) {
    shuffle(all, rng);
    g.wall = all; g.tail = all.length;
    const need = [0, 0, 0, 0];
    for (let r = 0; r < 16; r++) for (let s = 0; s < 4; s++) {
      const id = takeHead(g);
      if (id >= 34) { g.seats[s].flowers.push(id); need[s]++; } else g.seats[s].hand[id]++;
    }
    // 配牌補花（從牌尾，補到的若還是花會繼續補）
    for (let s = 0; s < 4; s++) while (need[s]--) drawInto(g, s, true, false);
    g.turn = 0; g.phase = 'draw';
    g.log.push(`新局：你是${SEAT_NAMES[g.you]}家${g.you === 0 ? '（莊）' : ''}`);
    return g;
  }

  // ---- 用目前手牌開局
  const f = opt.from;
  const me = g.seats[g.you];
  const pool = all.slice();
  const take = (id) => { const i = pool.indexOf(id); if (i < 0) throw new Error(`${tileName(id)} 超過 4 張`); pool.splice(i, 1); };
  for (const id of f.hand) { take(id); me.hand[id]++; }
  for (const m of f.melds) { for (const id of m) take(id); me.melds.push(toMeld(m, null)); }
  // 三家各自打出／吃碰的牌（現實模式；opp[0] 下家、1 對家、2 上家）
  const others = [1, 2, 3].map(k => (g.you + k) % 4);
  let shown = f.seen.length;
  (f.opp || []).forEach((o, i) => {
    const st = g.seats[others[i]];
    for (const id of o.river || []) { take(id); st.river.push({ id, claimed: false }); shown++; }
    for (const m of o.melds || []) { for (const id of m) take(id); st.melds.push(toMeld(m, null)); shown += 3; }
  });
  // 其他場上牌平均分到三家牌河（看得到的牌）
  f.seen.forEach((id, i) => { take(id); g.seats[others[i % 3]].river.push({ id, claimed: false }); });
  shuffle(pool, rng);
  // 對手手牌（遇到花牌就放回牌山之後再補）
  for (const s of others) {
    let n = 0;
    const size = 16 - 3 * g.seats[s].melds.length;
    while (n < size) { const id = pool.shift(); if (id >= 34) { g.seats[s].flowers.push(id); continue; } g.seats[s].hand[id]++; n++; }   // 抽到花就亮出、再抽
  }
  g.wall = pool; g.head = 0; g.tail = pool.length;
  // 剩餘可摸張數：台麻整局約 55（無花）／63（有花）張，扣掉已打出的
  const totalLive = g.flowersOn ? 63 : 55;
  const live = Math.max(8, Math.min(pool.length - DEAD_DEFAULT, totalLive - shown - 3 * f.melds.length));
  g.dead = pool.length - live;
  const n = f.hand.length, base = 16 - 3 * f.melds.length;
  g.turn = g.you;
  if (n === base + 1) {
    g.phase = 'discard'; g.drawn = f.hand[n - 1];
    g.canTsumo = shanten(me.hand, me.melds.length) === -1;
    g.kongs = kongOptions(g, g.you);
  } else if (n === base) g.phase = 'draw';
  else throw new Error(`手牌需要 ${base} 或 ${base + 1} 張`);
  g.log.push(`從目前手牌開局：剩 ${live} 張可摸`);
  return g;
}

export function toMeld(ids, from, concealed = false) {
  const t = [...ids].sort((a, b) => a - b);
  return { tiles: t, type: t.length === 4 ? 'kong' : t[0] === t[2] ? 'pung' : 'chow', from, concealed };
}

// ------------------------------------------------------------------ 摸牌
export const liveLeft = (g) => Math.max(0, g.tail - g.head - g.dead);

function takeHead(g) { return g.wall[g.head++]; }

/** 摸一張（含補花）。回傳摸到的一般牌；牌摸完回傳 null */
export function drawInto(g, s, fromTail, isTurnDraw = true) {
  const st = g.seats[s];
  for (;;) {
    if (fromTail ? g.tail <= g.head : liveLeft(g) <= 0) return null;
    const id = fromTail ? g.wall[--g.tail] : g.wall[g.head++];
    if (id >= 34) {
      st.flowers.push(id);
      if (isTurnDraw) g.log.push(`${who(g, s)}補花 ${tileName(id)}`);
      fromTail = true;
      continue;
    }
    st.hand[id]++;
    return id;
  }
}

export const who = (g, s) => (s === g.you && !g.youAI ? '你' : `${SEAT_NAMES[s]}家`);

// ------------------------------------------------------------------ 看得到的牌
/** 從 s 的角度看得到的牌：所有牌河（未被吃碰）、所有副露（暗槓除外）、自己的手牌與暗槓 */
export function visibleFor(g, s) {
  const v = new Array(34).fill(0);
  for (let o = 0; o < 4; o++) {
    const st = g.seats[o];
    for (const r of st.river) if (!r.claimed) v[r.id]++;
    for (const m of st.melds) if (!m.concealed || o === s) for (const id of m.tiles) v[id]++;
  }
  const h = g.seats[s].hand;
  for (let i = 0; i < 34; i++) v[i] += h[i];
  return v;
}

/** 對其他人來說，o 家大概聽牌的程度（0–1）：看副露數與打了幾張 */
export function threatOf(g, o) {
  const st = g.seats[o];
  const open = st.melds.filter(m => !m.concealed).length;
  let t = open >= 3 ? 0.75 : open === 2 ? 0.45 : open === 1 ? 0.25 : 0.1;
  t += Math.min(0.4, Math.max(0, (st.river.length - 5) * 0.05));
  return Math.min(0.95, t);
}

/** 打 t 給 o 家胡的危險度（0–1，不含 o 是否聽牌）：現物、字牌見張數、筋、壁 */
export function dangerOf(g, o, t, vis) {
  const river = g.seats[o].river;
  const inR = (x) => river.some(r => r.id === x);
  if (inR(t)) return 0;                                   // 現物
  if (t >= 27) return vis[t] >= 3 ? 0.03 : vis[t] === 2 ? 0.25 : 0.6;
  const n = t % 9;
  let d = n === 0 || n === 8 ? 0.55 : n === 1 || n === 7 ? 0.75 : 1;
  const lo = n >= 3 && inR(t - 3), hi = n <= 5 && inR(t + 3);
  if (n <= 2) { if (hi) d *= 0.35; }                       // 筋
  else if (n >= 6) { if (lo) d *= 0.35; }
  else if (lo && hi) d *= 0.3; else if (lo || hi) d *= 0.65;
  if ((n > 0 && vis[t - 1] >= 4) || (n < 8 && vis[t + 1] >= 4)) d *= 0.6;   // 壁
  if (vis[t] >= 3) d *= 0.7;
  return d;
}

/** s 打出 t 的總危險度（依各家聽牌程度加權），給畫面標示用 */
export function totalDanger(g, s, t, vis = visibleFor(g, s)) {
  let d = 0;
  for (let k = 1; k < 4; k++) { const o = (s + k) % 4; d += threatOf(g, o) * dangerOf(g, o, t, vis); }
  return Math.min(1, d);
}

// ------------------------------------------------------------------ AI
function keepValue(h, d) {
  let v = (h[d] - 1) * 4;
  if (d >= 27) return v;
  const r = d % 9;
  for (const [o, w] of [[-2, 1], [-1, 2], [1, 2], [2, 1]]) {
    const x = r + o;
    if (x >= 0 && x <= 8 && h[d + o]) v += w * 2;
  }
  if (r === 0 || r === 8) v -= 0.5; else if (r >= 2 && r <= 6) v += 0.5;
  return v;
}

/** AI 選一張打：牌效（向聽 → 進張或連接度）減去放槍風險 */
export function aiDiscard(g, s) {
  const st = g.seats[s], h = st.hand, nm = st.melds.length;
  const vis = visibleFor(g, s);
  const cands = [];
  let minSh = 99;
  for (let d = 0; d < 34; d++) {
    if (!h[d]) continue;
    h[d]--; const sh = shanten(h, nm); h[d]++;
    cands.push({ d, sh }); if (sh < minSh) minSh = sh;
  }
  let maxUk = 1;
  for (const c of cands) {
    if (c.sh > minSh) { c.eff = -2 * (c.sh - minSh); continue; }
    if (g.level === 'strong') {
      h[c.d]--;
      let uk = 0;
      for (let x = 0; x < 34; x++) {
        const left = 4 - vis[x];
        if (left <= 0 || h[x] >= 4) continue;
        h[x]++; if (shanten(h, nm) < c.sh) uk += left; h[x]--;
      }
      h[c.d]++;
      c.uk = uk; if (uk > maxUk) maxUk = uk;
    } else c.uk = 12 - keepValue(h, c.d);
  }
  const ukNorm = g.level === 'strong' ? maxUk : 14;
  let maxT = 0;
  const threats = [];
  for (let k = 1; k < 4; k++) { const o = (s + k) % 4; const t = threatOf(g, o); threats.push([o, t]); if (t > maxT) maxT = t; }
  const defW = g.defense ? maxT * (minSh <= 0 ? 0.5 : minSh === 1 ? 1.2 : 2.5) : 0;
  let best = cands[0], bestScore = -Infinity;
  for (const c of cands) {
    const eff = c.eff ?? (c.uk / ukNorm);
    let D = 0;
    if (defW) for (const [o, t] of threats) D += t * dangerOf(g, o, c.d, vis);
    const score = eff - defW * D * 2;
    if (score > bestScore + 1e-9) { bestScore = score; best = c; }
  }
  return best.d;
}

function bestAfterDiscard(h, nm) {
  let m = 99;
  for (let d = 0; d < 34; d++) {
    if (!h[d]) continue;
    h[d]--; const s = shanten(h, nm); h[d]++;
    if (s < m) m = s;
  }
  return m;
}

function folding(g, s) {
  if (!g.defense) return false;
  const st = g.seats[s];
  if (shanten(st.hand, st.melds.length) < 2) return false;
  for (let k = 1; k < 4; k++) if (threatOf(g, (s + k) % 4) >= 0.5) return true;
  return false;
}

const isYakuhai = (g, s, t) => t >= 31 || t === 27 + g.roundWind || t === 27 + s;

export function aiWantsPon(g, s, t) {
  const st = g.seats[s], h = st.hand;
  if (h[t] < 2 || st.melds.length >= 5 || folding(g, s)) return false;
  if (isYakuhai(g, s, t)) return true;
  const s0 = shanten(h, st.melds.length);
  h[t] -= 2; const s1 = bestAfterDiscard(h, st.melds.length + 1); h[t] += 2;
  return s1 < s0;
}

export function chiOptions(h, t) {
  if (t >= 27) return [];
  const n = t % 9, out = [];
  if (n >= 2 && h[t - 2] && h[t - 1]) out.push([t - 2, t - 1]);
  if (n >= 1 && n <= 7 && h[t - 1] && h[t + 1]) out.push([t - 1, t + 1]);
  if (n <= 6 && h[t + 1] && h[t + 2]) out.push([t + 1, t + 2]);
  return out;
}

export function aiChi(g, s, t) {
  const st = g.seats[s], h = st.hand;
  if (st.melds.length >= 5 || folding(g, s)) return null;
  const s0 = shanten(h, st.melds.length);
  let best = null, bestS = s0;
  for (const [a, b] of chiOptions(h, t)) {
    h[a]--; h[b]--; const s1 = bestAfterDiscard(h, st.melds.length + 1); h[a]++; h[b]++;
    if (s1 < bestS) { bestS = s1; best = [a, b]; }
  }
  return best;
}

export const canWinWith = (g, s, t) => {
  const st = g.seats[s];
  st.hand[t]++; const ok = shanten(st.hand, st.melds.length) === -1; st.hand[t]--;
  return ok;
};

// ------------------------------------------------------------------ 動作
const isYou = (g, s) => s === g.you && !g.youAI;

export function kongOptions(g, s) {
  const st = g.seats[s], out = [];
  if (st.melds.length >= 5) return out;
  for (let i = 0; i < 34; i++) {
    if (st.hand[i] === 4) out.push({ id: i, kind: 'ankan' });
    else if (st.hand[i] >= 1 && st.melds.some(m => m.type === 'pung' && m.tiles[0] === i)) out.push({ id: i, kind: 'kakan' });
  }
  return out;
}

function afterDraw(g, s, id) {
  if (id == null) return endDraw(g);
  g.drawn = id;
  const st = g.seats[s];
  const win = shanten(st.hand, st.melds.length) === -1;
  g.phase = 'discard';
  if (isYou(g, s)) { g.canTsumo = win; g.kongs = kongOptions(g, s); return; }
  if (win) settle(g, s, id, true, null);
}

function doDiscard(g, s, d) {
  const st = g.seats[s];
  if (!st.hand[d]) throw new Error('手上沒有這張');
  st.hand[d]--;
  st.river.push({ id: d, claimed: false });
  g.lastDiscard = { seat: s, id: d };
  g.drawn = null; g.canTsumo = false; g.kongs = []; g.afterKong = false;
  g.discards++;
  g.log.push(`${who(g, s)}打 ${tileName(d)}`);
  g.phase = 'claim';
}

export function claimTile(g) {
  const { seat, id } = g.lastDiscard;
  const r = g.seats[seat].river;
  r[r.length - 1].claimed = true;
  return id;
}

function doPon(g, s, kong) {
  const t = claimTile(g), st = g.seats[s];
  st.hand[t] -= kong ? 3 : 2;
  st.melds.push(toMeld(kong ? [t, t, t, t] : [t, t, t], g.lastDiscard.seat));
  g.log.push(`${who(g, s)}${kong ? '槓' : '碰'} ${tileName(t)}`);
  g.turn = s; g.lastDiscard = null;
  if (kong) { g.afterKong = true; return afterDraw(g, s, drawInto(g, s, true)); }
  g.phase = 'discard'; g.drawn = null;
  if (isYou(g, s)) { g.canTsumo = false; g.kongs = kongOptions(g, s); }
}

function doChi(g, s, pair) {
  const t = claimTile(g), st = g.seats[s];
  st.hand[pair[0]]--; st.hand[pair[1]]--;
  st.melds.push(toMeld([pair[0], pair[1], t], g.lastDiscard.seat));
  g.log.push(`${who(g, s)}吃 ${tileName(t)}`);
  g.turn = s; g.lastDiscard = null; g.phase = 'discard'; g.drawn = null;
  if (isYou(g, s)) { g.canTsumo = false; g.kongs = kongOptions(g, s); }
}

/** 打牌之後的吃碰胡判定。choice：你的選擇（'ron'|'pon'|'kong'|'chi:a,b'|'pass'），null＝還沒問你 */
function resolveClaims(g, choice) {
  const { seat: ds, id: t } = g.lastDiscard;
  const order = [1, 2, 3].map(k => (ds + k) % 4);
  const you = g.youAI ? -1 : g.you;
  const ronSeats = order.filter(o => canWinWith(g, o, t));
  const firstAI = ronSeats.find(o => o !== you);
  const youRon = ronSeats.includes(you) && (firstAI === undefined || order.indexOf(you) < order.indexOf(firstAI));
  if (choice === 'ron' && youRon) return settle(g, you, t, false, ds);

  // 你可以做的事
  const opts = { ron: youRon, pon: false, kong: false, chis: [] };
  if (you >= 0 && you !== ds) {
    const h = g.seats[you].hand, full = g.seats[you].melds.length >= 5;
    opts.pon = h[t] >= 2 && !full;
    opts.kong = h[t] >= 3 && !full && liveLeft(g) > 0;
    if (order[0] === you && !full) opts.chis = chiOptions(h, t);
  }
  const anyYou = opts.ron || opts.pon || opts.kong || opts.chis.length;
  if (choice == null && youRon) { g.offer = opts; g.phase = 'youclaim'; return; }
  if (firstAI !== undefined) return settle(g, firstAI, t, false, ds);

  if (choice === 'pon' && opts.pon) return doPon(g, you, false);
  if (choice === 'kong' && opts.kong) return doPon(g, you, true);
  if (choice && choice.startsWith('chi:')) {
    const pair = choice.slice(4).split(',').map(Number);
    if (opts.chis.some(c => c[0] === pair[0] && c[1] === pair[1])) return doChi(g, you, pair);
  }
  // AI 碰（優先於吃；與你的碰不可能同時成立）
  const ponSeat = order.find(o => o !== you && aiWantsPon(g, o, t));
  if (ponSeat !== undefined) return doPon(g, ponSeat, false);
  if (choice == null && anyYou) { g.offer = opts; g.phase = 'youclaim'; return; }
  const next = order[0];
  if (next !== you) { const ch = aiChi(g, next, t); if (ch) return doChi(g, next, ch); }
  g.turn = next; g.phase = 'draw'; g.offer = null;
}

function endDraw(g) {
  g.phase = 'over';
  g.result = { type: 'draw' };
  g.log.push('流局');
}

function settle(g, s, win, tsumo, from) {
  const st = g.seats[s];
  if (!tsumo) { claimTile(g); st.hand[win]++; }
  const rules = {
    roundWind: g.roundWind, seatWind: s, dealer: s === 0, renchan: s === 0 ? (g.renchan | 0) : 0, flowers: g.flowersOn ? st.flowers : [],
    ctx: { rinshan: tsumo && g.afterKong, haitei: tsumo && liveLeft(g) === 0, houtei: !tsumo && liveLeft(g) === 0 },
  };
  const sc = scoreWin(st.hand, st.melds, win, tsumo, rules);
  const tai = sc ? sc.tai : 0;
  const unit = g.base + tai;
  // 閒家胡、莊家付錢：莊家多付「莊家 1 台＋連N拉N」
  const dealerExtra = s !== 0 ? 1 + 2 * (g.renchan | 0) : 0;
  const owe = (o) => unit + (o === 0 ? dealerExtra : 0);
  const pay = [0, 0, 0, 0];
  if (tsumo) { for (let o = 0; o < 4; o++) if (o !== s) { const a = owe(o); pay[o] -= a; pay[s] += a; } }
  else { const a = owe(from); pay[from] -= a; pay[s] += a; }
  g.result = { type: tsumo ? 'tsumo' : 'ron', winner: s, from, win, score: sc, tai, pay, dealerExtra: (tsumo || from === 0) ? dealerExtra : 0 };
  g.phase = 'over'; g.offer = null;
  g.log.push(`${who(g, s)}${tsumo ? '自摸' : `胡 ${who(g, from)}打的`} ${tileName(win)}，${tai} 台`);
}

// ------------------------------------------------------------------ 推進
/** 需要你操作？ */
export function waitingForYou(g) {
  if (g.phase === 'over' || g.youAI) return g.phase === 'over';
  return g.phase === 'youclaim' || (g.phase === 'discard' && g.turn === g.you);
}

/** 執行一個 AI／系統動作。回傳 false 表示現在要等你（或已結束） */
export function step(g) {
  if (waitingForYou(g)) return false;
  const s = g.turn;
  if (g.phase === 'draw') {
    afterDraw(g, s, drawInto(g, s, false));
  } else if (g.phase === 'discard') {
    doDiscard(g, s, aiDiscard(g, s));
  } else if (g.phase === 'claim') {
    resolveClaims(g, null);
  }
  return true;
}

// ------------------------------------------------------------------ 你的動作
export function youDiscard(g, d) {
  if (!(g.phase === 'discard' && g.turn === g.you)) throw new Error('還沒輪到你打牌');
  doDiscard(g, g.you, d);
}
export function youTsumo(g) {
  if (!g.canTsumo) throw new Error('不能自摸');
  settle(g, g.you, g.drawn, true, null);
}
export function youKong(g, id) {
  const opt = g.kongs.find(k => k.id === id);
  if (!opt) throw new Error('不能槓');
  const st = g.seats[g.you];
  if (opt.kind === 'ankan') { st.hand[id] -= 4; st.melds.push(toMeld([id, id, id, id], null, true)); }
  else { st.hand[id]--; const m = st.melds.find(m => m.type === 'pung' && m.tiles[0] === id); m.tiles.push(id); m.type = 'kong'; }
  g.log.push(`你${opt.kind === 'ankan' ? '暗槓' : '加槓'} ${tileName(id)}`);
  g.afterKong = true;
  afterDraw(g, g.you, drawInto(g, g.you, true));
}
export function youClaim(g, choice) {
  if (g.phase !== 'youclaim') throw new Error('現在沒有可以吃碰胡的牌');
  g.offer = null;
  resolveClaims(g, choice);
}

/** 一路跑到需要你操作或結束（背景模擬用：youAI = true 時跑到結束） */
export function runUntilInput(g, maxSteps = 5000) {
  let n = 0;
  while (n++ < maxSteps && step(g)) { /* 繼續 */ }
  return g;
}

/** 你的手牌 id 陣列（剛摸的放最後） */
export function handIds(g, s = g.you) {
  const h = g.seats[s].hand.slice();
  const out = [];
  if (g.drawn != null && g.turn === s && g.phase === 'discard' && h[g.drawn]) h[g.drawn]--;
  for (let i = 0; i < 34; i++) for (let k = 0; k < h[i]; k++) out.push(i);
  if (g.drawn != null && g.turn === s && g.phase === 'discard' && g.seats[s].hand[g.drawn]) out.push(g.drawn);
  return out;
}

/** 從你的角度：場上看得到、不在你手上的牌（給分析器用） */
export function seenIdsFor(g, s = g.you) {
  const out = [];
  for (let o = 0; o < 4; o++) {
    const st = g.seats[o];
    for (const r of st.river) if (!r.claimed) out.push(r.id);
    if (o !== s) for (const m of st.melds) if (!m.concealed) out.push(...m.tiles);
  }
  return out;
}
