# 台麻何切

台灣麻將 16 張：這手牌該打哪一張？一邊跟電腦打，一邊告訴你為什麼。

**[mahjong.onlte.com](https://mahjong.onlte.com)**：免費，單機部分不用登入。

<p>
  <img src="docs/img/table.webp" width="32%" alt="跟三家電腦對局的牌桌">
  <img src="docs/img/analysis.webp" width="32%" alt="手牌上標出放槍危險度，下面是打哪張最好的分析">
  <img src="docs/img/daily.webp" width="32%" alt="每日一題：17 張牌選一張打出">
</p>

## 可以做什麼

| | |
|---|---|
| **對局** | 跟三家電腦打單局或四圈。可以上一步，用同一副牌試不同打法 |
| **提示** | 每張牌的進張數、放槍危險度，還會把每種打法模擬打完整局，估胡牌率和平均輸贏。可以改成「打完才看」來練習 |
| **現實模式** | 在真的牌桌旁邊一步一步記，輪到你時給建議 |
| **局面分析** | 直接輸入一手牌來看，可以分享網址 |
| **每日一題** | 每天一手牌，大家同一題 |
| **多人牌桌** | 跟朋友線上打，缺人補電腦，每局自動記帳；也能替真的牌桌記帳（要登入） |

點數只用來計分，沒有金錢價值，不能儲值或兌換。

## 自己跑一份

需要 Node 18 以上，不用安裝套件：

```bash
node test/dev.mjs 8005
```

打開 <http://127.0.0.1:8005>。這是開發用的，附假的登入：在瀏覽器主控台執行 `document.cookie = "on4g_sso=u-amy; path=/"` 再重新整理，就會變成 amy。換幾個瀏覽器、取不同名字，就能自己跟自己打。資料放暫存資料夾，關掉就沒了。

只要單機功能的話，`public/` 是純靜態網頁，也可以用 `python3 serve.py --port 8005`。

## 正式架設

跑 `node server/main.js`，用環境變數設定：

| 變數 | 說明 |
|---|---|
| `MJ_BIND`、`MJ_PORT` | 要聽的位址和 port |
| `MJ_DATA` | 帳本和房間放哪個資料夾 |
| `MJ_ORIGIN` | 對外網址；寫入時會比對 |
| `MJ_ALLOW` | 只接受這些 IP 連進來，用逗號隔開（通常是反向代理的位址） |
| `SSO_ME_URL` | 問「這個人是誰」的網址 |

登入不是內建的。伺服器會拿訪客的 `on4g_sso` cookie 去問 `SSO_ME_URL`，對方要回這種 JSON：

```json
{ "authenticated": true, "username": "amy", "name": "Amy" }
```

要接自己的登入服務，做一個這樣的網址就行；前端的登入連結寫死在程式裡，搜尋 `sso.onlte.com` 換掉。`username` 是認人的依據，**刪掉的帳號名稱不要再給別人用**，不然會接到前一個人的資料。

`public/ads.txt` 和網頁裡的 AdSense 代碼是 mahjong.onlte.com 的，**自己架設時請拿掉或換成你的**。`deploy.sh` 和 `deploy/` 也是那個網站自己用的。

## 怎麼算的

- **向聽數**是精確的最少換牌數，用隨機五千手牌跟暴力法比對過。
- **進張**照剩餘張數排：4 張減掉手牌、副露和看得到的牌。
- **胡牌率和輸贏**是模擬：看不到的牌重新洗，四家都交給電腦打完，每種打法預設 300 局。是估計，不是精確解。
- **放槍危險度**是經驗公式（現物、筋、壁、字牌見幾張）。

公式、台數規則和沒做的規則：[`docs/development.md`](docs/development.md)

## 測試

```bash
for t in engine scoring table sim3 hand rooms http record reality; do node test/$t.test.mjs || break; done
node test/play.browser.js    # 四支模擬手機打一輪（需要 Playwright）
```

手牌代碼：`m` 萬、`p` 筒、`s` 條、`z` 字（1–7＝東南西北中發白），例如 `123m456p789s1122z`。

## 授權

[MIT](LICENSE)。牌面是原創的 SVG。
