#!/usr/bin/env bash
# cutover-pg.sh — 账本从"每用户一份 JSON"切到 Postgres（账本改造 批 1 · 2026-09-07）
#
# 前提（一次性，人做）：
#   1) 服务器已装 Postgres 并建库建用户（见 DECISIONS 2026-09-07 三条命令）
#   2) 写好 /opt/yuke/pg.env（只这一行，chmod 600）：
#        YUKE_PG_URL=postgres://yuke:<密码>@127.0.0.1:5432/yuke
#   3) 代码已部署到含 db-pg 的版本（bash deploy.sh 绿）
#
# 用法：
#   bash scripts/deploy/cutover-pg.sh            # 迁移 + 反向对账 + 切换 + healthz 复查
#   bash scripts/deploy/cutover-pg.sh --replace  # 目标租户已有数据也清掉重导（重跑用）
#   bash scripts/deploy/cutover-pg.sh --rollback # 拿掉环境变量回到 JSON（PG 里的数据原样留着）
#   bash scripts/deploy/cutover-pg.sh --status   # 看现在跑的是哪种账本
#
# 安全：JSON 文件全程只读不动；对账不相等就不切；切换只是加/删一个 systemd drop-in，秒级可回。
set -uo pipefail
APP=/opt/yuke/app
DATA=/opt/yuke/data
ENVF=/opt/yuke/pg.env
DROPIN_DIR=/etc/systemd/system/yuke-web.service.d
DROPIN="$DROPIN_DIR/pg.conf"
PORT="${YUKE_PORT:-8300}"
LOG="$DATA/deploy.log"
say() { echo "[$(date '+%F %T')] $*" | tee -a "$LOG"; }
hz() { curl -s -m 10 "http://127.0.0.1:$PORT/yuke/healthz" || true; }

MODE="${1:-cutover}"
cd "$APP" || { say "✗ 找不到 $APP"; exit 1; }

if [ "$MODE" = "--status" ]; then
  H="$(hz)"
  echo "healthz.db = $(echo "$H" | grep -o '"db":"[a-z]*"' || echo 未知)"
  [ -f "$DROPIN" ] && echo "drop-in 在：$DROPIN" || echo "drop-in 不在（JSON 模式）"
  [ -f "$ENVF" ] && echo "pg.env 在" || echo "pg.env 不在"
  exit 0
fi

if [ "$MODE" = "--rollback" ]; then
  say "═══ 账本回滚 PG → JSON ═══"
  rm -f "$DROPIN"; systemctl daemon-reload; systemctl restart yuke-web; sleep 6
  H="$(hz)"
  echo "$H" | grep -q '"db":"json"' && say "✓ 已回到 JSON：$H" || { say "✗ 回滚后 healthz 不对：$H"; exit 1; }
  say "提示：切换期间写进 PG 的新数据不会自动回到 JSON；需要时用 migrate-json-to-pg.js 的反向导出。"
  exit 0
fi

# ── cutover ──
say "═══ 账本切换 JSON → Postgres 开始 ═══"
[ -f "$ENVF" ] || { say "✗ 缺 $ENVF（内容一行：YUKE_PG_URL=postgres://yuke:密码@127.0.0.1:5432/yuke，chmod 600）"; exit 1; }
set -a; . "$ENVF"; set +a
[ -n "${YUKE_PG_URL:-}" ] || { say "✗ $ENVF 里没有 YUKE_PG_URL"; exit 1; }
[ -f "$APP/src/main/database/db-pg.js" ] || { say "✗ 代码里没有 db-pg.js，先部署含账本改造的版本"; exit 1; }

# 1) 连通性
node -e 'const c=require("./src/main/database/pg/client.js");c.ensureSchema().then(()=>c.query("select 1")).then(()=>{console.log("ok");return c.closeAll()}).catch(e=>{console.error(e.message);process.exit(1)})' \
  && say "✓ Postgres 连得上，建表已幂等执行" || { say "✗ 连不上 Postgres"; exit 1; }

# 2) 备份（JSON 目录照旧；PG 也 dump 一份）
tar czf "/opt/yuke/backups/data-precutover-$(date +%Y%m%d-%H%M%S).tgz" -C /opt/yuke data 2>/dev/null && say "✓ JSON 数据已备份" || say "! JSON 备份失败（不阻断）"

# 3) 迁移 + 反向对账（对账不等就停，不切）
EXTRA=""; [ "$MODE" = "--replace" ] && EXTRA="--replace"
if YUKE_DATA_ROOT="$DATA" node scripts/deploy/migrate-json-to-pg.js --data-root "$DATA" --verify $EXTRA > /tmp/yuke-migrate.log 2>&1; then
  say "✓ 迁移 + 反向对账通过"; grep -E "租户|清点|✓|⚠" /tmp/yuke-migrate.log | tail -20 | tee -a "$LOG"
else
  say "✗ 迁移/对账未过，不切换（旧 JSON 账本继续服务）："; tail -30 /tmp/yuke-migrate.log | tee -a "$LOG"; exit 1
fi

# 4) 切换：systemd drop-in 注入 YUKE_PG_URL（不改主单元文件）
mkdir -p "$DROPIN_DIR"
printf '[Service]\nEnvironmentFile=%s\n' "$ENVF" > "$DROPIN"
systemctl daemon-reload
systemctl restart yuke-web
sleep 8
H="$(hz)"
if echo "$H" | grep -q '"db":"pg"'; then
  say "✓ 已切到 Postgres：$H"
else
  say "✗ 重启后 healthz 不是 pg（$H），自动回滚到 JSON"
  rm -f "$DROPIN"; systemctl daemon-reload; systemctl restart yuke-web
  journalctl -u yuke-web -n 15 --no-pager | tail -15 | tee -a "$LOG"
  exit 1
fi
say "═══ 账本切换完成。JSON 文件原样保留在 $DATA/users/*/userData/（只读留作回滚）═══"
