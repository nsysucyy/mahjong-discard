// node test/reality.test.mjs：現實模式的危險度與綜合建議
import assert from 'node:assert/strict';
import { parseTiles, toCounts, analyzeDiscards } from '../public/engine.js';
import { dangerFn, advise, threats, emptyOpp } from '../public/reality.js';

const opp = () => [emptyOpp(), emptyOpp(), emptyOpp()];
function run(hand, o) {
  const h = parseTiles(hand);
  const st = { hand: h, melds: [], seen: [], opp: o };
  const seen = new Array(34).fill(0);
  for (const x of o) { x.river.forEach(id => seen[id]++); x.melds.flat().forEach(id => seen[id]++); }
  const res = analyzeDiscards(toCounts(h), 0, seen);
  const dz = dangerFn(st);
  return { res, dz, a: advise(res.rows, dz, Math.max(...threats(o))) };
}

// 沒人有威脅：不犧牲牌效（同分時挑比較安全的）
{
  const { res, a } = run('123m456m789p22s34s68s3p1z', opp());
  assert.equal(a.pick.shanten, res.rows[0].shanten);
  assert.equal(a.pick.total, res.rows[0].total);
}
// 現物一定安全
{
  const o = opp(); o[1].river = parseTiles('3p'); o[1].tenpai = true;
  const { dz } = run('123m456m789p22s34s68s3p1z', o);
  assert.ok(dz(parseTiles('3p')[0]).by[1] === 0);
}
// 對家聽了、我還二向聽以上：打安全牌（防守）
{
  const o = opp();
  o[1].melds = [parseTiles('555z'), parseTiles('777s'), parseTiles('234p')];
  o[1].river = parseTiles('1s9m1z4m');
  o[1].tenpai = true;
  const { res, a, dz } = run('1m4m7m2p5p8p3s6s9s1z2z3z6z7z4p9p5m', o);
  assert.ok(res.rows[0].shanten >= 2);
  assert.ok(dz(a.pick.discard).total <= dz(res.rows[0].discard).total);
  console.log('fold case:', a.kind, 'pick', a.pick.discard, 'danger', dz(a.pick.discard).total.toFixed(2), 'vs top', dz(res.rows[0].discard).total.toFixed(2));
}
console.log('ok reality');
