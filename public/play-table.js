// 房間：等人坐下、線上牌桌、結算。伺服器只給我看得到的東西，這裡只負責畫和送出動作。
import { h, btn, swap, get, post, tryTo, toast, session, sheet, closeSheets, confirmSheet, signed, tone, amount, num, plain, ding, sound, LEO, Oops } from './play-ui.js?v={v}';
import { tileEl } from './tiles.js?v=9';
import { tileName } from './engine.js?v=9';
import { bookView } from './play-book.js?v={v}';

const WIND = ['東', '南', '西', '北'], POS = ['bottom', 'right', 'top', 'left'];
let box, go, room = null, stop = null, sel = null, skew = 0, clock = null, bubble = null, rolled = '', heard = '';

/** 俯視的方桌：下、右、上、左四邊，有人坐的那邊亮起來 */
export function miniTable(names, cls = '') {
  return h('span', { class: 'mini ' + cls, 'aria-hidden': 'true' }, names.map((n, i) => h('i', { class: 'at-' + POS[i] + (n ? ' on' : '') }, cls === 'big' ? n : '')));
}

// ---- 連線：一直問「有沒有比這版新的」，有變化伺服器才回
export function enterRoom(main, id, goTo) {
  leaveRoom(); box = main; go = goTo; room = null; sel = null; rolled = ''; heard = '';
  swap(box, h('p', { class: 'nothing' }, '進入房間…'));
  const ctl = { on: true, abort: null };
  stop = () => { ctl.on = false; ctl.abort?.abort(); clearInterval(clock); document.removeEventListener('visibilitychange', wake); document.title = '多人牌桌 · 台麻何切'; };
  const wake = () => { if (!document.hidden) ctl.abort?.abort(); };          // 手機切回來時，舊的連線通常已經斷了
  document.addEventListener('visibilitychange', wake);
  clock = setInterval(tick, 250);
  (async () => {
    let bad = 0;
    while (ctl.on) {
      ctl.abort = new AbortController();
      try { const j = await get(`/api/room?id=${encodeURIComponent(id)}&v=${room?.v ?? 0}`, ctl.abort.signal); bad = 0; document.body.classList.remove('lost'); if (ctl.on) show(j.room); }
      catch (e) {
        if (!ctl.on) return;
        if (e.name === 'AbortError') continue;
        if (e instanceof Oops && [401, 404, 422].includes(e.code)) { leaveRoom(); return swap(box, h('section', { class: 'card sorry' }, h('p', {}, e.message), btn('回大廳', () => go(location.pathname)))); }
        document.body.classList.toggle('lost', ++bad > 1);
        await new Promise(r => setTimeout(r, Math.min(8000, 600 * bad)));
      }
    }
  })();
}
export function leaveRoom() { stop?.(); stop = null; document.body.classList.remove('lost'); }

async function send(data) {
  const j = await tryTo(() => post('/api/act', { id: room.id, ...data }));
  if (j?.gone) { leaveRoom(); return go(location.pathname); }
  if (j) show(j.room);
}
const act = (data) => send({ ...data, seq: room.seq });

function show(r) {
  if (room && r.v < room.v) return;
  const fresh = !room || r.seq !== room.seq;
  skew = r.now - Date.now();
  if (fresh && !(r.table?.mine?.turn && r.table.players[r.me].hand.includes(sel))) sel = null;
  if (room && room.status !== r.status) closeSheets();
  room = r;
  const k = r.table?.ev && r.status === 'play' ? r.seq + r.table.ev.k : '';
  if (fresh) bubble = k && !['discard', 'tsumo', 'ron'].includes(r.table.ev.k) ? { ...r.table.ev, until: Date.now() + 1300 } : null;
  alertMe();
  draw();
}

/** 輪到我、或有牌可以吃碰胡：出聲、改分頁標題 */
function alertMe() {
  const m = room.status === 'play' && room.table.mine, mine = m && (m.turn || m.claim) || (room.dice?.calling && room.match.dealer === room.me);
  document.title = mine ? '輪到你！· 多人牌桌' : '多人牌桌 · 台麻何切';
  const key = mine ? `${room.seq}${m?.claim ? 'c' : ''}` : '';
  if (key && key !== heard) ding(m?.claim || m?.tsumo ? 'claim' : 'turn');
  heard = key;
}

const rel = (p) => (p - (room.me ?? 0) + 4) % 4, posOf = (p) => POS[rel(p)];
const nameOf = (p) => (p === room.me ? '你' : room.seats[p].name);

function draw() {
  if (room.status === 'wait') return drawWait();
  if (room.kind === 'book') return bookView(box, room, { act: send, go, bar, nameOf });
  const over = room.status === 'settled' || room.status === 'done';
  swap(box, bar(), over ? [result(), room.table && h('h2', { class: 'open-h' }, '大家的牌'), felt()] : [felt(), prompt(), hand()]);
  tick();
}

// ---- 上方工具列
function bar() {
  const m = room.match;
  return h('div', { class: 'rbar' }, h('a', { class: 'back', href: location.pathname, 'aria-label': '回大廳', onclick: e => { e.preventDefault(); go(location.pathname); } }, '‹'),
    h('div', { class: 'bar-txt' }, h('b', {}, m ? m.label : '等人坐下'), h('span', {}, `底 ${num(room.cfg.di)}　台 ${num(room.cfg.tai)}`)),
    room.dice?.mult > 1 && room.status !== 'dice' && h('span', { class: 'leo' }, `豹子 ×${room.dice.mult}`),
    h('button', { type: 'button', class: 'menu', 'aria-label': '更多', onclick: menu }, '⋯'));
}
function menu() {
  sheet('這一桌', close => h('div', { class: 'menu-list' },
    h('p', { class: 'say' }, `房號 ${room.id}。底 ${num(room.cfg.di)}、台 ${num(room.cfg.tai)}，${LEO(room.cfg)}${room.kind === 'play' ? `，打 ${room.cfg.rounds} 圈，${room.cfg.flowers ? '有' : '沒有'}花牌` : ''}。`),
    btn('把連結傳給朋友', invite, 'ghost wide'),
    room.kind === 'play' && btn(sound.on ? '關掉提示音' : '打開提示音', () => { sound.on = !sound.on; close(); toast(sound.on ? '提示音開了' : '提示音關了'); }, 'ghost wide'),
    room.isHost && (room.status === 'settled' || room.status === 'book' || room.status === 'wait') && btn(room.status === 'book' ? '結束，不入帳' : '結束這一桌', () => { close(); confirmSheet('結束這一桌？', room.status === 'book' ? '這一桌記的分數會全部丟掉，不會進帳本。' : '已經打完的局都入帳了，不會變。', '結束', () => send({ do: 'close' })); }, 'ghost wide'),
    room.me != null && btn('離開座位', () => { close(); const mid = ['dice', 'play'].includes(room.status); confirmSheet('離開座位？', mid ? '這一局會由電腦幫你打完，輸贏照樣入你的帳。之後的局就跟你沒關係了。' : room.kind === 'book' && room.match ? '你的名字會留在桌上，但分數不會進你的帳本。' : '位子會空出來。', '離開', async () => { await send({ do: 'leave' }); go(location.pathname); }); }, 'ghost wide')));
}
async function invite() {
  const url = `${location.origin}/play?r=${room.id}`, text = `來打麻將！底 ${room.cfg.di} 台 ${room.cfg.tai}，${LEO(room.cfg)}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title: '台麻何切', text, url }); } catch { /* 取消分享 */ } return; }
  try { await navigator.clipboard.writeText(url); toast('連結複製好了，貼給朋友'); } catch { prompt2(url); }
}
const prompt2 = (url) => sheet('複製這個連結', () => h('input', { type: 'text', readonly: true, value: url, onfocus: e => e.target.select() }));

// ---- 等人坐下：俯視的方桌，點空的那一邊就坐下
function drawWait() {
  const { seats, me, isHost } = room, empty = seats.filter(s => !s).length, book = room.kind === 'book';
  const seat = (s, p) => {
    const pos = posOf(p);
    if (!s) {
      const tap = () => (me == null ? send({ do: 'sit', at: p }) : sheet('這個位子', close => h('div', { class: 'menu-list' }, btn('我要換到這裡', () => { close(); send({ do: 'sit', at: p }); }, 'ghost wide'), !book && isHost && btn('放一個電腦', () => { close(); send({ do: 'ai', at: p }); }, 'ghost wide'), book && btn('坐的人沒有帳號', () => { close(); guest(p); }, 'ghost wide'), btn('傳連結找人', () => { close(); invite(); }, 'wide'))));
      return h('button', { type: 'button', class: `chair at-${pos} free`, onclick: tap, 'data-k': 'c' + p }, h('b', {}, me == null ? '坐這裡' : '空位'), h('small', {}, me == null ? '點一下坐下' : '點一下選人'));
    }
    const kick = isHost && p !== me;
    return h(kick ? 'button' : 'div', { class: `chair at-${pos}` + (p === me ? ' me' : ''), 'data-k': 'c' + p, ...(kick && { type: 'button', onclick: () => confirmSheet(`請${s.name}離開？`, '位子會空出來。', '請他離開', () => send({ do: 'remove', at: p })) }) }, h('b', {}, s.name), h('small', {}, s.kind === 'ai' ? '補位' : s.kind === 'guest' ? '沒有帳號' : p === me ? '你' : s.online ? '準備好了' : '不在線上'));
  };
  swap(box, bar(), h('section', { class: 'square' }, seats.map(seat), h('div', { class: 'code' }, h('span', {}, '房號'), h('strong', {}, room.id), btn('傳給朋友', invite, 'small'))),
    h('p', { class: 'say center' }, `${LEO(room.cfg)}${book ? '' : `，打 ${room.cfg.rounds} 圈，每步 ${room.cfg.think} 秒`}。`),
    isHost ? [empty > 0 && !book && btn(`剩下 ${empty} 個位子放電腦`, async () => { for (const [p, s] of room.seats.entries()) if (!s) await send({ do: 'ai', at: p }); }, 'ghost wide'),
      btn(empty ? `還缺 ${empty} 個人` : book ? '選莊家，開始記' : '開始打', () => (book ? pickDealer() : send({ do: 'start' })), 'wide hot', { disabled: empty > 0 })]
      : h('p', { class: 'say center muted' }, me == null ? '點空的那一邊坐下。' : `等 ${room.seats[room.host]?.name ?? '開房的人'} 開始。`),
    !book && seats.some(s => s?.kind === 'ai') && h('p', { class: 'muted small center' }, '跟電腦的輸贏不進帳本，只記真人之間的。'));
}
function guest(p) {
  const name = h('input', { type: 'text', maxlength: 12, placeholder: '例：阿姨' });
  sheet('怎麼稱呼', close => h('form', { class: 'form', onsubmit: e => { e.preventDefault(); if (!name.value.trim()) return; close(); send({ do: 'guest', at: p, name: name.value }); } }, name, h('p', { class: 'muted small' }, '沒有帳號的人看得到分數，但輸贏不會進帳本。'), h('button', { class: 'btn wide' }, '坐下')));
  name.focus();
}
const pickDealer = () => sheet('誰先當莊', close => h('div', { class: 'choose people' }, room.seats.map((s, p) => h('button', { type: 'button', onclick: () => { close(); send({ do: 'start', dealer: p }); } }, s.name))));

// ---- 牌桌
const small = (id, cls = '') => { const t = tileEl(id, { size: 'xs' }); if (cls) t.classList.add(cls); return t; };
function felt() {
  const t = room.table, m = room.match, over = room.status !== 'play' && room.status !== 'dice', at = (k) => ((room.me ?? 0) + k) % 4;
  const seat = (k) => {
    const p = at(k), s = room.seats[p], pl = t?.players[p], turn = t && !over && t.phase === 'discard' && t.turn === p, w = (p - m.dealer + 4) % 4;
    const b = bubble && bubble.p === p && Date.now() < bubble.until && { pon: '碰', chi: '吃', kong: '槓', kakan: '加槓', ankan: '暗槓', flower: '補花' }[bubble.k];
    return h('div', { class: `g-seat g-${POS[k]}${turn ? ' turn' : ''}` },
      h('div', { class: 'g-tag' }, h('b', {}, WIND[w]), h('span', { class: 'nm' }, s.name), w === 0 && h('i', { class: 'g-dealer' }, m.renchan && !over ? `莊${m.renchan}` : '莊')),
      h('div', { class: 'pt ' + tone(m.scores[p]) }, signed(m.scores[p])),
      s.auto ? h('small', { class: 'off' }, s.leaving ? '已離開' : '代打中') : s.kind === 'user' && !s.online && h('small', { class: 'off' }, '離線'),
      pl && k > 0 && h('div', { class: 'g-hand' + (over ? ' open' : '') }, over ? pl.hand.map(id => small(id)) : k === 2 ? Array.from({ length: pl.n }, () => h('i', { class: 'g-back' })) : h('span', { class: 'g-count' }, `${pl.n} 張`)),
      pl?.melds.length > 0 && h('div', { class: 'g-melds' }, pl.melds.map(x => h('span', { class: 'g-meld' + (x.dark ? ' dark' : '') }, x.tiles.map(id => small(id))))),
      pl?.flowers.length > 0 && h('div', { class: 'g-flowers' }, pl.flowers.map(id => small(id))),
      b && h('span', { class: 'shout' }, b));
  };
  const river = (k) => { const p = at(k), pl = t?.players[p]; return h('div', { class: `g-river g-r-${POS[k]}` }, pl?.river.map(([id, gone], i) => small(id, gone ? 'claimed' : t.drop?.p === p && i === pl.river.length - 1 ? 'last' : ''))); };
  const mid = h('div', { class: 'g-compass' }, [0, 1, 2, 3].map(k => { const p = at(k); return h('span', { class: `g-w g-w-${POS[k]}` + (t && !over && t.turn === p && t.phase === 'discard' ? ' on' : '') }, WIND[(p - m.dealer + 4) % 4]); }), h('div', { class: 'g-mid' }, h('b', { id: 'clock' }), t && h('span', {}, `剩 ${t.left}`)));
  return h('section', { class: 'g-board felt' }, seat(2), seat(3), h('div', { class: 'g-center' }, room.status === 'dice' ? dice() : [river(2), river(3), mid, river(1), river(0)]), seat(1), seat(0));
}

const PIP = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
function dice() {
  const { d, leo, calling, mult } = room.dice, key = `${room.match.count}/${room.match.label}`, first = rolled !== key; rolled = key;
  return h('div', { class: 'dice-box' + (first ? ' roll' : '') + (leo ? ' leopard' : '') }, h('div', { class: 'dice', role: 'img', 'aria-label': `骰子 ${d.join('、')}` }, d.map(n => h('span', { class: 'die n' + n }, PIP[n].map(k => h('i', { class: 'p' + k }))))),
    h('p', { class: 'dice-say' }, leo ? h('strong', {}, calling ? '豹子！' : mult > 1 ? `豹子 ×${mult}` : '豹子，不加倍') : `${nameOf(room.match.dealer)}擲出 ${d.reduce((a, b) => a + b)} 點`));
}

// ---- 我能做的事。高度固定，按鈕出現時下面的牌不會跳走
function prompt() {
  const m = room.table?.mine, me = room.me, wrap = (...x) => h('div', { class: 'act' }, x);
  if (room.dice?.calling && room.status === 'dice') {
    if (room.match.dealer !== me) return wrap(h('p', {}, `等${nameOf(room.match.dealer)}喊幾倍`));
    return h('div', { class: 'act call' }, h('p', {}, '你是莊家，這局要喊幾倍？'), h('div', { class: 'xs' }, Array.from({ length: room.cfg.leoX }, (_, i) => btn(i ? `${i + 1} 倍` : '不加', () => act({ do: 'call', x: i + 1 }), i ? 'gold' : 'ghost'))));
  }
  if (room.status === 'dice') return wrap(h('p', { class: 'muted' }, '擲骰中'));
  if (me == null) return wrap(h('p', { class: 'muted' }, '你在旁邊看，看不到大家的手牌。'));
  if (room.seats[me].auto) return wrap(h('p', {}, '電腦正在幫你打'), btn('我回來了', () => send({ do: 'back' }), 'hot'));
  if (m.claim) {
    const c = m.claim, ok = (choice) => () => act({ do: 'claim', choice });
    return wrap(h('span', { class: 'g-offer' }, `${nameOf(c.from)}${c.rob ? '加槓' : '打'}`, small(c.id)),
      c.ron && btn(c.rob ? '搶槓胡' : '胡', ok('ron'), 'hot'), c.kong && btn('槓', ok('kong'), 'gold'), c.pon && btn('碰', ok('pon'), 'gold'),
      c.chis.map(([a, b]) => h('button', { type: 'button', class: 'btn gold chi', 'aria-label': `吃，用${tileName(a)}${tileName(b)}`, onclick: ok(`chi:${a},${b}`) }, '吃', [a, c.id, b].sort((x, y) => x - y).map(id => small(id)))), btn('過', ok('pass'), 'ghost'));
  }
  if (m.turn) {
    return wrap(m.tsumo && btn('自摸', () => act({ do: 'tsumo' }), 'hot'), m.kongs.map(k => btn(`${k.kind === 'ankan' ? '暗槓' : '加槓'} ${tileName(k.id)}`, () => act({ do: 'kong', tile: k.id }), 'gold')),
      sel != null ? btn(`打出 ${tileName(sel)}`, () => act({ do: 'discard', tile: sel }), 'ghost') : h('p', {}, m.tsumo ? '可以胡了！' : '輪到你，點一張牌打出去'));
  }
  return wrap(h('p', { class: 'muted' }, room.paused ? '大家都不在，牌局先停著' : room.table.phase === 'claim' ? '看有沒有人要這張' : `等${nameOf(room.table.turn)}出牌`), m.passed && h('small', { class: 'muted' }, '過水：自己摸牌前不能胡別人的牌'));
}

function hand() {
  if (room.me == null || !room.table) return h('div', { class: 'my-hand' });
  const { hand: ids } = room.table.players[room.me], m = room.table.mine, mine = m.turn && !room.seats[room.me].auto;
  let marked = false;
  const tap = (id) => () => { if (!mine) return; if (sel === id) return act({ do: 'discard', tile: id }); sel = id; draw(); };
  const list = ids.map((id, i) => {
    const t = tileEl(id, { tag: 'button', size: 'hand' }); t.type = 'button'; t.dataset.k = 't' + i; t.addEventListener('click', tap(id));
    if (m.drawn != null && i === ids.length - 1) t.classList.add('drawn');
    return t;
  });
  if (sel != null) for (let i = list.length - 1; i >= 0 && !marked; i--) if (ids[i] === sel) { list[i].classList.add('sel'); marked = true; }
  return h('div', { class: 'my-hand' + (mine ? ' go' : '') }, list);
}

// ---- 結算
function result() {
  const x = room.last, m = room.match, t = room.table, done = room.status === 'done', c = room.cfg, out = [];
  if (!x) return h('section', { class: 'card' }, h('p', {}, '這桌結束了。'), btn('回大廳', () => go(location.pathname)));
  if (x.type === 'draw') out.push(h('div', { class: 'win' }, h('strong', { class: 'stamp flat' }, '流局'), h('p', {}, '牌摸完了沒有人胡，莊家連莊。')));
  else {
    const w = t.players[x.winner], ids = [...w.hand]; ids.splice(ids.indexOf(x.win), 1);
    const loser = (h2) => (h2 === m.dealer && x.winner !== m.dealer ? '，莊家多付' : '');
    out.push(h('div', { class: 'win' }, h('strong', { class: 'stamp' }, x.type === 'tsumo' ? '自摸' : x.rob ? '搶槓' : '胡'), h('p', {}, h('b', {}, nameOf(x.winner)), x.type === 'tsumo' ? '自己摸到' : `胡${nameOf(x.from)}的`, ` ${tileName(x.win)}`)),
      h('div', { class: 'win-hand' }, w.melds.map(k => h('span', { class: 'g-meld' }, k.tiles.map(id => small(id)))), h('span', { class: 'g-meld' }, ids.map(id => small(id))), h('span', { class: 'g-meld last' }, small(x.win))),
      h('ul', { class: 'tai' }, x.items.map(([n, k]) => h('li', {}, n, h('b', {}, k))), h('li', { class: 'sum' }, '共', h('b', {}, `${x.tai} 台`))),
      h('p', { class: 'math' }, x.pays.map(([a, , n]) => { const k = (n / x.mult - c.di) / (c.tai || 1); return h('span', {}, `${nameOf(a)}付${x.mult > 1 ? '（' : ' '}${num(c.di)}＋${num(c.tai)}×${c.tai ? k : x.tai}${x.mult > 1 ? `）×${x.mult}` : ''} ＝ ${num(n)}${loser(a)}`); })));
  }
  const order = [0, 1, 2, 3].sort((a, b) => m.scores[b] - m.scores[a]);
  out.push(h('ol', { class: 'tally' + (done ? ' final' : '') }, h('li', { class: 'cap' }, h('span', {}, ''), h('span', {}, '這局'), h('span', { class: 'all' }, '累計')), order.map(p => h('li', { class: p === room.me ? 'me' : '' }, h('span', { class: 'who' }, room.seats[p]?.name ?? '（離開了）', !done && room.seats[p]?.ready && h('i', { class: 'ok' }, '好了')), amount(x.delta[p], 'now'), h('span', { class: 'all ' + tone(m.scores[p]) }, signed(m.scores[p]))))));
  const mine = room.me != null ? x.booked?.[room.me] : null;
  if (room.me != null) out.push(h('p', { class: 'booked' }, mine == null ? '這局只有一個真人，不進帳本。' : mine === x.delta[room.me] ? `你的帳本 ${mine ? signed(mine) : '沒有變'}，現在 ${plain(session.me.bal)}` : `你的帳本 ${signed(mine) || 0}（跟電腦的 ${signed(x.delta[room.me] - mine)} 不算），現在 ${plain(session.me.bal)}`));
  if (done) out.push(room.me != null && btn('原班人馬再打一次', () => send({ do: 'again' }), 'wide hot'), btn('回大廳', () => go(location.pathname), 'ghost wide'));
  else if (room.me != null) out.push(btn(room.seats[room.me].ready ? '等其他人' : `下一局：${m.nextLabel}`, () => send({ do: 'next' }), 'wide hot next', { disabled: room.seats[room.me].ready }));
  return h('section', { class: 'card result' }, done && h('h2', {}, `打完了，共 ${m.count} 局`), out);
}

// ---- 倒數
function tick() {
  if (!room || !box) return;
  if (bubble && Date.now() > bubble.until) { bubble = null; box.querySelectorAll('.shout').forEach(x => x.remove()); }
  const left = room.until ? Math.max(0, Math.ceil((room.until - Date.now() - skew) / 1000)) : null, el = document.getElementById('clock');
  if (el) { el.textContent = left ?? ''; el.classList.toggle('low', left != null && left <= 5); }
  const mine = room.table?.mine, bar2 = box.querySelector('.act'), next = box.querySelector('.btn.next');
  if (bar2) bar2.classList.toggle('low', left != null && left <= 5 && !!(mine?.turn || mine?.claim));
  if (next && left != null) next.dataset.left = left;
}
