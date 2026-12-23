/* 換網域（2026-12）：牌局、設定、每日一題都存在瀏覽器裡，跟著網域走。
   從舊網址 mahjong.on4g.org 進來時，把紀錄放在網址 # 後面帶到新網址（# 後面不會送到伺服器），新網址沒有的才寫入。
   on4g.org 釋出時這個檔案要一起拿掉。 */
(function () {
  var OLD = 'mahjong.on4g.org', NEW = 'https://mahjong.onlte.com', TAG = '#mjmove=';
  var KEYS = ['mj_match', 'mj_real', 'mj_daily', 'mj_quiz_stats', 'mj_settings'];
  try {
    if (location.hostname === OLD) {
      var d = {}, n = 0;
      KEYS.forEach(function (k) { var v = localStorage.getItem(k); if (v) { d[k] = v; n++; } });
      location.replace(NEW + location.pathname + location.search + (n ? TAG + encodeURIComponent(JSON.stringify({ d: d, h: location.hash })) : location.hash));
    } else if (location.hash.indexOf(TAG) === 0) {
      var p = {}; try { p = JSON.parse(decodeURIComponent(location.hash.slice(TAG.length))); } catch (e) {}
      if (document.referrer === 'https://' + OLD + '/') KEYS.forEach(function (k) {
        var v = p.d && p.d[k]; if (typeof v !== 'string' || localStorage.getItem(k)) return;
        try { JSON.parse(v); localStorage.setItem(k, v); } catch (e) {}
      });
      history.replaceState(null, '', location.pathname + location.search + (typeof p.h === 'string' && p.h.charAt(0) === '#' ? p.h : ''));
    }
  } catch (e) {}
})();
