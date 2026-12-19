// 對局模式：你 + 三家 AI。牌桌顯示、你的操作、上一步、覆盤。
import { tileName } from './engine.js?v=3';
import { tileEl } from './tiles.js?v=3';
import {
  createGame, step, waitingForYou, youDiscard, youTsumo, youKong, youClaim,
  handIds, seenIdsFor, liveLeft, totalDanger, visibleFor, SEAT_NAMES,
} from './table.js?v=3';

let hooks = null;          // 由 app.js 注入：{ state, settings, changed, renderHand, toast }
let g = null, history = [], timer = null, sel = null, reveal = false;
const $ = (s) => document.querySelector(s);

const SPEED = { slow: 700, normal: 350, fast: 120, instant: 0 };
const relName = (s) => ['你', '下家', '對家', '上家'][(s - g.you + 4) % 4];

export function initGame(h) {
  hooks = h;
  // 操作按鈕放在手牌正下方，不用捲動
  document.querySelector('.hand-card').appendChild($('#g-prompt'));
  $('#g-new').addEventListener('click', () => newGame(false));
  $('#g-from').addEventListener('click', () => newGame(true));
  $('#g-undo').addEventListener('click', undo);
  $('#g-reveal').addEventListener('click', () => { reveal = !reveal; $('#g-reveal').classList.toggle('active', reveal); render(); });
}

/** 進入對局分頁：沒有進行中的牌局就開新局 */
export function enterGame() {
  if (!g) newGame(false); else loop();
}
export function leaveGame() { clearTimeout(timer); }

/** 給模擬用：目前牌局（只有在等你操作時才有意義） */
export function snapshotJSON() { return g && waitingForYou(g) && g.phase !== 'over' ? JSON.stringify(g) : null; }

function newGame(fromAnalyzer) {
  const s = hooks.settings;
  const opt = {
    flowers: !!s.flowers, you: +s.seatWind, roundWind: +s.roundWind, base: +s.base,
    defense: s.aiDefense !== false, level: 'strong', seed: (Math.random() * 2 ** 31) | 0,
  };
  try {
    if (fromAnalyzer) {
      const a = hooks.analyzerSnapshot();
      if (!a.hand.length) return hooks.toast('分析頁還沒有手牌');
      opt.from = { hand: a.hand.slice(), melds: a.melds.map(m => m.slice()), seen: a.seen.slice() };
    }
    g = createGame(opt);
  } catch (e) { return hooks.toast(e.message); }
  history = []; sel = null;
  loop();
}

function snapshot() { history.push(JSON.stringify(g)); if (history.length > 200) history.shift(); }
function undo() {
  if (!history.length) return hooks.toast('沒有上一步了');
  g = JSON.parse(history.pop()); sel = null;
  loop();
}

// 推進 AI 直到需要你
function loop() {
  clearTimeout(timer);
  const ms = SPEED[hooks.settings.speed || 'normal'];
  if (ms === 0) { let n = 0; while (n++ < 2000 && step(g)) { /* 瞬間 */ } }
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
  hooks.changed();
}

// ------------------------------------------------------------------ 你的操作
export function onHandTap(id) {
  if (!g || !(g.phase === 'discard' && g.turn === g.you)) return;
  if (sel !== id) { sel = id; hooks.renderHand(); return; }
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
  if (!myTurn) return;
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
  if (g.phase === 'over') return '這局結束了，可以開新局或按「上一步」換個打法。';
  if (g.phase === 'discard' && g.turn === g.you) return '輪到你：點一張牌選取，再點一次打出。圓點是放槍危險度（綠＝安全，紅＝危險）。';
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
function seatBlock(s) {
  const st = g.seats[s];
  const box = document.createElement('div');
  box.className = 'g-seat' + (g.turn === s && g.phase !== 'over' ? ' turn' : '') + (s === g.you ? ' me' : '');
  const head = document.createElement('div'); head.className = 'g-seat-head';
  const name = document.createElement('b');
  name.textContent = `${SEAT_NAMES[s]}家${s === 0 ? '（莊）' : ''}・${relName(s)}`;
  head.appendChild(name);
  if (st.flowers.length) {
    const fl = document.createElement('span'); fl.className = 'g-flowers';
    st.flowers.forEach(f => fl.appendChild(tileEl(f, { size: 'xs' })));
    head.appendChild(fl);
  }
  if (g.result?.pay) {
    const p = g.result.pay[s];
    const pay = document.createElement('span'); pay.className = 'g-pay ' + (p > 0 ? 'plus' : p < 0 ? 'minus' : '');
    pay.textContent = (p > 0 ? '+' : '') + p;
    head.appendChild(pay);
  }
  box.appendChild(head);

  const row = document.createElement('div'); row.className = 'g-row';
  for (const m of st.melds) {
    const grp = document.createElement('span'); grp.className = 'g-meld';
    m.tiles.forEach((id, i) => grp.appendChild(tileEl(m.concealed && (i === 0 || i === 3) && s !== g.you && !reveal && g.phase !== 'over' ? -1 : id, { size: 'xs' })));
    row.appendChild(grp);
  }
  if (s !== g.you) {
    const hand = document.createElement('span'); hand.className = 'g-hidden';
    const show = reveal || g.phase === 'over';
    const ids = [];
    for (let i = 0; i < 34; i++) for (let k = 0; k < st.hand[i]; k++) ids.push(i);
    if (show) ids.forEach(id => hand.appendChild(tileEl(id, { size: 'xs' })));
    else { const n = document.createElement('span'); n.className = 'muted g-count'; n.textContent = `${ids.length} 張`; head.insertBefore(n, head.children[1] || null); }
    if (show) row.appendChild(hand);
  }
  box.appendChild(row);

  const river = document.createElement('div'); river.className = 'g-river';
  st.river.forEach((r, i) => {
    const el = tileEl(r.id, { size: 'xs' });
    if (r.claimed) el.classList.add('claimed');
    if (g.lastDiscard && g.lastDiscard.seat === s && i === st.river.length - 1 && !r.claimed) el.classList.add('last');
    river.appendChild(el);
  });
  box.appendChild(river);
  return box;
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
      msg.innerHTML = `<b>${winner}${how} ${tileName(r.win)}</b>　${items} ＝ <b>${r.tai} 台</b><br>`
        + `<span class="muted">每家付 底 ${g.base} ＋ ${r.tai} 台 ＝ ${g.base + r.tai}${r.type === 'tsumo' ? '（自摸三家都付）' : '（放槍的人付）'}；你 ${r.pay[g.you] >= 0 ? '+' : ''}${r.pay[g.you]}</span>`;
    }
    p.append(msg, button('再來一局', () => newGame(false)));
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
  const ri = $('#g-info');
  ri.textContent = `${SEAT_NAMES[g.roundWind]}風圈・你是${SEAT_NAMES[g.you]}家${g.flowersOn ? '・有花' : ''}`;
  $('#g-wall').textContent = `牌山剩 ${liveLeft(g)} 張`;
  $('#g-undo').disabled = !history.length;
  const tb = $('#g-table');
  tb.textContent = '';
  for (const k of [2, 3, 1, 0]) tb.appendChild(seatBlock((g.you + k) % 4));   // 對家、上家、下家、你
  renderPrompt();
  $('#g-log').textContent = g.log.slice(-4).join('　·　');
  if (hooks.state.mode === 'game') $('#hand-hint').textContent = handHint();
}
