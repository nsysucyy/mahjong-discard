import { shanten, toCounts, parseTiles, ukeire, analyzeDiscards, randomHand, formatTiles, tileName } from '../public/engine.js';
import assert from 'node:assert/strict';

// 暴力胡牌判定（獨立實作）
function isWin(c, melds) {
  const need = 5 - melds;
  const total = c.reduce((a, b) => a + b, 0);
  if (total !== need * 3 + 2) return false;
  for (let i = 0; i < 34; i++) if (c[i] >= 2) { c[i] -= 2; const ok = allMelds(c); c[i] += 2; if (ok) return true; }
  return false;
}
function allMelds(c) {
  let i = 0; while (i < 34 && !c[i]) i++;
  if (i === 34) return true;
  if (c[i] >= 3) { c[i] -= 3; const ok = allMelds(c); c[i] += 3; if (ok) return true; }
  if (i < 27 && i % 9 <= 6 && c[i + 1] && c[i + 2]) { c[i]--; c[i+1]--; c[i+2]--; const ok = allMelds(c); c[i]++; c[i+1]++; c[i+2]++; if (ok) return true; }
  return false;
}
const H = s => toCounts(parseTiles(s));

// 固定案例
assert.equal(shanten(H('123456789m123456p11s')), -1);
assert.equal(shanten(H('123456789m123456p1s')), 0);
let u = ukeire(H('123456789m123456p1s'), 0, null);
assert.deepEqual(u.tiles.map(t => t.id), [18]);
u = ukeire(H('123456789m123p45p11s'), 0, null);
assert.deepEqual(u.tiles.map(t => tileName(t.id)), ['三筒', '六筒']);
assert.equal(shanten(H('123m456p789s1113z'), 1), 0);              // 一組副露：13 張單吊聽牌
assert.equal(shanten(H('123m456p789s1113z33z'.slice(0,0)+'123m456p789s11133z'), 1), -1); // 一組副露：14 張胡
assert.equal(shanten(H('1112345678999m111z')), 0);              // 九蓮形 + 刻子：16 張聽牌
console.log('fixed cases ok');

// 隨機一致性
let seed = 12345; const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let n17 = 0, n16 = 0, tenpai = 0;
for (let iter = 0; iter < 3000; iter++) {
  const melds = iter % 4 === 0 ? Math.floor(rng() * 3) : 0;
  const sz = 16 - 3 * melds;
  const h = toCounts(randomHand(sz + 1, rng));
  // 17 張：胡牌判定一致
  assert.equal(shanten(h, melds) === -1, isWin(h, melds), formatTiles(Object.keys(h)));
  n17++;
  // 去掉一張成 16 張
  const d = h.findIndex(x => x > 0); h[d]--;
  const s = shanten(h, melds);
  let canWin = false;
  for (let t = 0; t < 34; t++) if (h[t] < 4) { h[t]++; if (isWin(h, melds)) canWin = true; h[t]--; }
  assert.equal(s === 0, canWin, 'tenpai mismatch');
  if (s === 0) tenpai++;
  // 換一張最多降 1，且 s>=1 時一定存在降 1 的換法
  let bestAfter = 99;
  for (let t = 0; t < 34; t++) {
    if (h[t] >= 4) continue; h[t]++;
    for (let x = 0; x < 34; x++) { if (!h[x]) continue; h[x]--; const s2 = shanten(h, melds); h[x]++; if (s2 < bestAfter) bestAfter = s2; }
    h[t]--;
  }
  assert.ok(bestAfter >= s - 1, 'dropped more than 1');
  if (s >= 1) assert.equal(bestAfter, s - 1, 'no improving exchange');
  n16++;
}
console.log(`random ok: ${n17} x17, ${n16} x16 (tenpai ${tenpai})`);

// 效能
let t0 = performance.now();
const hh = toCounts(parseTiles('1234m569p13478s237z'));
const r = analyzeDiscards(hh, { depth2: true });
console.log('depth2 analysis ms', (performance.now() - t0).toFixed(1), 'shanten', r.shanten, 'best', tileName(r.rows[0].discard), r.rows[0].total, r.rows[0].second);

// 接近胡牌的手：隨機胡牌型 → 換掉 k 張
function randomWin(rng) {
  for (;;) {
    const c = new Array(34).fill(0);
    for (let g = 0; g < 5; g++) {
      if (rng() < 0.6) { const s = Math.floor(rng() * 3), n = Math.floor(rng() * 7); for (let k = 0; k < 3; k++) c[s * 9 + n + k]++; }
      else c[Math.floor(rng() * 34)] += 3;
    }
    c[Math.floor(rng() * 34)] += 2;
    if (c.every(x => x <= 4)) return c;
  }
}
let near = { 0: 0, 1: 0, 2: 0, 3: 0 };
for (let iter = 0; iter < 2000; iter++) {
  const c = randomWin(rng);
  assert.equal(shanten(c), -1, 'win not detected');
  const k = iter % 4;
  for (let j = 0; j < k; j++) { let x; do { x = Math.floor(rng() * 34); } while (!c[x]); c[x]--; let y; do { y = Math.floor(rng() * 34); } while (c[y] >= 4); c[y]++; }
  let x; do { x = Math.floor(rng() * 34); } while (!c[x]); c[x]--;   // 16 張
  const s = shanten(c);
  assert.ok(s <= k, `k=${k} but shanten ${s}`);
  let canWin = false;
  for (let t = 0; t < 34; t++) if (c[t] < 4) { c[t]++; if (isWin(c, 0)) canWin = true; c[t]--; }
  assert.equal(s === 0, canWin, 'tenpai mismatch (near)');
  let bestAfter = 99;
  for (let t = 0; t < 34; t++) { if (c[t] >= 4) continue; c[t]++; for (let y = 0; y < 34; y++) { if (!c[y]) continue; c[y]--; const s2 = shanten(c); c[y]++; if (s2 < bestAfter) bestAfter = s2; } c[t]--; }
  assert.ok(bestAfter >= s - 1); if (s >= 1) assert.equal(bestAfter, s - 1);
  near[Math.min(s, 3)]++;
}
console.log('near-win ok, shanten distribution', near);
