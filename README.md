# 台麻何切（mahjong.on4g.org）

台灣麻將 16 張何切計算機：向聽數、有效進張、二階改良，純前端運算（Web Worker）。

## 結構
```
public/
  engine.js   核心演算法（向聽數查表 + DP、進張、二階、出題）
  worker.js   背景執行緒包裝
  tiles.js    原創 SVG 牌面
  app.js      介面與互動（分析 / 練習模式、網址分享）
  index.html  頁面
  style.css   樣式
test/
  engine.test.mjs   正確性與效能測試：node test/engine.test.mjs
```

## 規則與演算法
- 胡牌型：5 面子 + 1 雀頭（17 張）；每組副露，需要的面子數 −1。
- 向聽數 `2·(M−m) − min(t, M−m) − p`：每個花色以 base-5 整數為 key 做記憶化拆解，再用 DP 合併四個花色。
- 驗證方式：隨機 3000 手與 2000 手「接近胡牌」的牌，比對暴力胡牌判定、聽牌判定，並確認每次換牌最多降 1 向聽，而且一定存在降 1 的換法（＝精確的最少換牌數）。
- 排序：向聽數 → 有效進張張數 → 二階（摸進有效牌後再打最佳牌的平均進張，以剩餘張數加權）。
- 剩餘張數 = 4 − 手牌 − 副露 − 已見牌。

## 代碼格式
`m` 萬、`p` 筒、`s` 條、`z` 字（1–7 = 東南西北中發白），例：`123m456p789s1122z`。
分享網址：`#h=<手牌，最後一張為摸進的牌>&f=<副露，用 _ 分組>&v=<已見牌>`

## 本機執行
```sh
cd public && python3 -m http.server 8000
```
純靜態網站，也可以直接用 GitHub Pages 發布 `public/`。

## 部署（on4g.org）
- NUC：`mahjong.service`（`python3 -m http.server`，systemd 低權限帳號執行）
- Zoraxy：`mahjong.on4g.org` → 內網主機 `:8005`
- Cloudflare：`mahjong` CNAME → `on4g.org`（橘雲）

## 待做（V2 / V3）
- 嚦咕嚦咕等特殊牌型
- 台數加權（碰碰胡、混／清一色、字牌刻子、門清）
- 防守：現物／筋／壁的安全度
- 每日一題、練習紀錄同步到 SSO 帳號

## License
MIT
