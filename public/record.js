// 現實模式（牌桌記錄）：照真實牌局一步一步記下來，隨時告訴你該打哪張、要不要吃碰槓胡。
//
// 座位用「相對你」編號：0 你、1 下家、2 對家、3 上家；出牌順序 0 → 1 → 2 → 3 → 0。
// 狀態不直接改，而是由「開局設定＋事件清單」重播出來，所以「上一步」只要拿掉最後一個事件。
//
// 事件：
//   { t:'draw', id }            你摸到 id（含補花、槓後補牌）
//   { t:'flower', p }           p 摸到花（亮出、再補一張）
//   { t:'discard', p, id }      p 打出 id
//   { t:'pass' }                打出的牌沒人要
//   { t:'pon', p } / { t:'kong', p }       p 碰／明槓剛打出的牌
//   { t:'chow', p, seq }        p 吃剛打出的牌，seq＝順子最小那張
//   { t:'ankan', p, id }        p 暗槓（對手的暗槓看不到時 id＝null）
//   { t:'kakan', p, id }        p 加槓（碰過的 id 再加一張）
//   { t:'win', p }              p 胡：自己回合＝自摸，吃碰階段＝胡別人打的牌
//   { t:'drawn-game' }          流局
//   { t:'tenpai', p, on }       手動標記對手「看起來聽了」（不影響牌局，只影響危險度）
import { shanten, ukeire, analyzeDiscards, tileName } from './engine.js?v=9';
import { scoreWin } from './scoring.js?v=9';
import { dangerFn, advise, threats } from './reality.js?v=9';

export const PN = ['你', '下家', '對家', '上家'];
export const WINDS = ['東', '南', '西', '北'];
const DEAD = 16;

export const next = (p) => (p + 1) % 4;
/** p 的門風（莊家是東） */
export const windOf = (setup, p) => (p - setup.dealer + 4) % 4;

function emptyPlayer() { return { melds: [], river: [], flowers: 0, tenpai: false }; }

/**
 * @param {object} setup { dealer:0–3, hand:[16 張 id], flowers:我配牌補的花數, flowersOn, roundWind }
 * @param {object[]} events
 */
export function replay(setup, events) {
  const s = {
    setup, hand: new Array(34).fill(0), drawn: null,
    players: [0, 1, 2, 3].map(emptyPlayer),
    turn: setup.dealer, phase: 'draw', drew: false, last: null,
    taken: 0, result: null, log: [], error: null,
  };
  for (const id of setup.hand) s.hand[id]++;
  s.players[0].flowers = setup.flowers | 0;
  for (let i = 0; i < events.length; i++) {
    const err = apply(s, events[i]);
    if (err) { s.error = `第 ${i + 1} 步：${err}`; s.bad = i; break; }
  }
  return s;
}

export function wallLeft(s) {
  const total = s.setup.flowersOn ? 144 : 136;
  return Math.max(0, total - DEAD - 64 - (s.setup.flowers | 0) - s.taken);
}

/** 你看得到的每種牌張數（手牌＋所有副露＋所有牌河），用來擋掉超過 4 張的輸入 */
export function visibleCounts(s) {
  const v = s.hand.slice();
  for (const pl of s.players) {
    for (const m of pl.melds) if (m.tiles[0] != null) for (const id of m.tiles) v[id]++;
    for (const r of pl.river) if (!r.claimed) v[r.id]++;
  }
  return v;
}

const name = (p) => PN[p];

function apply(s, e) {
  if (e.t === 'tenpai') { s.players[e.p].tenpai = !!e.on; return null; }
  if (s.phase === 'end') return '這局已經結束了';
  const vis = visibleCounts(s);
  const me = s.hand;
  // 對手在自己回合的第一個動作，先算他摸了一張
  const oppDraw = () => { if (s.turn !== 0 && !s.drew) { s.taken++; s.drew = true; } };

  switch (e.t) {
    case 'draw': {
      if (s.turn !== 0 || s.phase !== 'draw') return '現在不是你摸牌';
      if (vis[e.id] >= 4) return `${tileName(e.id)} 已經出現 4 張了`;
      me[e.id]++; s.drawn = e.id; s.taken++; s.phase = 'discard';
      s.log.push(`你摸到 ${tileName(e.id)}`);
      return null;
    }
    case 'flower': {
      if (s.turn !== e.p || s.phase === 'claim') return `現在不是${name(e.p)}的回合`;
      if (e.p === 0 && s.phase !== 'draw') return '摸到花要在摸牌時記';
      if (e.p !== 0) oppDraw();
      s.players[e.p].flowers++; s.taken++;
      s.log.push(`${name(e.p)}補花`);
      return null;
    }
    case 'discard': {
      if (s.turn !== e.p || s.phase === 'claim') return `現在不是${name(e.p)}出牌`;
      if (e.p === 0) {
        if (s.phase !== 'discard') return '你要先摸牌';
        if (!me[e.id]) return `你手上沒有 ${tileName(e.id)}`;
        me[e.id]--;
      } else {
        if (vis[e.id] >= 4) return `${tileName(e.id)} 已經出現 4 張了`;
        oppDraw();
      }
      s.players[e.p].river.push({ id: e.id, claimed: false });
      s.last = { p: e.p, id: e.id }; s.drawn = null; s.phase = 'claim';
      s.log.push(`${name(e.p)}打 ${tileName(e.id)}`);
      return null;
    }
    case 'pass': {
      if (s.phase !== 'claim') return '沒有可以吃碰的牌';
      s.turn = next(s.last.p); s.phase = 'draw'; s.drew = false;
      return null;
    }
    case 'pon': case 'kong': case 'chow': {
      if (s.phase !== 'claim') return '沒有可以吃碰的牌';
      const { p: from, id } = s.last;
      if (e.p === from) return '不能吃碰自己打的牌';
      let tiles, use;
      if (e.t === 'chow') {
        if (e.p !== next(from)) return '只有下一家可以吃';
        const a = e.seq;
        if (a == null || a >= 27 || a % 9 > 6 || id < a || id > a + 2) return '吃的組合不對';
        tiles = [a, a + 1, a + 2]; use = tiles.filter(x => x !== id);
      } else {
        tiles = new Array(e.t === 'kong' ? 4 : 3).fill(id); use = tiles.slice(1);
      }
      if (e.p === 0) {
        const need = new Array(34).fill(0);
        for (const x of use) need[x]++;
        for (let x = 0; x < 34; x++) if (need[x] > me[x]) return `你手上的牌不夠${e.t === 'chow' ? '吃' : e.t === 'pon' ? '碰' : '槓'}`;
        for (const x of use) me[x]--;
      } else {
        const v = vis.slice();
        for (const x of use) if (++v[x] > 4) return `${tileName(x)} 會超過 4 張`;
      }
      const rv = s.players[from].river;
      rv[rv.length - 1].claimed = true;
      s.players[e.p].melds.push({ tiles, type: e.t, from });
      s.turn = e.p; s.drew = true; s.last = null;
      s.phase = e.t === 'kong' ? 'draw' : (e.p === 0 ? 'discard' : 'draw');
      if (e.t === 'kong' && e.p !== 0) s.drew = false;       // 槓完補一張
      s.log.push(`${name(e.p)}${e.t === 'chow' ? '吃' : e.t === 'pon' ? '碰' : '槓'} ${tileName(id)}`);
      return null;
    }
    case 'ankan': case 'kakan': {
      if (s.turn !== e.p || s.phase === 'claim') return `現在不是${name(e.p)}的回合`;
      const pl = s.players[e.p];
      if (e.p === 0) {
        if (s.phase !== 'discard') return '要先摸牌才能槓';
        if (e.t === 'ankan') { if (me[e.id] < 4) return `你沒有 4 張 ${tileName(e.id)}`; me[e.id] -= 4; }
        else {
          const m = pl.melds.find(m => m.type === 'pon' && m.tiles[0] === e.id);
          if (!m || !me[e.id]) return `不能加槓 ${tileName(e.id)}`;
          me[e.id]--; m.tiles.push(e.id); m.type = 'kong';
        }
      } else {
        oppDraw();
        if (e.t === 'kakan') {
          const m = pl.melds.find(m => m.type === 'pon' && m.tiles[0] === e.id);
          if (!m) return `${name(e.p)}沒有碰過 ${tileName(e.id)}`;
          if (vis[e.id] >= 4) return `${tileName(e.id)} 已經出現 4 張了`;
          m.tiles.push(e.id); m.type = 'kong';
        } else if (e.id != null && vis[e.id] > 0) return `${tileName(e.id)} 已經看過，不可能被暗槓`;
      }
      if (e.t === 'ankan') pl.melds.push({ tiles: e.id == null ? [null, null, null, null] : [e.id, e.id, e.id, e.id], type: 'ankan', from: null });
      s.phase = 'draw'; s.drawn = null;
      if (e.p !== 0) s.drew = false;                     // 槓完補一張（下一個動作時算）
      s.log.push(`${name(e.p)}${e.t === 'ankan' ? '暗槓' : '加槓'}${e.id != null ? ' ' + tileName(e.id) : ''}`);
      return null;
    }
    case 'win': {
      if (s.phase === 'claim') {
        if (e.p === s.last.p) return '不能胡自己打的牌';
        if (e.p === 0) {
          me[s.last.id]++;
          if (shanten(me, s.players[0].melds.length) !== -1) { me[s.last.id]--; return `你胡不了 ${tileName(s.last.id)}`; }
        }
        s.result = { winner: e.p, from: s.last.p, id: s.last.id, tsumo: false };
        s.log.push(`${name(e.p)}胡 ${name(s.last.p)}的 ${tileName(s.last.id)}`);
      } else {
        if (s.turn !== e.p) return `現在不是${name(e.p)}的回合`;
        if (e.p === 0) {
          if (s.phase !== 'discard' || shanten(me, s.players[0].melds.length) !== -1) return '你的手牌還沒胡';
        } else oppDraw();
        s.result = { winner: e.p, from: null, id: e.p === 0 ? s.drawn : null, tsumo: true };
        s.log.push(`${name(e.p)}自摸`);
      }
      s.phase = 'end';
      return null;
    }
    case 'drawn-game': {
      s.result = { winner: null }; s.phase = 'end'; s.log.push('流局');
      return null;
    }
    default: return `看不懂的事件 ${e.t}`;
  }
}

// ------------------------------------------------------------------ 給建議

/** 你手牌的 id 陣列（排序） */
export function handIds(s) {
  const ids = [];
  for (let i = 0; i < 34; i++) for (let k = 0; k < s.hand[i]; k++) ids.push(i);
  return ids;
}

/** 你看得到、但不在手上的牌（算進張要扣掉） */
function seenForMe(s) {
  const v = visibleCounts(s);
  for (let i = 0; i < 34; i++) v[i] -= s.hand[i];
  return v;
}

/** 轉成 reality.js 的對手格式：0 下家、1 對家、2 上家；被吃碰走的牌仍算該家的現物 */
export function oppView(s) {
  return [1, 2, 3].map(p => {
    const pl = s.players[p];
    return {
      river: pl.river.filter(r => !r.claimed).map(r => r.id),
      safe: pl.river.filter(r => r.claimed).map(r => r.id),
      melds: pl.melds.filter(m => m.tiles[0] != null).map(m => m.tiles.slice(0, 3)),
      draft: [], tenpai: pl.tenpai,
    };
  });
}

function myMeldIds(s) { return s.players[0].melds.map(m => m.tiles.slice()); }

export function rulesFor(s) {
  const seat = windOf(s.setup, 0);
  return { roundWind: s.setup.roundWind | 0, seatWind: seat, dealer: s.setup.dealer === 0, base: 5 };
}

function dangerFor(s) {
  const opp = oppView(s);
  const d = dangerFn({ hand: handIds(s), melds: myMeldIds(s).map(m => m.slice(0, 3)), seen: [], opp });
  const th = threats(opp);
  return { danger: d, threats: th, maxThreat: Math.max(...th) };
}

/** 你的回合（摸牌後）：打哪張、要不要自摸／槓 */
export function turnAdvice(s) {
  const counts = s.hand.slice(), nm = s.players[0].melds.length;
  const sh = shanten(counts, nm);
  if (sh === -1) {
    const sc = scoreWin(counts.slice(), myMeldIds(s), s.drawn ?? firstTile(counts), true, rulesFor(s));
    return { kind: 'tsumo', score: sc };
  }
  const seen = seenForMe(s);
  const res = analyzeDiscards(counts, { melds: nm, seen, depth2: true });
  const { danger, threats: th, maxThreat } = dangerFor(s);
  const adv = advise(res.rows, danger, maxThreat);
  // 槓：拿掉那 4 張（或加槓那 1 張）後，向聽不會變差就建議槓（多摸一張牌）
  const kongs = [];
  for (let id = 0; id < 34; id++) {
    if (counts[id] === 4) {
      counts[id] -= 4;
      const after = shanten(counts, nm + 1);
      counts[id] += 4;
      kongs.push({ t: 'ankan', id, good: after <= adv.pick.shanten });
    }
  }
  for (const m of s.players[0].melds) {
    if (m.type === 'pon' && counts[m.tiles[0]]) {
      const id = m.tiles[0];
      counts[id]--;
      const after = shanten(counts, nm);
      counts[id]++;
      kongs.push({ t: 'kakan', id, good: after <= adv.pick.shanten && danger(id).total < 0.25 });
    }
  }
  return { kind: 'discard', rows: res.rows, adv, danger, threats: th, kongs };
}

function firstTile(c) { return c.findIndex(x => x > 0); }

/**
 * 別人打出一張牌：你要不要胡／碰／槓／吃
 * 比較「不動」（現在的向聽與進張）和每一種鳴牌後「再打出最好的一張」。
 */
export function claimAdvice(s) {
  if (s.phase !== 'claim' || s.last.p === 0) return null;
  const t = s.last.id, from = s.last.p;
  const counts = s.hand.slice(), nm = s.players[0].melds.length;
  const seen = seenForMe(s);
  const base = ukeire(counts, nm, seen);
  const opts = [];
  // 胡
  counts[t]++;
  if (shanten(counts, nm) === -1) {
    const sc = scoreWin(counts.slice(), myMeldIds(s), t, false, rulesFor(s));
    opts.push({ t: 'win', score: sc });
  }
  counts[t]--;
  const { danger, maxThreat } = dangerFor(s);
  const evalAfter = (use, kind, seq) => {
    const c = counts.slice();
    for (const x of use) c[x]--;
    if (kind === 'kong') {
      // 明槓：手上少 3 張、多一組，之後補一張；看補牌前的向聽
      const sh = shanten(c, nm + 1);
      return { t: 'kong', shanten: sh, total: ukeire(c, nm + 1, seen).total, discard: null };
    }
    const res = analyzeDiscards(c, { melds: nm + 1, seen });
    const adv = advise(res.rows, danger, maxThreat);
    return { t: kind, seq, shanten: adv.pick.shanten, total: adv.pick.total, discard: adv.pick.discard, danger: adv.dPick };
  };
  if (counts[t] >= 2) opts.push(evalAfter([t, t], 'pon'));
  if (counts[t] >= 3) opts.push(evalAfter([t, t, t], 'kong'));
  if (from === 3 && t < 27) {
    const lo = Math.floor(t / 9) * 9;
    for (const a of [t - 2, t - 1, t]) {
      if (a < lo || a + 2 > lo + 8) continue;
      const use = [a, a + 1, a + 2].filter(x => x !== t);
      if (use.every(x => counts[x] > 0)) opts.push(evalAfter(use, 'chow', a));
    }
  }
  // 決定
  let pick = { t: 'pass' }, why = '';
  const win = opts.find(o => o.t === 'win');
  if (win) { pick = win; why = win.score ? `${win.score.tai} 台（不含花）：${win.score.items.map(([n, v]) => `${n} ${v}`).join('、')}` : '這張就胡了'; }
  else {
    const melds = opts.filter(o => o.t !== 'win');
    let best = null;
    for (const o of melds) {
      if (!best || o.shanten < best.shanten || (o.shanten === best.shanten && o.total > best.total)) best = o;
    }
    if (best) {
      if (best.shanten < base.shanten) {
        pick = best;
        why = `鳴了以後${shTxt(best.shanten)}（現在${shTxt(base.shanten)}）`;
        if (nm === 0) why += '；會少掉門清 1 台';
        if (best.t !== 'kong' && best.danger >= 0.5 && maxThreat >= 0.45) { pick = { t: 'pass' }; why = `鳴了要打出很危險的 ${tileName(best.discard)}，有人快聽了，先不要`; }
      } else if (best.t === 'kong' && best.shanten <= base.shanten) {
        pick = best; why = '槓了向聽不變，還多摸一張';
      } else if (best.shanten === base.shanten && nm > 0 && best.total > base.total * 1.3 + 2) {
        pick = best; why = `向聽一樣，但進張從 ${base.total} 張變 ${best.total} 張`;
      } else {
        why = best.shanten > base.shanten ? '鳴了反而離聽牌更遠' : `鳴了向聽沒變快${nm === 0 ? '，還會失去門清' : ''}`;
      }
    }
  }
  return { tile: t, from, base, opts, pick, why };
}

export const SH = ['聽牌', '一向聽', '二向聽', '三向聽', '四向聽', '五向聽', '六向聽'];
export const shTxt = (n) => (n < 0 ? '胡牌' : SH[n] || `${n} 向聽`);

/** 某個對手能不能吃／碰／槓剛打出的牌（照你看得到的張數判斷有沒有可能） */
export function oppClaims(s, p) {
  if (s.phase !== 'claim' || p === s.last.p || p === 0) return [];
  const t = s.last.id, vis = visibleCounts(s), out = [];
  if (vis[t] <= 2) out.push({ t: 'pon' });            // 牌河那張已算進 vis：再要 2 張
  if (vis[t] <= 1) out.push({ t: 'kong' });
  if (p === next(s.last.p) && t < 27) {
    const lo = Math.floor(t / 9) * 9;
    for (const a of [t - 2, t - 1, t]) {
      if (a < lo || a + 2 > lo + 8) continue;
      if ([a, a + 1, a + 2].filter(x => x !== t).every(x => vis[x] < 4)) out.push({ t: 'chow', seq: a });
    }
  }
  return out;
}

/** 新的一局：莊家胡或流局連莊，其他換下一家當莊 */
export function nextDealer(s) {
  const d = s.setup.dealer;
  if (!s.result || s.result.winner === null || s.result.winner === d) return d;
  return next(d);
}
