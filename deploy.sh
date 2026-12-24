#!/usr/bin/env bash
# 部署到 NUC（需要 ssh nucroot）。先跑測試；線上如果有這裡沒有的 commit 會停下來。
# 新版起不來就換回原本的 systemd 設定（舊的 serve.py 一樣能送靜態頁，只是多人牌桌暫時不能用）。
set -euo pipefail
cd "$(dirname "$0")"
[ -z "$(git status --porcelain)" ] || { echo "還有沒 commit 的改動，停止部署"; exit 1; }
for t in hand rooms http engine scoring table; do node "test/$t.test.mjs" >/dev/null || { echo "測試 $t 沒過，停止部署"; exit 1; }; done
if [ "$(git rev-parse --is-shallow-repository)" = true ]; then git fetch -q --unshallow origin; fi
B=$(mktemp -d); trap 'rm -rf "$B"' EXIT
git bundle create -q "$B/mj.bundle" HEAD
scp -qO "$B/mj.bundle" nucroot:/tmp/mj.bundle
ssh nucroot '
set -e
trap "rm -f /tmp/mj.bundle" EXIT
command -v node >/dev/null || { echo "安裝 nodejs"; apt-get install -y -qq nodejs >/dev/null; }
[ -x /usr/bin/node ] || { echo "/usr/bin/node 不存在"; exit 1; }
chmod 644 /tmp/mj.bundle; cd /home/math/mahjong
sudo -u math git fetch -q /tmp/mj.bundle HEAD
sudo -u math git merge -q --ff-only FETCH_HEAD || { echo "線上有這裡沒有的改動，先併進來"; exit 1; }
U=/etc/systemd/system
cp -a $U/mahjong.service /root/mahjong.service.prev
install -m 644 deploy/mahjong.service deploy/mahjong-backup.service deploy/mahjong-backup.timer $U/
systemctl daemon-reload
systemctl start mahjong-backup.service
systemctl enable -q mahjong mahjong-backup.timer; systemctl restart mahjong mahjong-backup.timer
for i in 1 2 3 4 5 6 7 8; do sleep 1; if curl -fsS -m 3 http://192.168.8.200:8005/healthz 2>/dev/null | grep -q ok; then echo "mahjong 正常：$(git -c safe.directory=* log -1 --format="%h %s")"; exit 0; fi; done
echo "新版起不來："; journalctl -u mahjong -n 15 --no-pager -o cat
cp -a /root/mahjong.service.prev $U/mahjong.service; systemctl daemon-reload; systemctl restart mahjong; echo "已換回上一版的設定"
exit 1'
