// 每日一題：依台北日期固定出一手 17 張，大家同一天看到同一題
import { shanten, analyzeDiscards, compareRows, tileName } from './engine.js?v=8';
import { tileEl } from './tiles.js?v=8';

const $ = (s) => document.querySelector(s);
const SHANTEN_TXT = ['聽牌', '一向聽', '二向聽', '三向聽', '四向聽'];
const shTxt = (s) => (s < 0 ? '胡牌' : SHANTEN_TXT[s] || `${s} 向聽`);
const sameScore = (a, b) => a.shanten === b.shanten && a.total === b.total && Math.abs((a.second?.avg ?? 0) - (b.second?.avg ?? 0)) < 1e-9;
const WEEK = '日一二三四五六';
const FIRST_DAY = '2026-12-07';
const KEEP_DAYS = 60;

function taipeiToday() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return p; // YYYY-MM-DD
}
const toDate = (s) => new Date(s + 'T00:00:00Z');
const fmt = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };

function seedOf(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 和練習模式同樣的出題方式，但用日期當亂數種子，而且要求「最佳解只有一個」 */
export function dailyHand(day) {
  const rnd = mulberry32(seedOf('on4g-mj-daily-' + day));
  const r = (n) => Math.floor(rnd() * n);
  for (let tries = 0; tries < 400; tries++) {
    const c = new Array(34).fill(0);
    for (let g = 0; g < 5; g++) {
      if (rnd() < 0.65) { const s = r(3), n = r(7); for (let k = 0; k < 3; k++) c[s * 9 + n + k]++; }
      else c[r(34)] += 3;
    }
    c[r(34)] += 2;
    if (c.some(x => x > 4)) continue;
    const k = 2 + r(3);
    for (let j = 0; j < k; j++) {
      let x; do { x = r(34); } while (!c[x]);
      c[x]--;
      let y; do { y = r(34); } while (c[y] >= 4);
      c[y]++;
    }
    const s = shanten(c);
    if (s < 1 || s > 3) continue;
    const res = analyzeDiscards(c.slice(), { depth2: true });
    const [a, b] = res.rows;
    if (!b || sameScore(a, b)) continue;                       // 最佳解要唯一
    if (new Set(res.rows.map(x => `${x.shanten}/${x.total}`)).size < 4) continue;
    const ids = [];
    for (let i = 0; i < 34; i++) for (let n = 0; n < c[i]; n++) ids.push(i);
    const [d] = ids.splice(r(ids.length), 1);
    ids.push(d);
    return { ids, counts: c, res };
  }
  return null;
}

// ------------------------------------------------------------------ 紀錄（只存在你的瀏覽器）
const LS = 'mj_daily';
const load = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch { return {}; } };
const save = (o) => localStorage.setItem(LS, JSON.stringify(o));
function streakUntil(rec, day) {
  let n = 0;
  for (let d = day; rec[d]?.ok; d = addDays(d, -1)) n++;
  return n;
}

// ------------------------------------------------------------------ 畫面
function fitHand(el) {
  const n = el.children.length;
  const cs = getComputedStyle(el);
  const W = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  if (!n || W <= 0) return;
  const extra = el.querySelector('.drawn') ? 10 : 0;
  const w = (k) => (W - (k - 1) * 3 - extra) / k - 0.5;
  let tw = w(n);
  if (tw < 34) tw = w(Math.ceil(n / 2));
  el.style.setProperty('--tw', Math.min(52, Math.floor(tw * 10) / 10) + 'px');
}

function renderAnswer(res, pick, ids) {
  const rows = res.rows, top = rows[0];
  const mine = rows.find(x => x.discard === pick);
  const ok = sameScore(mine, top);
  let rank = 0, prev = null;
  const ranks = new Map();
  rows.forEach((x, i) => { if (!prev || !sameScore(prev, x)) rank = i + 1; prev = x; ranks.set(x.discard, rank); });
  const box = $('#answer');
  box.hidden = false;
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'dq-verdict ' + (ok ? 'ok' : 'ng');
  head.innerHTML = ok
    ? `<b>✓ 答對了！</b>打${tileName(pick)}：${shTxt(mine.shanten)}、有效進張 ${mine.total} 張。`
    : `<b>✗ 第 ${ranks.get(pick)} 名</b>你打${tileName(pick)}（${mine.worse ? '退向聽・' : ''}進張 ${mine.total} 張）；最佳是打<b>${tileName(top.discard)}</b>（進張 ${top.total} 張）。`;
  box.appendChild(head);

  const why = document.createElement('p');
  why.className = 'dq-why';
  const second = rows.find(x => !sameScore(x, top));
  if (second && second.shanten === top.shanten && second.total === top.total) {
    why.textContent = `打${tileName(top.discard)}和打${tileName(second.discard)}進張一樣多（${top.total} 張），但改良後平均 ${top.second.avg.toFixed(1)} 對 ${second.second.avg.toFixed(1)} 張，${tileName(top.discard)}之後的形狀比較好。`;
  } else if (second && second.shanten === top.shanten) {
    why.textContent = `維持${shTxt(top.shanten)}的打法裡，打${tileName(top.discard)}的有效進張最多（${top.total} 張，第二名是打${tileName(second.discard)} 的 ${second.total} 張）。`;
  } else if (second) {
    why.textContent = `只有打${tileName(top.discard)}能維持${shTxt(top.shanten)}，其他打法都會退向聽。`;
  }
  box.appendChild(why);

  const shown = rows.slice(0, 6);
  if (!shown.includes(mine)) shown.push(mine);
  const maxTotal = Math.max(1, ...shown.map(x => x.total));
  const list = document.createElement('div'); list.className = 'fb-rows';
  rows.forEach(x => {
    if (!shown.includes(x)) return;
    const isBest = sameScore(x, top), isMine = x.discard === pick;
    const row = document.createElement('div');
    row.className = 'fb-row' + (isBest ? ' best' : '') + (isMine ? ' mine' : '');
    const rk = document.createElement('span'); rk.className = 'fb-rk'; rk.textContent = ranks.get(x.discard);
    const info = document.createElement('div'); info.className = 'fb-info';
    info.innerHTML = `<div><b>打${tileName(x.discard)}</b><span class="pill${x.shanten === 0 ? ' tenpai' : ''}">${x.worse ? '退向聽・' : ''}${shTxt(x.shanten)}</span>`
      + `<span class="fb-n">${x.total}<small> 張／${x.kinds} 種</small></span>`
      + (x.second ? `<span class="fb-2">改良 ${x.second.avg.toFixed(1)}</span>` : '')
      + (isMine ? '<span class="fb-tag me">你打的</span>' : '') + (isBest ? '<span class="fb-tag ok">最佳</span>' : '') + '</div>'
      + `<div class="fb-bar"><i style="width:${(x.total / maxTotal * 100).toFixed(1)}%"></i></div>`;
    row.append(rk, tileEl(x.discard, { size: 'sm' }), info);
    list.appendChild(row);
  });
  box.appendChild(list);

  if (top.tiles?.length) {
    const eff = document.createElement('div'); eff.className = 'fb-eff';
    eff.append(`打${tileName(top.discard)}之後等的牌：`);
    for (const { id, left } of top.tiles) {
      const w = document.createElement('span'); w.className = 'fb-w';
      w.appendChild(tileEl(id, { size: 'xs' })); w.append(`×${left}`);
      eff.appendChild(w);
    }
    box.appendChild(eff);
  }
  const a = document.createElement('p'); a.className = 'dq-more';
  const hcode = ids.map(id => (id < 27 ? `${id % 9 + 1}${'mps'[Math.floor(id / 9)]}` : `${id - 26}z`)).join('');
  a.innerHTML = `<a href="./#h=${encodeURIComponent(hcode)}">在計算機打開這手牌（可改牌、看模擬）›</a>`;
  box.appendChild(a);
}

function render(day, today) {
  const d = toDate(day);
  $('#dq-date').textContent = `${d.getUTCMonth() + 1}/${d.getUTCDate()}（週${WEEK[d.getUTCDay()]}）${day === today ? '・今天' : ''}`;
  document.title = `每日一題 ${day} · 台麻何切`;
  const q = dailyHand(day);
  const handEl = $('#dq-hand');
  handEl.innerHTML = '';
  if (!q) { handEl.textContent = '今天的題目產生失敗，請重新整理。'; return; }
  $('#dq-shanten').textContent = `目前${shTxt(q.res.shanten)}`;
  const rec = load();
  const done = rec[day];
  const rest = q.ids.slice(0, -1).sort((a, b) => a - b);
  const order = [...rest, q.ids[q.ids.length - 1]];
  let sel = null;
  order.forEach((id, i) => {
    const el = tileEl(id, { size: 'lg', tag: 'button' });
    el.setAttribute('aria-label', '打出 ' + tileName(id));
    if (i === order.length - 1) el.classList.add('drawn');
    el.addEventListener('click', () => {
      if (load()[day]) return;
      if (sel !== el) { handEl.querySelectorAll('.tile').forEach(t => t.classList.remove('sel')); el.classList.add('sel'); sel = el; $('#dq-tip').textContent = `再點一次「${tileName(id)}」確定打出。`; return; }
      const top = q.res.rows[0], mine = q.res.rows.find(x => x.discard === id);
      const all = load(); all[day] = { pick: id, ok: sameScore(mine, top) }; save(all);
      finish(day, today, q, id);
    });
    handEl.appendChild(el);
  });
  fitHand(handEl);
  if (window.ResizeObserver) new ResizeObserver(() => fitHand(handEl)).observe(handEl);
  if (done) finish(day, today, q, done.pick);
  else { $('#answer').hidden = true; $('#dq-tip').textContent = '點一張牌選取，再點一次打出。最右邊隔開的是剛摸進的牌。'; }
  renderPast(day, today);
}

function finish(day, today, q, pick) {
  $('#dq-tip').textContent = '';
  const top = q.res.rows[0];
  const ok = sameScore(q.res.rows.find(x => x.discard === pick), top);
  const tiles = [...document.querySelectorAll('#dq-hand .tile')];
  tiles.forEach(t => { t.disabled = true; t.classList.remove('sel'); });
  const label = (id) => '打出 ' + tileName(id);
  const bestEl = tiles.filter(t => t.getAttribute('aria-label') === label(top.discard)).pop();
  const pickEl = tiles.filter(t => t.getAttribute('aria-label') === label(pick)).pop();
  bestEl?.classList.add('best');
  if (pickEl) { pickEl.classList.add('picked'); if (!ok) pickEl.classList.add('wrong'); }
  renderAnswer(q.res, pick, q.ids);
  const rec = load();
  const n = Object.keys(rec).length, nok = Object.values(rec).filter(x => x.ok).length;
  $('#dq-stats').textContent = `你的紀錄：答對 ${nok}／${n} 題・連續答對 ${streakUntil(rec, today)} 天`;
}

function renderPast(day, today) {
  const box = $('#dq-past');
  box.innerHTML = '';
  const rec = load();
  for (let i = 0; i < 14; i++) {
    const d = addDays(today, -i);
    if (d < FIRST_DAY) break;
    const a = document.createElement('a');
    a.href = i === 0 ? 'daily.html' : `daily.html?d=${d}`;
    const dd = toDate(d);
    a.className = 'dq-day' + (d === day ? ' on' : '') + (rec[d] ? (rec[d].ok ? ' ok' : ' ng') : '');
    a.innerHTML = `<b>${dd.getUTCMonth() + 1}/${dd.getUTCDate()}</b><span>${rec[d] ? (rec[d].ok ? '✓' : '✗') : (i === 0 ? '今天' : '未作答')}</span>`;
    box.appendChild(a);
  }
}

const today = taipeiToday();
let day = new URLSearchParams(location.search).get('d') || today;
if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today || day < FIRST_DAY || day < addDays(today, -KEEP_DAYS)) day = today;
render(day, today);
