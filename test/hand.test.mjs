// node test/hand.test.mjs：多人牌局流程。隨機亂打上千局檢查牌數守恆，再逐條檢查截胡、過水、搶槓、付錢
import assert from 'node:assert/strict';
import { newHand, begin, discard, answer, kong, tsumo, aiTurn, aiAnswer, payTai, Illegal, liveLeft } from '../server/hand.js';
import { mulberry32 } from '../public/sim.js';
import { parseTiles } from '../public/engine.js';

const T = (s) => parseTiles(s), one = (s) => T(s)[0];
function count(g) {
  const c = new Array(42).fill(0);
  for (const st of g.seats) {
    st.hand.forEach((n, i) => { assert.ok(n >= 0 && n <= 4); c[i] += n; });
    for (const m of st.melds) for (const id of m.tiles) c[id]++;
    for (const r of st.river) if (!r.claimed) c[r.id]++;
    for (const f of st.flowers) c[f]++;
  }
  for (let i = g.head; i < g.tail; i++) c[g.wall[i]]++;
  c.forEach((n, i) => assert.equal(n, i < 34 ? 4 : g.flowersOn ? 1 : 0, `牌 ${i} 有 ${n} 張`));
}

const seen = { draw: 0, tsumo: 0, ron: 0, rob: 0, kong: 0, multi: 0 };
for (let n = 0; n < 1500; n++) {
  const rng = mulberry32(n + 1), smart = n % 3 === 0;
  const g = newHand({ flowers: n % 2 === 0, roundWind: n % 4, renchan: n % 3, rng });
  begin(g);
  let steps = 0;
  while (g.phase !== 'over') {
    assert.ok(++steps < 3000);
    if (g.phase === 'discard') {
      const s = g.turn, size = g.seats[s].hand.reduce((a, b) => a + b, 0) + 3 * g.seats[s].melds.length;
      assert.equal(size, 17);
      if (g.kongs.length && rng() < 0.7) { kong(g, s, g.kongs[0].id); seen.kong++; }
      else if (smart || g.canTsumo) aiTurn(g, s);
      else { const ids = g.seats[s].hand.flatMap((k, i) => k ? [i] : []); discard(g, s, ids[Math.floor(rng() * ids.length)]); }
    } else {
      const wait = Object.keys(g.claim.opts).map(Number).filter(o => g.claim.ans[o] == null);
      assert.ok(wait.length, '等不到任何人');
      if (wait.length > 1) seen.multi++;
      const s = wait[Math.floor(rng() * wait.length)], x = g.claim.opts[s];
      if (smart) aiAnswer(g, s);
      else {
        const all = ['pass', ...(x.ron ? ['ron'] : []), ...(x.pon ? ['pon'] : []), ...(x.kong ? ['kong'] : []), ...x.chis.map(c => `chi:${c}`)];
        answer(g, s, all[Math.floor(rng() * all.length)]);
      }
    }
    if (steps % 5 === 0) count(g);
  }
  count(g);
  seen[g.result.type]++; if (g.result.rob) seen.rob++;
  if (g.result.type !== 'draw') {
    assert.ok(g.result.tai >= 0 && g.result.flows.every(f => f.to === g.result.winner && f.from !== f.to && f.tai >= g.result.tai));
    assert.equal(g.result.items.reduce((a, [, k]) => a + k, 0), g.result.tai);
  }
}
for (const k of Object.keys(seen)) assert.ok(seen[k] > 0, `沒有測到 ${k}`);
console.log('ok 隨機對局', JSON.stringify(seen));

/** 擺一個局面：hands 依東南西北，輪到 turn 家打牌 */
function setup(hands, turn = 0, renchan = 0) {
  const g = newHand({ flowers: false, roundWind: 0, renchan, rng: mulberry32(5) });
  const pool = []; for (let i = 0; i < 34; i++) for (let k = 0; k < 4; k++) pool.push(i);
  hands.forEach((h, s) => { g.seats[s].hand.fill(0); for (const id of T(h)) { g.seats[s].hand[id]++; pool.splice(pool.indexOf(id), 1); } });
  g.wall = pool; g.head = 0; g.tail = pool.length; g.turn = turn; g.phase = 'discard';
  return g;
}
const junk = '147m258p369s1234567z';                                     // 16 張散牌
const wait9s = '123m456m789m123p99p78s';                                 // 聽 6s 9s
{
  // 截胡：南、西都能胡東打的 9s，南家在前；西先喊也要等南
  const g = setup(['9s' + junk, wait9s, '222m333m444m555p88p78s', junk]);
  discard(g, 0, one('9s'));
  assert.deepEqual(Object.keys(g.claim.opts).map(Number).filter(o => g.claim.opts[o].ron), [1, 2]);
  answer(g, 2, 'ron'); assert.equal(g.phase, 'claim', '前面的人還沒決定，不能先給後面的胡');
  answer(g, 1, 'ron'); assert.equal(g.result.winner, 1); assert.deepEqual(g.result.flows.map(f => f.from), [0]);
  assert.equal(g.result.flows[0].tai, g.result.tai + 1, '莊家放槍多付莊家 1 台');
}
{
  // 過水：放過 9s 之後，自己還沒摸牌前，別人再打 6s 也不能胡；自己摸過牌就可以
  const h = setup(['9s' + junk, junk, '6s' + junk, wait9s], 0);
  discard(h, 0, one('9s'));
  while (h.phase === 'claim') { const s = +Object.keys(h.claim.opts).find(o => h.claim.ans[o] == null); answer(h, s, 'pass'); }
  assert.equal(h.pass[3], true);
  h.turn = 2; h.phase = 'discard'; discard(h, 2, one('6s'));
  assert.ok(!(h.phase === 'claim' && h.claim.opts[3]?.ron), '過水期間不能胡');
}
{
  // 搶槓：東家加槓 9s，南家聽 6s 9s
  const g = setup(['9s147m258p1234567z', wait9s, junk, junk]);
  g.seats[0].melds.push({ tiles: T('999s'), type: 'pung', from: 2, concealed: false });
  g.kongs = [{ id: one('9s'), kind: 'kakan' }];
  kong(g, 0, one('9s'));
  assert.equal(g.claim.rob, true); assert.equal(g.claim.opts[1].pon, false);
  const h = structuredClone(g);
  answer(g, 1, 'ron');
  assert.equal(g.result.rob, true); assert.ok(g.result.items.some(([n]) => n === '搶槓'));
  answer(h, 1, 'pass');
  assert.equal(h.seats[0].melds[0].type, 'kong'); assert.equal(h.phase, 'discard'); assert.equal(h.turn, 0);
}
{
  // 亂來的動作都擋掉
  const g = setup(['9s' + junk, junk, junk, junk]);
  for (const f of [() => discard(g, 1, 0), () => discard(g, 0, one('9p')), () => discard(g, 0, -1), () => discard(g, 0, 'x'), () => tsumo(g, 0), () => kong(g, 0, 0), () => answer(g, 1, 'ron')]) assert.throws(f, Illegal);
  assert.ok(liveLeft(g) > 0);
}
assert.deepEqual(payTai(null, 2, 3, 2), [{ from: 0, to: 2, tai: 8 }, { from: 1, to: 2, tai: 3 }, { from: 3, to: 2, tai: 3 }]);
assert.deepEqual(payTai(null, 0, 5, 1).map(f => f.tai), [5, 5, 5]);
console.log('ok 截胡、過水、搶槓、付錢');
