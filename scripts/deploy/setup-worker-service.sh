#!/usr/bin/env bash
# setup-worker-service.sh — 安装 Worker 进程的 systemd 单元 yuke-worker（批 2 · 2026-09-07）
#
# 前提：账本已切到 Postgres（/opt/yuke/pg.env 存在，见 cutover-pg.sh）。
# 用法：bash scripts/deploy/setup-worker-service.sh        # 装/更新单元并启动
#       bash scripts/deploy/setup-worker-service.sh --status
#
# 与 yuke-web 的关系：两个进程共用同一份代码、同一个账本、同一批 handler。
#   web 只登记单子和回答查询；worker 领单跑 AI。web 的 healthz.jobs.workersAlive 能看到它。
#   deploy.sh 上线时会一起重启（单元存在才重启）。
set -uo pipefail
APP=/opt/yuke/app
DATA=/opt/yuke/data
ENVF=/opt/yuke/pg.env
UNIT=/etc/systemd/system/yuke-worker.service
PORT="${YUKE_PORT:-8300}"
say() { echo "[$(date '+%F %T')] $*"; }

if [ "${1:-}" = "--status" ]; then
  systemctl is-active yuke-worker >/dev/null 2>&1 && echo "yuke-worker: active" || echo "yuke-worker: 未运行"
  curl -s -m 10 "http://127.0.0.1:$PORT/yuke/healthz" | grep -o '"jobs":{[^}]*}' || echo "healthz 里没有 jobs 字段（web 还是旧版或未启用任务台）"
  exit 0
fi

[ -f "$ENVF" ] || { say "✗ 缺 $ENVF：先跑 cutover-pg.sh 把账本切到 Postgres"; exit 1; }
[ -f "$APP/src/server/worker.js" ] || { say "✗ 代码里没有 src/server/worker.js，先部署含任务台的版本"; exit 1; }
NODE_BIN="$(command -v node || true)"; [ -n "$NODE_BIN" ] || { say "✗ 找不到 node"; exit 1; }

cat > "$UNIT" <<EOF
[Unit]
Description=Yuke Agent Worker (jobs runner; same code as yuke-web)
After=network.target postgresql.service yuke-web.service

[Service]
Environment=HOME=/root
Environment=YUKE_DATA_ROOT=$DATA
Environment=YUKE_PORT=$PORT
Environment=YUKE_RENDER_CONCURRENCY=2
Environment=YUKE_ADMIN_CODES=YK-BAGGIO
Environment=YUKE_WORKER_CONCURRENCY=4
Environment=YUKE_AI_MAX_INFLIGHT=8
EnvironmentFile=$ENVF
WorkingDirectory=$APP
ExecStart=$NODE_BIN src/server/worker.js
Restart=on-failure
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=70
MemoryMax=2500M

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable yuke-worker >/dev/null 2>&1
systemctl restart yuke-worker
sleep 4
if systemctl is-active yuke-worker >/dev/null 2>&1; then
  say "✓ yuke-worker 已启动"
  journalctl -u yuke-worker -n 3 --no-pager | tail -3
  sleep 3
  curl -s -m 10 "http://127.0.0.1:$PORT/yuke/healthz" | grep -o '"workersAlive":\[[^]]*\]' || say "! healthz 还没看到 Worker 心跳（web 需为含任务台的版本；心跳最多 15 秒一次，再查一次 --status）"
else
  say "✗ yuke-worker 没起来："; journalctl -u yuke-worker -n 15 --no-pager | tail -15; exit 1
fi
