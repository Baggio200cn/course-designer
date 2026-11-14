#!/usr/bin/env bash
# 已有部署只更新夜巡时限，不重建 web/worker，不自动启动付费评测。
set -euo pipefail
test "$(id -u)" = 0 || { echo '需要 root 安装夜巡 drop-in'; exit 1; }
if [ -f /opt/yuke/data/platform-nightly-active ]; then
  echo '新版评测已接管，旧夜巡服务配置已退役'
  exit 0
fi
systemctl cat yuke-nightly.service >/dev/null
mkdir -p /etc/systemd/system/yuke-nightly.service.d
cat > /etc/systemd/system/yuke-nightly.service.d/supervised-ops.conf <<'EOF'
[Service]
TimeoutStartSec=5400
KillMode=control-group
EOF
systemctl daemon-reload
systemctl show yuke-nightly.service -p TimeoutStartUSec -p KillMode
systemctl list-timers yuke-nightly.timer --no-pager
