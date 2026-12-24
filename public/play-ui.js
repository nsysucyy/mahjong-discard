// 小工具：建元素、送 API、提示、面板。使用者打的字一律用文字節點放進畫面，不碰 innerHTML。
const $ = (s) => document.querySelector(s);
const fill = (el, kids) => { for (const k of kids.flat(9)) if (k != null && k !== false && k !== '') el.append(k); return el; };

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'css') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  return fill(el, kids);
}
export const btn = (text, act, cls = '', attrs = {}) => h('button', { type: 'button', class: 'btn ' + cls, onclick: act, ...attrs }, text);

/** 換掉內容，鍵盤焦點留在同一個東西上（用 data-k 認） */
export function swap(box, ...kids) {
  const k = box.contains(document.activeElement) && document.activeElement.dataset.k;
  box.replaceChildren(); fill(box, kids);
  if (k) box.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
  return box;
}

export const num = (n) => Math.abs(n).toLocaleString('en-US');
export const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + num(n);
export const plain = (n) => (n < 0 ? '−' : '') + num(n);
export const tone = (n) => (n > 0 ? 'plus' : n < 0 ? 'minus' : 'zero');
export const amount = (n, cls = '') => h('b', { class: `amt ${tone(n)} ${cls}` }, signed(n));
export const LEO = (c) => (c.leo === 'off' ? '豹子不加倍' : c.leo === 'fixed' ? `豹子 ${c.leoX} 倍` : `豹子莊家喊，最多 ${c.leoX} 倍`);

let hideToast;
export function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(hideToast); hideToast = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---- 伺服器
export const session = { me: null };
export class Oops extends Error { constructor(code, msg) { super(msg); this.code = code; } }
async function call(url, opt) {
  let r;
  try { r = await fetch(url, { cache: 'no-store', ...opt }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Oops(0, '連不上，檢查一下網路'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Oops(r.status, j.error || '伺服器暫時沒有回應');
  if (j.me !== undefined) { session.me = j.me; purse(); }
  return j;
}
export const get = (url, signal) => call(url, { signal });
export const post = (url, data) => call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: session.me?.user, ...data }) });
/** 做一件事，失敗就把原因告訴使用者 */
export async function tryTo(f) { try { return await f(); } catch (e) { if (e.name !== 'AbortError') toast(e.message); return null; } }

export function purse() {
  const p = $('#purse'), me = session.me; p.hidden = !me;
  if (me) swap(p, h('span', {}, me.name), h('b', { class: tone(me.bal) }, plain(me.bal)));
}

// ---- 面板：手機從下面上來，電腦在中間
export function sheet(title, build) {
  const d = h('dialog', { class: 'sheet', 'aria-label': title }), close = () => { d.close(); d.remove(); };
  const body = h('div', { class: 'sheet-body' });
  d.append(h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'x', 'aria-label': '關閉', onclick: close }, '✕')), body);
  fill(body, [build(close, body)]);
  d.addEventListener('click', e => { if (e.target === d) close(); });
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
  return close;
}
export const closeSheets = () => document.querySelectorAll('dialog.sheet').forEach(d => { d.close(); d.remove(); });
export const confirmSheet = (title, text, yes, act, cls = 'hot') => sheet(title, close => [h('p', { class: 'say' }, text), h('div', { class: 'pair' }, btn('先不要', close, 'ghost'), btn(yes, () => { close(); act(); }, cls))]);

/** 單選。options：[[值, 文字, 小字]…] */
export function choose(label, options, value, change, cls = '') {
  const box = h('div', { class: 'choose ' + cls, role: 'radiogroup', 'aria-label': label });
  const draw = () => swap(box, options.map(([v, text, small]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), 'data-k': label + v, onclick: () => { value = v; draw(); change(v); } }, h('span', {}, text), small && h('small', {}, small))));
  draw(); return box;
}
export function stepper(label, value, lo, hi, change, unit = '') {
  const out = h('output', { 'aria-live': 'polite' }), set = (v) => { value = Math.min(hi, Math.max(lo, v)); out.textContent = value + unit; less.disabled = value <= lo; more.disabled = value >= hi; };
  const go = (d) => () => { set(value + d); change(value); };
  const less = h('button', { type: 'button', 'aria-label': label + '減一', onclick: go(-1) }, '−'), more = h('button', { type: 'button', 'aria-label': label + '加一', onclick: go(1) }, '＋');
  set(value); return h('div', { class: 'stepper', role: 'group', 'aria-label': label }, less, out, more);
}
export const numberInput = (value, change, attrs) => h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: 7, value: String(value), oninput: e => { const v = e.target.value.replace(/\D/g, ''); if (v !== e.target.value) e.target.value = v; change(v === '' ? NaN : +v); }, ...attrs });

// ---- 提示音：輪到你、有牌可以吃碰胡
let audio = null;
export const sound = { get on() { return localStorage.getItem('mj_sound') !== 'off'; }, set on(v) { localStorage.setItem('mj_sound', v ? 'on' : 'off'); } };
addEventListener('pointerdown', () => { try { audio ??= new AudioContext(); audio.resume(); } catch { /* 沒有聲音也能玩 */ } }, { passive: true });
export function ding(kind) {
  if (!sound.on || !audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  (kind === 'claim' ? [880, 1175] : [659]).forEach((f, i) => {
    const o = audio.createOscillator(), v = audio.createGain(), at = t + i * 0.09;
    o.type = 'triangle'; o.frequency.value = f; v.gain.setValueAtTime(0.0001, at); v.gain.exponentialRampToValueAtTime(0.16, at + 0.01); v.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(v).connect(audio.destination); o.start(at); o.stop(at + 0.24);
  });
}
