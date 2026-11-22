#!/usr/bin/env bash
# deploy.sh — 驭课 Web 版一键部署（2026-08-24 老师拍板 ①，升级原则六条的执行体）
#
# 触发方式：① Claude 经 POST /yuke/api/admin/deploy（systemd-run 独立作用域）
#          ② 人在服务器上 bash scripts/deploy/deploy.sh
# 流程（对应升级原则）：
#   备份数据（原则4）→ 拉代码 → 装依赖 → 服务器端构建前端 → 快速门禁（原则2）
#   → 门禁绿才重启服务；红了绝不动正在运行的旧版（老版本继续服务，原则2）
#   → 重启后 healthz 复查；记录新旧版本号（原则5，回滚凭据）
# 回滚：bash deploy.sh --rollback   （回到上一次部署记录的旧提交）
set -uo pipefail
APP=/opt/yuke/app
DATA=/opt/yuke/data
BACKUPS=/opt/yuke/backups
LOG="$DATA/deploy.log"
STATE="$DATA/deploy-state.json"
PORT="${YUKE_PORT:-8300}"
mkdir -p "$BACKUPS" "$DATA"
# Share the production release/storage lock for the whole deployment, including backup.
exec 9>/run/lock/yuke-release-v419.lock
flock -n 9 || { echo 'Deployment/storage operation already running'; exit 1; }
exec >> "$LOG" 2>&1
say() { echo "[$(date '+%F %T')] $*"; }

cd "$APP" || { say "✗ 找不到 $APP"; exit 1; }
PREV="$(git rev-parse --short HEAD)"
LIVE_COMMIT="$(curl -fsS -m 5 "http://127.0.0.1:$PORT/yuke/healthz" |
  python3 -c 'import json, sys; print(json.load(sys.stdin).get("commit", ""))' 2>/dev/null || true)"
if [[ "$LIVE_COMMIT" =~ ^[a-f0-9]{6,40}$ ]] && git cat-file -e "$LIVE_COMMIT^{commit}" 2>/dev/null; then
  PREV="$LIVE_COMMIT"
fi

MODE="${1:-deploy}"
if [ "$MODE" = "--rollback" ]; then
  TARGET="$(grep -o '"prev": *"[a-f0-9]*"' "$STATE" 2>/dev/null | grep -o '[a-f0-9]\{6,\}' | head -1)"
  [ -n "$TARGET" ] || { say "✗ 回滚失败：deploy-state.json 里没有上一版记录"; exit 1; }
  say "═══ 回滚 $PREV → $TARGET ═══"
else
  say "═══ 部署开始（当前 $PREV）═══"
fi

# Full backup creation must leave the production low-space reserve available.
# Apparent data size is a planning estimate. Recheck free bytes after each backup.
check_backup_space() {
  local estimate="$1" free
  free="$(df -B1 --output=avail "$BACKUPS" | tail -n 1 | tr -d '[:space:]')" || return 1
  [[ "$free" =~ ^[0-9]+$ && "$estimate" =~ ^[0-9]+$ ]] || return 1
  if (( free - estimate < 10 * 1024 * 1024 * 1024 )); then
    say "✗ 备份空间不足（可用 ${free} 字节，预计新增 ${estimate} 字节，需保留 10 GiB）"
    return 1
  fi
}
DATA_BYTES="$(du -sb "$DATA" | cut -f1)" || { say "✗ 无法核对数据目录大小"; exit 1; }
check_backup_space "$DATA_BYTES" || { say "✗ 发布在备份前终止"; exit 1; }
PG_ESTIMATE=0
if [ -f /opt/yuke/pg.env ]; then
  PG_ESTIMATE="$(set -a; . /opt/yuke/pg.env || exit 1; set +a; PGOPTIONS='-c statement_timeout=10000' psql "$YUKE_PG_URL" -XAt -v ON_ERROR_STOP=1 -c 'select pg_database_size(current_database())')" ||
    { say "✗ 无法核对 PostgreSQL 备份空间"; exit 1; }
  [[ "$PG_ESTIMATE" =~ ^[0-9]+$ ]] || { say "✗ PostgreSQL 大小无效"; exit 1; }
  check_backup_space "$(( DATA_BYTES + PG_ESTIMATE ))" || { say "✗ 发布在备份前终止"; exit 1; }
fi

# 1) 备份数据目录（由空间守护在校验恢复基础后清理安全冗余）
DATA_BACKUP="$BACKUPS/data-$(date +%Y%m%d-%H%M%S).tgz"
if ! tar czf "$DATA_BACKUP" -C /opt/yuke data 2>/dev/null; then
  say "✗ 数据备份失败，部署终止；保留部分备份供排查"; exit 1
fi
if [ ! -s "$DATA_BACKUP" ] || ! gzip -t "$DATA_BACKUP" || ! tar tzf "$DATA_BACKUP" >/dev/null; then
  say "✗ 数据备份校验失败，部署终止；保留备份供排查"; exit 1
fi
say "✓ 数据已备份并校验"
check_backup_space "$PG_ESTIMATE" || { say "✗ 发布在数据库备份或版本切换前终止"; exit 1; }
# Pruning belongs to storage-guard.py: retain referenced restore bases and verify first.
# 1b) 账本在 Postgres 时（cutover-pg.sh 之后 /opt/yuke/pg.env 存在）：pg_dump 一份；本脚本不删 PG 备份
if [ -f /opt/yuke/pg.env ]; then
  PG_BACKUP="$BACKUPS/pg-$(date +%Y%m%d-%H%M%S).sql.gz"
  if ! ( set -o pipefail; set -a; . /opt/yuke/pg.env || exit 1; set +a; pg_dump "$YUKE_PG_URL" | gzip > "$PG_BACKUP" ); then
    say "✗ pg_dump 失败，部署终止；保留部分备份供排查"; exit 1
  fi
  if [ ! -s "$PG_BACKUP" ] || ! gzip -t "$PG_BACKUP"; then
    say "✗ Postgres 备份校验失败，部署终止；保留备份供排查"; exit 1
  fi
  PG_BYTES="$(gzip -cd "$PG_BACKUP" | wc -c)" || { say "✗ Postgres 解压校验失败，部署终止"; exit 1; }
  [ "$PG_BYTES" -gt 0 ] || { say "✗ Postgres 备份内容为空，部署终止"; exit 1; }
  say "✓ Postgres 已 dump 并校验"
  check_backup_space 0 || { say "✗ 发布在版本切换前终止"; exit 1; }
  # PG backups are not deleted by deploy or the full-backup space guard.
fi

# 2) 拉代码（仅快进，防止服务器上出现分叉历史）
if [ "$MODE" = "--rollback" ]; then
  git reset --hard "$TARGET" || { say "✗ git reset 失败"; exit 1; }
else
  git pull --ff-only || { say "✗ git pull 失败，部署终止（旧版继续运行）"; exit 1; }
fi
NEW="$(git rev-parse --short HEAD)"
say "代码：$PREV → $NEW"

# 3) 依赖（全量装：构建前端需要 vite；--ignore-scripts 铁则——onnxruntime 等
#    的装后脚本都要去 GitHub 下载二进制，国内必挂且失败会整体回滚 node_modules）
npm install --ignore-scripts --no-audit --no-fund 2>&1 | tail -2 || { say "✗ npm install 失败，部署终止（旧版继续运行）"; exit 1; }

# 4) 服务器端构建前端（老师"后台更新、前端刷新即可"的关键一环）
mkdir -p "$APP/dist" || exit 1
WEB_CANDIDATE="$(mktemp -d "$APP/dist/.web-candidate.XXXXXX")" || exit 1
trap 'rm -rf -- "$WEB_CANDIDATE"' EXIT
export YUKE_WEB_DIST="$WEB_CANDIDATE"
npm run build:web 2>&1 | tail -2 || { say "✗ 前端构建失败，部署终止（旧版继续运行）"; exit 1; }
[ -f "$WEB_CANDIDATE/index.html" ] || { say "✗ 构建产物缺失，部署终止"; exit 1; }

# 5) 快速门禁（升级原则2：门禁绿是底线；红了旧版继续跑，绝不带病上线）
GATE_OK=1
# 2026-09-08 教训：老师在交互 shell 里 `set -a; . pg.env` 后再跑本脚本，YUKE_PG_URL 漏进门禁 → 测试服务器连上生产库
#   （workerMode 变 external 挂断言，还往生产库写 YK-VERIFY-A 测试租户）。门禁一律钉死进程内 pglite，与外部环境无关。
export YUKE_PG_URL='pglite://memory'
YUKE_VERIFY_WORKBENCH_BROWSER=1 node scripts/verify-web-server.js > /tmp/yuke-gate-web.log 2>&1 || GATE_OK=0
node scripts/verify-render-shim.js > /tmp/yuke-gate-render.log 2>&1 || GATE_OK=0
# 批 1（2026-09-07）：账本改造的两道快门禁——db 调用全部 await（静态）+ JSON/PG 差分（进程内 pglite，不碰生产库）
node scripts/verify-db-async.js > /tmp/yuke-gate-dbasync.log 2>&1 || GATE_OK=0
node scripts/verify-db-pg-parity.js > /tmp/yuke-gate-dbparity.log 2>&1 || GATE_OK=0
npm run verify:provider-boundaries > /tmp/yuke-gate-provider.log 2>&1 || GATE_OK=0
npm run verify:material-foundation > /tmp/yuke-gate-material.log 2>&1 || GATE_OK=0
unset YUKE_PG_URL   # 之后 systemctl restart 用的是单元自己的 EnvironmentFile，与此无关，但别让它留在本进程
if [ "$GATE_OK" != "1" ]; then
  say "✗ 门禁未过，部署终止（旧版继续运行）。摘要："
  tail -4 /tmp/yuke-gate-web.log; tail -4 /tmp/yuke-gate-render.log; tail -3 /tmp/yuke-gate-dbasync.log; tail -3 /tmp/yuke-gate-dbparity.log
  tail -6 /tmp/yuke-gate-provider.log
  tail -8 /tmp/yuke-gate-material.log
  printf '{"prev": "%s", "new": "%s", "when": "%s", "result": "gate-failed"}\n' "$PREV" "$NEW" "$(date '+%F %T')" > "$STATE"
  exit 1
fi
say "✓ 门禁全绿（web + render + db-async + db-parity + provider-isolation + material-foundation）"

# 6) 重启 + 复查（批 2：Worker 单元存在就一起重启——两个进程必须跑同一版代码）
unset YUKE_WEB_DIST
WEB_LIVE="$APP/dist/web"
WEB_PREV="$APP/dist/.web-previous"
if [ -e "$WEB_PREV" ]; then
  rm -rf -- "$WEB_PREV" || exit 1
fi
if [ -d "$WEB_LIVE" ]; then
  mv -T -- "$WEB_LIVE" "$WEB_PREV" || exit 1
fi
if ! mv -T -- "$WEB_CANDIDATE" "$WEB_LIVE"; then
  [ ! -d "$WEB_PREV" ] || mv -T -- "$WEB_PREV" "$WEB_LIVE"
  say "✗ 无法切换前端目录，部署终止"
  exit 1
fi
systemctl restart yuke-web
if systemctl list-unit-files yuke-worker.service >/dev/null 2>&1 && systemctl is-enabled yuke-worker >/dev/null 2>&1; then systemctl restart yuke-worker && say "✓ yuke-worker 已重启"; fi
sleep 8
HZ="$(curl -s -m 10 "http://127.0.0.1:$PORT/yuke/healthz" || true)"
if printf '%s' "$HZ" | python3 -c 'import json, sys; h=json.load(sys.stdin); sys.exit(not (h.get("ok") is True and h.get("commit") == sys.argv[1]))' "$NEW" 2>/dev/null; then
  say "✓ 上线成功：$HZ"
  printf '{"prev": "%s", "new": "%s", "when": "%s", "result": "ok"}\n' "$PREV" "$NEW" "$(date '+%F %T')" > "$STATE"
else
  say "✗ 重启后 healthz 不通！最近日志："
  journalctl -u yuke-web -n 12 --no-pager | tail -12
  printf '{"prev": "%s", "new": "%s", "when": "%s", "result": "healthz-failed"}\n' "$PREV" "$NEW" "$(date '+%F %T')" > "$STATE"
  say "→ 回滚命令：bash $APP/scripts/deploy/deploy.sh --rollback"
  exit 1
fi
say "═══ 部署结束 ═══"
