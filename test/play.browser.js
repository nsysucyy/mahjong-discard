// node test/play.browser.js：四支模擬手機從開桌打到結算，再走一次現場記帳與轉帳；檢查沒有錯誤、沒有左右捲動、四個人看到的分數一樣
const { chromium, devices } = require('playwright'); const { spawn } = require('child_process'); const path = require('path'); const assert = require('assert/strict');
const port = 40000 + Math.floor(Math.random() * 9000), B = `http://127.0.0.1:${port}`, times = { dice: 300, called: 100, ai: 5, aiClaim: 5 };
(async () => {
  const srv = spawn('node', [path.join(__dirname, 'dev.mjs'), port], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MJ_TIMES: JSON.stringify(times) } });
  await new Promise(ok => srv.stdout.on('data', ok));
  const br = await chromium.launch(), errs = [], P = [];
  try {
    for (const [i, n] of ['阿明', '小美', '老王', 'Kelly'].entries()) {
      const c = await br.newContext({ ...devices[i ? 'iPhone 13' : 'iPhone SE'], reducedMotion: 'reduce' }); await c.addCookies([{ name: 'on4g_sso', value: encodeURIComponent('u-' + n), url: B }]);
      const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errs.push(n + e.message)); p.on('console', m => m.type() === 'error' && errs.push(n + m.text())); P.push(p);
    }
    const [a, b] = P, wide = async (p, at) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at + ' 會左右捲動');
    await a.goto(B + '/play'); await a.click('.big-go'); await wide(a, '開桌'); await a.click('.sheet .btn.wide'); await a.waitForSelector('.square');
    const id = new URL(a.url()).searchParams.get('r');
    for (const p of P.slice(1)) { await p.goto(`${B}/play?r=${id}`); await p.click('.chair.free'); await p.waitForSelector('.chair.me'); }
    await a.waitForFunction(() => !document.querySelector('.chair.free')); await wide(a, '等人'); await a.click('.btn.hot');
    // 第一步用點的，之後在頁面裡直接送，快很多
    await Promise.all(P.map(p => p.waitForSelector('.my-hand .tile, .act.call')));
    const first = await Promise.race(P.map(p => p.waitForSelector('.my-hand.go').then(() => p))); const n = await first.locator('.my-hand .tile').count();
    await first.locator('.my-hand .tile').nth(2).click(); assert.equal(await first.locator('.my-hand .sel').count(), 1); await wide(first, '牌桌'); await first.locator('.my-hand .sel').click();
    await first.waitForFunction(k => document.querySelectorAll('.my-hand .tile').length === k - 1, n);
    await Promise.all(P.map(p => p.evaluate(async id => {
      const user = (await (await fetch('/api/me')).json()).me.user;
      for (let i = 0; i < 2000; i++) {
        const { room: r } = await (await fetch('/api/room?id=' + id)).json(), m = r.table?.mine; if (r.status === 'settled') return;
        const go = (x) => fetch('/api/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, id, seq: r.seq, ...x }) });
        if (r.dice?.calling && r.match.dealer === r.me && r.status === 'dice') await go({ do: 'call', x: 1 });
        else if (m?.claim) await go({ do: 'claim', choice: m.claim.ron ? 'ron' : m.claim.pon ? 'pon' : 'pass' });
        else if (m?.turn) { const h = r.table.players[r.me].hand, c = {}; h.forEach(t => { c[t] = (c[t] || 0) + 1; }); await go(m.tsumo ? { do: 'tsumo' } : { do: 'discard', tile: h.slice().sort((x, y) => c[x] - c[y] || y - x)[0] }); }
        else await new Promise(z => setTimeout(z, 25));
      }
    }, id)));
    const tally = await Promise.all(P.map(async p => { await p.waitForSelector('.result .tally'); await wide(p, '結算'); return p.$$eval('.tally li:not(.cap) .all', x => x.map(y => y.textContent).join()); }));
    assert.equal(new Set(tally).size, 1, '四個人看到的分數要一樣');
    // 現場記帳
    await b.goto(B + '/play'); await b.click('.big-go.paper'); await b.click('.sheet .btn.wide'); await b.waitForSelector('.chair.me'); const bid = new URL(b.url()).searchParams.get('r');
    for (const name of ['阿姨', '小舅']) { await b.click('.chair.free'); await b.click('text=坐的人沒有帳號'); await b.fill('.sheet input', name); await b.click('.sheet .btn.wide'); await b.waitForSelector(`.chair >> text=${name}`); }
    const k = P[3]; await k.goto(`${B}/play?r=${bid}`); await k.click('.chair.free'); await k.waitForSelector('.chair.me');
    await b.waitForFunction(() => !document.querySelector('.chair.free')); await b.click('.btn.hot'); await b.click('.sheet .people button >> nth=0'); await b.click('text=記一局');
    await b.click('.four >> nth=0 >> button >> nth=0'); await b.click('.four >> nth=1 >> text=Kelly'); await wide(b, '記一局'); await b.click('text=記下來');
    await k.waitForSelector('.hands li'); await b.click('text=/^同意結算/'); await k.click('text=/^同意結算/'); await b.waitForSelector('text=結算了');
    assert.ok((await b.textContent('.card .say')).includes('+140'), '1 台＋莊家 1 台');
    // 轉帳
    await k.goto(B + '/play?go=board'); await wide(k, '排行榜'); await k.goto(B + '/play?go=bank'); await k.click('.slip .btn'); await k.click('.people >> text=小美'); await k.fill('.money', '9999'); await k.click('.sheet .btn.wide'); await k.waitForSelector('.entries >> text=轉給 小美'); await wide(k, '帳本');
    assert.ok((await k.textContent('.slip strong')).startsWith('−'));
    assert.deepEqual(errs, []); console.log('ok 瀏覽器：四人一局、現場記帳、轉帳');
  } finally { await br.close(); srv.kill('SIGTERM'); }
})().catch(e => { console.error(e); process.exit(1); });
