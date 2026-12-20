// 對局模式：你 + 三家 AI。牌桌顯示、你的操作、上一步、覆盤。
import { tileName } from './engine.js?v=9';
import { tileEl } from './tiles.js?v=9';
import {
  createGame, step, waitingForYou, youDiscard, youTsumo, youKong, youClaim,
  handIds, seenIdsFor, liveLeft, totalDanger, visibleFor, SEAT_NAMES,
} from './table.js?v=9';

let hooks = null;          // 由 app.js 注入：{ state, settings, changed, renderHand, toast }
let g = null, history = [], timer = null, sel = null, reveal = false;
const $ = (s) => document.querySelector(s);

const SPEED = { slow: 700, normal: 350, fast: 120, instant: 0 };
const relName = (s) => ['你', '下家', '對家', '上家'][(s - g.you + 4) % 4];

export function initGame(h) {
  hooks = h;
  // 操作按鈕放在手牌正下方，不用捲動
  document.querySelector('.hand-card').appendChild($('#g-prompt'));
  $('#g-new').addEventListener('click', () => newGame(null));
  $('#g-match-btn').addEventListener('click', onMatchButton);
  $('#g-custom').addEventListener('click', () => hooks.openSetup());
  $('#g-undo').addEventListener('click', undo);
  $('#g-reveal').addEventListener('click', () => { reveal = !reveal; $('#g-reveal').classList.toggle('active', reveal); render(); });
}

/** 進入對局分頁：沒有進行中的牌局就開新局 */
export function enterGame() {
  if (g) return loop();
  if (match && !match.done) newGame(null, true); else newGame(false);
}
export function leaveGame() { clearTimeout(timer); }

/** 給模擬用：目前牌局（只有在等你操作時才有意義） */
export function snapshotJSON() { return g && waitingForYou(g) && g.phase !== 'over' ? JSON.stringify(g) : null; }

/** 從自訂牌局開局；成功回傳 true */
export function startFrom(pos) {
  if (!pos.hand.length) { hooks.toast('先輸入手牌'); return false; }
  return newGame(pos);
}

/** 分析器用的場況：目前牌局的圈風、你的門風、是不是莊、連幾莊 */
export function gameWinds() {
  if (!g) return null;
  return { roundWind: g.roundWind, seatWind: g.you, dealer: g.you === 0, renchan: g.you === 0 ? g.renchan | 0 : 0 };
}

/** 提示設定改變時重畫 */
export function refresh() { if (g) { render(); syncAnalyzer(); } }

function newGame(from, inMatch = false) {
  const s = hooks.settings;
  const opt = {
    flowers: !!s.flowers, you: +s.seatWind, roundWind: +s.roundWind, base: +s.base,
    defense: s.aiDefense !== false, level: 'strong', seed: (Math.random() * 2 ** 31) | 0,
  };
  if (inMatch) {
    // 打四圈：風位跟著莊家走（東家＝莊家），你永遠坐同一個位子
    opt.you = (4 - match.dealer) % 4; opt.roundWind = roundOf(match); opt.renchan = match.renchan;
    opt.flowers = !!match.flowers; opt.base = match.base;
  }
  try {
    if (from) opt.from = { hand: from.hand.slice(), melds: from.melds.map(m => m.slice()), seen: from.seen.slice(),
      opp: (from.opp || []).map(o => ({ river: o.river.slice(), melds: o.melds.map(m => m.slice()) })) };
    g = createGame(opt);
  } catch (e) { hooks.toast(e.message); return false; }
  if (inMatch) { g.inMatch = true; g.mDealer = match.dealer; g.mLabel = handLabel(match); }
  history = []; sel = null;
  document.querySelector('#g-feedback').textContent = '';
  loop();
  return true;
}

function snapshot() { history.push(JSON.stringify(g)); if (history.length > 200) history.shift(); }
function undo() {
  if (!history.length) return hooks.toast('沒有上一步了');
  // 這局已經記進四圈的分數：退回去就把分數也還原
  if (g.committed && match?.prev) { match = JSON.parse(match.prev); saveMatch(); }
  g = JSON.parse(history.pop()); sel = null;
  loop();
}

// 推進 AI 直到需要你
function loop() {
  clearTimeout(timer);
  const ms = SPEED[hooks.settings.speed || 'normal'];
  if (ms === 0) { let n = 0; while (n++ < 2000 && step(g)) { /* 瞬間 */ } }
  commitHand();
  render();
  if (waitingForYou(g)) { syncAnalyzer(); return; }
  timer = setTimeout(() => { step(g); loop(); }, ms);
}

// 把你的手牌與場上牌交給分析器（會跑牌效、台數、模擬）
function syncAnalyzer() {
  const st = hooks.state;
  st.hand = handIds(g);
  st.melds = g.seats[g.you].melds.map(m => m.tiles.slice(0, 3));
  st.meldDraft = [];
  st.seen = seenIdsFor(g);
  hooks.renderHand();          // 先畫出新手牌，不等分析結果
  hooks.changed();
}

// ------------------------------------------------------------------ 你的操作
export function onHandTap(id) {
  if (!g || !(g.phase === 'discard' && g.turn === g.you)) return;
  if (sel !== id) { sel = id; hooks.renderHand(); return; }
  // 「打完才看」：先評這一手（牌效 + 危險度）
  if (hooks.settings.hint === 'after') {
    const v = vis(), h = g.seats[g.you].hand;
    let min = 9, safest = id;
    for (let i = 0; i < 34; i++) if (h[i]) { const d = totalDanger(g, g.you, i, v); if (d < min) { min = d; safest = i; } }
    hooks.judgeDiscard(id, { mine: totalDanger(g, g.you, id, v), min, safest });
  }
  snapshot();
  try { youDiscard(g, id); } catch (e) { history.pop(); return hooks.toast(e.message); }
  sel = null;
  loop();
}

/** renderHand 畫完手牌後呼叫：[{ el, id }]。標示選取的那張（同種牌只標最右邊一張）與放槍危險度 */
export function decorateHand(items) {
  if (!g) return;
  const myTurn = g.phase === 'discard' && g.turn === g.you;
  if (sel != null) {
    const hit = items.filter(x => x.id === sel).pop();
    if (hit) hit.el.classList.add('sel');
  }
  if (!myTurn || !hooks.hintOn()) return;
  const v = vis();
  const cache = new Map();
  for (const { el, id } of items) {
    if (!cache.has(id)) cache.set(id, totalDanger(g, g.you, id, v));
    const d = cache.get(id);
    const dot = document.createElement('i');
    dot.className = 'danger ' + (d < 0.08 ? 'd0' : d < 0.25 ? 'd1' : d < 0.5 ? 'd2' : 'd3');
    dot.title = `放槍危險度約 ${(d * 100).toFixed(0)}%（現物／筋／壁＋各家聽牌程度估計）`;
    el.appendChild(dot);
  }
}
let visCache = null, visKey = '';
function vis() {
  const k = `${g.discards}/${g.turn}/${g.phase}`;
  if (k !== visKey) { visCache = visibleFor(g, g.you); visKey = k; }
  return visCache;
}

export function handHint() {
  if (!g) return '';
  if (g.phase === 'over') return g.inMatch ? '這局結束了，按「下一局」繼續打四圈；也可以按「上一步」換個打法（分數會一起退回）。' : '這局結束了，可以開新局或按「上一步」換個打法。';
  if (g.phase === 'discard' && g.turn === g.you) return '輪到你：點一張牌選取，再點一次打出。' + (hooks.hintOn() ? '圓點是放槍危險度（綠＝安全，紅＝危險），底線是牌效建議。' : '');
  if (g.phase === 'youclaim') return '有人打出你可以用的牌，請在牌桌下方選擇。';
  return `等待${relName(g.turn)}…`;
}

function act(fn) {
  snapshot();
  try { fn(); } catch (e) { history.pop(); return hooks.toast(e.message); }
  sel = null;
  loop();
}

// ------------------------------------------------------------------ 畫面
// 牌桌位置：你在下、下家在右、對家在上、上家在左
const POS = ['bottom', 'right', 'top', 'left'];
const posOf = (s) => POS[(s - g.you + 4) % 4];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** 座位資訊：名字、花、副露、手牌（背面或攤開）、收支 */
function seatPanel(s) {
  const st = g.seats[s], pos = posOf(s);
  const box = el('div', `g-seat g-${pos}` + (g.turn === s && g.phase !== 'over' ? ' turn' : ''));
  const tag = el('div', 'g-tag');
  tag.append(el('b', null, SEAT_NAMES[s]), el('span', null, s === g.you ? '你' : relName(s)));
  if (s === 0) tag.appendChild(el('i', 'g-dealer', g.renchan ? `莊・連${g.renchan}` : '莊'));
  box.appendChild(tag);
  if (g.result?.pay) {
    const p = g.result.pay[s];
    box.appendChild(el('div', 'g-pay ' + (p > 0 ? 'plus' : p < 0 ? 'minus' : ''), (p > 0 ? '+' : '') + p));
  }
  if (s !== g.you) {
    const ids = [];
    for (let i = 0; i < 34; i++) for (let k = 0; k < st.hand[i]; k++) ids.push(i);
    const show = reveal || g.phase === 'over';
    const hand = el('div', 'g-hand' + (show ? ' open' : ''));
    if (show) ids.forEach(id => hand.appendChild(tileEl(id, { size: 'xs' })));
    else if (pos === 'top') ids.forEach(() => hand.appendChild(el('i', 'g-back')));
    else hand.appendChild(el('span', 'g-count', `${ids.length} 張`));
    box.appendChild(hand);
  }
  if (st.melds.length) {
    const ms = el('div', 'g-melds');
    for (const m of st.melds) {
      const grp = el('span', 'g-meld');
      m.tiles.forEach((id, i) => grp.appendChild(tileEl(m.concealed && (i === 0 || i === 3) && s !== g.you && !reveal && g.phase !== 'over' ? -1 : id, { size: 'xs' })));
      ms.appendChild(grp);
    }
    box.appendChild(ms);
  }
  if (st.flowers.length) {
    const fl = el('div', 'g-flowers');
    st.flowers.forEach(f => fl.appendChild(tileEl(f, { size: 'xs' })));
    box.appendChild(fl);
  }
  return box;
}

function riverEl(s) {
  const st = g.seats[s];
  const river = el('div', `g-river g-r-${posOf(s)}` + (g.turn === s && g.phase !== 'over' ? ' turn' : ''));
  st.river.forEach((r, i) => {
    const t = tileEl(r.id, { size: 'xs' });
    if (r.claimed) t.classList.add('claimed');
    if (g.lastDiscard && g.lastDiscard.seat === s && i === st.river.length - 1 && !r.claimed) t.classList.add('last');
    river.appendChild(t);
  });
  return river;
}

/** 中央羅盤：四家風位（依你的視角）、輪到誰、牌山剩幾張 */
function compass() {
  const c = el('div', 'g-compass');
  for (let s = 0; s < 4; s++) {
    const w = el('span', `g-w g-w-${posOf(s)}` + (g.turn === s && g.phase !== 'over' ? ' on' : ''), SEAT_NAMES[s]);
    c.appendChild(w);
  }
  const mid = el('div', 'g-mid');
  mid.append(el('b', null, `${SEAT_NAMES[g.roundWind]}風圈`), el('span', null, `剩 ${liveLeft(g)}`));
  c.appendChild(mid);
  return c;
}

function button(label, fn, cls = '') {
  const b = document.createElement('button');
  b.className = 'btn ' + cls; b.textContent = label;
  b.addEventListener('click', fn);
  return b;
}

function renderPrompt() {
  const p = $('#g-prompt');
  p.textContent = '';
  if (g.phase === 'over') {
    const r = g.result;
    const msg = document.createElement('div'); msg.className = 'g-result';
    if (r.type === 'draw') msg.innerHTML = '<b>流局</b>　牌摸完了，沒有人胡。';
    else {
      const winner = r.winner === g.you ? '你' : `${SEAT_NAMES[r.winner]}家（${relName(r.winner)}）`;
      const how = r.type === 'tsumo' ? '自摸' : `胡 ${r.from === g.you ? '你' : relName(r.from)} 打的`;
      const items = r.score?.items.map(([n, k]) => `${n} ${k}`).join('、') || '無台';
      const n = g.renchan | 0;
      const extra = r.dealerExtra ? `；莊家多付 ${r.dealerExtra}（莊家 1 台${n ? `＋連${n}拉${n} ${2 * n} 台` : ''}）` : '';
      msg.innerHTML = `<b>${winner}${how} ${tileName(r.win)}</b>　${items} ＝ <b>${r.tai} 台</b><br>`
        + `<span class="muted">每家付 底 ${g.base} ＋ ${r.tai} 台 ＝ ${g.base + r.tai}${r.type === 'tsumo' ? '（自摸三家都付）' : '（放槍的人付）'}${extra}；你 ${r.pay[g.you] >= 0 ? '+' : ''}${r.pay[g.you]}</span>`;
    }
    if (g.inMatch && match) {
      const keep = r.type === 'draw' || r.winner === 0;
      const note = document.createElement('div'); note.className = 'g-result-next muted';
      note.textContent = match.done ? '四圈打完了！' : keep ? `${r.type === 'draw' ? '流局' : '莊家胡牌'}，${PLAYER[g.mDealer]}連莊。` : `換${PLAYER[match.dealer]}當莊。`;
      msg.appendChild(note);
      p.appendChild(msg);
      if (match.done) { p.appendChild(finalBoard()); p.appendChild(button('🏆 再打四圈', () => startMatch(), 'hot')); }
      else p.appendChild(button(`下一局：${handLabel(match)} ▶`, () => newGame(null, true), 'hot'));
      return;
    }
    p.append(msg, button('再來一局', () => newGame(null)));
    return;
  }
  if (g.phase === 'youclaim' && g.offer) {
    const t = g.lastDiscard.id;
    const lab = document.createElement('span');
    lab.className = 'g-offer'; lab.append(`${relName(g.lastDiscard.seat)}打出 `, tileEl(t, { size: 'xs' }), '：');
    p.appendChild(lab);
    if (g.offer.ron) p.appendChild(button('胡！', () => act(() => youClaim(g, 'ron')), 'hot'));
    if (g.offer.kong) p.appendChild(button('槓', () => act(() => youClaim(g, 'kong'))));
    if (g.offer.pon) p.appendChild(button('碰', () => act(() => youClaim(g, 'pon'))));
    for (const [a, b] of g.offer.chis) {
      const bt = button('吃 ', () => act(() => youClaim(g, `chi:${a},${b}`)));
      [a, t, b].sort((x, y) => x - y).forEach(id => bt.appendChild(tileEl(id, { size: 'xs' })));
      p.appendChild(bt);
    }
    p.appendChild(button('過', () => act(() => youClaim(g, 'pass')), 'ghost'));
    return;
  }
  if (g.phase === 'discard' && g.turn === g.you) {
    if (g.canTsumo) p.appendChild(button('自摸！', () => act(() => youTsumo(g)), 'hot'));
    for (const k of g.kongs) p.appendChild(button(`${k.kind === 'ankan' ? '暗槓' : '加槓'} ${tileName(k.id)}`, () => act(() => youKong(g, k.id))));
    if (sel != null) {
      p.appendChild(button(`打出 ${tileName(sel)}`, () => onHandTap(sel)));
    }
  }
}

export function render() {
  if (!g) return;
  $('#g-info').textContent = `你是${SEAT_NAMES[g.you]}家${g.you === 0 ? '（莊）' : ''}${g.flowersOn ? '・有花' : ''}`;
  renderMatch();
  $('#g-wall').textContent = `牌山剩 ${liveLeft(g)} 張`;
  $('#g-undo').disabled = !history.length;
  const tb = $('#g-table');
  tb.className = 'g-board';
  tb.textContent = '';
  const seat = (k) => (g.you + k) % 4;          // 0 你、1 下家、2 對家、3 上家
  const center = el('div', 'g-center');
  center.append(riverEl(seat(2)), riverEl(seat(3)), compass(), riverEl(seat(1)), riverEl(seat(0)));
  tb.append(seatPanel(seat(2)), seatPanel(seat(3)), center, seatPanel(seat(1)), seatPanel(seat(0)));
  renderPrompt();
  $('#g-log').textContent = g.log.slice(-3).join('　·　');
  if (hooks.state.mode === 'game') $('#hand-hint').textContent = handHint();
}

// ------------------------------------------------------------------ 打四圈
// 四個人坐固定位子：0 你、1 下家、2 對家、3 上家。莊家輪流當，誰當莊誰就是東家。
// 莊家胡牌或流局就連莊；閒家胡就換下家當莊。莊家換滿四次換一圈（東→南→西→北），北風圈打完就結束。
// 這局要等「結束」才記分；按上一步退回去，分數也會還原。
const MATCH_KEY = 'mj_match';
const PLAYER = ['你', '下家', '對家', '上家'];
let match = loadMatch();
function loadMatch() {
  try { const m = JSON.parse(localStorage.getItem(MATCH_KEY) || 'null'); return m && Array.isArray(m.scores) ? m : null; } catch { return null; }
}
function saveMatch() { if (match) localStorage.setItem(MATCH_KEY, JSON.stringify(match)); else localStorage.removeItem(MATCH_KEY); }
const roundOf = (m) => Math.min(3, Math.floor(m.passes / 4));
const handLabel = (m) => `${SEAT_NAMES[roundOf(m)]}風圈 第 ${m.passes % 4 + 1} 局` + (m.renchan ? `・連 ${m.renchan}` : '');
const playerOf = (s) => (s + g.mDealer) % 4;      // 座位（東＝莊）→ 玩家

function startMatch() {
  const s = hooks.settings;
  const dealer = Math.floor(Math.random() * 4);    // 擲骰決定誰先當莊
  match = { dealer, passes: 0, renchan: 0, scores: [0, 0, 0, 0], hands: [], done: false, base: +s.base, flowers: !!s.flowers, prev: null };
  saveMatch();
  hooks.toast(`開始打四圈：擲骰由${PLAYER[dealer]}先當莊`);
  newGame(null, true);
}

function onMatchButton() {
  if (match && !match.done) {
    if (!g?.inMatch) return newGame(null, true);              // 繼續上次沒打完的四圈
    if (!confirm('重新開始打四圈？目前的累計分數會清掉。')) return;
  }
  startMatch();
}

/** 這局結束就記進四圈分數（只記一次） */
function commitHand() {
  if (!g || !g.inMatch || g.phase !== 'over' || g.committed || !match || match.done) return;
  match.prev = null;
  match.prev = JSON.stringify(match);
  const r = g.result, delta = [0, 0, 0, 0];
  if (r.pay) for (let s = 0; s < 4; s++) delta[playerOf(s)] += r.pay[s];
  for (let p = 0; p < 4; p++) match.scores[p] += delta[p];
  const text = r.type === 'draw' ? '流局'
    : `${PLAYER[playerOf(r.winner)]}${r.type === 'tsumo' ? '自摸' : `胡${PLAYER[playerOf(r.from)]}`} ${r.tai} 台`;
  match.hands.push({ label: g.mLabel, dealer: g.mDealer, text, delta });
  if (r.type === 'draw' || r.winner === 0) match.renchan++;
  else { match.renchan = 0; match.dealer = (match.dealer + 1) % 4; match.passes++; }
  if (match.passes >= 16) match.done = true;
  g.committed = true;
  saveMatch();
}

const fmt = (n) => (n > 0 ? '+' : '') + n;

/** 牌桌上方的計分板 */
function renderMatch() {
  const box = $('#g-match'), btn = $('#g-match-btn');
  btn.textContent = match && !match.done ? (g.inMatch ? '🏆 重開四圈' : '🏆 繼續四圈') : '🏆 打四圈';
  if (!g.inMatch || !match) { box.hidden = true; return; }
  box.hidden = false; box.textContent = '';
  const head = el('div', 'gm-head');
  head.append(el('b', null, g.mLabel), el('span', 'muted', `第 ${match.hands.length + (g.committed ? 0 : 1)} 手・莊：${PLAYER[g.mDealer]}`));
  box.appendChild(head);
  const row = el('div', 'gm-scores');
  const last = g.committed ? match.hands[match.hands.length - 1]?.delta : null;
  for (let p = 0; p < 4; p++) {
    const seat = (p - g.mDealer + 4) % 4;
    const c = el('div', 'gm-p' + (p === 0 ? ' me' : '') + (seat === 0 ? ' dealer' : ''));
    c.append(el('span', 'gm-name', `${PLAYER[p]}・${SEAT_NAMES[seat]}`), el('b', 'gm-score ' + (match.scores[p] > 0 ? 'plus' : match.scores[p] < 0 ? 'minus' : ''), fmt(match.scores[p])));
    if (last && last[p]) c.appendChild(el('small', 'gm-delta ' + (last[p] > 0 ? 'plus' : 'minus'), `本局 ${fmt(last[p])}`));
    row.appendChild(c);
  }
  box.appendChild(row);
  if (match.hands.length) {
    const d = el('details', 'gm-log');
    d.appendChild(el('summary', null, `每局紀錄（${match.hands.length}）`));
    const ol = el('ol');
    for (const h of match.hands.slice().reverse()) {
      const li = el('li');
      li.append(el('span', 'gm-l', h.label), el('span', null, h.text), el('span', 'gm-d ' + (h.delta[0] > 0 ? 'plus' : h.delta[0] < 0 ? 'minus' : ''), `你 ${fmt(h.delta[0])}`));
      ol.appendChild(li);
    }
    d.appendChild(ol);
    box.appendChild(d);
  }
}

/** 四圈結束：名次 */
function finalBoard() {
  const box = el('div', 'gm-final');
  box.appendChild(el('b', null, '最終名次'));
  const order = [0, 1, 2, 3].sort((a, b) => match.scores[b] - match.scores[a]);
  const ol = el('ol');
  order.forEach((p) => {
    const li = el('li', p === 0 ? 'me' : '');
    li.append(el('span', null, PLAYER[p]), el('b', match.scores[p] > 0 ? 'plus' : match.scores[p] < 0 ? 'minus' : '', fmt(match.scores[p]) + ' 台'));
    ol.appendChild(li);
  });
  box.appendChild(ol);
  const rank = order.indexOf(0) + 1;
  box.appendChild(el('p', 'muted', `你第 ${rank} 名，共打了 ${match.hands.length} 手。` + (rank === 1 ? '恭喜！' : '')));
  return box;
}
