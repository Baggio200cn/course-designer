#!/usr/bin/env bash
# probe-server.sh — 服务器环境探测（Phase-11 W1，2026-08-23）
#
# ⚠ 本脚本**只读**：不安装、不修改、不删除任何东西，可以放心在生产机上跑。
#   目标机 115.190.155.2 上还跑着 JOJO Studio 和 yuke2006 汇报站，所以先看清楚再动手。
#
# 用法（在老师的 PowerShell 里，Claude 的沙箱禁用了 ssh）：
#   Get-Content scripts\deploy\probe-server.sh -Raw | ssh -i $HOME\.ssh\jojo-deploy.pem root@115.190.155.2 "tr -d '\r' | bash"
#
# 把输出整段贴回给 Claude，他据此决定下一步装什么。

echo "════════ 驭课 Web 版 · 服务器体检 ════════"
echo "时间：$(date '+%Y-%m-%d %H:%M:%S')  主机：$(hostname)"

echo ""
echo "── 1. 系统 ──"
if [ -f /etc/os-release ]; then . /etc/os-release; echo "发行版：${PRETTY_NAME:-未知}"; else echo "发行版：/etc/os-release 不存在"; fi
echo "内核：$(uname -r)   架构：$(uname -m)"
if   command -v apt-get >/dev/null 2>&1; then echo "包管理器：apt（Debian/Ubuntu 系）"
elif command -v dnf     >/dev/null 2>&1; then echo "包管理器：dnf（RHEL/Alinux 系）"
elif command -v yum     >/dev/null 2>&1; then echo "包管理器：yum（CentOS 系）"
else echo "包管理器：⚠ 未识别"; fi

echo ""
echo "── 2. 资源 ──"
echo "CPU 核数：$(nproc 2>/dev/null || echo '?')"
free -m 2>/dev/null | awk 'NR==1{print "         total  used  free"} NR==2{printf "内存(MB) %6s %5s %5s\n",$2,$3,$4}'
echo "磁盘："; df -h / 2>/dev/null | awk 'NR==2{printf "  根分区 %s 总 / %s 已用 / %s 可用（%s）\n",$2,$3,$4,$5}'
echo "负载：$(uptime | sed 's/.*load average/load average/')"

echo ""
echo "── 3. Node.js（驭课服务需要 ≥18）──"
if command -v node >/dev/null 2>&1; then
  echo "node：$(node -v)   npm：$(npm -v 2>/dev/null || echo '未装')"
  MAJOR=$(node -v | sed 's/v\([0-9]*\).*/\1/')
  [ "$MAJOR" -ge 18 ] 2>/dev/null && echo "  ✓ 版本够用" || echo "  ✗ 版本过低，需要 ≥18"
else
  echo "✗ node 未安装"
fi
command -v pm2 >/dev/null 2>&1 && echo "pm2：$(pm2 -v 2>/dev/null)（已装，可用于守护进程）" || echo "pm2：未装（W3 会用到，现在不装也行）"
command -v git >/dev/null 2>&1 && echo "git：$(git --version | awk '{print $3}')" || echo "✗ git 未装（拉代码要用）"

echo ""
echo "── 4. 出图能力：chromium ──"
FOUND=""
for c in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /usr/bin/google-chrome-stable /snap/bin/chromium; do
  [ -x "$c" ] && { echo "✓ 找到：$c"; FOUND="$c"; }
done
[ -z "$FOUND" ] && echo "✗ 未找到 chromium/chrome —— 页图/报告 PDF/信息图都出不来，必须装"
if [ -n "$FOUND" ]; then
  if "$FOUND" --headless --no-sandbox --disable-gpu --dump-dom about:blank >/dev/null 2>&1; then
    echo "  ✓ 无头模式可启动"
  else
    echo "  ✗ 无头模式启动失败（多半缺共享库，装机脚本会补）"
  fi
fi

echo ""
echo "── 5. 中文字体（缺了课件图就是豆腐块 □□□）──"
if command -v fc-list >/dev/null 2>&1; then
  ZH=$(fc-list :lang=zh 2>/dev/null | wc -l)
  echo "中文字体数：$ZH"
  [ "$ZH" -gt 0 ] && fc-list :lang=zh family 2>/dev/null | sed 's/,.*//' | sort -u | head -8 | sed 's/^/    · /'
  [ "$ZH" -eq 0 ] && echo "    ✗ 一个中文字体都没有 —— 出图必然全是方块"
  echo "  别名探测（现在应该都还没映射，装机脚本会配）："
  for f in "Microsoft YaHei" "SimSun" "FangSong" "Consolas"; do
    printf "    %-16s → %s\n" "$f" "$(fc-match "$f" 2>/dev/null | sed 's/:.*//')"
  done
  if [ -f /etc/fonts/conf.d/56-yuke-cjk.conf ]; then echo "  ✓ 驭课字体别名已安装（56-yuke-cjk.conf）"
  elif [ -f /etc/fonts/conf.d/99-yuke-cjk.conf ]; then echo "  ! 驭课字体别名是旧序号 99-（会输给 60-latin 的 DejaVu，重跑装机脚本迁移到 56-）"
  else echo "  ○ 驭课字体别名未安装（预期，装机脚本会放）"; fi
else
  echo "✗ fontconfig 未装（fc-list 不存在）"
fi

echo ""
echo "── 6. 现有服务（别踩到 JOJO / yuke2006）──"
systemctl is-active caddy >/dev/null 2>&1 && echo "caddy：运行中 ✓" || echo "caddy：未运行或非 systemd 管理"
[ -f /etc/caddy/Caddyfile ] && echo "Caddyfile：/etc/caddy/Caddyfile（$(grep -c 'handle_path\|reverse_proxy' /etc/caddy/Caddyfile 2>/dev/null) 条路由规则）" || echo "Caddyfile：未找到"
echo "已占用端口（8000-8400 段，驭课打算用 8300）："
(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | awk '{print $4}' | grep -oE ':(8[0-3][0-9]{2})$' | sort -u | sed 's/^/    /' || echo "    （查不到，可能缺 ss/netstat）"
echo "/opt 下的项目："; ls -1 /opt 2>/dev/null | sed 's/^/    /' | head -8

echo ""
echo "── 7. 网络（拉代码和调 AI 用）──"
timeout 8 git ls-remote https://gitee.com/baggio200cn/course-designer.git HEAD >/dev/null 2>&1 && echo "✓ Gitee 可达（代码可以 git clone）" || echo "✗ Gitee 不可达或 git 未装"
timeout 8 curl -sS -o /dev/null -w "  火山方舟 ark 响应码：%{http_code}\n" https://ark.cn-beijing.volces.com/api/v3/chat/completions 2>/dev/null || echo "  ✗ 火山方舟不可达（AI 生成会全线失败）"

echo ""
echo "════════ 体检结束，请把以上全部内容贴回给 Claude ════════"
