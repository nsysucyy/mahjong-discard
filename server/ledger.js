// 帳本：只往後加、不改舊紀錄的 JSONL 檔，開機時整本重算。每一筆加總一定是 0，所以全部人的餘額加起來永遠是 0。
//   who ：{id, user, name}              認識一個人（或改名）
//   game：{k, room, d:{人:±點}, s:{人:[局數,胡,放槍]}, n}   一局（線上）或一整桌（現場記帳）
//   move：{k, from, to, amt, n}          轉帳
// k 是不會重複的編號：同一局、同一次轉帳送兩次也只會記一次。
import fs from 'node:fs';

export class Refused extends Error {}

export class Ledger {
  constructor(file, now = Date.now) {
    this.now = now; this.people = new Map(); this.byUser = new Map(); this.keys = new Set(); this.log = [];
    const raw = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
    const end = raw.lastIndexOf(10) + 1;                   // 斷電時最後一行可能只寫一半：沒有換行就不算數
    if (end < raw.length) fs.truncateSync(file, end);
    for (const line of raw.subarray(0, end).toString().split('\n')) if (line) this.apply(JSON.parse(line));
    this.fd = fs.openSync(file, 'a', 0o600);
  }

  apply(e) {
    if (e.t === 'who') {
      const p = this.people.get(e.id) || { id: e.id, bal: 0, won: 0, moved: 0, hands: 0, wins: 0, deals: 0 };
      p.user = e.user; p.name = e.name; this.people.set(e.id, p); this.byUser.set(e.user, p);
      return;
    }
    this.keys.add(e.k); this.log.push(e);
    if (e.t === 'game') {
      for (const [id, n] of Object.entries(e.d)) { const p = this.people.get(+id); p.bal += n; p.won += n; }
      for (const [id, [h, w, d]] of Object.entries(e.s)) { const p = this.people.get(+id); p.hands += h; p.wins += w; p.deals += d; }
    } else {
      const a = this.people.get(e.from), b = this.people.get(e.to);
      a.bal -= e.amt; a.moved -= e.amt; b.bal += e.amt; b.moved += e.amt;
    }
  }

  /** 先寫進硬碟才算數；寫到一半失敗就退回原樣 */
  write(e) {
    const size = fs.fstatSync(this.fd).size;
    try { fs.writeFileSync(this.fd, JSON.stringify(e) + '\n'); fs.fsyncSync(this.fd); }
    catch (err) { try { fs.ftruncateSync(this.fd, size); } catch { /* 連退回都失敗：下次開機會丟掉半行 */ } throw err; }
    this.apply(e);
  }

  /** SSO 帳號 → 這裡的人。第一次坐下時才建立，改了顯示名稱會跟著改 */
  person(user, name) {
    const p = this.byUser.get(user);
    if (!p || p.name !== name) this.write({ t: 'who', id: p?.id ?? this.people.size + 1, user, name, at: this.now() });
    return this.byUser.get(user);
  }

  game(k, room, d, s, n) {
    if (this.keys.has(k)) return false;
    if (Object.values(d).reduce((a, b) => a + b, 0) !== 0) throw new Error('帳不平：' + k);
    this.write({ t: 'game', k, at: this.now(), room, d, s, n });
    return true;
  }

  transfer(from, to, amt, n, k) {
    if (!/^[a-z0-9]{8,32}$/.test(k)) throw new Refused('格式不對');
    if (!Number.isInteger(amt) || amt < 1 || amt > 1_000_000) throw new Refused('金額要在 1 到 1,000,000 之間');
    if (!this.people.has(to)) throw new Refused('找不到這個人');
    if (from === to) throw new Refused('不能轉給自己');
    const key = `m.${from}.${k}`;
    if (this.keys.has(key)) return false;
    this.write({ t: 'move', k: key, at: this.now(), from, to, amt, n });
    return true;
  }

  board() {
    return [...this.people.values()].filter(p => p.hands || p.bal || p.moved)
      .map(({ id, name, bal, won, hands, wins, deals }) => ({ id, name, bal, won, hands, wins, deals }));
  }

  /** 一個人的明細，新的在前。left＝這筆之後的餘額 */
  history(id, skip = 0, size = 40) {
    const out = []; let left = this.people.get(id)?.bal ?? 0, n = 0, more = false;
    for (let i = this.log.length - 1; i >= 0; i--) {
      const e = this.log[i];
      const amt = e.t === 'game' ? e.d[id] : e.from === id ? -e.amt : e.to === id ? e.amt : undefined;
      if (amt === undefined) continue;
      if (n++ >= skip) {
        if (out.length === size) { more = true; break; }
        const who = e.t === 'move' ? this.people.get(e.from === id ? e.to : e.from) : null;
        out.push({ at: e.at, amt, left, n: e.n, room: e.room, who: who && { id: who.id, name: who.name } });
      }
      left -= amt;
    }
    return { rows: out, more };
  }
}
