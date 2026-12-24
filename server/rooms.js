// 房間：坐下、開局、擲骰喊倍、計時、電腦代打、每局結算進帳本。現場記帳（實體牌桌）也在這裡。
// 位子 p（0–3）是固定的；座位 s（風位，0＝莊）每局跟著莊家轉：p = (s + dealer) % 4。
import fs from 'node:fs';
import { randomInt, randomBytes } from 'node:crypto';
import { handIds } from '../public/table.js';
import { newHand, begin, discard, answer, kong, tsumo, aiTurn, aiAnswer, payTai, liveLeft, Illegal } from './hand.js';
import { Refused } from './ledger.js';

export const TIMES = {
  dice: 2800, called: 1600, call: 15_000, ai: 700, aiClaim: 450, claim: 12_000, next: 30_000,
  grace: 1000, offline: 20_000, stale: 2 * 3600_000, keep: 7 * 86400_000,
};
const WIND = ['東', '南', '西', '北'];
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';               // 沒有容易看錯的 I L O 0 1
const secureRng = () => randomBytes(6).readUIntBE(0, 6) / 2 ** 48;
const need = (ok, msg) => { if (!ok) throw new Refused(msg); };
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

export function checkCfg(c) {
  need(c && typeof c === 'object', '格式不對');
  need(isInt(c.di, 0, 10_000) && isInt(c.tai, 0, 10_000) && c.di + c.tai > 0, '底和台要在 0 到 10,000 之間');
  need(['off', 'fixed', 'call'].includes(c.leo) && isInt(c.leoX, 2, 10), '豹子最少 2 倍、最多 10 倍');
  need([1, 2, 4].includes(c.rounds) && [15, 30, 60].includes(c.think), '格式不對');
  return { di: c.di, tai: c.tai, leo: c.leo, leoX: c.leoX, rounds: c.rounds, think: c.think, flowers: !!c.flowers, open: !!c.open };
}
export const cleanText = (v, max) => String(v ?? '').replace(/[\p{C}\u2028\u2029]+/gu, ' ').trim().slice(0, max);

export class Rooms {
  constructor({ ledger, file = null, times = {}, rng = secureRng, now = Date.now }) {
    Object.assign(this, { ledger, file, rng, now, T: { ...TIMES, ...times }, all: new Map(), here: new Map(), run: new Map() });
    if (file && fs.existsSync(file)) for (const r of JSON.parse(fs.readFileSync(file, 'utf8'))) { r.dl = null; this.all.set(r.id, r); }
    for (const r of this.all.values()) this.arm(r);
  }

  // ---- 存檔、通知、在線
  save(now = false) {
    if (!this.file) return;
    if (!now) { this.saver ??= setTimeout(() => this.save(true), 1500); return; }
    clearTimeout(this.saver); this.saver = null;
    fs.writeFileSync(this.file + '.tmp', JSON.stringify([...this.all.values()]), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }
  live(r) { let x = this.run.get(r.id); if (!x) this.run.set(r.id, x = { waiters: new Set(), timer: null, flush: null }); return x; }
  bump(r) {
    r.v++; r.at = this.now(); this.save();
    const x = this.live(r);
    x.flush ??= setTimeout(() => { x.flush = null; [...x.waiters].forEach(f => f()); }, 5);
  }
  spot(r, uid) { const k = r.id + '/' + uid; let x = this.here.get(k); if (!x) this.here.set(k, x = { seen: 0, open: 0, shown: false }); return x; }
  online(r, seat) { if (seat?.kind !== 'user') return false; const x = this.spot(r, seat.uid); return x.open > 0 || this.now() - x.seen < this.T.offline; }
  /** 有人在看這個房間。回傳「不看了」的函式 */
  watch(r, uid) {
    const p = this.seatOf(r, uid);
    if (p < 0) return () => {};
    const x = this.spot(r, uid); x.open++; x.seen = this.now();
    if (!x.shown) { x.shown = true; this.bump(r); }
    if (r.paused) { r.paused = false; r.dl = null; this.bump(r); this.arm(r); }
    return () => { x.open--; x.seen = this.now(); };
  }
  /** 等到房間比第 v 版新，或時間到 */
  wait(r, v, ms) {
    return new Promise(done => {
      const w = this.live(r).waiters, end = () => { clearTimeout(t); w.delete(f); done(); }, f = () => { if (r.v !== v || r.gone) end(); }, t = setTimeout(end, ms);
      w.add(f);
    });
  }
  sweep() {
    for (const r of this.all.values()) {
      let on = false;
      for (const s of r.seats) if (s?.kind === 'user') {
        const x = this.spot(r, s.uid), o = this.online(r, s); on ||= o;
        if (o !== x.shown) { x.shown = o; this.bump(r); }
      }
      const age = this.now() - r.at;
      if (!on && age > (r.status === 'wait' || r.status === 'done' ? this.T.stale : this.T.keep)) this.drop(r);
    }
  }
  drop(r) { const x = this.live(r); clearTimeout(x.timer); this.all.delete(r.id); r.gone = true; this.bump(r); this.run.delete(r.id); for (const k of this.here.keys()) if (k.startsWith(r.id + '/')) this.here.delete(k); }

  // ---- 找房間
  get(id) { const r = this.all.get(String(id || '').toUpperCase()); need(r, '找不到這個房間，可能已經結束了'); return r; }
  seatOf(r, uid) { return uid == null ? -1 : r.seats.findIndex(s => s?.kind === 'user' && s.uid === uid && !s.leaving); }
  list(uid) {
    const brief = (r) => ({ id: r.id, kind: r.kind, status: r.status, cfg: r.cfg, names: r.seats.map(s => s && (s.kind === 'ai' ? '電腦' : s.name)), label: r.match ? this.label(r) : '' });
    const all = [...this.all.values()].sort((a, b) => b.at - a.at);
    return {
      mine: all.filter(r => this.seatOf(r, uid) >= 0).map(brief),
      open: all.filter(r => r.kind === 'play' && r.cfg.open && r.status === 'wait' && this.seatOf(r, uid) < 0 && r.seats.some(s => !s)).slice(0, 20).map(brief),
    };
  }

  create(me, kind, cfg) {
    need(kind === 'play' || kind === 'book', '格式不對');
    cfg = checkCfg(cfg);
    need(this.all.size < 80, '現在房間太多了，晚點再開');
    need([...this.all.values()].filter(r => r.host === me.id && r.status !== 'done').length < 3, '你已經開了 3 個房間，先結束一個');
    let id; do id = Array.from({ length: 6 }, () => ABC[randomInt(ABC.length)]).join(''); while (this.all.has(id));
    const r = { id, kind, cfg, host: me.id, status: 'wait', seats: [this.human(me), null, null, null], match: null, g: null, dice: null, n: 0, v: 1, seq: 1, dl: null, paused: false, at: this.now(), born: this.now() };
    this.all.set(id, r); this.save();
    return r;
  }
  human = (me) => ({ kind: 'user', uid: me.id, name: me.name, auto: false, miss: 0 });
  wind = (r, p) => (p - r.match.dealer + 4) % 4;
  place = (r, s) => (s + r.match.dealer) % 4;
  label(r) { const m = r.match; return `${WIND[Math.floor(m.passes / 4) % 4]}風${WIND[m.passes % 4]}局` + (m.renchan ? ` 連${m.renchan}` : ''); }

  // ---- 動作。me 是帳本裡的人
  act(r, me, b) {
    const p = this.seatOf(r, me.id), host = r.host === me.id, f = this['do_' + b.do];
    need(typeof b.do === 'string' && /^[a-z]+$/.test(b.do) && f, '格式不對');
    if (['discard', 'tsumo', 'kong', 'claim', 'call'].includes(b.do)) need(b.seq === r.seq, '慢了一步，牌局已經往下走了');
    try { f.call(this, r, { ...b, me, p, host }); }
    catch (e) { if (e instanceof Illegal) throw new Refused(e.message); throw e; }
    if (!r.gone) { this.bump(r); this.arm(r); }
  }

  do_sit(r, { me, p, at }) {
    need(isInt(at, 0, 3), '格式不對');
    const s = r.seats[at];
    if (r.status === 'wait') { need(!s, '這個位子有人了'); if (p >= 0) r.seats[p] = null; }
    else { need(r.kind === 'book' && r.status === 'book' && s?.kind === 'guest', '這桌已經開始了'); need(p < 0, '你已經坐下了'); r.agree = {}; }
    r.seats[at] = this.human(me);
  }
  do_ai(r, { host, at }) { need(host && r.status === 'wait' && r.kind === 'play' && isInt(at, 0, 3) && !r.seats[at], '現在不能加電腦'); r.seats[at] = { kind: 'ai', name: '電腦' }; }
  do_guest(r, { p, at, name }) {
    name = cleanText(name, 12);
    need(p >= 0 && r.status === 'wait' && r.kind === 'book' && isInt(at, 0, 3) && !r.seats[at], '現在不能加人'); need(name, '先寫名字');
    r.seats[at] = { kind: 'guest', name };
  }
  do_remove(r, { host, p, at }) {
    need(host && r.status === 'wait' && isInt(at, 0, 3) && r.seats[at] && at !== p, '現在不能請他離開');
    r.seats[at] = null;
  }
  do_leave(r, { p }) {
    need(p >= 0, '你不在這桌');
    const s = r.seats[p];
    if (r.status === 'wait' || r.status === 'done') r.seats[p] = null;
    else if (r.kind === 'book') { r.seats[p] = { kind: 'guest', name: s.name }; r.agree = {}; }
    else if (r.status === 'settled') r.seats[p] = { kind: 'ai', name: '電腦' };
    else { s.leaving = true; s.auto = true; }                 // 這局由電腦打完，照樣算帳
    const rest = r.seats.filter(x => x?.kind === 'user' && !x.leaving);
    if (!rest.length) return this.drop(r);                     // 最後一個人也走了：這局不算
    if (r.host === s.uid && rest.length) r.host = rest[0].uid;
  }
  do_start(r, { host, dealer }) {
    need(host && r.status === 'wait', '只有開房的人可以開始'); need(r.seats.every(Boolean), '還有空位');
    const book = r.kind === 'book';
    if (book) need(isInt(dealer, 0, 3), '先選誰當莊');
    r.match = { dealer: book ? dealer : randomInt(4), passes: 0, renchan: 0, scores: [0, 0, 0, 0], hands: [] };
    r.game = this.now().toString(36); r.agree = {};
    if (book) r.status = 'book'; else this.deal(r);
  }
  do_call(r, { p, x }) {
    need(r.status === 'dice' && r.dice.calling && p === r.match.dealer, '現在不用喊');
    need(isInt(x, 1, r.cfg.leoX), `最多喊 ${r.cfg.leoX} 倍`);
    r.seats[p].miss = 0; this.called(r, x);
  }
  do_discard(r, { p, tile }) { this.play(r, p, s => discard(r.g, s, tile)); }
  do_tsumo(r, { p }) { this.play(r, p, s => tsumo(r.g, s)); }
  do_kong(r, { p, tile }) { this.play(r, p, s => kong(r.g, s, tile)); }
  do_claim(r, { p, choice }) { need(typeof choice === 'string', '格式不對'); this.play(r, p, s => answer(r.g, s, choice)); }
  do_back(r, { p }) { need(p >= 0, '你不在這桌'); Object.assign(r.seats[p], { auto: false, miss: 0 }); r.dl = null; }
  do_next(r, { p }) { need(r.status === 'settled' && p >= 0, '這局還沒結束'); r.ready[p] = true; }
  do_again(r, { p }) { need(r.status === 'done' && p >= 0, '這桌還沒打完'); r.status = 'wait'; r.match = r.g = r.dice = r.booked = null; }
  do_close(r, { host }) {
    need(host, '只有開房的人可以結束');
    if (r.status === 'wait' || r.status === 'done') return this.drop(r);
    if (r.status === 'book') return this.drop(r);              // 還沒結算就結束＝整桌不入帳（畫面會先問）
    need(r.status === 'settled', '這局打完才能結束');
    r.status = 'done';
  }

  // ---- 現場記帳
  do_record(r, { me, p, type, winner, from, tai, mult = 1 }) {
    need(r.status === 'book' && p >= 0, '只有坐在這桌的人可以記');
    need(['tsumo', 'ron', 'draw'].includes(type), '格式不對');
    need(r.match.hands.length < 400, '這桌記太多局了，先結算再開一桌');
    const m = r.match, h = { label: this.label(r), dealer: m.dealer, type, mult: 1, by: me.name, prev: [m.dealer, m.passes, m.renchan] };
    let flows = [];
    if (type !== 'draw') {
      need(isInt(winner, 0, 3) && isInt(tai, 0, 200), '台數要在 0 到 200 之間');
      need(type === 'tsumo' || (isInt(from, 0, 3) && from !== winner), '選一下是誰放槍');
      need(isInt(mult, 1, r.cfg.leo === 'off' ? 1 : r.cfg.leoX), `最多 ${r.cfg.leoX} 倍`);
      const w = this.wind(r, winner), all = tai + (w === 0 ? 1 + 2 * m.renchan : 0);
      Object.assign(h, { winner, from: type === 'ron' ? from : null, tai: all, mult });
      flows = payTai(type === 'ron' ? this.wind(r, from) : null, w, all, m.renchan);
    }
    this.score(r, h, flows);
    r.agree = {};
  }
  do_undo(r, { p }) {
    need(r.status === 'book' && p >= 0 && r.match.hands.length, '沒有可以刪的紀錄');
    const m = r.match, h = m.hands.pop();
    h.delta.forEach((n, i) => { m.scores[i] -= n; });
    [m.dealer, m.passes, m.renchan] = h.prev; r.agree = {};
  }
  do_agree(r, { p, on }) {
    need(r.status === 'book' && p >= 0 && r.match.hands.length, '還沒有紀錄');
    if (on) r.agree[p] = true; else delete r.agree[p];
    if (r.seats.some((s, i) => s.kind === 'user' && !r.agree[i])) return;
    const d = {}, st = {}, users = r.seats.map(s => (s.kind === 'user' ? s.uid : null));
    users.forEach(u => { if (u) { d[u] = 0; st[u] = [0, 0, 0]; } });
    for (const h of r.match.hands) {
      users.forEach((u, i) => { if (u) { st[u][0]++; if (h.winner === i) st[u][1]++; if (h.from === i) st[u][2]++; } });
      for (const [a, b, n] of h.pays) if (users[a] && users[b]) { d[users[a]] -= n; d[users[b]] += n; }
    }
    const many = Object.keys(d).length > 1;
    r.booked = users.map(u => (u && many ? d[u] : null));
    for (const u of Object.keys(d)) if (!d[u]) delete d[u];
    if (many) this.ledger.game(`${r.id}.${r.game}`, r.id, d, st, `現場 ${r.match.hands.length} 局`);
    r.status = 'done'; this.save(true);
  }

  // ---- 線上牌局
  play(r, p, f) {
    need(r.status === 'play' && p >= 0, '現在不能動牌');
    const seat = r.seats[p]; seat.miss = 0; seat.auto = false;
    this.move(r, () => f(this.wind(r, p)));
  }
  /** 動一步牌。只有「大家同時在決定、還沒定案」時 seq 不變 */
  move(r, f) {
    const c = r.g.claim;
    f();
    if (!(r.g.phase === 'claim' && r.g.claim === c)) r.seq++;
    if (r.g.phase === 'over') this.settle(r);
  }
  deal(r) {
    const m = r.match, d = [0, 0, 0].map(() => 1 + Math.floor(this.rng() * 6)), leo = d[0] === d[1] && d[1] === d[2] && r.cfg.leo !== 'off';
    r.g = newHand({ flowers: r.cfg.flowers, roundWind: Math.floor(m.passes / 4), renchan: m.renchan, rng: this.rng });
    r.dice = { d, leo, calling: leo && r.cfg.leo === 'call', mult: leo && r.cfg.leo === 'fixed' ? r.cfg.leoX : 1 };
    r.status = 'dice'; r.n++; r.seq++; r.until = this.now() + this.T.dice; r.last = null; r.ready = {};
  }
  called(r, x) { r.dice.calling = false; r.dice.mult = x; r.seq++; r.until = this.now() + this.T.called; }

  settle(r) {
    const { result: x } = r.g, on = r.dice.mult;
    const h = { label: this.label(r), dealer: r.match.dealer, type: x.type, mult: on };
    if (x.type !== 'draw') Object.assign(h, { winner: this.place(r, x.winner), from: x.from == null ? null : this.place(r, x.from), tai: x.tai });
    r.last = { ...h, win: x.win, rob: x.rob, items: x.items };
    this.score(r, h, x.flows);
    // 進帳本的只有真人之間的輸贏：電腦沒有帳，刷電腦也不會變多
    const d = {}, st = {}, users = r.seats.map(s => (s.kind === 'user' ? s.uid : null));
    users.forEach((u, i) => { if (u) { d[u] = 0; st[u] = [1, h.winner === i ? 1 : 0, h.from === i ? 1 : 0]; } });
    for (const [a, b, n] of h.pays) if (users[a] && users[b]) { d[users[a]] -= n; d[users[b]] += n; }
    r.last.delta = h.delta; r.last.booked = users.map(u => (u && Object.keys(d).length > 1 ? d[u] : null));
    r.last.pays = h.pays;
    if (Object.keys(d).length > 1) {
      for (const u of Object.keys(d)) if (!d[u]) delete d[u];
      this.ledger.game(`${r.id}.${r.game}.${r.n}`, r.id, d, st, this.brief(r, h));
    }
    r.seats = r.seats.map(s => (s.leaving ? { kind: 'ai', name: '電腦' } : s));
    const people = r.seats.some(s => s.kind === 'user');
    r.status = !people || r.match.passes >= 4 * r.cfg.rounds ? 'done' : 'settled';
    this.save(true);
  }
  brief(r, h) {
    if (h.type === 'draw') return '流局';
    const n = (p) => r.seats[p].name;
    return (h.type === 'tsumo' ? `${n(h.winner)}自摸` : `${n(h.winner)}胡${n(h.from)}`) + ` ${h.tai} 台` + (h.mult > 1 ? `，豹子 ${h.mult} 倍` : '');
  }
  /** 記一局的分數，然後輪莊或連莊。h.pays＝[誰付, 付給誰, 多少] */
  score(r, h, flows) {
    const m = r.match, { di, tai } = r.cfg;
    h.pays = flows.map(f => [this.place(r, f.from), this.place(r, f.to), (di + tai * f.tai) * h.mult]);
    h.delta = [0, 0, 0, 0];
    for (const [a, b, n] of h.pays) { h.delta[a] -= n; h.delta[b] += n; }
    h.delta.forEach((n, i) => { m.scores[i] += n; });
    m.hands.push(h);
    if (h.type === 'draw' || h.winner === m.dealer) m.renchan++;
    else { m.renchan = 0; m.dealer = (m.dealer + 1) % 4; m.passes++; }
  }

  // ---- 計時：輪到誰、多久沒動就幫他動
  byHand = (s) => s.kind === 'user' && !s.auto && !s.leaving;
  arm(r) {
    const x = this.live(r); clearTimeout(x.timer); x.timer = null;
    if (r.paused || r.gone || !['dice', 'play', 'settled'].includes(r.status)) return;
    const people = r.seats.filter(s => s.kind === 'user' && !s.leaving);
    if (r.status === 'settled' && people.some(s => this.online(r, s)) && r.seats.every((s, p) => !this.online(r, s) || r.ready[p])) return this.go(r, () => this.deal(r));
    const limit = (ms) => { if (r.dl?.seq !== r.seq) r.dl = { seq: r.seq, at: this.now() + ms }; return r.dl.at + this.T.grace; };
    const soon = (ms) => this.now() + ms;
    let at, f;
    if (r.status === 'settled') { at = limit(this.T.next); f = () => this.deal(r); }
    else if (r.status === 'dice' && r.dice.calling) {
      const s = r.seats[r.match.dealer], wait = this.byHand(s);
      at = wait ? limit(this.T.call) : soon(this.T.dice); f = () => { if (wait) s.miss++; this.called(r, s.kind === 'ai' ? 2 : 1); };
    } else if (r.status === 'dice') { at = r.until; f = () => { r.status = 'play'; begin(r.g); r.seq++; }; }
    else if (r.g.phase === 'discard') {
      const w = r.g.turn, s = r.seats[this.place(r, w)];
      if (this.byHand(s)) { at = limit(r.cfg.think * 1000); f = () => { this.missed(s); this.move(r, () => (r.g.canTsumo || r.g.drawn == null ? aiTurn(r.g, w) : discard(r.g, w, r.g.drawn))); }; }
      else { at = soon(this.T.ai); f = () => this.move(r, () => aiTurn(r.g, w)); }
    } else {
      const c = r.g.claim, left = () => Object.keys(c.opts).map(Number).filter(w => c.ans[w] == null && r.g.claim === c);
      const bots = left().filter(w => !this.byHand(r.seats[this.place(r, w)]));
      if (bots.length) { at = soon(this.T.aiClaim); f = () => { for (const w of bots) if (left().includes(w)) this.move(r, () => aiAnswer(r.g, w)); }; }
      else { at = limit(Math.min(this.T.claim, r.cfg.think * 1000)); f = () => { for (const w of left()) if (left().includes(w)) { this.missed(r.seats[this.place(r, w)]); this.move(r, () => answer(r.g, w, c.opts[w].ron ? 'ron' : 'pass')); } }; }
    }
    x.timer = setTimeout(() => this.go(r, f), Math.max(0, at - this.now()));
  }
  missed(s) { if (++s.miss >= 2) s.auto = true; }
  go(r, f) {
    if (r.gone) return;
    if (!r.seats.some(s => this.online(r, s))) { r.paused = true; this.bump(r); return; }   // 都沒人在：停下來等，不要讓電腦自己打光
    try { f(); } catch (e) { console.error('房間', r.id, e); r.paused = true; }
    this.bump(r); this.arm(r);
  }

  // ---- 給某個人看的樣子。別人的手牌、暗槓、牌山、別人能不能吃碰，都不能出現在這裡
  view(r, uid) {
    const me = this.seatOf(r, uid), m = r.match, g = r.g, over = r.status === 'settled' || r.status === 'done';
    const out = {
      id: r.id, kind: r.kind, cfg: r.cfg, status: r.status, v: r.v, seq: r.seq, now: this.now(), me: me < 0 ? null : me, host: r.seats.findIndex(s => s?.kind === 'user' && s.uid === r.host), isHost: r.host === uid, paused: r.paused,
      seats: r.seats.map((s, p) => s && { name: s.name, kind: s.kind, id: s.uid ?? null, online: this.online(r, s), auto: !!s.auto, leaving: !!s.leaving, ready: !!r.ready?.[p], agree: !!r.agree?.[p] }),
    };
    if (m) {
      const keep = over ? m.hands.at(-1) : null;               // 結算畫面還停在剛打完的那一局
      out.match = { dealer: keep?.dealer ?? m.dealer, next: m.dealer, label: keep?.label ?? this.label(r), nextLabel: this.label(r), renchan: m.renchan, scores: m.scores, count: m.hands.length, hands: over || r.kind === 'book' ? m.hands.slice(-60).map(({ prev, pays, ...h }) => h) : null };
    }
    if (r.booked) out.booked = r.booked;
    if (r.kind === 'play' && m && g) {
      const dealer = out.match.dealer, seat = (p) => (p - dealer + 4) % 4;
      out.dice = r.dice; out.last = r.last;
      if (r.status !== 'dice') {
        const mine = me < 0 ? -1 : seat(me), c = g.claim, opt = c?.opts[mine];
        out.table = {
          phase: g.phase, turn: (g.turn + dealer) % 4, left: liveLeft(g), roundWind: g.roundWind, ev: g.ev && { ...g.ev, p: (g.ev.s + dealer) % 4 },
          drop: g.lastDiscard && { p: (g.lastDiscard.seat + dealer) % 4, id: g.lastDiscard.id },
          players: [0, 1, 2, 3].map(p => {
            const s = seat(p), st = g.seats[s], open = over || p === me;
            return {
              n: st.hand.reduce((a, b) => a + b, 0), hand: open ? handIds(g, s) : null, river: st.river.map(x => (x.claimed ? [x.id, 1] : [x.id])), flowers: st.flowers,
              melds: st.melds.map(x => ({ tiles: x.concealed && !open ? [-1, -1, -1, -1] : x.tiles, dark: !!x.concealed })),
            };
          }),
          mine: me < 0 || over ? null : {
            turn: g.phase === 'discard' && g.turn === mine, drawn: g.turn === mine ? g.drawn : null, tsumo: g.turn === mine && g.canTsumo, kongs: g.turn === mine ? g.kongs : [],
            claim: opt && c.ans[mine] == null ? { ...opt, id: c.id, from: (c.from + dealer) % 4, rob: c.rob } : null, passed: g.pass[mine],
          },
        };
      }
      const t = out.table?.mine, mineNow = r.status === 'settled' || (r.status === 'dice' && r.dice.calling) || (r.status === 'play' && (g.phase === 'discard' || t?.claim));
      if (mineNow && r.dl?.seq === r.seq) out.until = r.dl.at;
    }
    return out;
  }
}
