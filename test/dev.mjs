#!/usr/bin/env node
// node test/dev.mjs [port]：在本機開一份，附假的登入（cookie on4g_sso=u-名字 就是那個人；/as/名字 直接換人）。資料放暫存目錄。
// 只給開發和 test/play.browser.js 用。正式機跑的是 server/main.js。
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const port = +(process.argv[2] || 8005), data = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-dev-'));
const sso = http.createServer((q, r) => { const t = decodeURIComponent((q.headers.cookie || '').replace(/^on4g_sso=/, '')); r.end(JSON.stringify(t.startsWith('u-') ? { authenticated: true, username: t.slice(2), name: t.slice(2) } : { authenticated: false })); }).listen(0, '127.0.0.1', () => {
  const p = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/main.js')], { stdio: 'inherit', env: { ...process.env, MJ_PORT: port, MJ_DATA: data, MJ_ORIGIN: `http://127.0.0.1:${port}`, MJ_ALLOW: '127.0.0.1', SSO_ME_URL: `http://127.0.0.1:${sso.address().port}/` } });
  const bye = () => { p.kill('SIGTERM'); }; process.on('SIGTERM', bye); process.on('SIGINT', bye);
  p.on('exit', c => { fs.rmSync(data, { recursive: true, force: true }); process.exit(c ?? 0); });
});
