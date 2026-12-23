// node test/move.browser.js：舊網址的牌局紀錄要帶到新網址；外站帶來的不收；新網址已有的不覆蓋
const {chromium}=require('playwright'),fs=require('fs'),path=require('path');const R=path.join(__dirname,'../public');let bad=0;const ok=(n,v)=>{if(!v)bad++;console.log(v?'PASS':'FAIL',n)};
(async()=>{const b=await chromium.launch();
const ctx=async()=>{const c=await b.newContext();await c.route('**/*',r=>{const u=new URL(r.request().url());if(!/mahjong|evil/.test(u.hostname))return r.abort();if(u.pathname==='/seed')return r.fulfill({contentType:'text/html',body:'seed'});
if(u.hostname==='evil.example')return r.fulfill({contentType:'text/html',body:'<a id=x href="https://mahjong.onlte.com/#mjmove='+encodeURIComponent(JSON.stringify({d:{mj_real:'{"evil":1}'},h:''}))+'">x</a>'});
const f=path.join(R,u.pathname==='/'?'index.html':u.pathname);if(!fs.existsSync(f))return r.fulfill({status:404,body:''});r.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':'text/html'})});return c};
let c=await ctx(),p=await c.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('https://mahjong.on4g.org/seed');await p.evaluate(()=>{localStorage.mj_quiz_stats='{"n":7,"ok":5,"streak":2,"best":3}';localStorage.mj_settings='{"hint":"off"}';localStorage.mj_daily='{"x":1}'});
await p.goto('https://mahjong.on4g.org/index.html?a=1#setup');await p.waitForURL(/onlte\.com/);await p.waitForTimeout(800);
const via=await p.evaluate(()=>document.querySelector('main').innerText.slice(0,300));const q=await c.newPage();await q.goto('https://mahjong.onlte.com/index.html#setup');await q.waitForTimeout(800);const dir=await q.evaluate(()=>document.querySelector('main').innerText.slice(0,300));await q.goto('https://mahjong.onlte.com/privacy.html');await q.goto('https://mahjong.onlte.com/index.html');await q.waitForTimeout(800);const plain=await q.evaluate(()=>document.querySelector('main').innerText.slice(0,300));await q.close();
ok('#setup 有帶到（和直接開一樣、和一般首頁不同）',via.slice(0,60)===dir.slice(0,60)&&dir.slice(0,60)!==plain.slice(0,60));
ok('紀錄帶過來',await p.evaluate(()=>JSON.parse(localStorage.mj_quiz_stats).n===7&&JSON.parse(localStorage.mj_settings).hint==='off'&&!!localStorage.mj_daily));
await p.evaluate(()=>{localStorage.mj_quiz_stats='{"n":99,"ok":5,"streak":2,"best":3}'});await p.goto('https://mahjong.on4g.org/');await p.waitForURL(/onlte\.com/);await p.waitForTimeout(500);
ok('已有的不覆蓋',await p.evaluate(()=>JSON.parse(localStorage.mj_quiz_stats).n===99));
c=await ctx();p=await c.newPage();await p.goto('https://evil.example/');await p.click('#x');await p.waitForURL(/onlte\.com/);await p.waitForTimeout(500);
ok('外站帶來的不收',await p.evaluate(()=>!localStorage.mj_real)&&!p.url().includes('mjmove'));
await p.goto('https://mahjong.on4g.org/daily.html');await p.waitForURL('https://mahjong.onlte.com/daily.html');ok('沒有紀錄也會轉',true);
await p.goto('https://mahjong.on4g.org/guide.html#h=1m2m3m&w=E');await p.waitForURL(/onlte\.com/);await p.waitForTimeout(300);ok('分享牌局的 #h= 保留',p.url()==='https://mahjong.onlte.com/guide.html#h=1m2m3m&w=E');
ok('沒有錯誤 '+errs.join('|'),!errs.length);await b.close();process.exit(bad?1:0)})()
