// 現實模式（牌桌記錄）畫面：設定 → 一步一步記 → 每一步都給建議
import { parseTiles, tileName, randomHand, shanten } from './engine.js?v=9';
import { tileEl } from './tiles.js?v=9';
import { dangerClass, dangerWord } from './reality.js?v=9';
import * as R from './record.js?v=9';

const KEY = 'mj_real';
const $ = (s) => document.querySelector(s);
const main = $('#rc-main');
const settings = JSON.parse(localStorage.getItem('mj_settings') || '{}');

/** 小工具：h('div.cls', {onclick}, child, ...) */
function h(sel, props, ...kids) {
  const [head, ...cls] = sel.split('.');
  const [tag, id] = head.split('#');
  const el = document.createElement(tag || 'div');
  if (id) el.id = id;
  if (cls.length) el.className = cls.join(' ');
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const tile = (id, size = 'sm') => (id == null ? tileEl(-1, { size, title: '看不到' }) : tileEl(id, { size }));
const T = tileName;

let toastTimer = 0;
function toast(msg) {
  const el = $('#rc-toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ------------------------------------------------------------------ 狀態
let doc = load();                      // { setup, events } 或 null（還在設定）
let draft = doc ? null : newDraft();
let ui = { pending: null, showLog: false };

function load() { try { const d = JSON.parse(localStorage.getItem(KEY)); return d && d.setup ? d : null; } catch { return null; } }
function save() { if (doc) localStorage.setItem(KEY, JSON.stringify(doc)); else localStorage.removeItem(KEY); }
function newDraft(prev) {
  return { dealer: prev ? prev.dealer : null, hand: [], flowers: 0, flowersOn: prev ? prev.flowersOn : !!settings.flowers, roundWind: prev ? prev.roundWind : 0 };
}

/** 加一個事件；如果不合法就不加，並提示原因 */
function push(ev) {
  const s = R.replay(doc.setup, [...doc.events, ev]);
  if (s.error) { toast(s.error.replace(/^第 \d+ 步：/, '')); return false; }
  doc.events.push(ev); ui.pending = null; save(); render();
  return true;
}
function undo() {
  ui.pending = null;
  // 「聽了」標記不算一步，一起拿掉
  while (doc.events.length && doc.events[doc.events.length - 1].t === 'tenpai') doc.events.pop();
  if (!doc.events.length) { if (confirm('回到開局設定？（目前手牌會保留）')) { draft = { ...doc.setup, hand: doc.setup.hand.slice() }; doc = null; save(); } render(); return; }
  doc.events.pop(); save(); render();
}

// ------------------------------------------------------------------ 共用元件
function palette(onPick, used, opt = {}) {
  const pal = h('div.palette.rc-pal');
  [[0, 9], [9, 18], [18, 27], [27, 34]].forEach(([a, b], ri) => {
    const row = h('div.row' + (ri === 3 ? '.honor' : ''));
    for (let id = a; id < b; id++) {
      const left = 4 - (used ? used[id] : 0);
      const el = tileEl(id, { size: 'md', tag: 'button', badge: left < 4 && left >= 0 ? left : null });
      el.disabled = left <= 0 || (opt.allow && !opt.allow(id));
      el.addEventListener('click', () => onPick(id));
      row.append(el);
    }
    pal.append(row);
  });
  return pal;
}
function seg(options, value, onChange) {
  return h('div.rl-seg.rc-seg', null, options.map(([v, label]) =>
    h('button.rl-subbtn' + (v === value ? '.active' : ''), { type: 'button', onclick: () => onChange(v) }, label)));
}
function meldEl(m) {
  return h('span.group', null, m.tiles.map(id => tile(id)));
}

// ------------------------------------------------------------------ 設定畫面
function renderSetup() {
  const d = draft;
  const used = new Array(34).fill(0);
  for (const id of d.hand) used[id]++;
  const full = d.hand.length >= 16;
  const handBox = h('div.hand.rc-hand');
  [...d.hand].sort((a, b) => a - b).forEach((id) => {
    const el = tileEl(id, { size: 'lg', tag: 'button', title: `拿掉 ${T(id)}` });
    el.addEventListener('click', () => { d.hand.splice(d.hand.indexOf(id), 1); render(); });
    handBox.append(el);
  });
  if (!d.hand.length) handBox.append(h('span.muted.rc-empty', { text: '點下面的牌，把起始手牌輸入進來' }));
  const code = h('input#rc-code', { type: 'text', placeholder: '或打代碼，例如 123m456p789s11z', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const applyCode = () => {
    try {
      const ids = parseTiles(code.value);
      if (ids.length > 16) throw new Error(`代碼有 ${ids.length} 張，起始手牌是 16 張`);
      const c = new Array(34).fill(0);
      for (const id of ids) if (++c[id] > 4) throw new Error(`${T(id)} 超過 4 張`);
      d.hand = ids; render();
    } catch (e) { toast(e.message); }
  };
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCode(); } });
  const ready = d.hand.length === 16 && d.dealer != null;
  main.replaceChildren(
    h('section.card.rc-intro', null,
      h('h2', { text: '📝 現實模式：照真實牌局一步一步記' }),
      h('ol.rl-steps', null,
        h('li', null, h('b', { text: '先設定' }), '：誰是莊家、圈風、有沒有花，還有你的 16 張起始手牌。'),
        h('li', null, h('b', { text: '照順序記' }), '：輪到誰就點誰打了哪張；輪到你就點你摸到什麼。有人吃碰槓、補花也點一下。'),
        h('li', null, h('b', { text: '看建議' }), '：輪到你時告訴你打哪張；別人打牌時告訴你要不要胡、碰、槓、吃。記錯了按「上一步」。'))),
    h('section.card', null,
      h('div.rc-field', null, h('span.label', { text: '誰是莊家' }),
        seg([[0, '你'], [1, '下家'], [2, '對家'], [3, '上家']], d.dealer, (v) => { d.dealer = v; render(); })),
      h('div.rc-field', null, h('span.label', { text: '圈風' }),
        seg([[0, '東'], [1, '南'], [2, '西'], [3, '北']], d.roundWind, (v) => { d.roundWind = v; render(); })),
      h('div.rc-field', null, h('span.label', { text: '花牌' }),
        seg([[false, '沒有花'], [true, '有花（144 張）']], d.flowersOn, (v) => { d.flowersOn = v; if (!v) d.flowers = 0; render(); })),
      d.flowersOn && h('div.rc-field', null, h('span.label', { text: '配牌補了幾張花' }),
        h('div.rc-step', null,
          h('button.btn.ghost', { type: 'button', onclick: () => { d.flowers = Math.max(0, d.flowers - 1); render(); }, 'aria-label': '少一張' }, '−'),
          h('b', { text: d.flowers }),
          h('button.btn.ghost', { type: 'button', onclick: () => { d.flowers = Math.min(8, d.flowers + 1); render(); }, 'aria-label': '多一張' }, '+'))),
      d.dealer != null && h('p.hint', { text: d.dealer === 0 ? '你是莊家：開始後先點你摸到的第 17 張。' : `${R.PN[d.dealer]}是莊家：開始後先點${R.PN[d.dealer]}打出的第一張。` })),
    h('section.card', null,
      h('div.hand-head', null, h('h2', { text: '我的起始手牌' }), h('span.muted', { text: `${d.hand.length} / 16 張（不含花）` })),
      handBox,
      h('div.rc-row', null, code, h('button.btn.ghost', { type: 'button', onclick: applyCode }, '套用')),
      full ? h('p.hint', { text: '16 張了。點手牌可以拿掉。' }) : palette((id) => { if (d.hand.length < 16) { d.hand.push(id); render(); } }, used),
      h('div.rc-row.rc-actions', null,
        h('button.btn.ghost', { type: 'button', onclick: () => { d.hand = []; render(); } }, '清空'),
        h('button.btn.ghost', { type: 'button', onclick: () => { d.hand = randomHand(16); render(); } }, '隨機（試玩）'),
        h('button.btn.rc-go', { type: 'button', disabled: !ready, onclick: start }, ready ? '開始記錄 ▶' : d.dealer == null ? '先選莊家' : `還差 ${16 - d.hand.length} 張`))),
    h('p.rc-foot.muted', null, '只想分析一個局面？用 ', h('a', { href: './#setup', text: '何切分析' }), '。資料只存在這台手機的瀏覽器裡。'),
  );
}

function start() {
  doc = { setup: { ...draft, hand: draft.hand.slice() }, events: [] };
  draft = null; ui.pending = null; save(); render();
  window.scrollTo({ top: 0 });
}

// ------------------------------------------------------------------ 對局畫面
function render() {
  if (!doc) return renderSetup();
  const s = R.replay(doc.setup, doc.events);
  const left = R.wallLeft(s);
  const st = doc.setup;
  const bar = h('section.card.rc-bar', null,
    h('div.rc-bar-info', null,
      h('b', { text: `${R.WINDS[st.roundWind]}風圈` }),
      h('span', { text: `莊：${R.PN[st.dealer]}` }),
      h('span', { text: `你是${R.WINDS[R.windOf(st, 0)]}家` }),
      h('span.rc-left' + (left <= 8 ? '.low' : ''), { text: `剩 ${left} 張` })),
    h('div.rc-bar-btns', null,
      h('button.btn.ghost', { type: 'button', onclick: undo }, '↶ 上一步'),
      h('button.btn.ghost', { type: 'button', onclick: () => { if (confirm('結束這局、重新設定？')) { draft = newDraft(st); doc = null; save(); render(); } } }, '新局')));
  main.replaceChildren(bar, oppsCard(s), promptCard(s, left), handCard(s), logCard(s));
}

function threatLabel(x) { return x >= 0.7 ? ['很可能聽了', 'd3'] : x >= 0.45 ? ['快聽了', 'd2'] : x >= 0.25 ? ['有點進展', 'd1'] : ['還早', 'd0']; }

function oppsCard(s) {
  const thr = threatsOf(s);
  return h('section.card.rc-opps', null, [3, 2, 1].map(p => {
    const pl = s.players[p];
    const [tl, tc] = threatLabel(thr[p - 1]);
    const active = s.phase !== 'end' && s.turn === p && s.phase !== 'claim';
    const river = h('div.rc-river');
    pl.river.forEach((r, i) => {
      const el = tile(r.id);
      if (r.claimed) el.classList.add('claimed');
      if (s.phase === 'claim' && s.last.p === p && i === pl.river.length - 1) el.classList.add('last');
      river.append(el);
    });
    if (!pl.river.length) river.append(h('span.muted', { text: '還沒打牌' }));
    return h('div.rc-opp' + (active ? '.turn' : ''), null,
      h('div.rc-opp-head', null,
        h('b', { text: R.PN[p] }),
        doc.setup.dealer === p && h('span.rc-badge', { text: '莊' }),
        pl.flowers > 0 && h('span.rc-flower', { text: `花 ${pl.flowers}` }),
        h('span.dz.' + tc, { text: tl }),
        h('button.rc-tenpai' + (pl.tenpai ? '.on' : ''), { type: 'button', title: '看起來聽了（提高危險度）', onclick: () => push({ t: 'tenpai', p, on: !pl.tenpai }) }, pl.tenpai ? '✓ 聽了' : '聽了？')),
      pl.melds.length ? h('div.mini-tiles.rc-melds', null, pl.melds.map(meldEl)) : null,
      river);
  }));
}

function threatsOf(s) {
  // 和 reality.threats 一樣：吃碰數＋打了幾張；手動標聽了＝0.9
  return [1, 2, 3].map(p => {
    const pl = s.players[p];
    if (pl.tenpai) return 0.9;
    const open = pl.melds.filter(m => m.type !== 'ankan').length;
    let t = open >= 3 ? 0.75 : open === 2 ? 0.45 : open === 1 ? 0.25 : 0.1;
    t += Math.min(0.4, Math.max(0, (pl.river.length - 5) * 0.05));
    return Math.min(0.95, t);
  });
}

// ---- 提示卡：依目前階段顯示要點什麼
function promptCard(s, left) {
  const card = h('section.card.rc-prompt');
  const vis = R.visibleCounts(s);
  if (s.error) card.append(h('p.rc-error', { text: `⚠️ ${s.error}，請按「上一步」` }));

  if (s.phase === 'end') {
    const r = s.result;
    let msg;
    if (r.winner == null) msg = '流局';
    else if (r.winner === 0) msg = r.tsumo ? '🎉 你自摸了！' : `🎉 你胡了${R.PN[r.from]}的 ${T(r.id)}！`;
    else msg = r.tsumo ? `${R.PN[r.winner]}自摸` : `${R.PN[r.winner]}胡了${R.PN[r.from]}打的 ${T(r.id)}`;
    const nd = R.nextDealer(s);
    card.append(h('h2', { text: '這局結束' }), h('p.rc-big', { text: msg }),
      h('p.hint', { text: nd === doc.setup.dealer ? `${R.PN[nd]}連莊。` : `下一局莊家：${R.PN[nd]}。` }),
      h('div.rc-row', null, h('button.btn', { type: 'button', onclick: () => {
        const prev = doc.setup;
        const rw = nd === 0 && prev.dealer === 3 ? (prev.roundWind + 1) % 4 : prev.roundWind;
        draft = { ...newDraft(prev), dealer: nd, roundWind: rw }; doc = null; save(); render(); window.scrollTo({ top: 0 });
      } }, '下一局 ▶')));
    return card;
  }

  // 牌摸完
  if (left <= 0 && s.phase === 'draw') {
    card.append(h('p.rc-warn', { text: '牌牆摸完了（留 16 張不摸）。' }),
      h('div.rc-row', null, h('button.btn', { type: 'button', onclick: () => push({ t: 'drawn-game' }) }, '流局')));
  }

  if (s.phase === 'claim') return claimPrompt(card, s);

  if (s.turn === 0 && s.phase === 'draw') {
    card.append(h('h2', { text: '🀫 輪到你摸牌' }), h('p.hint', { text: '點你摸到的那張。' }),
      palette((id) => push({ t: 'draw', id }), vis),
      doc.setup.flowersOn && h('div.rc-row', null, h('button.btn.ghost', { type: 'button', onclick: () => push({ t: 'flower', p: 0 }) }, '🌸 摸到花（補花，再點補到的牌）')));
    return card;
  }

  if (s.turn === 0 && s.phase === 'discard') {
    const a = R.turnAdvice(s);
    if (a.kind === 'tsumo') {
      card.append(h('h2', { text: '🎉 自摸！' }),
        h('p.rc-big', { text: a.score ? `${a.score.tai} 台（不含花）` : '胡牌' }),
        a.score && h('p.hint', { text: a.score.items.map(([n, v]) => `${n} ${v}`).join('、') }),
        h('div.rc-row', null, h('button.btn', { type: 'button', onclick: () => push({ t: 'win', p: 0 }) }, '自摸胡牌')));
      return card;
    }
    card.append(h('h2', { text: '輪到你打牌' }), adviceBox(a), h('p.hint', { text: '點下面「我的手牌」打出你實際打的那張。' }));
    if (a.kongs.length) card.append(h('div.rc-row', null, a.kongs.map(k =>
      h('button.btn' + (k.good ? '' : '.ghost'), { type: 'button', onclick: () => push({ t: k.t, p: 0, id: k.id }) },
        `${k.t === 'ankan' ? '暗槓' : '加槓'} ${T(k.id)}${k.good ? '（建議）' : ''}`))));
    return card;
  }

  // 對手的回合
  const p = s.turn, pl = s.players[p];
  if (ui.pending === 'ankan') {
    card.append(h('h2', { text: `${R.PN[p]}暗槓哪張？` }), h('p.hint', { text: '暗槓通常蓋著；看不到就點「看不到」。' }),
      h('div.rc-row', null, h('button.btn.ghost', { type: 'button', onclick: () => push({ t: 'ankan', p, id: null }) }, '看不到'),
        h('button.btn.ghost', { type: 'button', onclick: () => { ui.pending = null; render(); } }, '取消')),
      palette((id) => push({ t: 'ankan', p, id }), vis, { allow: (id) => vis[id] === 0 }));
    return card;
  }
  card.append(h('h2', { text: `輪到${R.PN[p]}` }),
    h('p.hint', { text: `${R.PN[p]}打了哪張？點下面的牌。` }),
    palette((id) => push({ t: 'discard', p, id }), vis),
    h('div.rc-row.rc-small', null,
      doc.setup.flowersOn && h('button.btn.ghost', { type: 'button', onclick: () => push({ t: 'flower', p }) }, '🌸 補花'),
      h('button.btn.ghost', { type: 'button', onclick: () => { ui.pending = 'ankan'; render(); } }, '暗槓'),
      pl.melds.filter(m => m.type === 'pon').map(m => h('button.btn.ghost', { type: 'button', onclick: () => push({ t: 'kakan', p, id: m.tiles[0] }) }, `加槓 ${T(m.tiles[0])}`)),
      h('button.btn.ghost', { type: 'button', onclick: () => { if (confirm(`${R.PN[p]}自摸了？`)) push({ t: 'win', p }); } }, '自摸了')));
  return card;
}

function claimPrompt(card, s) {
  const { p: from, id } = s.last;
  card.append(h('div.rc-claim-head', null, h('h2', null, `${R.PN[from]}打出 `), tile(id, 'md'), h('b', { text: T(id) })));
  const nx = R.next(from);
  if (from !== 0) {
    const c = R.claimAdvice(s);
    const label = { win: '胡！', pon: '碰', kong: '槓', chow: '吃', pass: '不要' };
    const pickTxt = c.pick.t === 'pass' ? '建議：不要，過' : c.pick.t === 'chow' ? `建議：吃 ${T(c.pick.seq)}${T(c.pick.seq + 1)}${T(c.pick.seq + 2)}` : `建議：${label[c.pick.t]}`;
    const box = h('div.rl-advice.rc-claim-adv' + (c.pick.t === 'pass' ? '.fold' : c.pick.t === 'win' ? '.push' : ''), null,
      h('div.rl-adv-head', null, h('span.rl-kind', { text: c.pick.t === 'pass' ? '過' : c.pick.t === 'win' ? '胡' : '鳴牌' }), h('b', { text: pickTxt })),
      c.why && h('p', { text: c.why }),
      !c.opts.length && h('p.muted', { text: `你現在${R.shTxt(c.base.shanten)}，這張你吃不到也碰不到。` }));
    card.append(box);
    if (c.opts.length) {
      card.append(h('div.rc-row.rc-mine', null, c.opts.map(o => {
        const isPick = c.pick === o;
        let txt;
        if (o.t === 'win') txt = `胡${o.score ? `（${o.score.tai} 台）` : ''}`;
        else if (o.t === 'kong') txt = `槓 → ${R.shTxt(o.shanten)}`;
        else txt = `${o.t === 'pon' ? '碰' : `吃 ${T(o.seq)}${T(o.seq + 1)}${T(o.seq + 2)}`} → 打${T(o.discard)}，${R.shTxt(o.shanten)}`;
        const ev = o.t === 'chow' ? { t: 'chow', p: 0, seq: o.seq } : { t: o.t, p: 0 };
        return h('button.btn' + (isPick ? '' : '.ghost'), { type: 'button', onclick: () => push(ev) }, (isPick ? '★ ' : '我') + txt);
      })));
    }
  }
  card.append(h('div.rc-row', null, h('button.btn.rc-pass' + (from === 0 || R.claimAdvice(s)?.pick.t === 'pass' ? '' : '.ghost'), { type: 'button', onclick: () => push({ t: 'pass' }) }, `沒人要，輪到${R.PN[nx]} ▶`)));
  // 其他人吃碰槓胡
  const others = [1, 2, 3].filter(q => q !== from).map(q => {
    const opts = R.oppClaims(s, q);
    return h('div.rc-other', null, h('span.label', { text: R.PN[q] }),
      opts.map(o => h('button.btn.ghost', { type: 'button', onclick: () => push(o.t === 'chow' ? { t: 'chow', p: q, seq: o.seq } : { t: o.t, p: q }) },
        o.t === 'chow' ? `吃 ${T(o.seq)}${T(o.seq + 1)}${T(o.seq + 2)}` : o.t === 'pon' ? '碰' : '槓')),
      h('button.btn.ghost', { type: 'button', onclick: () => { if (confirm(`${R.PN[q]}胡了${R.PN[from]}的 ${T(id)}？`)) push({ t: 'win', p: q }); } }, '胡'));
  });
  card.append(h('details.rc-others', { open: true }, h('summary', { text: '別人吃碰槓胡？' }), others));
  return card;
}

function adviceBox(a) {
  const { adv, danger } = a;
  const tag = { attack: '進攻', push: '硬攻', balance: '平衡', fold: '防守' }[adv.kind];
  const eff = (r) => `${R.shTxt(r.shanten)}、${r.shanten === 0 ? '聽' : '進張'} ${r.total} 張`;
  const who = [2, 1, 0].filter(i => a.threats[i] >= 0.45).map(i => R.PN[i + 1]);
  const threatTxt = who.length ? `${who.join('、')}看起來快聽了。` : '三家看起來都還沒聽。';
  const w = dangerWord;
  let why;
  if (adv.kind === 'attack') why = `${threatTxt}牌效第一的這張${w(adv.dTop)}，照牌效打（${eff(adv.pick)}）。`;
  else if (adv.kind === 'push') why = `${threatTxt}這張${w(adv.dTop)}，但換別張牌效掉太多，值得衝（${eff(adv.pick)}）。`;
  else if (adv.kind === 'balance') why = adv.pick.total >= adv.top.total
    ? `${threatTxt}和 ${T(adv.top.discard)} 牌效一樣，但比較安全（${eff(adv.pick)}）。`
    : `${threatTxt}牌效第一是 ${T(adv.top.discard)}（${w(adv.dTop)}）；這張進張少一點（${adv.pick.total} 對 ${adv.top.total} 張）但安全，比較划算。`;
  else why = `${threatTxt}你還${R.shTxt(adv.top.shanten)}，硬打 ${T(adv.top.discard)}（${w(adv.dTop)}）不划算，先打安全牌保命。`;
  const rows = a.rows.slice(0, 4).map((r, i) => {
    const dz = danger(r.discard).total;
    return h('div.rc-alt' + (r === adv.pick ? '.pick' : ''), null,
      h('span.rank', { text: i + 1 }), tile(r.discard), h('span', { text: `${R.shTxt(r.shanten)}・${r.shanten === 0 ? '聽' : '進'} ${r.total} 張` }),
      h('span.dz.' + dangerClass(dz), { text: w(dz) }));
  });
  return h('div.rl-advice.' + adv.kind, null,
    h('div.rl-adv-head', null, h('span.rl-kind', { text: tag }), '建議打 ', tile(adv.pick.discard), h('b', { text: T(adv.pick.discard) })),
    h('p', { text: why }),
    h('div.rc-alts', null, rows));
}

function handCard(s) {
  const me = s.players[0];
  const box = h('div.hand.rc-hand');
  const canDiscard = s.turn === 0 && s.phase === 'discard';
  let a = null;
  if (canDiscard) { const t = R.turnAdvice(s); if (t.kind === 'discard') a = t; }
  const ids = R.handIds(s);
  const drawn = canDiscard ? s.drawn : null;
  if (drawn != null) ids.splice(ids.indexOf(drawn), 1);
  const mk = (id, isDrawn) => {
    const el = tileEl(id, { size: 'lg', tag: 'button', title: canDiscard ? `打 ${T(id)}` : T(id) });
    el.classList.add('rc-t');
    if (isDrawn) el.classList.add('drawn');
    if (a && a.adv.pick.discard === id) el.classList.add('best');
    if (a) { const d = a.danger(id).total; el.append(h('i.rc-dot.' + dangerClass(d), { title: dangerWord(d) })); }
    el.disabled = !canDiscard;
    el.addEventListener('click', () => { if (canDiscard) push({ t: 'discard', p: 0, id }); });
    return el;
  };
  ids.forEach(id => box.append(mk(id, false)));
  if (drawn != null) box.append(mk(drawn, true));
  return h('section.card.hand-card.rc-me' + (canDiscard || (s.turn === 0 && s.phase === 'draw') ? '.turn' : ''), null,
    h('div.hand-head', null, h('h2', null, '我的手牌', doc.setup.dealer === 0 ? h('span.rc-badge', { text: '莊' }) : null),
      h('span.muted', { text: `${R.shTxt(shOf(s))}${me.flowers ? `・花 ${me.flowers}` : ''}` })),
    box,
    me.melds.length ? h('div.sub-row', null, h('span.label', { text: '吃碰槓' }), h('div.mini-tiles', null, me.melds.map(meldEl))) : null,
    me.river.length ? h('div.sub-row', null, h('span.label', { text: '我打過' }), h('div.mini-tiles.rc-river', null, me.river.map(r => { const el = tile(r.id); if (r.claimed) el.classList.add('claimed'); return el; }))) : null,
    a && h('p.hint', { text: '牌下的小圓點是放槍危險度：綠＝安全、黃＝稍危險、橘＝危險、紅＝很危險。' }));
}

function shOf(s) {
  const c = s.hand.slice();
  const n = c.reduce((x, y) => x + y, 0), m = s.players[0].melds.length;
  if (n === 16 - 3 * m + 1) {             // 摸牌後：打一張之後最好的向聽
    let best = 9;
    for (let i = 0; i < 34; i++) if (c[i]) { c[i]--; best = Math.min(best, shanten(c, m)); c[i]++; }
    return shanten(c, m) === -1 ? -1 : best;
  }
  return shanten(c, m);
}

function logCard(s) {
  const items = s.log.slice().reverse().slice(0, 60);
  return h('details.card.rc-log', null, h('summary', { text: `紀錄（${s.log.length} 步）` }),
    items.length ? h('ol', { reversed: true }, items.map(t => h('li', { text: t }))) : h('p.muted', { text: '還沒有動作' }));
}

render();
