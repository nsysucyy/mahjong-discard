// node test/record.test.mjs：現實模式（牌桌記錄）的重播、吃碰槓胡與建議
import assert from 'node:assert/strict';
import { parseTiles } from '../public/engine.js';
import { replay, wallLeft, turnAdvice, claimAdvice, oppClaims, nextDealer, visibleCounts } from '../public/record.js';

const T = (s) => parseTiles(s)[0];
const setup = (hand, dealer = 0, extra = {}) => ({ dealer, hand: parseTiles(hand), flowers: 0, flowersOn: false, roundWind: 0, ...extra });

// 你是莊：先摸第 17 張，再打
{
  const st = setup('123m456m789p22s34s68s3p');
  let s = replay(st, []);
  assert.equal(s.turn, 0); assert.equal(s.phase, 'draw');
  assert.equal(wallLeft(s), 136 - 16 - 64);
  s = replay(st, [{ t: 'draw', id: T('1z') }]);
  assert.equal(s.phase, 'discard');
  const a = turnAdvice(s);
  assert.equal(a.kind, 'discard');
  assert.equal(a.adv.pick.discard, T('1z'), '孤張東應該先打');
  s = replay(st, [{ t: 'draw', id: T('1z') }, { t: 'discard', p: 0, id: T('1z') }]);
  assert.equal(s.phase, 'claim');
  s = replay(st, [{ t: 'draw', id: T('1z') }, { t: 'discard', p: 0, id: T('1z') }, { t: 'pass' }]);
  assert.equal(s.turn, 1); assert.equal(s.phase, 'draw');
  console.log('ok dealer flow');
}

// 上家是莊：上家先打；你可以吃上家的牌
{
  const st = setup('123m456m789p22s34s68s3p5z', 3);
  const ev = [{ t: 'discard', p: 3, id: T('5s') }];
  const s = replay(st, ev);
  assert.equal(s.taken, 1, '上家摸了一張才打');
  const c = claimAdvice(s);
  assert.ok(c.opts.some(o => o.t === 'chow'), '可以吃 5 條');
  // 吃 34-5 條
  const s2 = replay(st, [...ev, { t: 'chow', p: 0, seq: T('3s') }]);
  assert.equal(s2.phase, 'discard'); assert.equal(s2.turn, 0);
  assert.equal(s2.players[0].melds.length, 1);
  assert.equal(s2.players[3].river[0].claimed, true);
  const a = turnAdvice(s2);
  assert.equal(a.kind, 'discard');
  console.log('ok chow from 上家');
}

// 對家打你聽的牌 → 建議胡
{
  const st = setup('123m456m789p123s789s5s', 2);   // 聽 5 條單吊（16 張）
  const s = replay(st, [{ t: 'discard', p: 2, id: T('5s') }]);
  const c = claimAdvice(s);
  assert.equal(c.pick.t, 'win');
  assert.ok(c.pick.score && c.pick.score.tai >= 0);
  const s2 = replay(st, [{ t: 'discard', p: 2, id: T('5s') }, { t: 'win', p: 0 }]);
  assert.equal(s2.phase, 'end'); assert.equal(s2.result.winner, 0);
  assert.equal(nextDealer(s2), 3, '閒家胡 → 換下一家當莊（對家的下家是上家）');
  console.log('ok ron');
}

// 碰：一向聽變聽牌就碰
{
  const st = setup('123m456m789p11s55s3z77z', 1);   // 一向聽，碰中就聽
  const s = replay(st, [{ t: 'discard', p: 1, id: T('7z') }]);
  const c = claimAdvice(s);
  assert.ok(c.opts.some(o => o.t === 'pon'));
  assert.equal(c.pick.t, 'pon', c.why);
  console.log('ok pon', c.why);
}

// 對手碰、暗槓、補花：牌牆計數
{
  const st = setup('123m456m789p22s34s68s3p', 1);
  const ev = [
    { t: 'flower', p: 1 },                     // 下家摸到花（+1）+ 回合摸牌（+1）
    { t: 'discard', p: 1, id: T('9m') },
    { t: 'pon', p: 3 },                        // 上家碰（不摸）
    { t: 'discard', p: 3, id: T('1z') },
    { t: 'pass' },                             // 輪到你
    { t: 'draw', id: T('2z') },
    { t: 'discard', p: 0, id: T('2z') },
    { t: 'pass' },
    { t: 'ankan', p: 1, id: null },            // 下家暗槓（+1 回合摸牌）
    { t: 'discard', p: 1, id: T('3z') },       // 補牌（+1）
  ];
  const s = replay(st, ev);
  assert.equal(s.error, null, s.error);
  assert.equal(s.taken, 2 + 1 + 2);
  assert.equal(s.players[3].melds[0].type, 'pon');
  assert.equal(visibleCounts(s)[T('9m')], 3);
  // 下家打的 3z：上家不能吃字牌，對家能碰嗎（場上只有 1 張 → 可以）
  assert.ok(oppClaims(s, 2).some(o => o.t === 'pon'));
  assert.ok(!oppClaims(s, 2).some(o => o.t === 'chow'));
  console.log('ok opp actions + wall', wallLeft(s));
}

// 錯誤輸入會停在那一步
{
  const st = setup('123m456m789p22s34s68s3p', 0);
  const s = replay(st, [{ t: 'discard', p: 1, id: T('1m') }]);
  assert.ok(s.error && s.error.includes('第 1 步'));
  const s2 = replay(st, [{ t: 'draw', id: T('1m') }, { t: 'discard', p: 0, id: T('9s') }]);
  assert.ok(s2.error && s2.error.includes('沒有'));
  console.log('ok errors');
}

// 自摸
{
  const st = setup('123m456m789p123s789s5s', 0);
  const s = replay(st, [{ t: 'draw', id: T('5s') }]);
  const a = turnAdvice(s);
  assert.equal(a.kind, 'tsumo');
  console.log('ok tsumo', a.score?.tai);
}
console.log('record tests passed');
