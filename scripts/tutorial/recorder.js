'use strict';
/**
 * recorder.js — 视频教程自动录屏工具（2026-09-20 老师授权 Claude 录制第 01–10 集）
 *
 * 做法：Playwright 驱动系统 Chrome（默认无头）→ CDP Page.startScreencast 取 JPEG 帧 →
 *   定时器按固定帧率把"最新一帧"写进 ffmpeg 的 stdin → libx264 mp4（1920×1080）。
 *   不用 Playwright 自带 recordVideo：它码率固定偏低，界面小字会糊，不适合教程。
 * 画面里注入：可见鼠标指针 + 点击波纹（自动操作默认没有鼠标）；以及本次录制需要的遮挡样式。
 *
 * 登录态：专用浏览器资料目录（仓库之外，含 cookie，录完即删）。邀请码由老师亲手在 login.js 打开的窗口里输入，
 *   本工具不读、不写、不显示邀请码。
 * 边界：只操作老师界面；不调用任何 /api/admin/*。
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const OUT_ROOT = process.env.YUKE_TUTORIAL_OUT || 'D:\\驭课教程录屏1909';
const PROFILE = process.env.YUKE_TUTORIAL_PROFILE || path.join(OUT_ROOT, '_profile');
const BASE = process.env.YUKE_TUTORIAL_BASE || 'https://115.190.155.2/yuke';
const FPS = 25;
// 视口 1600×900 × 缩放 1.2 = 1920×1080 物理像素：相当于浏览器缩放 120%，手机上也看得清
const VIEW = { width: 1600, height: 900 }; const DSF = 1.2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 注入页面：鼠标指针 + 点击波纹 + 遮挡（账号名 / 其他课程 / 不限额） */
function overlayScript(mask) {
  return `(() => {
    if (window.__ykRec) return; window.__ykRec = true;
    const MASK = ${JSON.stringify(mask || {})};
    const BUILD_STAMP = '构建 09/20 15:43 · b94494b';
    const css = document.createElement('style');
    css.textContent = [
      '#yk-rec-cursor{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);transition:transform .04s linear}',
      '#yk-rec-cursor svg{filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))}',
      '.yk-rec-ripple{position:fixed;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:3px solid #E4622A;z-index:2147483646;pointer-events:none;animation:ykrip .55s ease-out forwards}',
      '@keyframes ykrip{from{opacity:.95;transform:scale(1)}to{opacity:0;transform:scale(3.4)}}',
      MASK.hideSelectors ? MASK.hideSelectors.join(',') + '{display:none !important}' : '',
    ].join('\\n');
    const mount = () => {
      if (!document.documentElement) return setTimeout(mount, 30);
      document.documentElement.appendChild(css);
      const c = document.createElement('div'); c.id = 'yk-rec-cursor';
      c.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l15.5 11.2-6.6 1.1 3.9 7.4-2.9 1.5-3.9-7.5L4 20.5z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      document.documentElement.appendChild(c);
      window.addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
      window.addEventListener('mousedown', (e) => { const r = document.createElement('div'); r.className = 'yk-rec-ripple'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.documentElement.appendChild(r); setTimeout(() => r.remove(), 650); }, true);
    };
    mount();
    // 遮挡：文本替换（账号名等）+ 课程卡片白名单。DOM 会反复重渲染，用 MutationObserver 持续处理
    const swap = () => {
      try {
        // 构建号固定成首批片段录制时的值：中途部署过修复（09-20 22:20 · 215ca45），不遮的话前后片段顶栏不一致
        document.querySelectorAll('[data-testid="v48-topbar"] *').forEach((n) => { if (n.children.length === 0 && /^构建 /.test(n.textContent) && n.textContent !== BUILD_STAMP) n.textContent = BUILD_STAMP; });
        // 服务器路径（批量复核面板标题下「…账号目录（/opt/yuke/data/users/<账号>/…）」「数据库：…json」两行）：公开视频里不许出现账号名与服务器路径。
        //   09-20 第 08 集首录才发现，06 集 clip-00b / 07 集 clip-00 也拍到了（已裁 / 重录）。MutationObserver 回调在绘制前执行，不会闪出一帧。
        { const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let nd; const hits = [];
          while ((nd = tw.nextNode())) { if (nd.nodeValue.indexOf('/opt/yuke/') >= 0 || nd.nodeValue.indexOf('YK-') >= 0) hits.push(nd); }
          hits.forEach((t) => { const v = t.nodeValue;
            if (v.indexOf('course-designer-data') >= 0 || (t.parentElement && /数据库[:：]/.test(t.parentElement.textContent) && t.parentElement.textContent.length < 160)) { if (t.parentElement) t.parentElement.style.display = 'none'; t.nodeValue = ''; return; }
            let out = ''; let i = 0;
            while (i < v.length) { const a = v.indexOf('/opt/yuke/', i); if (a < 0) { out += v.slice(i); break; } let b = a; while (b < v.length && ' ）)，。；'.indexOf(v[b]) < 0) b += 1; out += v.slice(i, a) + '云端课程库'; i = b; }
            out = out.split('YK-BAGGIO').join('演示账号'); if (out !== v) t.nodeValue = out; }); }
        // 录制者自己操作失误留下的失败单（如 09 集备课漏填必填项导致的那张），不属于教程内容：按文字隐藏那一行
        if (MASK.hideJobText) document.querySelectorAll('[data-testid="wb-job"], [data-testid="wb-issue"]').forEach((r) => { if (r.textContent.indexOf(MASK.hideJobText) >= 0 && r.style.display !== 'none') r.style.display = 'none'; });
        if (MASK.accountName) document.querySelectorAll('[data-testid="yk-account-chip"]').forEach((b) => { const t = '👤 ' + MASK.accountName + ' · 退出'; if (b.textContent !== t) { b.textContent = t; b.title = ''; } });
        if (MASK.hideText) { const re = new RegExp(MASK.hideText); document.querySelectorAll('.v2-chip, .wb-clive, span, small').forEach((n) => { if (n.children.length === 0 && re.test(n.textContent)) n.textContent = n.textContent.replace(re, ''); }); }
        if (MASK.onlyCourses && MASK.onlyCourses.length) document.querySelectorAll('.yk-wall > *').forEach((card) => { const txt = card.textContent || ''; const keep = MASK.onlyCourses.some((k) => txt.includes(k)) || /新建|＋/.test(txt.slice(0, 12)); card.style.display = keep ? '' : 'none'; });
      } catch (_) { /* 遮挡失败不影响录制，录后人工检查 */ }
    };
    const start = () => { if (!document.body) return setTimeout(start, 50); swap(); new MutationObserver(swap).observe(document.body, { childList: true, subtree: true, characterData: true }); };
    start();
  })();`;
}

async function openBrowser({ headless = true, mask = null } = {}) {
  fs.mkdirSync(PROFILE, { recursive: true });
  const context = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chrome', headless, viewport: VIEW, deviceScaleFactor: DSF, ignoreHTTPSErrors: true, locale: 'zh-CN',
    args: ['--disable-features=Translate', '--hide-scrollbars=false'],
  });
  if (mask !== false) await context.addInitScript(overlayScript(mask || {}));
  const page = context.pages()[0] || await context.newPage();
  return { context, page };
}

/** 登录态是否在（只看 cookie 名在不在，不读值） */
async function isLoggedIn(context) {
  const cookies = await context.cookies(BASE);
  return cookies.some((c) => c.name === 'yuke_session' && c.value);
}

/**
 * 一段录像。用法：const clip = await startClip(page, '01-登录与工作台', 'clip-01'); … await clip.stop();
 * clip.shot(n, note)：在镜头记录表里记一行（片内秒数 → 分镜号）。
 */
async function startClip(page, episodeDir, name) {
  const dir = path.join(OUT_ROOT, episodeDir); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.mp4`);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', 'scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = ''; ff.stderr.on('data', (d) => { ffErr += d; });
  const cdp = await page.context().newCDPSession(page);
  let last = null; let frames = 0;
  cdp.on('Page.screencastFrame', (f) => { last = Buffer.from(f.data, 'base64'); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  // 首帧：静止页面不一定立刻推帧，先抓一张兜底
  try { const shot = await page.screenshot({ type: 'jpeg', quality: 92 }); if (!last) last = shot; } catch (_) { /* ignore */ }
  const t0 = Date.now();
  // 按真实流逝时间补帧：定时器会被事件循环拖慢（实测 6 秒只写出 4.9 秒的帧），那样视频比真实操作快、
  //   镜头记录表的时间也对不上。每次触发时算"到现在应该写了多少帧"，缺几帧补几帧。
  const timer = setInterval(() => {
    if (!last || !ff.stdin.writable) return;
    const due = Math.floor(((Date.now() - t0) / 1000) * FPS);
    while (frames < due) { ff.stdin.write(last); frames += 1; }
  }, 20);
  const log = [];
  const clip = {
    file,
    shot(n, note = '') { const sec = (Date.now() - t0) / 1000; log.push({ at: Number(sec.toFixed(1)), shot: n, note }); console.log(`  [${name} ${sec.toFixed(1)}s] 镜头 ${n} ${note}`); },
    async stop() {
      clearInterval(timer);
      // 页面可能已经没了（如「下载 zip」用当前页跳转，无头浏览器里页面被带走）：停止指令永远等不到回应，09-21 因此整个进程挂死、mp4 没收尾。最多等 3 秒
      try { await Promise.race([cdp.send('Page.stopScreencast'), new Promise((r) => setTimeout(r, 3000))]); } catch (_) { /* ignore */ }
      await new Promise((resolve) => { ff.on('close', resolve); ff.stdin.end(); });
      const dur = (Date.now() - t0) / 1000;
      const logFile = path.join(dir, '镜头记录表.md');
      const head = fs.existsSync(logFile) ? '' : `# ${episodeDir} · 镜头记录表\n\n> 片内秒数 → 分镜号。录制：${new Date().toLocaleString('zh-CN')}\n`;
      fs.appendFileSync(logFile, `${head}\n## ${name}.mp4（${dur.toFixed(0)} 秒，${frames} 帧）\n\n| 片内时间 | 分镜 | 说明 |\n|---|---|---|\n${log.map((x) => `| ${x.at}s | ${x.shot} | ${x.note} |`).join('\n')}\n`, 'utf8');
      if (ffErr.trim()) console.warn('  ffmpeg：' + ffErr.trim().slice(0, 300));
      console.log(`  ✓ ${file}（${dur.toFixed(0)} 秒）`);
      return { file, seconds: dur, frames };
    },
  };
  return clip;
}

/** 像人一样的鼠标：平滑移到元素中心 → 停顿 → 点击 → 停顿 */
async function moveTo(page, locator, { settle = 500 } = {}) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const box = await locator.boundingBox();
  if (!box) throw new Error('元素不可见，无法移动鼠标');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 28 });
  await sleep(settle);
  return box;
}
async function click(page, locator, { before = 500, after = 1200 } = {}) {
  await moveTo(page, locator, { settle: before });
  await locator.click();
  await sleep(after);
}
/** 鼠标划过一排元素（讲解"这几个圆点 / 这几个按钮"用） */
async function sweep(page, locators, { dwell = 700 } = {}) {
  for (const l of locators) { try { await moveTo(page, l, { settle: dwell }); } catch (_) { /* 跳过不可见的 */ } }
}
async function scrollBy(page, dy, { steps = 8, pause = 90 } = {}) {
  for (let i = 0; i < steps; i += 1) { await page.mouse.wheel(0, dy / steps); await sleep(pause); }
}

module.exports = { OUT_ROOT, PROFILE, BASE, VIEW, FPS, sleep, openBrowser, isLoggedIn, startClip, moveTo, click, sweep, scrollBy };
