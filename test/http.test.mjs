// node test/http.test.mjs：真的把伺服器開起來，檢查登入、來源、身分、長輪詢、快取網址，還有會不會收到不該看到的東西
import assert from 'node:assert/strict'; import { spawn } from 'node:child_process'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const port = 20000 + Math.floor(Math.random() * 20000), B = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'dev.mjs'), port], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, no) => { srv.stdout.on('data', ok); srv.on('exit', () => no(new Error('伺服器沒起來'))); });
const call = async (who, url, data, head = {}) => {
  const r = await fetch(B + url, { method: data === undefined ? 'GET' : 'POST', headers: { ...(who && { Cookie: `x=1; on4g_sso=u-${who}` }), ...(data !== undefined && { Origin: B, 'Content-Type': 'application/json' }), ...head }, body: data === undefined ? undefined : typeof data === 'string' ? data : JSON.stringify({ user: who, ...data }) });
  return { code: r.status, head: r.headers, j: await r.json().catch(() => null) };
};
const cfg = { di: 100, tai: 20, leo: 'call', leoX: 10, rounds: 1, think: 60, flowers: false, open: true };
try {
  // 靜態頁
  const home = await (await fetch(B + '/')).text(), play = await fetch(B + '/play'), html = await play.text();
  assert.ok(home.includes('href="play"')); assert.ok(!html.includes('adsbygoogle') && !html.includes('{v}'), '多人頁不放廣告');
  assert.ok(play.headers.get('content-security-policy').includes("script-src 'self'")); assert.equal((await fetch(B + '/')).headers.get('content-security-policy'), null);
  const ver = /play\.js\?v=(\w+)/.exec(html)[1], js = await fetch(`${B}/play.js?v=${ver}`), src = await js.text();
  assert.ok(js.headers.get('cache-control').includes('immutable')); assert.ok(src.includes(`play-ui.js?v=${ver}`) && home.includes(`app.js?v=${ver}`));
  for (const u of ['/server/main.js', '/../server/main.js', '/%2e%2e/server/main.js', '/ledger.jsonl', '/play/x']) assert.equal((await fetch(B + u)).status, 404, u);
  assert.equal((await fetch(B + '/healthz')).status, 200);
  const tag = (await fetch(B + '/style.css')).headers.get('etag'); assert.equal((await fetch(B + '/style.css', { headers: { 'If-None-Match': tag } })).status, 304);
  for (const p of ['', 'daily.html', 'play', 'guide.html', 'real.html', 'privacy.html']) {      // 每一頁都有分頁圖示，圖拿得到
    const links = [...(await (await fetch(B + '/' + p)).text()).matchAll(/<link rel="(icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)]; assert.equal(links.length, 2, p);
    for (const [, rel, u] of links) { const r = await fetch(B + u); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), rel === 'icon' ? 'image/svg+xml' : 'image/png'); }
  }
  for (const p of ['', 'daily.html', 'play', 'guide.html', 'real.html']) {                       // 貼到 LINE 的預覽圖
    const h = await (await fetch(B + '/' + p)).text(), img = /property="og:image" content="https:\/\/mahjong\.onlte\.com([^"]+)"/.exec(h); assert.ok(img, p); assert.equal(h.match(/og:title/g).length, 1, p + ' 分享標題只能有一組');
    const r = await fetch(B + img[1]); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  }
  // 身分
  assert.deepEqual((await call(null, '/api/me')).j, { me: null });
  for (const u of ['home', 'board', 'ledger', 'people', 'room?id=AAAAAA']) assert.equal((await call(null, '/api/' + u)).code, 401, u);
  assert.equal((await call('a', '/api/create', { kind: 'play', cfg }, { Origin: 'https://evil.onlte.com' })).code, 403, '別的網站不能代替使用者送出');
  assert.equal((await call('a', '/api/create', { kind: 'play', cfg }, { 'Content-Type': 'text/plain' })).code, 403);
  assert.equal((await call('a', '/api/create', { user: 'b', kind: 'play', cfg })).code, 409, '頁面和登入的人不同');
  for (const bad of ['', '[]', 'null', '{', '"x"']) assert.equal((await call('a', '/api/create', bad)).code, 400);
  assert.equal((await call('a', '/api/create', { x: 'x'.repeat(9000) })).code, 413);
  assert.equal((await call('a', '/api/create', { kind: 'play', cfg: { ...cfg, leoX: 11 } })).code, 422);
  // 開桌、坐下、長輪詢
  const { id } = (await call('a', '/api/create', { kind: 'play', cfg })).j, act = (who, b) => call(who, '/api/act', { id, ...b });
  const v0 = (await call('b', '/api/room?id=' + id.toLowerCase())).j.room; assert.equal(v0.me, null);
  const t0 = Date.now(), wait = call('a', `/api/room?id=${id}&v=${(await call('a', '/api/room?id=' + id)).j.room.v}`);
  setTimeout(() => act('b', { do: 'sit', at: 1 }), 300); const got = await wait;
  assert.ok(Date.now() - t0 > 250 && got.j.room.seats[1].name === 'b', '有人坐下才回');
  for (const b of [{ do: 'constructor' }, { do: '' }, { do: 5 }, { do: 'sit', at: 9 }, { do: 'sit' }, { do: 'record' }, { do: 'next' }, { do: 'again' }]) assert.equal((await act('b', b)).code, 422, JSON.stringify(b));
  assert.equal((await act('b', { do: 'start' })).code, 422); assert.equal((await act('b', { do: 'ai', at: 2, host: true })).code, 422);
  await act('a', { do: 'ai', at: 2 }); await act('a', { do: 'ai', at: 3 }); assert.equal((await act('a', { do: 'start' })).code, 200);
  let r; do { r = (await call('b', '/api/room?id=' + id)).j.room; if (r.dice?.calling && r.match.dealer === r.me) await act('b', { do: 'call', x: 2, seq: r.seq }); await new Promise(z => setTimeout(z, 150)); } while (r.status !== 'play');
  assert.equal(r.table.players[1].hand.length >= 16, true); for (const p of [0, 2, 3]) assert.equal(r.table.players[p].hand, null);
  const out = (await call('c', '/api/room?id=' + id)).j.room; assert.ok(out.table.players.every(p => p.hand === null) && out.table.mine === null, '旁觀的人看不到任何手牌');
  // 帳本與轉帳
  assert.equal((await call('a', '/api/transfer', { to: 2, amt: 100, key: 'a'.repeat(12) })).j.me.bal, -100);
  assert.equal((await call('a', '/api/transfer', { to: 2, amt: 100, key: 'a'.repeat(12) })).j.me.bal, -100, '重送不會轉兩次');
  assert.equal((await call('a', '/api/transfer', { to: 2, amt: -100, key: 'b'.repeat(12) })).code, 422);
  assert.equal((await call('b', '/api/ledger')).j.rows[0].amt, 100); assert.equal((await call('c', '/api/ledger')).j.rows.length, 0);
  const seen = JSON.stringify([(await call('b', '/api/people')).j.rows, (await call('b', '/api/board')).j.rows]); assert.ok(!seen.includes('"user"'), '帳號名稱不能給別人看');
  assert.equal((await call('a', '/api/room?id=ZZZZZZ')).code, 422);
  console.log('ok http');
} finally { srv.kill('SIGTERM'); }
