// node test/rooms.test.mjs：帳本與房間（輪莊、豹子、代打、結算、現場記帳、重開機接續、不洩漏別人的牌）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Ledger, Refused } from '../server/ledger.js';
import { Rooms, checkCfg } from '../server/rooms.js';
import { mulberry32 } from '../public/sim.js';
import { aiDiscard } from '../public/table.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const FAST = { dice: 1, called: 1, call: 40, ai: 0, aiClaim: 0, claim: 40, next: 40, grace: 0 };
const CFG = { di: 100, tai: 20, leo: 'fixed', leoX: 3, rounds: 1, think: 60, flowers: true, open: true };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
let files = 0;
function world(opt = {}) {
  const f = path.join(dir, `l${files++}.jsonl`), ledger = new Ledger(f);
  const who = ['a', 'b', 'c', 'd', 'e'].map(u => ledger.person(u, u.toUpperCase()));
  return { f, ledger, who, rooms: new Rooms({ ledger, times: { ...FAST, ...opt.times }, rng: opt.rng || mulberry32(opt.seed || 9), file: opt.file }) };
}
const total = (l) => sum([...l.people.values()].map(p => p.bal));

// ---- 帳本
{
  const { f, ledger, who: [a, b, c] } = world();
  assert.equal(ledger.game('g1', 'R', { [a.id]: 300, [b.id]: -300 }, { [a.id]: [1, 1, 0], [b.id]: [1, 0, 1] }, '測試'), true);
  assert.equal(ledger.game('g1', 'R', { [a.id]: 300, [b.id]: -300 }, {}, '重複'), false, '同一局只記一次');
  assert.throws(() => ledger.game('g2', 'R', { [a.id]: 1 }, {}, '不平'));
  assert.equal(ledger.transfer(b.id, c.id, 500, '晚餐', 'abcdefgh'), true); assert.equal(b.bal, -800, '轉帳可以轉到負的');
  assert.equal(ledger.transfer(b.id, c.id, 500, '晚餐', 'abcdefgh'), false, '同一次轉帳送兩次只算一次'); assert.equal(b.bal, -800);
  for (const x of [0, -5, 1.5, 1_000_001, '5', NaN, null]) assert.throws(() => ledger.transfer(a.id, b.id, x, '', 'abcdefgi'), Refused);
  assert.throws(() => ledger.transfer(a.id, a.id, 5, '', 'abcdefgj'), Refused); assert.throws(() => ledger.transfer(a.id, 99, 5, '', 'abcdefgk'), Refused);
  assert.equal(b.won, -300, '轉帳不影響牌桌輸贏'); assert.equal(total(ledger), 0);
  assert.deepEqual(ledger.history(b.id).rows.map(r => [r.amt, r.left]), [[-500, -800], [-300, -300]]);
  assert.deepEqual(ledger.history(b.id, 1).rows.map(r => r.left), [-300]);
  fs.appendFileSync(f, '{"t":"move","k":"壞');               // 斷電寫一半
  const again = new Ledger(f);
  assert.deepEqual(again.board(), ledger.board()); again.transfer(a.id, b.id, 1, '', 'zzzzzzzz'); assert.deepEqual(new Ledger(f).board(), again.board());
}
// ---- 設定
for (const bad of [{ di: -1 }, { di: 0, tai: 0 }, { tai: 10001 }, { leoX: 11 }, { leoX: 1 }, { leo: 'x' }, { rounds: 3 }, { think: 5 }, { di: 1.5 }]) assert.throws(() => checkCfg({ ...CFG, ...bad }), Refused);
console.log('ok 帳本與設定');

/** 四個真人，從各自看得到的畫面決定動作，順便檢查畫面沒有洩漏別人的牌 */
async function playOut(w, r, people, rnd, max = 200000) {
  const { rooms } = w;
  let steps = 0;
  while (r.status !== 'done') {
    assert.ok(++steps < max, '沒有打完');
    let moved = false;
    for (const me of people) {
      const v = rooms.view(r, me.id);
      if (v.table && r.status === 'play') v.table.players.forEach((pl, p) => {
        if (p !== v.me) { assert.equal(pl.hand, null, '看到別人的手牌'); for (const m of pl.melds) if (m.dark) assert.ok(m.tiles.every(t => t === -1), '看到別人的暗槓'); }
      });
      assert.ok(!JSON.stringify(v).includes('"wall"'));
      const go = (b) => { rooms.act(r, me, { ...b, seq: v.seq }); moved = true; }, t = v.table?.mine;
      if (v.me == null) continue;
      if (v.status === 'settled' && !v.seats[v.me].ready) go({ do: 'next' });
      else if (t?.claim) { const c = t.claim, o = ['pass', ...(c.ron ? ['ron', 'ron', 'ron'] : []), ...(c.pon ? ['pon'] : []), ...(c.kong ? ['kong'] : []), ...c.chis.map(x => `chi:${x}`)]; go({ do: 'claim', choice: o[Math.floor(rnd() * o.length)] }); }
      else if (t?.turn) {
        const hand = v.table.players[v.me].hand;
        if (t.tsumo) go({ do: 'tsumo' }); else if (t.kongs.length && rnd() < 0.5) go({ do: 'kong', tile: t.kongs[0].id }); else go({ do: 'discard', tile: rnd() < 0.85 ? aiDiscard(r.g, r.g.turn) : hand[Math.floor(rnd() * hand.length)] });
      }
    }
    if (!moved) await sleep(1);
  }
}
const watchAll = (rooms, r, people) => people.map(p => rooms.watch(r, p.id));

// ---- 四個真人打完一圈
{
  const w = world({ seed: 21 }), { rooms, ledger, who } = w, four = who.slice(0, 4);
  const r = rooms.create(four[0], 'play', CFG);
  four.slice(1).forEach((p, i) => rooms.act(r, p, { do: 'sit', at: i + 1 }));
  assert.throws(() => rooms.act(r, who[4], { do: 'sit', at: 0 }), Refused);
  assert.throws(() => rooms.act(r, four[1], { do: 'start', host: true }), Refused, '自稱開房的人要擋');
  watchAll(rooms, r, four);
  rooms.act(r, four[0], { do: 'start' });
  assert.equal(rooms.view(r, four[0].id).table, undefined, '擲骰時還看不到牌');
  while (r.status !== 'play') await sleep(1);
  const turn = rooms.place(r, r.g.turn), other = four[(turn + 1) % 4], tile = r.g.drawn;
  assert.throws(() => rooms.act(r, other, { do: 'discard', tile, p: turn, seq: r.seq }), Refused, '不能替別人出牌');
  assert.throws(() => rooms.act(r, who[4], { do: 'discard', tile, p: turn, seq: r.seq }), Refused, '旁觀的人不能出牌');
  assert.throws(() => rooms.act(r, four[turn], { do: 'discard', tile, seq: r.seq - 1 }), /慢了一步/);
  await playOut(w, r, four, mulberry32(3));
  assert.equal(total(ledger), 0); assert.equal(sum(r.match.scores), 0);
  assert.deepEqual(four.map(p => ledger.people.get(p.id).bal), r.match.scores, '四個真人：桌上分數＝帳本');
  assert.ok(four.every(p => ledger.people.get(p.id).hands === r.match.hands.length));
  // 逐局驗算金額與輪莊
  let dealer = r.match.hands[0].dealer, ren = 0;
  for (const h of r.match.hands) {
    assert.equal(h.dealer, dealer);
    if (h.type !== 'draw') {
      const pay = (p) => (100 + 20 * (h.tai + (p === dealer ? 1 + 2 * ren : 0))) * h.mult, want = [0, 0, 0, 0];
      for (let p = 0; p < 4; p++) if (h.type === 'tsumo' ? p !== h.winner : p === h.from) { want[p] -= pay(p); want[h.winner] += pay(p); }
      assert.deepEqual(h.delta, want);
    }
    if (h.type === 'draw' || h.winner === dealer) ren++; else { ren = 0; dealer = (dealer + 1) % 4; }
  }
  console.log('ok 四人一圈', r.match.hands.length, '局', r.match.scores.join(' '));
}
// ---- 兩個真人＋兩個電腦：只記真人之間的；一個人中途離開
{
  const w = world({ seed: 5 }), { rooms, ledger, who: [a, b] } = w, r = rooms.create(a, 'play', { ...CFG, rounds: 2 });
  rooms.act(r, b, { do: 'sit', at: 2 }); rooms.act(r, a, { do: 'ai', at: 1 }); rooms.act(r, a, { do: 'ai', at: 3 });
  watchAll(rooms, r, [a, b]); rooms.act(r, a, { do: 'start' });
  let want = 0, ai = 0;
  for (let i = 0; i < 6 && !(want && ai); i++) {                        // 打到真人互相有輸贏、也有輸贏電腦為止
    if (i) { rooms.act(r, a, { do: 'again' }); rooms.act(r, a, { do: 'start' }); }
    await playOut(w, r, [a, b], mulberry32(8 + i));
    for (const h of r.match.hands) for (const [x, y, n] of h.pays) { if (x === 0 && y === 2) want -= n; else if (x === 2 && y === 0) want += n; else ai += n; }
  }
  assert.ok(want && ai); assert.equal(a.bal, want); assert.equal(a.bal + b.bal, 0);
  rooms.act(r, a, { do: 'again' }); rooms.act(r, a, { do: 'start' });
  while (r.status !== 'play') await sleep(1);
  const n = r.match.hands.length;
  rooms.act(r, a, { do: 'leave' });
  assert.equal(r.host, b.id); assert.equal(rooms.view(r, a.id).me, null);
  while (r.status !== 'settled' && r.status !== 'done') { const v = rooms.view(r, b.id), t = v.table?.mine; if (t?.claim) rooms.act(r, b, { do: 'claim', choice: 'pass', seq: v.seq }); else if (t?.turn) rooms.act(r, b, { do: 'discard', tile: v.table.players[2].hand[0], seq: v.seq }); else await sleep(1); }
  assert.equal(r.match.hands.length, n + 1); assert.equal(r.seats[0].kind, 'ai', '離開的位子下一局變成電腦'); assert.equal(total(ledger), 0);
  rooms.act(r, b, { do: 'close' }); assert.equal(r.status, 'done');
  rooms.act(r, b, { do: 'leave' }); assert.ok(r.gone && !rooms.all.has(r.id));
  console.log('ok 真人＋電腦、離開');
}
// ---- 豹子：莊家喊倍；沒喊就不加倍；沒動兩次就代打；沒人在就停
{
  let force = 0; const base = mulberry32(77), w = world({ rng: () => (force > 0 ? (force--, 0.5) : base()), times: { call: 30 } }), { rooms, who } = w, four = who.slice(0, 4);
  const open = (cfg) => { const r = rooms.create(four[0], 'play', { ...CFG, ...cfg }); four.slice(1).forEach((p, i) => rooms.act(r, p, { do: 'sit', at: i + 1 })); return r; };
  const r = open({ leo: 'call', leoX: 10 }), off = watchAll(rooms, r, four);
  force = 3; rooms.act(r, four[0], { do: 'start' });
  assert.deepEqual(r.dice.d, [4, 4, 4]); assert.ok(r.dice.calling);
  const d = four[r.match.dealer], x = four[(r.match.dealer + 1) % 4];
  assert.throws(() => rooms.act(r, x, { do: 'call', x: 5, seq: r.seq }), Refused, '只有莊家能喊');
  for (const bad of [0, 11, 2.5, '3']) assert.throws(() => rooms.act(r, d, { do: 'call', x: bad, seq: r.seq }), Refused);
  rooms.act(r, d, { do: 'call', x: 10, seq: r.seq }); assert.equal(r.dice.mult, 10);
  while (r.status !== 'play') await sleep(1);
  rooms.act(r, d, { do: 'discard', tile: r.g.drawn, seq: r.seq });
  off.forEach(f => f()); rooms.T.offline = -1; rooms.arm(r);
  // 模擬都斷線：計時到了就停住
  const s = rooms.live(r); clearTimeout(s.timer); rooms.go(r, () => assert.fail('沒人在不能繼續')); assert.equal(r.paused, true);
  rooms.T.offline = 1000; watchAll(rooms, r, four); assert.equal(r.paused, false);

  const q = open({ leo: 'call', leoX: 5 }); watchAll(rooms, q, four); force = 3; rooms.act(q, four[0], { do: 'start' });
  await sleep(80); assert.equal(q.dice.calling, false); assert.equal(q.dice.mult, 1, '時間到沒喊＝不加倍'); assert.equal(q.seats[q.match.dealer].miss, 1);
  const o = open({ leo: 'off' }); force = 3; rooms.act(o, four[0], { do: 'start' }); assert.equal(o.dice.leo, false); assert.equal(o.dice.mult, 1);
  for (const z of [r, q, o]) rooms.drop(z);
  const f = open({ leo: 'fixed', leoX: 4 }); force = 3; rooms.act(f, four[0], { do: 'start' }); assert.equal(f.dice.mult, 4); rooms.drop(f);
  console.log('ok 豹子、逾時、暫停');
}
// ---- 逾時代打，按「我回來了」恢復；重開機接著打
{
  const file = path.join(dir, 'rooms.json'), w = world({ seed: 31, file, times: { claim: 5 } }), { rooms, ledger, who } = w, four = who.slice(0, 4);
  const r = rooms.create(four[0], 'play', CFG); four.slice(1).forEach((p, i) => rooms.act(r, p, { do: 'sit', at: i + 1 }));
  watchAll(rooms, r, four); r.cfg.think = 0.005; rooms.act(r, four[0], { do: 'start' });
  const t0 = Date.now(); while (r.match.hands.length < 2 && Date.now() - t0 < 20000) await sleep(5);
  assert.ok(r.match.hands.length >= 2 && r.seats.some(s => s.auto), '沒人動也要能打完');
  const p = r.seats.findIndex(s => s.auto); rooms.act(r, four[p], { do: 'back' }); assert.equal(r.seats[p].auto, false);
  rooms.save(true); clearTimeout(rooms.live(r).timer); r.gone = true;
  const b2 = new Rooms({ ledger: new Ledger(w.f), file, times: FAST }), r2 = b2.get(r.id);
  assert.equal(r2.match.hands.length, r.match.hands.length); assert.equal(total(b2.ledger), 0);
  watchAll(b2, r2, four); r2.cfg.think = 60; r2.paused = false; r2.seats.forEach(s => { s.auto = false; }); b2.arm(r2);
  await playOut({ rooms: b2 }, r2, four, mulberry32(4));
  assert.equal(sum(r2.match.scores), 0); assert.deepEqual(four.map(q => b2.ledger.people.get(q.id).bal), r2.match.scores);
  assert.deepEqual(new Ledger(w.f).board(), b2.ledger.board()); assert.equal(total(ledger), 0);
  console.log('ok 代打、重開機接續');
}
// ---- 現場記帳
{
  const w = world(), { rooms, ledger, who: [a, b, c] } = w, r = rooms.create(a, 'book', { ...CFG, leoX: 10 });
  rooms.act(r, b, { do: 'sit', at: 1 }); rooms.act(r, a, { do: 'guest', at: 2, name: ' 阿姨\n ' }); rooms.act(r, a, { do: 'guest', at: 3, name: '小明' });
  assert.equal(r.seats[2].name, '阿姨');
  assert.throws(() => rooms.act(r, a, { do: 'start' }), Refused); rooms.act(r, a, { do: 'start', dealer: 1 });
  const rec = (me, x) => rooms.act(r, me, { do: 'record', ...x });
  assert.throws(() => rec(c, { type: 'draw' }), Refused, '沒坐下不能記');
  rec(b, { type: 'draw' }); assert.equal(r.match.renchan, 1);
  rec(a, { type: 'ron', winner: 0, from: 1, tai: 3, mult: 1 });          // 莊家 b 連 1 放槍：100＋20×(3＋1＋2)＝220
  assert.deepEqual(r.match.scores, [220, -220, 0, 0]); assert.equal(r.match.dealer, 2);
  rec(a, { type: 'tsumo', winner: 2, tai: 2, mult: 10 });                 // 莊家自摸：(100＋20×3)×10
  assert.deepEqual(r.match.scores, [220 - 1600, -220 - 1600, 4800, -1600]);
  for (const bad of [{ type: 'ron', winner: 1, from: 1, tai: 1 }, { type: 'ron', winner: 1, tai: 1 }, { type: 'tsumo', winner: 4, tai: 1 }, { type: 'tsumo', winner: 1, tai: -1 }, { type: 'tsumo', winner: 1, tai: 1, mult: 11 }]) assert.throws(() => rec(a, bad), Refused);
  rooms.act(r, a, { do: 'agree', on: true }); assert.equal(r.status, 'book');
  rooms.act(r, b, { do: 'undo' }); assert.deepEqual(r.match.scores, [220, -220, 0, 0]); assert.equal(r.match.dealer, 2); assert.deepEqual(r.agree, {}, '有人改紀錄，同意要重來');
  assert.equal(ledger.log.length, 0, '還沒全部同意，不能入帳');
  rooms.act(r, a, { do: 'agree', on: true }); rooms.act(r, b, { do: 'agree', on: true });
  assert.equal(r.status, 'done'); assert.equal(a.bal, 220); assert.equal(b.bal, -220); assert.equal(a.hands, 2); assert.equal(b.deals, 1);
  console.log('ok 現場記帳');
}
process.exit(0);
