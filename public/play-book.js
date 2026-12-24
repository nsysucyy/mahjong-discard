// 現場記帳：真的牌桌，手機只負責算錢。每個有帳號的人都按同意才會進帳本。
import { h, btn, swap, sheet, choose, stepper, confirmSheet, toast, signed, tone, amount, num, plain, session } from './play-ui.js?v={v}';

const WIND = ['東', '南', '西', '北'], POS = ['bottom', 'right', 'top', 'left'];
/** 跟伺服器同一條公式，只用來預覽 */
export function preview(cfg, m, r) {
  const d = [0, 0, 0, 0]; if (r.type === 'draw') return d;
  const extra = 1 + 2 * m.renchan, unit = r.tai + (r.winner === m.dealer ? extra : 0);
  for (let p = 0; p < 4; p++) {
    if (r.type === 'tsumo' ? p === r.winner : p !== r.from) continue;
    const n = (cfg.di + cfg.tai * (unit + (p === m.dealer ? extra : 0))) * r.mult; d[p] -= n; d[r.winner] += n;
  }
  return d;
}

export function bookView(box, room, { act, go, bar, nameOf }) {
  const m = room.match, me = room.me, done = room.status === 'done', full = (p) => room.seats[p]?.name ?? '（離開了）';
  const text = (x) => (x.type === 'draw' ? '流局' : `${x.type === 'tsumo' ? `${full(x.winner)}自摸` : `${full(x.winner)}胡${full(x.from)}`} ${x.tai} 台${x.mult > 1 ? `，${x.mult} 倍` : ''}`);
  const chair = (s, p) => {
    const k = (p - (me ?? 0) + 4) % 4, w = (p - m.next + 4) % 4, claim = me == null && s?.kind === 'guest' && !done;
    return h(claim ? 'button' : 'div', { class: `chair at-${POS[k]}` + (p === me ? ' me' : ''), 'data-k': 'c' + p, ...(claim && { type: 'button', onclick: () => confirmSheet(`你是${s.name}嗎？`, '坐下之後，這桌的輸贏會算到你的帳本。', '是，坐下', () => act({ do: 'sit', at: p })) }) },
      h('span', { class: 'cw' }, WIND[w], !done && w === 0 && h('i', { class: 'g-dealer' }, m.renchan ? `莊${m.renchan}` : '莊')), h('b', {}, full(p)), h('strong', { class: tone(m.scores[p]) }, signed(m.scores[p])));
  };
  const people = room.seats.map((s, p) => [s, p]).filter(([s]) => s?.kind === 'user'), many = people.length > 1;
  swap(box, bar(),
    h('section', { class: 'square book' }, room.seats.map(chair), h('div', { class: 'code' }, done ? h('strong', {}, '結算了') : h('strong', {}, m.nextLabel), h('span', {}, `已記 ${m.count} 局`))),
    done && h('section', { class: 'card' }, h('p', { class: 'say' }, !room.booked?.some(x => x != null) ? '只有一個人有帳號，所以沒有進帳本。' : me != null ? `進你的帳本 ${signed(room.booked[me]) || '0'}，現在 ${plain(session.me.bal)}` : '已經入帳。'), btn('回大廳', () => go(location.pathname), 'wide')),
    !done && me != null && btn('記一局', () => record(room, m, act, full), 'wide hot'),
    !done && me == null && h('p', { class: 'say center muted' }, '如果桌上有一個是你，點那個名字坐下。'),
    m.hands.length > 0 && h('section', {}, h('h2', {}, '紀錄'), h('ul', { class: 'entries hands' }, m.hands.slice().reverse().map((x, i) => h('li', {}, h('span', { class: 'what' }, h('b', {}, text(x)), h('small', {}, `${x.label}，${x.by}記的`)),
      me != null && amount(x.delta[me]), i === 0 && !done && me != null && h('button', { type: 'button', class: 'link', onclick: () => confirmSheet('刪掉這一筆？', text(x), '刪掉', () => act({ do: 'undo' })) }, '刪掉'))))),
    !done && me != null && m.hands.length > 0 && h('section', { class: 'card agree' }, h('h2', {}, '打完了就結算'), h('p', { class: 'muted small' }, many ? '有帳號的人都按同意才會進帳本。之後再記或刪，要重新同意。' : '只有你有帳號，結算後不會進帳本。請朋友用連結坐下就能一起記。'),
      h('ul', { class: 'yes' }, people.map(([s, p]) => h('li', { class: s.agree ? 'on' : '' }, h('span', {}, s.name), h('b', {}, s.agree ? '同意了' : '還沒按')))),
      btn(room.seats[me].agree ? '先不要，還要打' : `同意結算（你 ${signed(m.scores[me]) || '0'}）`, () => act({ do: 'agree', on: !room.seats[me].agree }), room.seats[me].agree ? 'ghost wide' : 'wide')));
}

function record(room, m, act, full) {
  const r = { type: 'ron', winner: null, from: null, tai: 1, mult: 1 }, c = room.cfg, who = [0, 1, 2, 3].map(p => [p, full(p)]);
  sheet(m.nextLabel, close => {
    const more = h('div', { class: 'form' }), sum = h('ul', { class: 'yes two' }), ok = btn('記下來', () => { close(); act({ do: 'record', ...r }); }, 'wide');
    const ready = () => r.type === 'draw' || (r.winner != null && (r.type === 'tsumo' || (r.from != null && r.from !== r.winner)));
    const total = () => { ok.disabled = !ready(); const d = ready() ? preview(c, m, r) : null; swap(sum, d && r.type !== 'draw' && who.map(([p, n]) => h('li', {}, h('span', {}, n), h('b', { class: tone(d[p]) }, d[p] ? signed(d[p]) : '0')))); };
    const draw = () => {
      if (r.from === r.winner) r.from = null;
      swap(more, r.type !== 'draw' && [
        h('fieldset', {}, h('legend', {}, '誰胡'), choose('誰胡', who, r.winner, v => { r.winner = v; draw(); }, 'four')),
        r.type === 'ron' && r.winner != null && h('fieldset', {}, h('legend', {}, '誰放槍'), choose('誰放槍', who.filter(([p]) => p !== r.winner), r.from, v => { r.from = v; total(); }, 'four')),
        h('fieldset', {}, h('legend', {}, '幾台'), stepper('台數', r.tai, 0, 80, v => { r.tai = v; total(); }, ' 台'), h('p', { class: 'help-line' }, `不要算莊家和連莊，會自動加${m.renchan ? `（現在連 ${m.renchan}，加 ${1 + 2 * m.renchan} 台）` : '（莊家 1 台）'}。`)),
        c.leo !== 'off' && h('fieldset', {}, h('legend', {}, '豹子'), h('label', { class: 'switch' }, h('span', {}, '這局擲到豹子'), h('input', { type: 'checkbox', checked: r.mult > 1, onchange: e => { r.mult = e.target.checked ? (c.leo === 'fixed' ? c.leoX : 2) : 1; draw(); } })), r.mult > 1 && stepper('倍數', r.mult, 2, c.leoX, v => { r.mult = v; total(); }, ' 倍')),
      ], r.type === 'draw' && h('p', { class: 'say' }, '沒有人付錢，莊家連莊。'));
      total();
    };
    const top = choose('結果', [['ron', '放槍'], ['tsumo', '自摸'], ['draw', '流局']], r.type, v => { r.type = v; draw(); });
    draw(); return h('div', { class: 'form' }, top, more, sum, ok);
  });
}
