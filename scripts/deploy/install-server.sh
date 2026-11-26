#!/usr/bin/env bash
# install-server.sh — 驭课 Web 版服务器一次性环境准备（Phase-11 W1，2026-08-23）
#
# 干什么：把服务器变成"能出图"的机器——装 chromium（出图的相机）+ 中文字体（镜头）+ 字体别名（转接头）。
# 在哪跑：目标服务器（如 115.190.155.2），root 或 sudo，跑一次即可；重复跑安全（幂等）。
#   sudo bash scripts/deploy/install-server.sh
#
# 设计原则：**失败要说话，不静默跳过**。每一步的结果都打印，最后有自检清单。
#   国内服务器访问 GitHub 常常超时 → 增强字体走"下载失败就跳过并提示手动放置"，不阻断主流程。
#   主流程（chromium + 思源黑体/宋体）全部走系统源，不依赖 GitHub。
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FONT_DIR="/usr/share/fonts/yuke"
VENDOR_DIR="$SCRIPT_DIR/fonts-vendor"   # 手动上传字体放这里（离线/GitHub 不通时用）
CONF_SRC="$SCRIPT_DIR/99-yuke-cjk.conf"
OK=0; WARN=0; ERR=0
say()  { echo -e "\n\033[1;36m▶ $*\033[0m"; }
good() { echo -e "  \033[32m✓\033[0m $*"; OK=$((OK+1)); }
warn() { echo -e "  \033[33m!\033[0m $*"; WARN=$((WARN+1)); }
bad()  { echo -e "  \033[31m✗\033[0m $*"; ERR=$((ERR+1)); }

[ "$(id -u)" -eq 0 ] || { echo "请用 root 或 sudo 运行"; exit 1; }

# ── 0. 认发行版 ────────────────────────────────────────────────────────────
say "0/5 识别系统"
if command -v apt-get >/dev/null 2>&1; then PM=apt
elif command -v dnf >/dev/null 2>&1; then PM=dnf
elif command -v yum >/dev/null 2>&1; then PM=yum
else bad "不认识的包管理器（本脚本支持 apt / dnf / yum）"; exit 1; fi
. /etc/os-release 2>/dev/null || true
good "系统 = ${PRETTY_NAME:-未知} · 包管理器 = $PM"

# ── 1. chromium ───────────────────────────────────────────────────────────
say "1/5 安装 chromium（出图用的浏览器内核）"
CHROME_BIN=""
for c in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /usr/bin/google-chrome-stable; do
  [ -x "$c" ] && CHROME_BIN="$c" && break
done
if [ -n "$CHROME_BIN" ]; then
  good "已存在：$CHROME_BIN"
else
  if [ "$PM" = apt ]; then
    apt-get update -qq
    apt-get install -y -qq chromium >/dev/null 2>&1 || apt-get install -y -qq chromium-browser >/dev/null 2>&1
  else
    $PM install -y -q chromium >/dev/null 2>&1 || $PM install -y -q chromium-headless >/dev/null 2>&1
  fi
  for c in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /usr/bin/google-chrome-stable; do
    [ -x "$c" ] && CHROME_BIN="$c" && break
  done
  if [ -n "$CHROME_BIN" ]; then good "已安装：$CHROME_BIN"
  else
    bad "chromium 装不上。两个办法："
    echo "     ① 装 Google Chrome 官方包："
    echo "        wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb"
    echo "        apt install -y ./google-chrome-stable_current_amd64.deb"
    echo "     ② 已有别处的 chrome → 启动服务时设 YUKE_CHROMIUM_PATH=/path/to/chrome"
  fi
fi

# chromium 的运行时依赖（无头模式也需要这些库，缺了会报 error while loading shared libraries）
say "1b/5 chromium 运行时依赖"
if [ "$PM" = apt ]; then
  apt-get install -y -qq libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
    libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 >/dev/null 2>&1 \
    && good "依赖库已就绪" || warn "部分依赖库安装失败（若 chromium 能启动可忽略）"
else
  $PM install -y -q nss atk at-spi2-atk cups-libs libdrm libxkbcommon libXcomposite libXdamage \
    libXfixes libXrandr mesa-libgbm alsa-lib pango cairo >/dev/null 2>&1 \
    && good "依赖库已就绪" || warn "部分依赖库安装失败（若 chromium 能启动可忽略）"
fi

say "1c/5 PowerPoint 参考文件成像（离线、隔离运行）"
if [ "$PM" = apt ]; then
  apt-get install -y --no-install-recommends libreoffice-impress bubblewrap util-linux \
    && good "PowerPoint 转换器已就绪" || bad "PowerPoint 转换器安装失败"
else
  $PM install -y libreoffice-impress bubblewrap util-linux \
    && good "PowerPoint 转换器已就绪" || bad "PowerPoint 转换器安装失败"
fi

# ── 2. 基础中文字体（思源黑体 / 思源宋体）─────────────────────────────────
say "2/5 基础中文字体（思源黑体 + 思源宋体，SIL OFL 开源可商用）"
if [ "$PM" = apt ]; then
  apt-get install -y -qq fonts-noto-cjk fontconfig >/dev/null 2>&1 && good "fonts-noto-cjk 已装" || bad "fonts-noto-cjk 安装失败"
  apt-get install -y -qq fonts-noto-cjk-extra >/dev/null 2>&1 && good "fonts-noto-cjk-extra 已装（更全的字重）" || warn "fonts-noto-cjk-extra 未装（不影响基本显示）"
  apt-get install -y -qq fonts-noto-color-emoji >/dev/null 2>&1 && good "emoji 字体已装（课件里的 ✅⚠️ 等符号）" || warn "emoji 字体未装"
else
  $PM install -y -q google-noto-sans-cjk-ttc-fonts google-noto-serif-cjk-ttc-fonts fontconfig >/dev/null 2>&1 \
    && good "思源黑体/宋体已装" || bad "思源字体安装失败"
fi

# ── 3. 课件增强字体（可选，失败不阻断）────────────────────────────────────
say "3/5 课件增强字体（楷体/等宽代码/标题黑，全部 SIL OFL 可商用）"
mkdir -p "$FONT_DIR" "$VENDOR_DIR"

# 先用手动上传的（离线优先，国内服务器最稳）
if ls "$VENDOR_DIR"/*.{ttf,otf,ttc} >/dev/null 2>&1; then
  cp -f "$VENDOR_DIR"/*.{ttf,otf,ttc} "$FONT_DIR"/ 2>/dev/null
  good "从 fonts-vendor/ 装入 $(ls -1 "$VENDOR_DIR" | wc -l) 个手动上传的字体"
fi

dl() { # dl <名字> <url> <落地文件名>
  local name="$1" url="$2" out="$3"
  [ -f "$FONT_DIR/$out" ] && { good "$name 已存在"; return 0; }
  if curl -fsSL --connect-timeout 15 --max-time 300 "$url" -o "$FONT_DIR/$out" 2>/dev/null; then
    good "$name 下载完成"
  else
    rm -f "$FONT_DIR/$out"
    warn "$name 下载失败（国内服务器常见）→ 手动下载后放到 $VENDOR_DIR/ 再重跑本脚本"
    echo "       $url"
  fi
}
# 霞鹜文楷：楷体/仿宋的开源替代，课件引文、古文、批注很合适
dl "霞鹜文楷 LXGW WenKai" \
   "https://github.com/lxgw/LxgwWenKai/releases/download/v1.520/LXGWWenKai-Regular.ttf" \
   "LXGWWenKai-Regular.ttf"
# 更纱黑体等宽：中英混排代码块不错位（《整洁代码之道》这类课刚需）
dl "更纱黑体等宽 Sarasa Mono SC" \
   "https://github.com/be5invis/Sarasa-Gothic/releases/download/v1.0.29/SarasaMonoSC-Regular.ttf" \
   "SarasaMonoSC-Regular.ttf"
# 得意黑：标题字，比思源黑体有设计感，适合课件封面/大标题
dl "得意黑 Smiley Sans" \
   "https://github.com/atelier-anchor/smiley-sans/releases/download/v2.0.1/SmileySans-Oblique.ttf" \
   "SmileySans-Oblique.ttf"

echo ""
echo "  📌 另外两套免费商用字体需要手动下载（官网要求点同意协议，脚本不能代劳）："
echo "     · 阿里巴巴普惠体 3.0  https://fonts.alibabagroup.com/     （字重全，UI/课件通用）"
echo "     · 站酷系列（快乐体/庆科黄油体/文艺体）https://www.zcool.com.cn/special/zcoolfonts/"
echo "     下载后把 .ttf 丢进 $VENDOR_DIR/ 再重跑本脚本即可。"

# ── 4. 字体别名（让 Microsoft YaHei / 宋体 / 仿宋 / Consolas 有着落）──────
# 2026-08-24 实机踩坑：装成 99-*.conf 时 fc-match sans-serif 仍是 DejaVu Sans——
#   fontconfig 按文件名字典序处理，generic 族的 prefer 列表"先到先得"，
#   系统自带 60-latin.conf 先把 DejaVu 排进去了，99 号永远抢不过。
#   必须用 <60 的序号（取 56），sans-serif 才会优先思源黑体。
say "4/5 安装字体别名规则"
if [ -f "$CONF_SRC" ]; then
  rm -f /etc/fonts/conf.d/99-yuke-cjk.conf   # 清掉旧序号的安装（幂等迁移）
  cp -f "$CONF_SRC" /etc/fonts/conf.d/56-yuke-cjk.conf && good "已装 /etc/fonts/conf.d/56-yuke-cjk.conf"
else
  bad "找不到 $CONF_SRC（请在项目目录下运行本脚本）"
fi
fc-cache -f >/dev/null 2>&1 && good "字体缓存已刷新" || warn "fc-cache 执行异常"

# ── 5. 自检 ───────────────────────────────────────────────────────────────
say "5/5 自检（这一步不通过就别急着上线）"
check_font() { # check_font <请求的字体名> <期望包含的关键词>
  local q="$1" expect="$2"
  local got; got="$(fc-match "$q" 2>/dev/null)"
  if echo "$got" | grep -qi "$expect"; then good "fc-match '$q' → $got"
  else bad "fc-match '$q' → $got（期望含 $expect，中文会变豆腐块）"; fi
}
check_font "Microsoft YaHei" "Noto Sans CJK"
check_font "SimSun"          "Noto Serif CJK"
check_font "FangSong"        "WenKai\|Noto"
check_font "Consolas"        "Sarasa\|Noto\|Mono"
check_font "sans-serif"      "Noto Sans CJK"

if [ -n "$CHROME_BIN" ]; then
  if "$CHROME_BIN" --headless --no-sandbox --disable-gpu --dump-dom about:blank >/dev/null 2>&1; then
    good "chromium 无头模式可启动"
  else
    bad "chromium 无头模式启动失败 → 多半缺共享库，看上面 1b 步的报错"
  fi
fi

echo ""
echo "════════════════════════════════════════════"
echo "  完成：$OK 项通过 · $WARN 项提示 · $ERR 项失败"
echo "════════════════════════════════════════════"
echo "下一步（在项目目录下）验证真实出图："
echo "  node scripts/verify-render-shim.js"
echo ""
echo "启动 Web 服务（示例）："
echo "  YUKE_DATA_ROOT=/opt/yuke/data YUKE_PORT=8300 YUKE_RENDER_CONCURRENCY=2 node src/server/server.js"
[ "$ERR" -gt 0 ] && exit 1
exit 0
