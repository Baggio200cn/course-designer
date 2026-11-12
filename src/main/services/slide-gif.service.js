'use strict';
// Local, bounded animation rendering. No model calls and no invented teaching steps.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const sharp = require('sharp');
const points = require('../../shared/slide-point-plan');
const themeTools = require('../../shared/reference-theme');
const LIMITS = Object.freeze({ duration: 12, width: 960, height: 540, fps: 8, bytes: 12 * 1024 * 1024, videoBytes: 200 * 1024 * 1024 });
const escapeXml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
function teachingSteps(page) {
  return points.pointItems(page.keyContent).map(x => String(typeof x === 'string' ? x : x.text || '').trim()).filter(Boolean);
}
function fingerprint(page) {
  return crypto.createHash('sha256').update(JSON.stringify([page.id, page.title, page.keyContent, page.imagePath, page.imagePrompt, page.courseTheme])).digest('hex');
}
function safeFile(file, root) {
  const base = fs.realpathSync(root); const actual = fs.realpathSync(file);
  const relative = path.relative(base, actual);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.statSync(actual).isFile()) throw Error('视频必须是本课程已保存的本地资源');
  return actual;
}
function executable() {
  const win = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  return process.platform === 'win32' && fs.existsSync(win) ? win : 'ffmpeg';
}
function run(args, { cancelled = () => false, progress = () => {}, deadline = 90000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-threads', '1', ...args], { windowsHide: true, shell: false });
    let stderr = '', reason = '', elapsed = 0, checking = false;
    const timer = setInterval(async () => {
      elapsed += 500;
      if (checking) return; checking = true;
      try {
        if (await cancelled()) reason = '已停止 GIF 制作';
        else if (elapsed >= deadline) reason = 'GIF 制作超过 90 秒，已停止';
        if (reason) child.kill('SIGKILL');
        else if (elapsed % 2000 === 0) await progress(`正在渲染 GIF，已用 ${elapsed / 1000} 秒`);
      } catch (e) { reason = e.message; child.kill('SIGKILL'); }
      finally { checking = false; }
    }, 500);
    child.stderr.on('data', b => { stderr = (stderr + b).slice(-2000); });
    child.once('error', e => { clearInterval(timer); reject(Error(e.code === 'ENOENT' ? '服务器未安装 FFmpeg，无法制作 GIF' : e.message)); });
    child.once('close', code => { clearInterval(timer); if (reason || code !== 0) reject(Error(reason || `GIF 渲染失败：${stderr.slice(-500)}`)); else resolve(); });
  });
}
function lines(text, width = 33) { const chars = Array.from(text); const out = []; for (let i = 0; i < chars.length; i += width) out.push(chars.slice(i, i + width).join('')); return out; }
function frameSvg(page, steps, active) {
  const theme = themeTools.requireTheme(page.courseTheme);
  const text = (value, x, y, size, color) => `<text x="${x}" y="${y}" font-family="${escapeXml(theme.bodyFont)},Noto Sans CJK SC,Microsoft YaHei,sans-serif" font-size="${size}" fill="${color}">${escapeXml(value)}</text>`;
  let body = lines(String(page.title || '本页要点'), 29).slice(0, 2).map((l, i) => text(l, 48, 62 + i * 30, 27, theme.accentColor)).join('');
  let y = 140;
  steps.forEach((step, i) => {
    const ls = lines(step, 34);
    const h = ls.length * 28 + 18;
    if (i <= active) {
      body += `<rect x="40" y="${y - 25}" width="880" height="${h}" rx="10" fill="${theme.accentColor}" fill-opacity="${i === active ? '.18' : '.06'}"/>`;
      body += ls.map((l, j) => text((j === 0 ? `${i + 1}. ` : '   ') + l, 60, y + j * 28, 23, theme.textColor)).join('');
    }
    y += h + 8;
  });
  body += text('教学要点依次呈现 · 不是实际操作过程演示', 48, 518, 16, theme.textColor);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="${theme.background}"/>${body}</svg>`;
}
async function render({ page, mode, videoPath, storageRoot, outputDir, duration = 6, start = 0, cancelled = () => false, progress = () => {} }) {
  duration = Number(duration); start = Number(start);
  if (!Number.isFinite(duration) || duration < 2 || duration > LIMITS.duration || !Number.isFinite(start) || start < 0 || start > 3600) throw Error('请选择 2–12 秒片段，起点须在 0–3600 秒之间');
  if (!['steps', 'video'].includes(mode)) throw Error('请选择教学要点动画或已有视频转 GIF');
  fs.mkdirSync(outputDir, { recursive: true });
  const gif = path.join(outputDir, 'animation.gif'), poster = path.join(outputDir, 'poster.png');
  const opts = { cancelled, progress };
  try {
    if (await cancelled()) throw Error('已停止 GIF 制作');
    let input;
    if (mode === 'steps') {
      const steps = teachingSteps(page);
      if (Array.from(String(page.title || '')).length > 58) throw Error('本页标题过长，请先简化标题；动图不会截断教学文字');
      // Keep all supplied points: never silently truncate to fit a template.
      const rows = steps.reduce((n, s) => n + lines(s, 34).length, 0);
      if (steps.length < 2 || steps.length > 6 || rows > 7 || steps.some(s => s.length > 160)) throw Error('要点动画需要本页 2–6 条简短要点（总计最多 7 行）；请先编辑本页内容，或选择已有视频');
      await progress('正在把本页已有要点制作成逐步显现画面');
      for (let i = 0; i < steps.length; i++) {
        if (await cancelled()) throw Error('已停止 GIF 制作');
        await sharp(Buffer.from(frameSvg(page, steps, i))).png().toFile(path.join(outputDir, `frame-${i}.png`));
      }
      fs.copyFileSync(path.join(outputDir, `frame-${steps.length - 1}.png`), poster);
      input = ['-framerate', String(steps.length / duration), '-i', path.join(outputDir, 'frame-%d.png')];
    } else {
      const source = safeFile(videoPath, storageRoot);
      if (!/\.(mp4|webm|mov|m4v)$/i.test(source) || fs.statSync(source).size > LIMITS.videoBytes) throw Error('仅支持本课程 200 MB 以内的 MP4/WebM/MOV 视频');
      // Force a media demuxer: a renamed concat/playlist must not read other local files.
      const demuxer = /\.webm$/i.test(source) ? 'matroska,webm' : 'mov,mp4,m4a,3gp,3g2,mj2';
      input = ['-protocol_whitelist', 'file', '-f', demuxer, '-ss', String(start), '-i', source];
      await run([...input, '-frames:v', '1', '-vf', 'scale=960:540:force_original_aspect_ratio=decrease', '-y', poster], opts);
    }
    await run([...input, '-t', String(duration), '-filter_complex_threads', '1', '-filter_complex', 'fps=8,scale=960:540:force_original_aspect_ratio=decrease:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=3', '-an', '-loop', '0', '-y', gif], opts);
    if (await cancelled()) throw Error('已停止 GIF 制作');
    const stat = fs.statSync(gif); const meta = await sharp(gif, { animated: true, limitInputPixels: 960 * 540 * 120 }).metadata();
    if (stat.size > LIMITS.bytes || !(meta.pages > 1)) throw Error(stat.size > LIMITS.bytes ? 'GIF 超过 12 MB，请缩短片段' : '片段没有产生多帧动画，请检查起点和视频长度');
    const actualDuration = (meta.delay || []).reduce((sum, ms) => sum + ms, 0) / 1000;
    if (mode === 'video' && actualDuration < duration - .3) throw Error('起点之后的视频长度不足，请提前起点或缩短动图时长');
    await progress('GIF 候选已完成；请检查教学表达后采用');
    return { animatedImagePath: gif, animationPosterPath: poster, animationMetadata: { mode, duration: actualDuration || duration, start, width: meta.width, height: meta.pageHeight || meta.height, frames: meta.pages, bytes: stat.size, fps: 8, reviewed: false } };
  } finally {
    // Remove only renderer-owned intermediate files; original video is never changed.
    for (let i = 0; i < 6; i++) { const p = path.join(outputDir, `frame-${i}.png`); if (fs.existsSync(p)) fs.unlinkSync(p); }
  }
}
module.exports = { render, teachingSteps, fingerprint, safeFile, frameSvg, LIMITS };
