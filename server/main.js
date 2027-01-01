#!/usr/bin/env node
// mahjong.onlte.com：靜態網頁＋多人牌桌、帳本的 API。只用 Node 內建模組（Node 18 以上）。
// 環境變數：MJ_BIND、MJ_PORT、MJ_DATA（帳本和房間放哪）、MJ_ORIGIN（寫入時比對）、MJ_ALLOW（只收這些 IP）、SSO_ME_URL
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Ledger, Refused } from './ledger.js';
import { Rooms, cleanText } from './rooms.js';

const E = process.env;
const ORIGIN = E.MJ_ORIGIN || 'https://mahjong.onlte.com';
const SSO_ME = E.SSO_ME_URL || 'http://192.168.8.1:8088/api/internal/sso-me';
const DATA = E.MJ_DATA || '/var/lib/mahjong';
const ALLOW = new Set((E.MJ_ALLOW || '192.168.8.1,192.168.8.200,127.0.0.1').split(','));
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

class Fail extends Error { constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra; } }

// ---- 靜態檔：全部讀進記憶體。?v= 一律換成內容雜湊（Cloudflare 會快取 js／css，改版網址一定要變）
const files = new Map();
{
  const raw = new Map();
  for (const f of fs.readdirSync(PUBLIC).sort()) if (fs.statSync(path.join(PUBLIC, f)).isFile()) raw.set('/' + f, fs.readFileSync(path.join(PUBLIC, f)));
  const h = createHash('sha256'); for (const [k, b] of raw) h.update(k).update(b);
  const ver = h.digest('hex').slice(0, 10);
  for (const [k, b] of raw) {
    const type = TYPES[path.extname(k)] || 'application/octet-stream';
    const body = /\.(html|js|css)$/.test(k) ? Buffer.from(b.toString().replace(/\?v=(\d+|\{v\})/g, '?v=' + ver)) : b;
    files.set(k, { body, type, gz: /^text|xml/.test(type) ? zlib.gzipSync(body, { level: 9 }) : null, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"` });
  }
  files.set('/', files.get('/index.html')); files.set('/play', files.get('/play.html'));
}

function send(req, res, code, body, type, headers = {}, gz = null) {
  if (!gz && body.length > 1200 && type.startsWith('application/json')) gz = zlib.gzipSync(body, { level: 4 });
  const packed = gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (packed) { body = gz; headers['Content-Encoding'] = 'gzip'; }
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-store', Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...headers });
  res.end(req.method === 'HEAD' ? undefined : body);
}
const json = (req, res, obj, code = 200) => send(req, res, code, Buffer.from(JSON.stringify(obj)), 'application/json');

function page(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new Fail(405, '不支援');
  if (url.pathname === '/healthz') return send(req, res, 200, Buffer.from('ok'), 'text/plain');
  const f = files.get(url.pathname);
  if (!f) return send(req, res, 404, Buffer.from('找不到這一頁'), 'text/plain; charset=utf-8');
  const head = { 'Cache-Control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: f.etag };
  if (/^\/play(\.html)?$/.test(url.pathname)) head['Content-Security-Policy'] = CSP;      // 其他頁有 AdSense，不能套
  if (req.headers['if-none-match']?.includes(f.etag)) { res.writeHead(304, head); return res.end(); }
  send(req, res, 200, f.body, f.type, head, f.gz);
}

// ---- 登入：問 SSO 這個 cookie 是誰，記 30 秒。SSO 連不上不能當成沒登入
const seen = new Map();
async function whoami(req) {
  const m = /(?:^|;)\s*on4g_sso=([\x21-\x3a\x3c-\x7e]{1,4096})/.exec(req.headers.cookie || '');
  if (!m) return null;
  const key = createHash('sha256').update(m[1]).digest('hex'), hit = seen.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.who;
  const ask = new Promise((ok, no) => {
    const q = http.get(SSO_ME, { headers: { Cookie: 'on4g_sso=' + m[1] }, timeout: 5000 }, r => {
      let s = ''; r.setEncoding('utf8'); r.on('data', d => { if ((s += d).length > 1e5) q.destroy(new Error('太長')); }); r.on('error', no);
      r.on('end', () => { if (r.statusCode === 401 || r.statusCode === 403) return ok({}); if (r.statusCode !== 200) return no(new Error('HTTP ' + r.statusCode)); try { ok(JSON.parse(s)); } catch (e) { no(e); } });
    });
    q.on('timeout', () => q.destroy(new Error('逾時'))); q.on('error', no);
  });
  let j;
  try { j = await ask; } catch (e) { console.error('SSO 連線失敗:', e.message); throw new Fail(503, '登入服務暫時連不上，等一下再試'); }
  const who = j.authenticated && typeof j.username === 'string' && j.username ? { user: j.username, name: cleanText(j.name, 16) || cleanText(j.username, 16) } : null;
  if (seen.size > 2000) seen.clear();
  seen.set(key, { who, at: Date.now() });
  return who;
}

async function body(req) {
  // 其他 *.onlte.com 也算同站，cookie 會跟著送，所以寫入一定要比對 Origin
  if (req.headers.origin !== ORIGIN || !/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Fail(403, '來源不允許');
  let n = 0; const parts = [];
  for await (const d of req) { if ((n += d.length) > 8192) throw new Fail(413, '太長了'); parts.push(d); }
  let j; try { j = JSON.parse(Buffer.concat(parts)); } catch { throw new Fail(400, '格式不對'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Fail(400, '格式不對');
  return j;
}

const rate = new Map();
function slow(user, kind, max) {
  const k = kind + user, now = Date.now(), r = rate.get(k);
  if (!r || now - r.at > 60_000) { if (rate.size > 5000) rate.clear(); rate.set(k, { at: now, n: 1 }); return; }
  if (++r.n > max) throw new Fail(429, '太快了，等一下再試');
}

fs.mkdirSync(DATA, { recursive: true });
const ledger = new Ledger(path.join(DATA, 'ledger.jsonl'));
const times = E.MJ_TIMES ? JSON.parse(E.MJ_TIMES) : {};
const rooms = new Rooms({ ledger, file: path.join(DATA, 'rooms.json'), times });
setInterval(() => rooms.sweep(), 5000).unref();

async function api(req, res, url) {
  const who = await whoami(req), route = `${req.method} ${url.pathname}`;
  const known = who && ledger.byUser.get(who.user);
  const me = who && { user: who.user, name: who.name, id: known?.id ?? null, bal: known?.bal ?? 0 };
  if (route === 'GET /api/me') return json(req, res, { me });
  if (!who) throw new Fail(401, '請先登入');
  const q = url.searchParams;
  switch (route) {
    case 'GET /api/home': return json(req, res, { me, ...rooms.list(known?.id) });
    case 'GET /api/room': {
      const r = rooms.get(q.get('id')), leave = rooms.watch(r, known?.id);
      res.on('close', leave);
      if (+q.get('v') === r.v) await rooms.wait(r, r.v, 25_000);
      if (res.destroyed) return;
      if (r.gone) throw new Fail(404, '這個房間結束了');
      const p = ledger.byUser.get(who.user);                    // 等的時候可能剛坐下，要重新查
      return json(req, res, { me: { ...me, id: p?.id ?? null, bal: p?.bal ?? 0 }, room: rooms.view(r, p?.id) });
    }
    case 'GET /api/board': return json(req, res, { me, rows: ledger.board() });
    case 'GET /api/ledger': return json(req, res, { me, ...(known ? ledger.history(known.id, Math.max(0, parseInt(q.get('skip'), 10) || 0)) : { rows: [], more: false }) });
    case 'GET /api/people': return json(req, res, { me, rows: [...ledger.people.values()].filter(p => p.id !== known?.id).map(({ id, name }) => ({ id, name })) });
    case 'POST /api/create': case 'POST /api/act': case 'POST /api/transfer': {
      const b = await body(req);
      if (b.user !== who.user) throw new Fail(409, '登入的帳號換了，請重新整理');    // 公用電腦換人登入後，舊頁面不能用別人的名字打牌或轉帳
      slow(who.user, 'all', 300);
      const p = ledger.person(who.user, who.name);
      if (url.pathname === '/api/create') { slow(who.user, 'create', 6); return json(req, res, { id: rooms.create(p, b.kind, b.cfg).id }); }
      if (url.pathname === '/api/act') { const r = rooms.get(b.id); rooms.act(r, p, b); return json(req, res, r.gone ? { gone: true } : { room: rooms.view(r, p.id) }); }
      slow(who.user, 'move', 15);
      ledger.transfer(p.id, b.to, b.amt, cleanText(b.note, 30), String(b.key));
      return json(req, res, { me: { ...me, id: p.id, bal: p.bal } });
    }
    default: throw new Fail(404, '找不到');
  }
}

const server = http.createServer(async (req, res) => {
  if (!ALLOW.has(req.socket.remoteAddress?.replace('::ffff:', ''))) return req.socket.destroy();   // 只收路由器轉進來的
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) await api(req, res, url); else page(req, res, url);
  } catch (e) {
    if (res.headersSent || res.destroyed) return res.destroy();
    const code = e instanceof Fail ? e.code : e instanceof Refused ? 422 : 500;
    if (code === 500) console.error('錯誤:', e);
    if (!req.complete) res.setHeader('Connection', 'close');
    json(req, res, { error: code === 500 ? '伺服器出了點問題，重新整理再試一次' : e.message }, code);
  }
});
server.keepAliveTimeout = 65_000;
const stop = () => { rooms.save(true); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
const port = +(E.MJ_PORT || 8005), bind = E.MJ_BIND || '127.0.0.1';
server.listen(port, bind, () => console.log(`listening on ${bind}:${port}`));
