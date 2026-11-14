#!/usr/bin/env bash
# Run from the installed checkout. Staging does not start either timer.
set -euo pipefail
test "$(id -u)" = 0
APP=$(cd "$(dirname "$0")/../.." && pwd)
DATA=/opt/yuke/data
EVAL_ENV=/opt/yuke/platform-eval.env
NODE_BIN=$(command -v node)
cd "$APP"

case "${1:-}" in
  stage)
    test ! -e "$DATA/platform-eval-paused.flag"
    test -z "$(git status --porcelain -- scripts/deploy/nightly-report.js scripts/evals)"
    if [[ ! -f "$EVAL_ENV" || -L "$EVAL_ENV" || "$(stat -c '%u:%a' "$EVAL_ENV")" != 0:600 ]]; then
      echo '需要 root 所有且权限为 600 的 /opt/yuke/platform-eval.env' >&2
      exit 1
    fi
    cat > /etc/systemd/system/yuke-platform-eval.service <<EOF
[Unit]
Description=Yuke platform evaluation
After=yuke-web.service

[Service]
Type=oneshot
WorkingDirectory=$APP
Environment=YUKE_DATA_ROOT=$DATA
Environment=YUKE_PORT=${YUKE_PORT:-8300}
Environment=YUKE_PLATFORM_NIGHTLY=1
EnvironmentFile=$EVAL_ENV
ExecStart=$NODE_BIN scripts/deploy/nightly-report.js
TimeoutStartSec=7200
KillMode=control-group
EOF
    cat > /etc/systemd/system/yuke-platform-eval.timer <<'EOF'
[Unit]
Description=Yuke platform evaluation at 03:30 Beijing time

[Timer]
OnCalendar=*-*-* 03:30:00 Asia/Shanghai
Persistent=false

[Install]
WantedBy=timers.target
EOF
    systemd-analyze verify /etc/systemd/system/yuke-platform-eval.{service,timer}
    systemctl daemon-reload
    ;;
  activate)
    test ! -e "$DATA/platform-eval-paused.flag"
    test "$(systemctl show -p ExecMainCode --value yuke-platform-eval.service)" = 1
    test "$(systemctl show -p ExecMainStatus --value yuke-platform-eval.service)" = 0
    test "$(systemctl show -p Result --value yuke-platform-eval.service)" = success
    day=$(TZ=Asia/Shanghai date +%F)
    started=$(systemctl show -p ExecMainStartTimestamp --value yuke-platform-eval.service)
    pid=$(systemctl show -p ExecMainPID --value yuke-platform-eval.service)
    "$NODE_BIN" scripts/deploy/verify-platform-nightly-takeover.js "$DATA/reports" "$day" "$(git rev-parse HEAD)" "$(date -d "$started" +%s)" "$pid"
    systemctl enable --now yuke-platform-eval.timer
    systemctl is-active --quiet yuke-platform-eval.timer
    systemctl disable --now yuke-nightly.timer
    systemctl stop yuke-nightly.service
    if systemctl is-active --quiet yuke-nightly.timer || systemctl is-enabled --quiet yuke-nightly.timer || systemctl is-active --quiet yuke-nightly.service; then
      echo '旧夜巡定时器仍处于启用或活动状态' >&2
      exit 1
    fi
    marker=$(mktemp "$DATA/.platform-nightly-active.XXXXXX")
    git rev-parse HEAD > "$marker"
    mv -f -- "$marker" "$DATA/platform-nightly-active"
    systemctl list-timers yuke-platform-eval.timer --no-pager
    ;;
  *) echo '用法：platform-nightly-takeover.sh stage|activate' >&2; exit 2 ;;
esac
