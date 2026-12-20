import { parseTiles, formatTiles, toCounts, tileName, shanten, analyzeDiscards, compareRows } from './engine.js?v=8';
import { analyze } from './analyze.js?v=8';
import { DEFAULT_RULES, WIND_NAMES } from './scoring.js?v=8';
import * as game from './game.js?v=8';
import { tileEl } from './tiles.js?v=8';

// ------------------------------------------------------------------ 狀態
const state = {
  hand: [],          // 牌 id，依加入順序（最後一張視為摸進的牌）
  melds: [],         // [[id,id,id], ...]
  meldDraft: [],     // 副露輸入中的未完成組
  seen: [],          // 已見牌
  target: 'hand',    // 調色盤點擊加到哪裡
  mode: 'game',      // game（對局）| setup（自訂牌局：輸入手牌、看分析）
};
const stats = JSON.parse(localStorage.getItem('mj_quiz_stats') || '{"n":0,"ok":0,"streak":0,"best":0}');
// 規則與模擬設定（存在瀏覽器）
const settings = Object.assign({ ...DEFAULT_RULES, sim: true, flowers: false, aiDefense: true, speed: 'normal', hint: 'on' }, JSON.parse(localStorage.getItem('mj_settings') || '{}'));
// 莊家固定是東家：門風選東就是莊
// 提示：on＝打之前就顯示；after＝打完才告訴你打得好不好；off＝不顯示
const hintOn = () => state.mode === 'setup' || settings.hint === 'on';
// 對局中照牌局的場況（打四圈會換風、連莊）；分析模式照設定
const rules = () => ({ roundWind: +settings.roundWind, seatWind: +settings.seatWind, dealer: +settings.seatWind === 0, base: +settings.base,
  ...(state.mode === 'game' ? game.gameWinds() || {} : {}) });

const $ = (s) => document.querySelector(s);
const SHANTEN_TXT = ['聽牌', '一向聽', '二向聽', '三向聽', '四向聽', '五向聽', '六向聽', '七向聽', '八向聽'];
// 向聽、進張、二階都相同視為同分
const sameScore = (a, b) => a.shanten === b.shanten && a.total === b.total && Math.abs((a.second?.avg ?? 0) - (b.second?.avg ?? 0)) < 1e-9;
const shTxt = (s) => (s < 0 ? '胡牌' : SHANTEN_TXT[s] || `${s} 向聽`);

// ------------------------------------------------------------------ 計數
function usedCounts() {
  const c = new Array(34).fill(0);
  for (const id of state.hand) c[id]++;
  for (const g of state.melds) for (const id of g) c[id]++;
  for (const id of state.meldDraft) c[id]++;
  for (const id of state.seen) c[id]++;
  return c;
}
const baseSize = () => 16 - 3 * state.melds.length;

// ------------------------------------------------------------------ Worker（不支援時退回主執行緒）
let worker = null, reqSeq = 0;
try {
  worker = new Worker(new URL('./worker.js?v=8', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => onResult(e.data);
  worker.onerror = () => { worker = null; };
} catch { worker = null; }

// 副露 + 場上牌：自己看得到、不在手上的牌
function seenCounts() {
  const c = new Array(34).fill(0);
  for (const g of state.melds) for (const id of g) c[id]++;
  for (const id of state.seen) c[id]++;
  return c;
}

function compute() {
  const n = state.hand.length, b = baseSize();
  stopSim();
  applyHintVisibility();
  if (state.mode === 'game' && settings.hint === 'off') { lastResult = null; return; }
  const req = {
    reqId: ++reqSeq,
    counts: toCounts(state.hand),
    meldGroups: state.melds.map(g => g.slice()),
    seen: seenCounts(),
    mode: n === b + 1 ? 'discard' : 'wait',
    drawn: n === b + 1 ? state.hand[n - 1] : null,
    rules: rules(),
  };
  if (n !== b && n !== b + 1) { renderNeedMore(n, b); return; }
  $('#status').textContent = '計算中…';
  if (worker) worker.postMessage(req);
  else setTimeout(() => {
    const t0 = performance.now();
    const result = analyze(req);
    onResult({ reqId: req.reqId, mode: req.mode, result, ms: performance.now() - t0 });
  }, 0);
}

let lastResult = null;
function onResult({ reqId, mode, result, ms }) {
  if (reqId !== reqSeq) return;            // 只顯示最新一次
  lastResult = { mode, result };
  $('#status').textContent = `${ms < 1 ? '<1' : Math.round(ms)} ms`;
  if (mode === 'discard') renderDiscards(result); else renderWait(result);
  renderHand();
  maybeStartSim();
}

/** 依提示設定顯示／隱藏分析卡與模擬卡 */
function applyHintVisibility() {
  const show = hintOn();
  $('.result-card').hidden = !show;
  if (!show) $('#sim-card').hidden = true;
  document.querySelectorAll('.hint-btn').forEach(b => b.classList.toggle('active', b.dataset.hint === settings.hint));
}

// ------------------------------------------------------------------ 渲染：手牌與輸入
// 手牌排版：放得下就一排；放不下就平均分成兩排（例如 9＋8），不要剩幾張孤零零掉到下一行
function fitHand() {
  const el = $('#hand');
  const n = el.children.length;
  if (!n) return;
  const cs = getComputedStyle(el);
  const W = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  if (W <= 0) return;
  const GAP = 3, extra = el.querySelector('.drawn') ? 10 : 0, MAX = 52, MIN1 = 34;
  const widthFor = (perRow) => (W - (perRow - 1) * GAP - extra) / perRow - 0.5;
  let tw = widthFor(n);
  if (tw < MIN1) tw = widthFor(Math.ceil(n / 2));
  el.style.setProperty('--tw', Math.min(MAX, Math.floor(tw * 10) / 10) + 'px');
}
if (window.ResizeObserver) new ResizeObserver(() => fitHand()).observe(document.getElementById('hand'));

function renderHand() {
  const handEl = $('#hand');
  handEl.textContent = '';
  const b = baseSize();
  const hasDrawn = state.hand.length === b + 1;
  const drawn = hasDrawn ? state.hand[state.hand.length - 1] : null;
  const rest = hasDrawn ? state.hand.slice(0, -1) : state.hand.slice();
  rest.sort((a, c) => a - c);
  const order = hasDrawn ? [...rest, drawn] : rest;
  const bestIds = new Set();
  if (lastResult?.mode === 'discard' && lastResult.result.rows.length) {
    const top = lastResult.result.rows[0];
    for (const r of lastResult.result.rows) if (sameScore(r, top)) bestIds.add(r.discard);
  }
  const showBest = hintOn();
  let markedDrawn = false;
  const items = [];
  order.forEach((id, i) => {
    const el = tileEl(id, { size: 'lg', tag: 'button' });
    el.setAttribute('aria-label', (state.mode === 'setup' ? '移除 ' : '打出 ') + tileName(id));
    if (hasDrawn && i === order.length - 1 && !markedDrawn) { el.classList.add('drawn'); markedDrawn = true; }
    if (showBest && bestIds.has(id)) el.classList.add('best');
    el.addEventListener('click', () => onHandClick(id, i, order));
    handEl.appendChild(el);
    items.push({ el, id });
  });
  fitHand();
  if (state.mode === 'game') { game.decorateHand(items); $('#hand-hint').textContent = game.handHint(); }
  $('#hand-count').textContent = `${state.hand.length} / ${b + 1} 張` + (state.melds.length ? `（副露 ${state.melds.length} 組）` : '');

  const mRow = $('#melds-row'), mEl = $('#melds');
  mEl.textContent = '';
  const groups = [...state.melds, ...(state.meldDraft.length ? [state.meldDraft] : [])];
  mRow.hidden = !groups.length;
  groups.forEach((g, gi) => {
    const wrap = document.createElement('button');
    wrap.className = 'group';
    wrap.title = '點一下移除這組';
    g.forEach(id => wrap.appendChild(tileEl(id, { size: 'sm' })));
    wrap.addEventListener('click', () => {
      if (gi < state.melds.length) state.melds.splice(gi, 1); else state.meldDraft = [];
      changed();
    });
    mEl.appendChild(wrap);
  });

  const sRow = $('#seen-row'), sEl = $('#seen');
  sEl.textContent = '';
  sRow.hidden = !state.seen.length || state.mode === 'game';   // 對局時牌河已顯示在牌桌上
  [...state.seen].sort((a, c) => a - c).forEach(id => {
    const el = tileEl(id, { size: 'xs', tag: 'button' });
    el.addEventListener('click', () => { state.seen.splice(state.seen.indexOf(id), 1); changed(); });
    sEl.appendChild(el);
  });
}

function renderPalette() {
  const pal = $('#palette');
  pal.textContent = '';
  const used = usedCounts();
  const rows = [[0, 9], [9, 18], [18, 27], [27, 34]];
  rows.forEach(([a, b], ri) => {
    const row = document.createElement('div');
    row.className = 'row' + (ri === 3 ? ' honor' : '');
    for (let id = a; id < b; id++) {
      const left = 4 - used[id];
      const el = tileEl(id, { size: 'md', tag: 'button', badge: left < 4 ? left : null });
      el.disabled = left <= 0;
      el.addEventListener('click', () => addTile(id));
      row.appendChild(el);
    }
    pal.appendChild(row);
  });
}

// ------------------------------------------------------------------ 渲染：結果
function effTiles(tiles) {
  const box = document.createElement('div');
  box.className = 'eff';
  for (const t of tiles) {
    const item = document.createElement('span');
    item.className = 'eff-item';
    item.appendChild(tileEl(t.id, { size: 'xs', title: `${tileName(t.id)} 剩 ${t.left} 張` }));
    const n = document.createElement('b');
    n.textContent = t.left;
    item.appendChild(n);
    box.appendChild(item);
  }
  return box;
}

// 聽牌台數：「四萬 2/4 台」＝放槍 2 台、自摸 4 台
function taiLine(tai) {
  const div = document.createElement('div');
  div.className = 'tai-line';
  const lab = document.createElement('span'); lab.className = 'muted'; lab.textContent = '台數（放槍／自摸）';
  div.appendChild(lab);
  for (const t of tai) {
    const it = document.createElement('span'); it.className = 'tai-item';
    it.appendChild(tileEl(t.id, { size: 'xs' }));
    const b = document.createElement('b'); b.textContent = `${t.ron?.tai ?? 0}／${t.tsumo?.tai ?? 0}`;
    it.title = '放槍：' + (t.ron?.items.map(([n, k]) => `${n} ${k}`).join('、') || '無') + '\n自摸：' + (t.tsumo?.items.map(([n, k]) => `${n} ${k}`).join('、') || '無');
    it.appendChild(b);
    div.appendChild(it);
  }
  return div;
}

function taiBreakdown(sc) {
  if (!sc) return '';
  return sc.items.length ? sc.items.map(([n, k]) => `${n} ${k}`).join('、') + ` ＝ <b>${sc.tai} 台</b>` : '0 台';
}

function renderDiscards(res) {
  const ol = $('#rows');
  ol.textContent = '';
  const top = res.rows[0];
  const maxTotal = Math.max(1, ...res.rows.map(r => r.total));
  const sum = $('#summary');
  if (res.shanten === -1) {
    sum.innerHTML = '<span class="big">胡牌！</span>這手牌已經組成 5 面子 + 1 雀頭。'
      + (res.win ? `<div class="win-tai">自摸：${taiBreakdown(res.win.tsumo)}<br>放槍：${taiBreakdown(res.win.ron)}</div>` : '');
  } else {
    sum.innerHTML = '';
    const big = document.createElement('span'); big.className = 'big'; big.textContent = shTxt(res.shanten);
    sum.append(big, `目前手牌。建議打 `);
    sum.appendChild(tileEl(top.discard, { size: 'xs' }));
    const ties = res.rows.filter(r => r !== top && sameScore(r, top)).map(r => tileName(r.discard));
    sum.append(` ${tileName(top.discard)}${ties.length ? `（與 ${ties.join('、')} 同分）` : ''}，${top.shanten === 0 ? `聽 ${top.kinds} 種 ${top.total} 張` : `有效進張 ${top.kinds} 種 ${top.total} 張`}。`);
  }
  ol.hidden = false;

  let rank = 0, prev = null;
  res.rows.forEach((r, i) => {
    if (!prev || !sameScore(prev, r)) rank = i + 1;
    prev = r;
    const li = document.createElement('li');
    li.className = 'row' + (i === 0 ? ' top1' : '');
    const rk = document.createElement('span'); rk.className = 'rank'; rk.textContent = rank;
    const t = tileEl(r.discard, { size: 'md' });
    const st = document.createElement('div'); st.className = 'stats';
    const pill = document.createElement('span');
    pill.className = 'pill' + (r.shanten === 0 ? ' tenpai' : '') + (r.worse ? ' worse' : '');
    pill.textContent = r.worse ? `退向聽 · ${shTxt(r.shanten)}` : shTxt(r.shanten);
    const tot = document.createElement('span'); tot.className = 'num';
    tot.innerHTML = `${r.total}<small>張 / ${r.kinds} 種${r.shanten === 0 ? '（聽）' : ''}</small>`;
    st.append(pill, tot);
    if (r.second) {
      const s2 = document.createElement('span'); s2.className = 'muted';
      s2.textContent = `改良後平均 ${r.second.avg.toFixed(1)} 張`;
      s2.title = '摸進有效牌、再打出最佳的一張後，下一階段的平均進張（以剩餘張數加權）';
      st.append(s2);
    }
    const bar = document.createElement('div'); bar.className = 'bar';
    bar.innerHTML = `<i style="width:${(r.total / maxTotal * 100).toFixed(1)}%"></i>`;
    li.append(rk, t, st);
    const spacer = document.createElement('span');
    li.append(spacer, document.createElement('span'), bar);
    if (r.tiles.length) li.appendChild(effTiles(r.tiles));
    if (r.tai?.length) li.appendChild(taiLine(r.tai));
    ol.appendChild(li);
  });
}

function renderWait(res) {
  const ol = $('#rows');
  ol.textContent = '';
  ol.hidden = false;
  const sum = $('#summary');
  sum.textContent = '';
  const big = document.createElement('span'); big.className = 'big'; big.textContent = shTxt(res.shanten);
  sum.appendChild(big);
  if (!res.ukeire) { sum.append('這手牌張數已達胡牌型。'); return; }
  const u = res.ukeire;
  sum.append(res.shanten === 0 ? `聽 ${u.tiles.length} 種，共 ${u.total} 張：` : `有效進張 ${u.tiles.length} 種，共 ${u.total} 張：`);
  sum.appendChild(effTiles(u.tiles));
  if (res.tai?.length) sum.appendChild(taiLine(res.tai));
  const p = document.createElement('div'); p.className = 'muted'; p.style.marginTop = '0.4rem';
  p.textContent = '再加入一張摸到的牌（共 ' + (baseSize() + 1) + ' 張）就能分析該打哪張。';
  sum.appendChild(p);
}

function renderNeedMore(n, b) {
  lastResult = null;
  $('#sim-card').hidden = true;
  $('#status').textContent = '';
  $('#rows').textContent = '';
  const s = $('#summary');
  if (n === 0) s.innerHTML = `<div class="empty">點下方牌面輸入手牌，或用代碼一次貼上。<br>${b} 張看聽牌與進張，${b + 1} 張（含剛摸進的牌）看該打哪張。也可以按 🎲 隨機。</div>`;
  else if (n < b) s.innerHTML = `<div class="empty">還差 <b>${b - n}</b> 張。手牌需要 ${b} 張（看聽牌與進張）或 ${b + 1} 張（看何切）。</div>`;
  else s.innerHTML = `<div class="empty">手牌多了 <b>${n - b - 1}</b> 張（目前副露 ${state.melds.length} 組，最多 ${b + 1} 張）。</div>`;
  renderHand();
}

// ------------------------------------------------------------------ 互動
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.tm); toast.tm = setTimeout(() => t.classList.remove('show'), 1800);
}

function addTile(id) {
  if (usedCounts()[id] >= 4) return toast(`${tileName(id)} 已經 4 張了`);
  if (state.target === 'hand') {
    if (state.hand.length >= baseSize() + 1) return toast(`手牌最多 ${baseSize() + 1} 張`);
    state.hand.push(id);
  } else if (state.target === 'meld') {
    if (state.melds.length >= 5) return toast('最多 5 組副露');
    state.meldDraft.push(id);
    if (state.meldDraft.length === 3) {
      const g = state.meldDraft.slice().sort((a, b) => a - b);
      const ok = (g[0] === g[1] && g[1] === g[2]) || (g[0] < 27 && Math.floor(g[0] / 9) === Math.floor(g[2] / 9) && g[1] === g[0] + 1 && g[2] === g[0] + 2);
      if (!ok) { state.meldDraft = []; return changed(), toast('副露需為順子或刻子（槓請用代碼輸入 4 張）'); }
      state.melds.push(g); state.meldDraft = [];
      while (state.hand.length > baseSize() + 1) state.hand.pop();
    }
  } else {
    state.seen.push(id);
  }
  changed();
}

function onHandClick(id, i, order) {
  if (state.mode === 'game') { game.onHandTap(id); return; }
  const idx = state.hand.lastIndexOf(id);
  if (idx >= 0) state.hand.splice(idx, 1);
  changed();
}

function changed() {
  renderPalette();
  syncCode();
  updateHash();
  compute();
}

function syncCode() {
  const el = $('#code');
  if (document.activeElement === el) return;
  if (state.target === 'hand') el.value = formatTiles(state.hand);
  else if (state.target === 'meld') el.value = state.melds.map(g => formatTiles(g)).join(' ');
  else el.value = formatTiles(state.seen);
}

function applyCode() {
  const raw = $('#code').value.trim();
  try {
    if (state.target === 'meld') {
      const groups = raw ? raw.split(/\s+/).map(parseTiles) : [];
      for (const g of groups) if (g.length < 3 || g.length > 4) throw new Error('每組副露需 3 或 4 張');
      if (groups.length > 5) throw new Error('最多 5 組副露');
      state.melds = groups.map(g => g.sort((a, b) => a - b));
      state.meldDraft = [];
    } else {
      const ids = parseTiles(raw);
      if (state.target === 'hand') {
        if (ids.length > baseSize() + 1) throw new Error(`手牌最多 ${baseSize() + 1} 張，收到 ${ids.length} 張`);
        state.hand = ids;
      } else state.seen = ids;
    }
    const used = usedCounts();
    const over = used.findIndex(x => x > 4);
    if (over >= 0) throw new Error(`${tileName(over)} 超過 4 張`);
    $('#code').blur();
    changed();
  } catch (err) { toast(err.message); }
}

// ------------------------------------------------------------------ 網址分享
function updateHash() {
  if (state.mode !== 'setup') return;
  const p = new URLSearchParams();
  if (state.hand.length) p.set('h', state.hand.map(id => formatTiles([id])).join(''));
  if (state.melds.length) p.set('f', state.melds.map(g => formatTiles(g)).join('_'));
  if (state.seen.length) p.set('v', formatTiles(state.seen));
  history.replaceState(null, '', p.toString() ? '#' + p.toString() : location.pathname);
}

function loadHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  try {
    if (p.get('f')) state.melds = p.get('f').split('_').map(parseTiles);
    if (p.get('h')) state.hand = parseTiles(p.get('h'));
    if (p.get('v')) state.seen = parseTiles(p.get('v'));
  } catch { /* 忽略錯誤的網址 */ }
}

// ------------------------------------------------------------------ 練習模式
// 先隨機組一手胡牌型再換掉幾張，得到 1–3 向聽、具判斷價值的題目
function quizHand() {
  for (let tries = 0; tries < 200; tries++) {
    const c = new Array(34).fill(0);
    for (let g = 0; g < 5; g++) {
      if (Math.random() < 0.65) { const s = Math.floor(Math.random() * 3), n = Math.floor(Math.random() * 7); for (let k = 0; k < 3; k++) c[s * 9 + n + k]++; }
      else c[Math.floor(Math.random() * 34)] += 3;
    }
    c[Math.floor(Math.random() * 34)] += 2;
    if (c.some(x => x > 4)) continue;
    const k = 2 + Math.floor(Math.random() * 3);
    for (let j = 0; j < k; j++) {
      let x; do { x = Math.floor(Math.random() * 34); } while (!c[x]);
      c[x]--;
      let y; do { y = Math.floor(Math.random() * 34); } while (c[y] >= 4);
      c[y]++;
    }
    const s = shanten(c);
    if (s < 1 || s > 3) continue;
    const res = analyzeDiscards(c.slice(), {});
    const top = res.rows[0];
    const bestCount = res.rows.filter(r => r.shanten === top.shanten && r.total === top.total).length;
    const distinct = new Set(res.rows.map(r => `${r.shanten}/${r.total}`)).size;
    if (bestCount > 2 || distinct < 4) continue;      // 太多並列或選項差異太小就重抽
    const ids = [];
    for (let i = 0; i < 34; i++) for (let n = 0; n < c[i]; n++) ids.push(i);
    // 隨機挑一張當作「剛摸進的牌」放到最後
    const drawIdx = Math.floor(Math.random() * ids.length);
    const [d] = ids.splice(drawIdx, 1);
    ids.push(d);
    return ids;
  }
  return null;
}

// ------------------------------------------------------------------ 「打完才看」：打牌後的回饋
/** game.js 在你打牌之前呼叫：用目前的牌效分析評分，並看危險度 */
function judgeDiscard(id, danger) {
  if (settings.hint !== 'after' || lastResult?.mode !== 'discard') return;
  const rows = lastResult.result.rows;
  const top = rows[0], mine = rows.find(r => r.discard === id);
  if (!mine) return;
  const correct = sameScore(mine, top);
  const rank = rows.filter(r => compareRows(r, mine) < 0 && !sameScore(r, mine)).length + 1;
  stats.n++; if (correct) { stats.ok++; stats.streak++; stats.best = Math.max(stats.best, stats.streak); } else stats.streak = 0;
  localStorage.setItem('mj_quiz_stats', JSON.stringify(stats));
  const fb = $('#g-feedback');
  fb.textContent = '';
  const tag = document.createElement('span');
  tag.className = correct ? 'ok' : 'ng';
  tag.textContent = correct ? '✓ 牌效最佳' : `✗ 牌效第 ${rank} 名`;
  fb.append(tag, ' ');
  fb.append(correct ? `打 ${tileName(id)}，${shTxt(mine.shanten)}、進張 ${mine.total} 張。`
    : `打 ${tileName(id)} 進張 ${mine.total} 張${mine.worse ? '（退向聽）' : ''}；最佳是打 ${tileName(top.discard)}，進張 ${top.total} 張。`);
  if (danger && danger.mine >= 0.35 && danger.mine - danger.min >= 0.25) {
    const w = document.createElement('div'); w.className = 'warn';
    w.textContent = `⚠ 這張放槍危險度約 ${Math.round(danger.mine * 100)}%，最安全的是 ${tileName(danger.safest)}（約 ${Math.round(danger.min * 100)}%）。`;
    fb.appendChild(w);
  }
  const sc = document.createElement('div'); sc.className = 'muted';
  sc.textContent = `正確率 ${Math.round(stats.ok / stats.n * 100)}%（${stats.ok}/${stats.n}）· 連對 ${stats.streak} · 最佳 ${stats.best}`;
  fb.appendChild(sc);
  fb.appendChild(afterAnalysis(rows, id));
}

// 「打完看」：把剛才那一手每種打法排出來（牌效排序），你打的那張標出來
function afterAnalysis(rows, mineId) {
  const box = document.createElement('details');
  box.className = 'fb-ana';
  box.open = true;
  const sm = document.createElement('summary');
  sm.textContent = '📊 剛才這一手的分析';
  box.appendChild(sm);
  const top = rows[0];
  const shown = rows.slice(0, 6);
  const mineRow = rows.find(r => r.discard === mineId);
  if (mineRow && !shown.includes(mineRow)) shown.push(mineRow);
  const maxTotal = Math.max(1, ...shown.map(r => r.total));
  const list = document.createElement('div');
  list.className = 'fb-rows';
  let rank = 0, prev = null;
  rows.forEach((r, i) => {
    if (!prev || !sameScore(prev, r)) rank = i + 1;
    prev = r;
    if (!shown.includes(r)) return;
    const row = document.createElement('div');
    const isBest = sameScore(r, top), isMine = r.discard === mineId;
    row.className = 'fb-row' + (isBest ? ' best' : '') + (isMine ? ' mine' : '');
    const rk = document.createElement('span'); rk.className = 'fb-rk'; rk.textContent = rank;
    const t = tileEl(r.discard, { size: 'sm' });
    const info = document.createElement('div'); info.className = 'fb-info';
    const l1 = document.createElement('div');
    l1.innerHTML = `<b>打${tileName(r.discard)}</b>`
      + `<span class="pill${r.shanten === 0 ? ' tenpai' : ''}${r.worse ? ' worse' : ''}">${r.worse ? '退向聽・' : ''}${shTxt(r.shanten)}</span>`
      + `<span class="fb-n">${r.total}<small> 張／${r.kinds} 種</small></span>`
      + (r.second ? `<span class="fb-2">改良 ${r.second.avg.toFixed(1)}</span>` : '')
      + (isMine ? '<span class="fb-tag me">你打的</span>' : '') + (isBest ? '<span class="fb-tag ok">最佳</span>' : '');
    const bar = document.createElement('div'); bar.className = 'fb-bar';
    bar.innerHTML = `<i style="width:${(r.total / maxTotal * 100).toFixed(1)}%"></i>`;
    info.append(l1, bar);
    row.append(rk, t, info);
    list.appendChild(row);
  });
  box.appendChild(list);
  if (top.tiles?.length) {
    const eff = document.createElement('div'); eff.className = 'fb-eff';
    eff.append(`最佳打法（打${tileName(top.discard)}）等的牌：`);
    for (const { id, left } of top.tiles) {
      const w = document.createElement('span'); w.className = 'fb-w';
      w.appendChild(tileEl(id, { size: 'xs' }));
      w.append(`×${left}`);
      eff.appendChild(w);
    }
    box.appendChild(eff);
  }
  const note = document.createElement('p'); note.className = 'fb-note';
  note.textContent = '排序：先比向聽，再比有效進張，再比改良（二階）。這是「牌效」最佳，沒有算台數和對手；想看含防守、台數的整局期望，到設定勾「模擬打完整局」。';
  box.appendChild(note);
  return box;
}

// ------------------------------------------------------------------ 模式：對局 ⇄ 自訂牌局
function setMode(mode) {
  if (state.mode === mode) return;
  if (state.mode === 'game') game.leaveGame();
  state.mode = mode;
  $('#game-card').hidden = mode !== 'game';
  $('#input-card').hidden = mode !== 'setup';
  document.body.classList.toggle('in-game', mode === 'game');
  $('#hand-title').textContent = mode === 'game' ? '你的手牌' : '自訂手牌';
  $('#hand-hint').textContent = mode === 'setup' ? '點下方牌面加入手牌；點手牌可移除。最右邊隔開的是摸進的牌。' : '';
  $('#g-feedback').textContent = '';
  if (mode === 'game') game.enterGame();
  else {
    if (setupSaved) { state.hand = setupSaved.hand; state.melds = setupSaved.melds; state.seen = setupSaved.seen; }
    state.meldDraft = [];
    changed();
  }
}
let setupSaved = null;
const snapSetup = () => ({ hand: state.hand.slice(), melds: state.melds.map(m => m.slice()), seen: state.seen.slice() });

// ------------------------------------------------------------------ 胡牌率模擬
let simWorker = null, simSeq = 0;
function stopSim() {
  if (simWorker) { simWorker.terminate(); simWorker = null; }
  simSeq++;
}

function maybeStartSim() {
  const card = $('#sim-card');
  const hide = (msg) => { card.hidden = !msg; if (msg) { $('#sim-status').textContent = msg; $('#sim-rows').textContent = ''; } };
  if (!settings.sim || !lastResult) return hide('');
  if (!hintOn()) return hide('');
  const { mode, result } = lastResult;
  let cands;
  if (mode === 'discard') {
    if (result.shanten === -1) return hide('');
    // 依牌效排名取前 5 個不同的打法
    cands = result.rows.slice(0, 5).map(r => r.discard);
  } else {
    if (result.shanten < 0) return hide('');
    cands = [-1];
  }
  if (typeof Worker === 'undefined') return hide('這個瀏覽器不支援背景執行緒，無法模擬。');
  const gameJSON = state.mode === 'game' ? game.snapshotJSON() : null;
  if (state.mode === 'game' && !gameJSON) return hide('');
  card.hidden = false;
  stopSim();
  const myId = ++simSeq;
  $('#sim-status').textContent = '模擬中…';
  $('#sim-rows').textContent = '';
  try {
    simWorker = new Worker(new URL('./sim-worker.js?v=8', import.meta.url), { type: 'module' });
  } catch { return hide('無法啟動模擬。'); }
  simWorker.onmessage = (e) => { if (myId === simSeq) renderSim(e.data); };
  simWorker.postMessage({
    reqId: myId, cands, seed: 20261219, target: 300, budgetMs: 9000,
    game: gameJSON,
    from: { hand: state.hand.slice(), melds: state.melds.map(g => g.slice()), seen: state.seen.slice() },
    opts: { you: +settings.seatWind, roundWind: +settings.roundWind, flowers: !!settings.flowers, base: +settings.base, defense: settings.aiDefense !== false },
  });
}

function renderSim({ results, done, target, final, error }) {
  if (error) { $('#sim-status').textContent = '模擬失敗：' + error; return; }
  const n = results[0].trials;
  $('#sim-status').textContent = `${final ? '' : '模擬中… '}每種打法 ${n} 局${final ? '' : `（${Math.round(done / target * 100)}%）`}`;
  const rows = results.map(r => {
    const p = r.wins / r.trials, ev = r.gain / r.trials;
    const sd = Math.sqrt(Math.max(0, r.gain2 / r.trials - ev * ev));
    return { ...r, p, deal: r.dealIn / r.trials, avgTai: r.wins ? r.taiSum / r.wins : 0, ev, evErr: 1.96 * sd / Math.sqrt(r.trials) };
  }).sort((a, b) => b.ev - a.ev);
  const box = $('#sim-rows');
  box.textContent = '';
  const maxP = Math.max(0.01, ...rows.map(r => r.p));
  rows.forEach((r, i) => {
    const li = document.createElement('li');
    li.className = 'sim-row' + (i === 0 && rows.length > 1 ? ' top1' : '');
    if (r.id >= 0) li.appendChild(tileEl(r.id, { size: 'md' }));
    else { const t = document.createElement('span'); t.className = 'muted'; t.textContent = '目前手牌'; li.appendChild(t); }
    const st = document.createElement('div'); st.className = 'sim-stats';
    st.innerHTML = `<span class="num">${(r.p * 100).toFixed(0)}<small>% 胡</small></span>`
      + `<span class="deal">放槍 ${(r.deal * 100).toFixed(0)}%</span>`
      + `<span class="muted">自摸 ${(r.tsumo / r.trials * 100).toFixed(0)}% · 平均 ${r.avgTai.toFixed(1)} 台 · 流局 ${(r.draw / r.trials * 100).toFixed(0)}%</span>`
      + `<span class="ev ${r.ev < 0 ? 'neg' : ''}">期望 ${r.ev >= 0 ? '+' : ''}${r.ev.toFixed(1)}<small> ±${r.evErr.toFixed(1)} 台／局</small></span>`;
    const bar = document.createElement('div'); bar.className = 'bar';
    bar.innerHTML = `<i style="width:${(r.p / maxP * 100).toFixed(1)}%"></i>`;
    li.append(st, bar);
    box.appendChild(li);
  });
}

function bindSettings() {
  const f = $('#settings');
  const wind = (sel) => WIND_NAMES.map((w, i) => `<option value="${i}">${w}</option>`).join('');
  $('#set-round').innerHTML = wind(); $('#set-seat').innerHTML = wind();
  $('#set-round').value = settings.roundWind; $('#set-seat').value = settings.seatWind;
  $('#set-base').value = settings.base;
  $('#set-sim').checked = !!settings.sim;
  $('#set-flowers').checked = !!settings.flowers; $('#set-defense').checked = settings.aiDefense !== false; $('#set-speed').value = settings.speed;
  f.addEventListener('change', () => {
    settings.roundWind = +$('#set-round').value; settings.seatWind = +$('#set-seat').value;
    settings.base = +$('#set-base').value;
    settings.sim = $('#set-sim').checked;
    settings.flowers = $('#set-flowers').checked; settings.aiDefense = $('#set-defense').checked; settings.speed = $('#set-speed').value;
    localStorage.setItem('mj_settings', JSON.stringify(settings));
    compute();
  });
}

// ------------------------------------------------------------------ 綁定
document.querySelectorAll('.target').forEach(b => b.addEventListener('click', () => {
  state.target = b.dataset.target;
  document.querySelectorAll('.target').forEach(x => x.classList.toggle('active', x === b));
  $('#code').placeholder = { hand: '代碼：123m456p789s1122z', meld: '副露：123m 555z（空白分組）', seen: '場上牌：19m19p19s1234567z' }[state.target];
  syncCode();
}));
document.querySelectorAll('.hint-btn').forEach(b => b.addEventListener('click', () => {
  settings.hint = b.dataset.hint;
  localStorage.setItem('mj_settings', JSON.stringify(settings));
  $('#g-feedback').textContent = '';
  if (state.mode === 'game') game.refresh(); else compute();
  toast({ on: '提示：打之前就顯示建議', after: '提示：打完才告訴你打得好不好', off: '提示：關閉' }[settings.hint]);
}));
$('#setup-start').addEventListener('click', () => { setupSaved = snapSetup(); if (game.startFrom(setupSaved)) setMode('game'); });
$('#setup-back').addEventListener('click', () => { setupSaved = snapSetup(); setMode('game'); });
$('#apply').addEventListener('click', applyCode);
$('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCode(); } });
$('#clear').addEventListener('click', () => {
  if (state.target === 'hand') state.hand = [];
  else if (state.target === 'meld') { state.melds = []; state.meldDraft = []; }
  else state.seen = [];
  changed();
});
$('#random').addEventListener('click', () => {
  state.melds = []; state.meldDraft = []; state.seen = [];
  state.hand = quizHand() || [];
  changed();
});
$('#share').addEventListener('click', async () => {
  updateHash();
  const url = location.href;
  try {
    if (navigator.share) await navigator.share({ title: '台麻何切', text: `這手牌怎麼打？${formatTiles(state.hand)}`, url });
    else { await navigator.clipboard.writeText(url); toast('已複製分享連結'); }
  } catch { /* 使用者取消 */ }
});

bindSettings();
game.initGame({
  state, settings, changed, renderHand, toast, judgeDiscard,
  openSetup: () => setMode('setup'),
  hintOn,
});
// 分享連結（#h=…）直接打開自訂牌局；否則進對局
state.mode = '';
if (/[#&]h=/.test(location.hash)) { loadHash(); setupSaved = snapSetup(); setMode('setup'); }
else setMode('game');
