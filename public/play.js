// 多人牌桌：大廳、開桌、排行榜、帳本。牌桌畫面在 play-table.js，現場記帳在 play-book.js。
import { h, btn, swap, get, post, tryTo, toast, session, sheet, closeSheets, choose, stepper, numberInput, plain, amount, num, LEO } from './play-ui.js?v={v}';
import { enterRoom, leaveRoom, miniTable } from './play-table.js?v={v}';

const main = document.getElementById('main'), tabs = document.getElementById('tabs');
const CFG_KEY = 'mj_room_cfg';

// ---- 換頁：?r=房號、?go=board、?go=bank
function go(url, replace) { history[replace ? 'replaceState' : 'pushState'](null, '', url); route(); }
addEventListener('popstate', route);
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="?"]');
  if (a && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(a.getAttribute('href') === '?' ? location.pathname : a.getAttribute('href')); }
});

async function route() {
  closeSheets(); leaveRoom();
  const q = new URLSearchParams(location.search), room = q.get('r'), page = q.get('go') || 'home';
  if (!session.me) { try { await get('/api/me'); } catch (e) { return swap(main, sorry(e.message)); } }
  document.body.classList.toggle('in-room', !!room && !!session.me);
  tabs.hidden = !session.me || !!room;
  tabs.querySelectorAll('a').forEach(a => { a.dataset.go === page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  scrollTo(0, 0);
  if (!session.me) return swap(main, welcome(room));
  if (room) return enterRoom(main, room, go);
  try { await ({ board, bank }[page] || home)(); } catch (e) { swap(main, sorry(e.message)); }
}
const sorry = (msg) => h('section', { class: 'card sorry' }, h('p', {}, msg), btn('再試一次', route));

function welcome(room) {
  const login = 'https://sso.onlte.com/?redirect=' + encodeURIComponent(location.href);
  return h('section', { class: 'welcome' }, miniTable(['東', '南', '西', '北'], 'big'),
    h('h1', {}, room ? '朋友在等你坐下' : '湊一桌，帳自動記'),
    h('p', {}, '跟朋友線上打 16 張，底、台、豹子幾倍自己訂。每一局打完就入帳，誰贏誰輸排行榜看得到。'),
    h('a', { class: 'btn', href: login }, '登入後開始'),
    h('p', { class: 'muted' }, '用 onlte 帳號登入。還沒有的話，請朋友給你邀請碼，再到 ', h('a', { href: 'https://onlte.com/register' }, '註冊頁'), '。'),
    points());
}
const points = () => h('p', { class: 'points muted' }, '點數只用來計分，沒有金錢價值，不能買賣或兌換。');

// ---- 大廳
async function home() {
  const j = await get('/api/home');
  const row = (r) => h('a', { class: 'room', href: '?r=' + r.id }, miniTable(r.names),
    h('div', { class: 'room-txt' }, h('b', {}, r.kind === 'book' ? '現場記帳' : `底 ${num(r.cfg.di)}　台 ${num(r.cfg.tai)}`),
      h('span', {}, r.names.filter(Boolean).join('、')),
      h('small', {}, r.kind === 'book' ? `底 ${num(r.cfg.di)}　台 ${num(r.cfg.tai)}` : `${LEO(r.cfg)}，打 ${r.cfg.rounds} 圈`)),
    h('span', { class: 'state' }, r.status === 'wait' ? `缺 ${r.names.filter(x => !x).length}` : r.status === 'done' ? '打完了' : r.label));
  const code = h('input', { type: 'text', placeholder: '6 碼房號', maxlength: 6, autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': '房號' });
  swap(main,
    h('section', { class: 'start' },
      h('button', { type: 'button', class: 'big-go', onclick: () => create('play') }, h('b', {}, '開一桌'), h('span', {}, '線上打，每局自動入帳')),
      h('button', { type: 'button', class: 'big-go paper', onclick: () => create('book') }, h('b', {}, '現場記帳'), h('span', {}, '真的牌桌，幫你算錢'))),
    h('form', { class: 'join', onsubmit: e => { e.preventDefault(); const v = code.value.trim().toUpperCase(); if (v) go('?r=' + encodeURIComponent(v)); } }, code, h('button', { class: 'btn ghost' }, '用房號加入')),
    j.mine.length > 0 && h('section', {}, h('h2', {}, '我坐下的桌'), h('div', { class: 'rooms' }, j.mine.map(row))),
    h('section', {}, h('h2', {}, '在等人的桌'), j.open.length ? h('div', { class: 'rooms' }, j.open.map(row)) : h('p', { class: 'nothing' }, '現在沒有人在等。開一桌，把連結傳給朋友。')),
    points());
}

function create(kind) {
  let c = { di: 100, tai: 20, leo: 'call', leoX: 10, rounds: 1, think: 30, flowers: true, open: true };
  try { c = { ...c, ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') }; } catch { /* 用預設 */ }
  const book = kind === 'book', PRE = [[30, 10], [50, 20], [100, 20], [100, 50], [300, 100]];
  sheet(book ? '現場記帳' : '開一桌', close => {
    const eg = h('p', { class: 'eg' }), x = h('div', {}), di = numberInput(c.di, v => { c.di = v; show(); }, { 'aria-label': '底' }), tai = numberInput(c.tai, v => { c.tai = v; show(); }, { 'aria-label': '台' });
    const pre = h('div', { class: 'choose' });
    const show = () => {
      swap(pre, PRE.map(([a, b]) => h('button', { type: 'button', 'aria-pressed': String(c.di === a && c.tai === b), 'data-k': `${a}/${b}`, onclick: () => { c.di = a; c.tai = b; di.value = a; tai.value = b; show(); } }, `${a} / ${b}`)));
      const one = c.di + c.tai * 3, ok = Number.isFinite(one);
      eg.textContent = !ok ? '底和台都要填' : `胡 3 台：${num(c.di)} ＋ ${num(c.tai)}×3 ＝ ${num(one)}` + (c.leo === 'off' ? '' : `，豹子${c.leo === 'call' ? '喊' : ''} ${c.leoX} 倍 ＝ ${num(one * c.leoX)}`);
    };
    const times = () => swap(x, c.leo !== 'off' && h('div', { class: 'line' }, h('span', {}, c.leo === 'call' ? '最多喊到' : '固定'), stepper('豹子倍數', c.leoX, 2, 10, v => { c.leoX = v; show(); }, ' 倍')));
    show(); times();
    return h('div', { class: 'form' },
      h('fieldset', {}, h('legend', {}, '底 / 台'), pre, h('div', { class: 'pair-in' }, h('label', {}, '底', di), h('label', {}, '每台', tai))),
      h('fieldset', {}, h('legend', {}, '豹子'), h('p', { class: 'help-line' }, '開局擲三顆骰子，三顆一樣就是豹子，那一局輸贏加倍。'),
        choose('豹子', [['call', '莊家喊'], ['fixed', '固定倍數'], ['off', '不加倍']], c.leo, v => { c.leo = v; times(); show(); }), x),
      eg,
      !book && h('fieldset', {}, h('legend', {}, '打多久'), choose('圈數', [[1, '1 圈'], [2, '2 圈'], [4, '4 圈（一將）']], c.rounds, v => { c.rounds = v; })),
      !book && h('fieldset', {}, h('legend', {}, '每一步可以想'), choose('思考時間', [[15, '15 秒'], [30, '30 秒'], [60, '60 秒']], c.think, v => { c.think = v; })),
      !book && h('label', { class: 'switch' }, h('span', {}, '用花牌'), h('input', { type: 'checkbox', checked: c.flowers, onchange: e => { c.flowers = e.target.checked; } })),
      !book && h('label', { class: 'switch' }, h('span', {}, '讓大廳的人看到這桌'), h('input', { type: 'checkbox', checked: c.open, onchange: e => { c.open = e.target.checked; } })),
      btn(book ? '開始記帳' : '開桌', e => tryTo(async () => {
        const b = e.currentTarget; if (!Number.isFinite(c.di + c.tai)) return toast('底和台都要填');
        b.disabled = true;
        try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); const j = await post('/api/create', { kind, cfg: c }); close(); go('?r=' + j.id); } finally { b.disabled = false; }
      }), 'wide'));
  });
}

// ---- 排行榜
let sort = 'won';
async function board() {
  const j = await get('/api/board'), list = h('div', {});
  const rate = (r) => (r.hands ? r.wins / r.hands : 0), MIN = 20;
  const draw = () => {
    const rows = j.rows.filter(r => (sort === 'rate' ? r.hands >= MIN : sort === 'won' ? r.hands : true)).sort((a, b) => (sort === 'rate' ? rate(b) - rate(a) : b[sort] - a[sort]) || b.hands - a.hands);
    let rank = 0, prev;
    swap(list, rows.length ? h('ol', { class: 'ranks' }, rows.map((r, i) => {
      const v = sort === 'rate' ? rate(r) : r[sort]; if (v !== prev) rank = i + 1; prev = v;
      const mine = r.id === session.me.id, inner = [h('span', { class: 'rk' }, rank), h('span', { class: 'who' }, h('b', {}, r.name), h('small', {}, r.hands ? `${num(r.hands)} 局，胡 ${r.wins}，放槍 ${r.deals}` : '還沒打過')),
        sort === 'rate' ? h('b', { class: 'amt' }, (rate(r) * 100).toFixed(0) + '%') : sort === 'bal' ? h('b', { class: 'amt ' + (r.bal < 0 ? 'minus' : '') }, plain(r.bal)) : amount(r.won)];
      return h('li', { class: mine ? 'me' : '' }, mine ? h('div', {}, inner) : h('button', { type: 'button', onclick: () => transfer(r), 'aria-label': `${r.name}，轉帳給他` }, inner));
    })) : h('p', { class: 'nothing' }, sort === 'rate' ? `打滿 ${MIN} 局才會排胡牌率。` : '還沒有人上榜，打一局就有了。'));
  };
  swap(main, h('h1', {}, '排行榜'), choose('排序', [['won', '牌桌輸贏'], ['bal', '餘額'], ['rate', '胡牌率']], sort, v => { sort = v; draw(); }), list,
    h('p', { class: 'muted small' }, '牌桌輸贏只算打牌的結果，轉帳不影響。餘額包含轉帳。點一個人可以轉帳給他。'), points());
  draw();
}

// ---- 帳本
async function bank() {
  const j = await get('/api/ledger'), list = h('ul', { class: 'entries' }), more = h('div', { class: 'more' });
  let skip = 0, day = '';
  const add = (rows) => {
    for (const r of rows) {
      const t = new Date(r.at), d = t.toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', weekday: 'short' });
      if (d !== day) list.append(h('li', { class: 'day' }, day = d));
      list.append(h('li', {}, h('span', { class: 'what' }, h('b', {}, r.who ? (r.amt > 0 ? `${r.who.name} 轉給你` : `轉給 ${r.who.name}`) : r.n), h('small', {}, [t.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }), r.who && r.n].filter(Boolean).join('，'))),
        h('span', { class: 'nums' }, amount(r.amt), h('small', {}, `剩 ${plain(r.left)}`))));
    }
    skip += rows.length;
  };
  const next = (m) => swap(more, m && btn('看更早的', () => tryTo(async () => { const k = await get('/api/ledger?skip=' + skip); add(k.rows); next(k.more); }), 'ghost'));
  const { bal } = session.me;
  swap(main, h('section', { class: 'slip' }, h('span', {}, '目前餘額'), h('strong', { class: bal < 0 ? 'minus' : '' }, plain(bal)), h('p', {}, bal < 0 ? `你還欠 ${num(bal)} 點` : bal > 0 ? '目前是贏家' : '不欠也不賺'), btn('轉帳', () => transfer())),
    h('h2', {}, '明細'), j.rows.length ? list : h('p', { class: 'nothing' }, '還沒有紀錄。打完一局或收到轉帳就會出現在這裡。'), more, points());
  add(j.rows); next(j.more);
}

async function transfer(to) {
  const people = to ? [] : (await tryTo(() => get('/api/people')))?.rows;
  if (!people) return;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');
  let amt = NaN, note = '';
  sheet('轉帳', close => {
    const left = h('p', { class: 'eg' }), ok = btn('轉過去', () => tryTo(send), 'wide'), pickBox = h('div', {});
    const show = () => { const good = to && amt >= 1 && amt <= 1_000_000; ok.disabled = !good; ok.textContent = good ? `轉 ${num(amt)} 給 ${to.name}` : '轉過去'; left.textContent = !to ? '先選要轉給誰' : !good ? '金額 1 到 1,000,000' : `轉完你剩 ${plain(session.me.bal - amt)}`; };
    const draw = (word = '') => {
      if (to) return swap(pickBox, h('div', { class: 'picked' }, h('b', {}, to.name), people.length > 0 && h('button', { type: 'button', class: 'link', onclick: () => { to = null; draw(); show(); } }, '換人')));
      const hit = people.filter(p => p.name.toLowerCase().includes(word.toLowerCase()));
      swap(pickBox, people.length > 8 && h('input', { type: 'search', placeholder: '找名字', value: word, 'data-k': 'find', oninput: e => draw(e.target.value) }),
        hit.length ? h('div', { class: 'choose people' }, hit.slice(0, 24).map(p => h('button', { type: 'button', onclick: () => { to = p; draw(); show(); money.focus(); } }, p.name))) : h('p', { class: 'nothing' }, people.length ? '沒有這個名字' : '還沒有其他人。一起坐下打過牌的人才會出現在這裡。'));
    };
    const money = numberInput('', v => { amt = v; show(); }, { class: 'money', placeholder: '0', 'aria-label': '金額' });
    async function send() {
      ok.disabled = true;
      try { await post('/api/transfer', { to: to.id, amt, note, key }); close(); toast(`轉了 ${num(amt)} 給 ${to.name}`); route(); } finally { show(); }
    }
    draw(); show();
    return h('div', { class: 'form' }, h('fieldset', {}, h('legend', {}, '給誰'), pickBox), h('fieldset', {}, h('legend', {}, '多少'), money), h('fieldset', {}, h('legend', {}, '備註（可以不填）'), h('input', { type: 'text', maxlength: 30, placeholder: '例：上次的宵夜', oninput: e => { note = e.target.value; } })), left, ok);
  });
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && session.me && !new URLSearchParams(location.search).get('r') && !document.querySelector('dialog[open]')) route(); });
route();
