// node test/scoring.test.mjs
import assert from 'node:assert/strict';
import { parseTiles, toCounts, shanten } from '../public/engine.js';
import { scoreWin, tenpaiTai, decompositions, waitsOf } from '../public/scoring.js';
import { simulate, autoTurns } from '../public/sim.js';

const R = { roundWind: 0, seatWind: 0, dealer: false, base: 5 };
const C = (s) => toCounts(parseTiles(s));
const M = (s) => s ? s.split(' ').map(parseTiles) : [];
const T = (s) => parseTiles(s)[0];
function check(name, hand, melds, win, tsumo, expTai, expItems = [], rules = R) {
  const c = C(hand);
  assert.equal(shanten(c, M(melds).length), -1, `${name}: 應為胡牌型`);
  const r = scoreWin(c, M(melds), T(win), tsumo, rules);
  const names = r.items.map(([n]) => n);
  for (const it of expItems) assert.ok(names.some(n => n.startsWith(it)), `${name}: 缺 ${it}，得到 ${JSON.stringify(r.items)}`);
  assert.equal(r.tai, expTai, `${name}: 台數 ${r.tai} ≠ ${expTai}，${JSON.stringify(r.items)}`);
  console.log('ok', name, r.tai, r.items.map(([n, k]) => n + k).join(' '));
}

// 清一色 + 門清 + 兩個暗刻（111m、999m）
check('清一色', '11123445678999955m', '', '5m', false, 1 + 8 + 0, ['門清', '清一色']);
// 上面那手只有 2 暗刻，不計三暗刻 → 9 台
// 門清自摸 + 平胡不成立（自摸）
check('門清自摸', '123m456m789p234s567s88p', '', '4m', true, 3, ['門清自摸']);
// 邊張獨聽：12m 只聽 3m
check('邊張獨聽自摸', '123m456m789p234s567s88p', '', '3m', true, 3 + 1, ['門清自摸', '獨聽']);
// 平胡：無字、全順子、兩面、放槍、門清
check('平胡', '123m456m789p234s567s88p', '', '4m', false, 1 + 2, ['門清', '平胡']);
// 嵌張獨聽：13m 等 2m（其他組固定）
check('嵌張獨聽', '123m456m789p234s567s88p', '', '2m', false, 1 + 1, ['門清', '獨聽']);
// 碰碰胡 + 副露 + 自摸 + 中刻
check('碰碰胡', '555z99m', '111m 222p 333s 444s', '9m', true, 1 + 4 + 1 + 1, ['自摸', '碰碰胡', '中刻', '獨聽']);
// 大三元
check('大三元', '555z666z777z123m456m99p', '', '9p', false, 1 + 8 + 2 + 1, ['大三元', '三暗刻', '獨聽']);
// 小三元 + 混一色
check('小三元混一色', '555z666z77z123m456m789m', '', '3m', true, 3 + 4 + 4 + 1, ['小三元', '混一色', '獨聽']);
// 圈風東 + 門風東（東風東）＋ 字一色 + 大四喜
check('字一色大四喜', '111z222z333z444z55z', '777z', '5z', false, 16 + 16 + 5 + 1 + 1, ['大四喜', '字一色', '四暗刻', '白刻', '獨聽'], R);
// 全求人：5 組副露，單吊放槍
check('全求人', '99m', '123m 456m 789p 234s 567s', '9m', false, 2, ['全求人']);
// 放槍胡在刻子上：那組不算暗刻（雙碰）
check('雙碰放槍', '111m333p456p789s555s99s', '', '5s', false, 1, ['門清']);
check('雙碰自摸三暗刻', '111m333p456p789s555s99s', '', '5s', true, 3 + 2, ['門清自摸', '三暗刻']);
// 莊家 + 門風（南家）
check('莊家門風', '222z123m456m789p11s234s', '', '1s', false, 1 + 1 + 1, ['莊家', '門清', '門風'], { ...R, dealer: true, seatWind: 1 });
// 莊家連 2 莊：莊家 1 + 連2拉2 4
check('連莊', '222z123m456m789p11s234s', '', '1s', false, 1 + 4 + 1 + 1, ['莊家', '連2拉2', '門清', '門風'], { ...R, dealer: true, seatWind: 1, renchan: 2 });

// 多種拆法：111222333m 可拆成三刻或三順，取高者
const d = decompositions(C('111222333m456p789s77p'));
assert.ok(d.length >= 2, '應有多種拆法');

// tenpaiTai
const tt = tenpaiTai(C('123m456m789p234s567s8p'), [], R);
assert.deepEqual(tt.map(x => x.id), [T('8p')]);
assert.equal(tt[0].ron.tai, 2, '單吊 8p 放槍：門清 + 獨聽');
assert.equal(tt[0].tsumo.tai, 4, '單吊 8p 自摸：門清自摸 + 獨聽');
console.log('ok tenpaiTai');

// ------------------------------------------------------------------ 模擬
const seen = new Array(34).fill(0);
const tenpai = C('123m456m789p234s567s8p');           // 單吊 8p（3 張）
const wide = C('123m456m789p234s56s88p');             // 聽 47s（8 張）
const far = C('1289m159p19s1234567z');                 // 很遠
const opt = { turns: 10, trials: 600, seed: 42, rules: R };
const t0 = performance.now();
const a = simulate(tenpai, [], seen, opt), b = simulate(wide, [], seen, opt), f = simulate(far, [], seen, opt);
const ms = performance.now() - t0;
console.log('單吊', a.wins / a.trials, ' 兩面', b.wins / b.trials, ' 遠', f.wins / f.trials, `${ms.toFixed(0)}ms / 1800 局`);
assert.ok(b.wins > a.wins, '兩面胡牌率應高於單吊');
assert.ok(a.wins > f.wins, '聽牌應高於很遠的手');
assert.ok(b.tsumo > 0 && b.ron > 0);
const a2 = simulate(tenpai, [], seen, opt);
assert.deepEqual(a2, a, '同一種子結果應相同');
// 不考慮對手先胡時：兩面 8 張、10 巡、每巡看 4 張，幾乎都會胡
const bNo = simulate(wide, [], seen, { ...opt, rivals: false });
console.log('不計對手先胡：兩面', bNo.wins / bNo.trials);
assert.ok(bNo.wins / bNo.trials > 0.9);
// 考慮對手先胡後應明顯下降，且落在合理區間
assert.ok(b.wins < bNo.wins && b.wins / b.trials > 0.4 && b.wins / b.trials < 0.85, `兩面 ${b.wins / b.trials}`);
assert.ok(b.rivalWins > 0);
// 場上已見的聽牌張應降低胡牌率
const seen2 = new Array(34).fill(0); seen2[T('4s')] = 3; seen2[T('7s')] = 3;
const c = simulate(wide, [], seen2, opt);
assert.ok(c.wins < b.wins, '聽牌張被打出後胡牌率應下降');
assert.equal(autoTurns(0), 14); assert.equal(autoTurns(40), 4);
console.log('ok simulate');
