// node test/sim3.test.mjs：V3 打完整局模擬
import assert from 'node:assert/strict';
import { simulateTable, resampleHidden } from '../public/sim3.js';
import { createGame, step, youClaim } from '../public/table.js';
import { mulberry32 } from '../public/sim.js';
import { parseTiles } from '../public/engine.js';

// resampleHidden 不改變總牌數
const g = createGame({ seed: 3, flowers: true, you: 0 });
for (let i = 0; i < 25; i++) step(g);
const count = (g) => { const c = new Array(42).fill(0); for (const st of g.seats) { st.hand.forEach((n, i) => c[i] += n); st.melds.forEach(m => m.tiles.forEach(t => c[t]++)); st.river.forEach(r => { if (!r.claimed) c[r.id]++; }); st.flowers.forEach(f => c[f]++); } for (let i = g.head; i < g.tail; i++) c[g.wall[i]]++; return c; };
const before = count(g), myHand = g.seats[0].hand.slice();
resampleHidden(g, mulberry32(9));
assert.deepEqual(count(g), before); assert.deepEqual(g.seats[0].hand, myHand);

const opts = { you: 0, roundWind: 0, flowers: false, base: 5, defense: true };
const t0 = performance.now();
// 聽牌（兩面 47s）vs 打掉聽牌張變一向聽
const from = { hand: parseTiles('123m456m789p234s56s88p9s'), melds: [], seen: [] };
const res = simulateTable({ from, opts, cands: [parseTiles('9s')[0], parseTiles('8p')[0], parseTiles('1m')[0]], seed: 1 }, 300);
const ms = performance.now() - t0;
const show = (r, name) => console.log(name, `胡 ${(r.wins / r.trials * 100).toFixed(0)}% 放槍 ${(r.dealIn / r.trials * 100).toFixed(0)}% 期望 ${(r.gain / r.trials).toFixed(2)}`);
show(res[0], '打9s（聽47s）'); show(res[1], '打8p（退一向聽）'); show(res[2], '打1m（退）');
console.log(`${ms.toFixed(0)} ms / 900 局`);
assert.ok(res[0].wins > res[1].wins && res[0].wins > res[2].wins, '聽牌打法胡牌率應最高');
assert.ok(res[0].gain > res[2].gain, '聽牌打法期望值應較高');
for (const r of res) assert.equal(r.trials, 300);

// 對局中途：從 game 狀態模擬
const g2 = createGame({ seed: 11, you: 2 });
for (let i = 0; i < 500 && !(g2.phase === 'discard' && g2.turn === 2); i++) { if (g2.phase === 'youclaim') youClaim(g2, 'pass'); else step(g2); }
assert.ok(g2.phase === 'discard' && g2.turn === 2, `phase=${g2.phase}`);
const ids = []; g2.seats[2].hand.forEach((n, i) => { if (n) ids.push(i); });
const r2 = simulateTable({ game: JSON.stringify(g2), opts, cands: ids.slice(0, 3), seed: 5 }, 60);
assert.equal(r2.length, 3); assert.ok(r2.every(r => r.trials === 60));
console.log('ok sim3');
