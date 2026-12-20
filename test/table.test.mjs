// node test/table.test.mjs：四人 AI 自動對局的正確性與統計
import assert from 'node:assert/strict';
import { createGame, runUntilInput, step, youDiscard, youClaim, handIds, seenIdsFor, aiDiscard, liveLeft, totalDanger, visibleFor } from '../public/table.js';
import { parseTiles } from '../public/engine.js';

function tileCount(g) {
  const c = new Array(42).fill(0);
  for (const st of g.seats) {
    for (let i = 0; i < 34; i++) { assert.ok(st.hand[i] >= 0 && st.hand[i] <= 4, `hand[${i}]=${st.hand[i]}`); c[i] += st.hand[i]; }
    for (const m of st.melds) for (const id of m.tiles) c[id]++;
    for (const r of st.river) if (!r.claimed) c[r.id]++;
    for (const f of st.flowers) c[f]++;
  }
  for (let i = g.head; i < g.tail; i++) c[g.wall[i]]++;
  return c;
}
function checkHandSizes(g) {
  g.seats.forEach((st, s) => {
    const n = st.hand.reduce((a, b) => a + b, 0) + 3 * st.melds.length;
    const ok = n === 16 || (n === 17 && (g.turn === s && g.phase !== 'claim' && g.phase !== 'draw')) || (g.phase === 'over' && g.result?.winner === s && n === 17);
    assert.ok(ok, `座位 ${s} 手牌 ${n} 張，phase=${g.phase} turn=${g.turn}`);
  });
}

function stats(opt, N) {
  const r = { games: 0, draw: 0, tsumo: 0, ron: 0, tai: 0, steps: 0, dealIn: [0, 0, 0, 0], win: [0, 0, 0, 0], melds: 0, discards: 0, flowers: 0 };
  for (let i = 0; i < N; i++) {
    const g = createGame({ ...opt, seed: 1000 + i, youAI: true });
    let n = 0;
    while (step(g)) {
      if (++n % 7 === 0) { checkHandSizes(g); }
      assert.ok(n < 2000, '對局沒有結束');
    }
    const c = tileCount(g);
    for (let k = 0; k < 34; k++) assert.equal(c[k], 4, `牌 ${k} 共 ${c[k]} 張`);
    if (opt.flowers) for (let k = 34; k < 42; k++) assert.equal(c[k], 1);
    r.games++; r.steps += n; r.discards += g.discards;
    r.melds += g.seats.reduce((a, st) => a + st.melds.length, 0);
    r.flowers += g.seats.reduce((a, st) => a + st.flowers.length, 0);
    const res = g.result;
    if (res.type === 'draw') r.draw++;
    else { r[res.type]++; r.tai += res.tai; r.win[res.winner]++; if (res.type === 'ron') r.dealIn[res.from]++; assert.equal(res.pay.reduce((a, b) => a + b, 0), 0); }
  }
  return r;
}

const t0 = performance.now();
const a = stats({ flowers: false, defense: true, level: 'strong' }, 150);
const t1 = performance.now();
const b = stats({ flowers: true, defense: true, level: 'strong' }, 100);
const c = stats({ flowers: false, defense: true, level: 'fast' }, 300);
const t2 = performance.now();
const d = stats({ flowers: false, defense: false, level: 'fast' }, 300);
const show = (name, r, ms) => console.log(name, `流局 ${(r.draw / r.games * 100).toFixed(0)}% 自摸 ${(r.tsumo / r.games * 100).toFixed(0)}% 放槍胡 ${(r.ron / r.games * 100).toFixed(0)}% 平均 ${(r.tai / Math.max(1, r.tsumo + r.ron)).toFixed(1)} 台 · 每局打 ${(r.discards / r.games).toFixed(0)} 張 副露 ${(r.melds / r.games).toFixed(1)} 組 花 ${(r.flowers / r.games).toFixed(1)}`, ms ? `· ${(ms / r.games).toFixed(1)} ms/局` : '');
show('strong 無花', a, t1 - t0); show('strong 有花', b); show('fast 防守', c, (t2 - t1) / 4); show('fast 不防守', d);
assert.ok(a.draw / a.games < 0.6 && a.tsumo + a.ron > 0);
assert.ok(b.flowers / b.games > 4, '有花局應該平均有花被補');
assert.ok(d.ron / d.games >= c.ron / c.games - 0.05, '不防守的放槍胡不應明顯少於防守');

// 從目前手牌開局、你操作
const g = createGame({ seed: 7, you: 1, from: { hand: parseTiles('123m456m789p234s56s88p9s'), melds: [], seen: parseTiles('1z2z3z9m') } });
assert.equal(g.phase, 'discard'); assert.equal(g.turn, 1); assert.equal(g.drawn, parseTiles('9s')[0]);
assert.deepEqual(handIds(g).slice(-1), parseTiles('9s'));
assert.equal(seenIdsFor(g).length, 4);
youDiscard(g, parseTiles('9s')[0]);
runUntilInput(g);
let guard = 0;
while (g.phase !== 'over' && guard++ < 200) {
  if (g.phase === 'youclaim') youClaim(g, g.offer.ron ? 'ron' : 'pass');
  else if (g.phase === 'discard') { if (g.canTsumo) { const { youTsumo } = await import('../public/table.js'); youTsumo(g); } else youDiscard(g, aiDiscard(g, g.you)); }
  runUntilInput(g);
}
assert.equal(g.phase, 'over');
console.log('from-current:', g.result.type, g.result.winner ?? '', g.log.slice(-3).join(' / '));
const v = visibleFor(g, 1); assert.equal(v.length, 34);
assert.ok(totalDanger(g, 1, 0) >= 0);
console.log('ok table');

// 連莊：收支加總為 0；閒家胡時莊家多付 1＋2N
{
  let seen = 0;
  for (let i = 0; i < 300 && seen < 20; i++) {
    const g = createGame({ seed: 7000 + i, youAI: true, renchan: 2, base: 5 });
    while (step(g)) { /* */ }
    const r = g.result;
    if (r.type === 'draw') continue;
    assert.equal(r.pay.reduce((a, b) => a + b, 0), 0);
    if (r.winner === 0) {
      assert.ok(r.score.items.some(([n]) => n === '連2拉2'), '莊家胡要有連2拉2');
      assert.equal(r.dealerExtra, 0);
    } else if (r.type === 'tsumo' || r.from === 0) {
      assert.equal(r.dealerExtra, 5);
      assert.equal(-r.pay[0], 5 + r.tai + 5);
      seen++;
    }
  }
  assert.ok(seen > 0, '要測到閒家胡、莊家付錢');
  console.log('ok renchan', seen);
}

