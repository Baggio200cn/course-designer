#!/usr/bin/env bash
# setup-web-service.sh — 驭课 Web 版收官装配（Phase-11，2026-08-24）
#
# 干什么：在已通过 verify-render-shim 验收的服务器上，把服务装成正式常驻：
#   1) 建数据目录 /opt/yuke/data（代码目录之外，git pull 永不碰它）
#   2) 首次运行发两个邀请码（已有则跳过，绝不覆盖）
#   3) 写 systemd 服务 yuke-web（开机自启 + 崩溃 3 秒自动拉起）
#   4) 起服务并用 /yuke/healthz 实测
#   5) Caddy 挂 /yuke/* 反代 —— 改前备份、改后 validate 校验，不合法自动回滚，
#      绝不把整台机上的 JOJO / yuke2006 站点搞挂
#
# 用法（root）：cd /opt/yuke/app && bash scripts/deploy/setup-web-service.sh
# 幂等：重复跑安全；已配置的项会跳过并说明。
set -uo pipefail

APP=/opt/yuke/app
DATA=/opt/yuke/data
PORT=8300
UNIT=/etc/systemd/system/yuke-web.service
CADDY=/etc/caddy/Caddyfile
OK=0; ERR=0
say()  { echo -e "\n\033[1;36m▶ $*\033[0m"; }
good() { echo -e "  \033[32m✓\033[0m $*"; OK=$((OK+1)); }
bad()  { echo -e "  \033[31m✗\033[0m $*"; ERR=$((ERR+1)); }

[ "$(id -u)" -eq 0 ] || { echo "请用 root 运行"; exit 1; }
[ -f "$APP/src/server/server.js" ] || { echo "找不到 $APP/src/server/server.js —— 请先 git clone 到 /opt/yuke/app"; exit 1; }

# ── 0. node 路径（systemd 不认 PATH 花活，必须绝对路径）──────────────────
say "0/5 定位 node"
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] && good "node = $NODE_BIN（$($NODE_BIN -v)）" || { bad "找不到 node"; exit 1; }

# ── 1. 数据目录 ───────────────────────────────────────────────────────────
say "1/5 数据目录（老师的一切数据都在这，和代码分家）"
mkdir -p "$DATA"
good "$DATA 就绪（备份策略：每天打包这个目录即可，见脚本尾提示）"

# ── 2. 邀请码 ────────────────────────────────────────────────────────────
say "2/5 邀请码（默认每码 ¥100 试用额度）"
YUKE_DATA_ROOT="$DATA" "$NODE_BIN" -e '
const c = require("/opt/yuke/app/src/server/context.js");
const inv = c.loadInvites();
const have = Object.keys(inv);
if (have.length) { console.log("  已有邀请码（不动）：" + have.join("、")); process.exit(0); }
const a = c.createInvite({ name: "Baggio", code: "YK-BAGGIO" });
const b = c.createInvite({ name: "体验一号" });
console.log("  新发邀请码：");
console.log("    " + a.code + "（Baggio，¥" + a.quotaCNY + "）");
console.log("    " + b.code + "（体验一号，¥" + b.quotaCNY + "）");
' && good "邀请码就绪" || bad "邀请码创建失败"

# ── 3. systemd 服务 ──────────────────────────────────────────────────────
say "3/5 安装 systemd 服务（开机自启，崩了 3 秒拉起）"
cat > "$UNIT" <<EOF
[Unit]
Description=Yuke Agent Web (driven by /opt/yuke/app)
After=network.target

[Service]
Environment=HOME=/root
Environment=YUKE_DATA_ROOT=$DATA
Environment=YUKE_PORT=$PORT
Environment=YUKE_RENDER_CONCURRENCY=2
Environment=YUKE_CONCURRENCY_WARN=10
Environment=YUKE_ADMIN_CODES=YK-BAGGIO
WorkingDirectory=$APP
ExecStart=$NODE_BIN src/server/server.js
Restart=on-failure
RestartSec=3
# 出图高峰内存兜底：超 2.5G 由 systemd 掐掉重启，防止拖垮同机的 JOJO
MemoryMax=2500M

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable yuke-web >/dev/null 2>&1
systemctl restart yuke-web
good "yuke-web 服务已安装并启动"

# ── 4. 本机健康检查 ──────────────────────────────────────────────────────
say "4/5 健康检查（等 8 秒让 224 个 handler 挂载完）"
sleep 8
HZ="$(curl -s -m 10 "http://127.0.0.1:$PORT/yuke/healthz" || true)"
if echo "$HZ" | grep -q '"ok":true'; then
  good "healthz：$HZ"
else
  bad "healthz 不通 → journalctl -u yuke-web -n 30 --no-pager 看日志"
  journalctl -u yuke-web -n 15 --no-pager | tail -15
fi

# ── 5. Caddy 挂 /yuke/* 路由（备份 + 校验 + 自动回滚）────────────────────
say "5/6 Caddy 路由"
if grep -q 'handle /yuke/\*' "$CADDY"; then
  good "Caddyfile 已有 /yuke/* 路由（不动）"
else
  BAK="${CADDY}.bak-yuke-$(date +%Y%m%d%H%M%S)"
  cp "$CADDY" "$BAK"
  # 以 yuke2006 的 handle_path 行为锚点，在其前面插入同缩进的 /yuke 反代块。
  # 注意用 handle（不是 handle_path）：服务自身以 /yuke 为前缀路由，不能剥前缀。
  awk -v port="$PORT" '
    /handle_path \/yuke2006\/\*/ && !done {
      match($0, /^[ \t]*/); ind = substr($0, 1, RLENGTH);
      print ind "# 驭课 Web 版（Phase-11，2026-08-24 setup-web-service.sh 自动插入）";
      print ind "redir /yuke /yuke/ 308";
      print ind "handle /yuke/* {";
      print ind "    reverse_proxy 127.0.0.1:" port;
      print ind "}";
      print "";
      done = 1;
    }
    { print }
  ' "$BAK" > "$CADDY"
  if ! grep -q 'handle /yuke/\*' "$CADDY"; then
    cp "$BAK" "$CADDY"
    bad "没找到 yuke2006 锚点，Caddyfile 已还原未做任何修改 —— 把 $CADDY 内容发给 Claude 人工定位"
  elif caddy validate --config "$CADDY" --adapter caddyfile >/dev/null 2>&1; then
    systemctl reload caddy
    good "Caddy 已挂 /yuke/*（备份在 $BAK）"
  else
    cp "$BAK" "$CADDY"
    bad "新 Caddyfile 校验不通过，已自动回滚原配置（现网站点未受影响）—— 把 $CADDY 内容发给 Claude"
  fi
fi

# ── 6. 夜跑定时器（2026-08-24 老师拍板 ②：合成考生 + 晨报）────────────────
say "6/6 夜跑定时器（每天 03:30 合成考生跑真实生成 → 晨报挂 /yuke/morning）"
mkdir -p /opt/yuke/backups "$DATA/reports"
if [ -s "$DATA/platform-nightly-active" ] && systemctl is-enabled --quiet yuke-platform-eval.timer && systemctl is-active --quiet yuke-platform-eval.timer; then
  if systemctl is-active --quiet yuke-nightly.timer || systemctl is-enabled --quiet yuke-nightly.timer; then
    systemctl disable --now yuke-nightly.timer
  fi
  good "新版评测已接管，保留旧夜巡停用状态"
elif [ -e "$DATA/platform-nightly-active" ] || systemctl is-enabled --quiet yuke-platform-eval.timer || systemctl is-active --quiet yuke-platform-eval.timer; then
  echo '评测接管标记与定时器状态不一致，请先核对接管凭据。' >&2
  exit 1
else
cat > /etc/systemd/system/yuke-nightly.service <<EOF2
[Unit]
Description=Yuke nightly synthetic examinee + morning report
After=yuke-web.service

[Service]
Type=oneshot
Environment=HOME=/root
Environment=YUKE_DATA_ROOT=$DATA
Environment=YUKE_PORT=$PORT
WorkingDirectory=$APP
ExecStart=$NODE_BIN scripts/deploy/nightly-report.js
TimeoutStartSec=5400
KillMode=control-group
EOF2
cat > /etc/systemd/system/yuke-nightly.timer <<EOF2
[Unit]
Description=Run yuke nightly at 03:30

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true

[Install]
WantedBy=timers.target
EOF2
systemctl daemon-reload
if [ -f "$DATA/nightly-paused.flag" ]; then
  systemctl disable --now yuke-nightly.timer >/dev/null 2>&1
  say "夜巡处于用户暂停状态，安装保留暂停，不自动恢复"
else
  systemctl enable --now yuke-nightly.timer >/dev/null 2>&1
fi
systemctl list-timers yuke-nightly.timer --no-pager | head -2
good "夜跑定时器已装（手动试跑：systemctl start yuke-nightly；晨报在 /yuke/morning）"
fi

echo ""
echo "════════════════════════════════════════════"
echo "  完成：$OK 项通过 · $ERR 项失败"
echo "════════════════════════════════════════════"
echo "外网入口：https://115.190.155.2/yuke/   （登录页会自动跳出）"
echo "常用运维："
echo "  journalctl -u yuke-web -f          # 看实时日志"
echo "  systemctl restart yuke-web         # 重启服务"
echo "  cd /opt/yuke/app && git pull && systemctl restart yuke-web   # 更新代码"
echo "  tar czf /root/yuke-data-\$(date +%F).tgz -C /opt/yuke data    # 手动备份数据"
[ "$ERR" -gt 0 ] && exit 1
exit 0
