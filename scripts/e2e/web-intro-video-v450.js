/* 驭课 Web 运营版 · 10s 开场视频生成器（纯视觉+字幕，零乱码）
 * 管线：逐帧 SVG → sharp 渲染 PNG（YaHei 真字体）→ ffmpeg 合成 1920x1080 / 24fps MP4
 * 分镜：缰绳环描边 → 品牌浮现 → 三关键词弹入 → slogan 定格
 * 用法：node scripts/e2e/web-intro-video-v450.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const sharp = require('sharp');

const W = 1920, H = 1080, FPS = 24, DUR = 10;
const N = FPS * DUR; // 240 帧
const TMP = 'C:/Users/Zhaol/AppData/Local/Temp/claude/C--Users-Zhaol-Desktop-course-designer/e3997870-ff72-49db-8895-60aede007577/scratchpad/intro-frames';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课-Web版商用提案-0623';
const OUT_MP4 = path.join(OUT_DIR, '驭课-开场-10s.mp4');

const CYAN = '#5BC5EE', CYAN2 = '#3BB4E5', WHITE = '#FFFFFF', SUB = '#B8CBE0';

// ── 缓动 ──
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
// 区间进度：t 在 [a,b] 内 0→1
const seg = (t, a, b) => clamp((t - a) / (b - a));

// 缰绳环几何（logo 单位 1024），描边动画
const RING_C = 2 * Math.PI * 228;      // 环周长
const ARROW_L = Math.hypot(838 - 610, 372 - 730); // 箭杆长

function frameSVG(f) {
  const t = f / FPS; // 秒
  // 各元素进度
  const pRing = easeInOut(seg(t, 0.3, 2.6));
  const pArrow = easeOut(seg(t, 1.9, 2.9));
  const pHead = seg(t, 2.55, 2.95);
  const pDot = easeOut(seg(t, 2.5, 3.0));
  const pBrand1 = easeOut(seg(t, 2.8, 3.6));
  const pBrand2 = easeOut(seg(t, 3.2, 4.0));
  const kw = [
    ['规模化落地', seg(t, 4.6, 5.2)],
    ['运营商算力底座', seg(t, 5.4, 6.0)],
    ['长期低成本', seg(t, 6.2, 6.8)],
  ];
  const pSlogan = easeOut(seg(t, 7.8, 8.7));

  // logo 变换：mark 居中于 (960, 300)，scale 0.40
  const sc = 0.40;
  const tx = 960 - 520 * sc;   // 内容中心约 (520,560)
  const ty = 300 - 560 * sc;

  // 品牌文字上浮
  const b1y = 592 - (1 - pBrand1) * 24;
  const b2y = 672 - (1 - pBrand2) * 24;

  // 关键词药丸
  const pills = kw.map(([txt, p], i) => {
    const px = 960 + (i - 1) * 400;   // 三列居中
    const py = 812 - easeOut(p) * 0 - (1 - easeOut(p)) * 18;
    const op = easeOut(p);
    const pw = 340, ph = 82;
    return `
      <g opacity="${op.toFixed(3)}" transform="translate(${px - pw / 2}, ${py - ph / 2})">
        <rect width="${pw}" height="${ph}" rx="41" fill="#15466E" stroke="${CYAN2}" stroke-width="2"/>
        <text x="${pw / 2}" y="${ph / 2 + 15}" font-family="Microsoft YaHei" font-weight="bold"
              font-size="40" fill="${CYAN}" text-anchor="middle">${txt}</text>
      </g>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <radialGradient id="bg" cx="50%" cy="38%" r="75%">
        <stop offset="0%" stop-color="#173A5C"/>
        <stop offset="55%" stop-color="#102C48"/>
        <stop offset="100%" stop-color="#0B2036"/>
      </radialGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#bg)"/>
    <!-- 缰绳环 mark -->
    <g transform="translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${sc})"
       fill="none" stroke="${CYAN}" stroke-width="74" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="430" cy="560" r="228"
              stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${(RING_C * (1 - pRing)).toFixed(1)}"/>
      <path d="M610 730 L838 372"
            stroke-dasharray="${ARROW_L.toFixed(1)}" stroke-dashoffset="${(ARROW_L * (1 - pArrow)).toFixed(1)}"/>
      <path d="M838 372 L720 392 M838 372 L820 512" opacity="${pHead.toFixed(3)}"/>
    </g>
    <circle cx="${(tx + 430 * sc).toFixed(1)}" cy="${(ty + 560 * sc).toFixed(1)}" r="${(52 * sc).toFixed(1)}"
            fill="${CYAN}" opacity="${pDot.toFixed(3)}"/>
    <!-- 品牌 -->
    <text x="960" y="${b1y.toFixed(1)}" font-family="Microsoft YaHei" font-weight="bold" font-size="76"
          fill="${WHITE}" text-anchor="middle" opacity="${pBrand1.toFixed(3)}">驭课 Agent</text>
    <text x="960" y="${b2y.toFixed(1)}" font-family="Microsoft YaHei" font-weight="bold" font-size="42"
          fill="${CYAN}" text-anchor="middle" opacity="${pBrand2.toFixed(3)}">Web 运营版 · v4.5.0</text>
    <!-- 关键词 -->
    ${pills}
    <!-- slogan -->
    <text x="960" y="962" font-family="Microsoft YaHei" font-weight="bold" font-size="46"
          fill="${WHITE}" text-anchor="middle" opacity="${pSlogan.toFixed(3)}">让职教 AI 能力，长期用得起</text>
  </svg>`;
}

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`[intro] 渲染 ${N} 帧 ${W}x${H} ...`);
  for (let f = 0; f < N; f++) {
    const svg = frameSVG(f);
    await sharp(Buffer.from(svg)).png().toFile(path.join(TMP, `f${String(f).padStart(4, '0')}.png`));
    if (f % 40 === 0) console.log(`  帧 ${f}/${N}`);
  }
  console.log('[intro] ffmpeg 合成 MP4 ...');
  execFileSync('ffmpeg', [
    '-y', '-framerate', String(FPS),
    '-i', path.join(TMP, 'f%04d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-profile:v', 'high', '-crf', '18', '-movflags', '+faststart',
    OUT_MP4,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  const mb = (fs.statSync(OUT_MP4).size / 1024 / 1024).toFixed(1);
  console.log(`[intro] 完成：${OUT_MP4}  (${mb} MB)`);
}
main().catch((e) => { console.error(e); process.exit(1); });
