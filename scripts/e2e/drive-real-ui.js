#!/usr/bin/env node
/**
 * drive-real-ui.js — 在真实应用界面上模拟老师操作（2026-08-05）
 *
 * 用户要求（三条，缺一不可）：
 *   ①「在我们的真实的 agent 页面上实际实施一遍，模仿教师的人工动作跑一遍」
 *   ②「先上传老师的文件素材 → 根据素材形成教学进度表 → 不能填写的内容你告诉我、你来填入
 *      → 然后再批量生成教学设计」
 *   ③「每一步都要调动 API，正好查验每个阶段需要支付的 token 统计数字」
 *
 * 实现要点：
 *   - **require 真实主进程**（真 IPC / 真 DB / 真渲染层），用 executeJavaScript 点真按钮；
 *   - **素材驱动**：建课只填"素材里不可能有"的项，其余全靠第 0 阶段从老师文件抽；
 *   - 抽不到的进 unresolved，**打印出来由人补，绝不偷偷兜底**（H14）；
 *   - 每阶段记耗时 + token（从 ArkCourseClient 的 usage 汇总）。
 *
 * 用法：npx electron scripts/e2e/drive-real-ui.js [节数,默认3]
 */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '../..');
const LESSON_LIMIT = Number(process.argv[2]) || 3;
const SHOT_DIR = path.join(ROOT, '.vid-analysis/real-ui');
fs.mkdirSync(SHOT_DIR, { recursive: true });

// 两道生命周期陷阱（都实测踩过，勿删）：
//   ① 真实主进程 index.js:125 拿不到单实例锁就 app.quit() —— 先抢一次（同进程幂等）；
//   ② 它注册了 window-all-closed → app.quit()，窗口没建出来时会在 ready 瞬间秒退。
if (!app.requestSingleInstanceLock()) {
  console.error('❌ 已有驭课实例在运行，请先关闭再跑');
  process.exit(1);
}
let DONE = false;
app.on('window-all-closed', (e) => { if (!DONE && e && e.preventDefault) e.preventDefault(); });

// ── token 计量：包一层 ArkCourseClient，统计每次真实调用的 usage ──
const TOKENS = [];
let PHASE = 'init';
try {
  const arkPath = path.join(ROOT, 'src/main/api/ark-course-client.js');
  const ark = require(arkPath);
  const Orig = ark.ArkCourseClient;
  const origChat = Orig.prototype.chatJson;
  Orig.prototype.chatJson = async function patched(...args) {
    const t = Date.now();
    const r = await origChat.apply(this, args);
    TOKENS.push({ phase: PHASE, ms: Date.now() - t, usage: this.__lastUsage || null });
    return r;
  };
} catch (e) {
  console.warn('token 计量注入失败（不影响主流程）：', e.message);
}

require(path.join(ROOT, 'src/main/index.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('  ', ...a);
let step = 0;
const stages = [];

async function shot(win, name) {
  step += 1;
  const img = await win.capturePage();
  fs.writeFileSync(path.join(SHOT_DIR, `${String(step).padStart(2, '0')}-${name}.png`), img.toPNG());
  log(`📸 ${String(step).padStart(2, '0')}-${name}.png`);
}
async function js(win, code) {
  return win.webContents.executeJavaScript(code).catch((e) => ({ __err: e.message }));
}
function mark(name, t0, extra) {
  const sec = Number(((Date.now() - t0) / 1000).toFixed(1));
  const calls = TOKENS.filter((x) => x.phase === name);
  stages.push({ 阶段: name, 秒: sec, API调用: calls.length, ...(extra || {}) });
  log(`⏱ ${name}：${sec}s · API 调用 ${calls.length} 次`);
}

const HELPERS = `
  window.__set = (el, val) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.__fill = (labelText, val) => {
    const lb = [...document.querySelectorAll('.v2-label')].find(l => {
      const t = ((l.childNodes[0] && l.childNodes[0].textContent) || l.textContent || '').trim();
      return t.startsWith(labelText);
    });
    if (!lb) return 'no-label';
    let n = lb, g = 0;
    while (n && g++ < 12) {
      n = n.nextElementSibling; if (!n) break;
      const el = (n.matches && n.matches('input,textarea')) ? n : (n.querySelector && n.querySelector('input,textarea'));
      if (el) { window.__set(el, val); return 'ok'; }
    }
    return 'no-input';
  };
  window.__btn = (t) => [...document.querySelectorAll('button')].find(b => (b.textContent||'').trim().includes(t));
  window.__click = (t) => { const b = window.__btn(t); if (b && !b.disabled) { b.click(); return 'clicked'; } return b ? 'disabled' : 'not-found'; };
  1;
`;

async function main() {
  console.log('═══ 真实界面驱动（模拟老师操作）═══');
  console.log(`本轮 ${LESSON_LIMIT} 节 —— 先小规模验证全流程，通了再放大到 23`);
  console.log('');

  let win = null;
  for (let i = 0; i < 80 && !win; i++) {
    await sleep(500);
    try { win = BrowserWindow.getAllWindows()[0] || null; } catch (_) { /* 未 ready */ }
  }
  if (!win) { console.error('❌ 没等到主窗口'); return; }
  log('主窗口就绪');
  await sleep(3500);

  await js(win, HELPERS);
  await js(win, '(function(){var f=function(e){["mousedown","mouseup","click"].forEach(function(t){e.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}))})};f(document.body);var r=document.getElementById("root")||document.body;f(r);if(r.firstElementChild)f(r.firstElementChild);return 1})()');
  await sleep(2000);
  await shot(win, '首页');

  // ── 【1】建课：只填素材里不可能有的项 ──────────────────────
  console.log('');
  console.log('【1】建课 —— 只填"素材里不可能有"的项，其余交给第 0 阶段');
  PHASE = '建课';
  const t0 = Date.now();
  await js(win, 'window.__click("新建课程")');
  await sleep(1500);

  const FIELDS = [
    ['课程名称', '服装产品传播'], ['任课教师', '刘勤'], ['学校简称', '广州纺校'],
    ['教学部', '服装教学部'], ['学期', '2025-2026学年 第一学期'], ['授课班级', '23级流行资讯班'],
    ['总学时', '72'], ['每次课学时', '2'], ['每学时分钟数', '40'],
  ];
  const filled = await js(win, '(function(){' + HELPERS + 'var F=' + JSON.stringify(FIELDS)
    + ';var o={};F.forEach(function(p){o[p[0]]=window.__fill(p[0],p[1])});return o})()');
  log('填表：', JSON.stringify(filled));
  await sleep(600);
  await shot(win, '建课表已填');

  const created = await js(win, '(function(){var b=[].slice.call(document.querySelectorAll("button")).filter(function(x){return /^(创建|确认创建|提交|保存)/.test((x.textContent||"").trim())&&!x.disabled})[0];if(b){b.click();return b.textContent.trim()}var d=[].slice.call(document.querySelectorAll("button")).filter(function(x){return x.disabled}).map(function(x){return x.textContent.trim()});return "无可点创建按钮; 禁用: "+d.join("|")})()');
  log('提交：', created);
  await sleep(4000);
  await shot(win, '建课后');

  const NB = await js(win, '(async function(){var r=await (window.electronAPI||window.api).getAllNotebooks();var l=(r&&r.data)||r||[];var x=Array.isArray(l)?l[l.length-1]:null;if(x)window.__nb=x.id;return x?{id:x.id,name:x.name,mph:x.minutesPerHour,hps:x.hoursPerSession,th:x.totalHours}:null})()');
  log('课程：', JSON.stringify(NB));
  mark('建课', t0);
  if (!NB || !NB.id) { console.error('❌ 建课失败，终止'); return; }

  // ── 【2】上传老师真实素材 ──────────────────────────────────
  console.log('');
  console.log('【2】⓪ 课程资料 —— 上传老师真实文件');
  PHASE = '上传素材';
  const t1 = Date.now();
  const mammoth = require(path.join(ROOT, 'node_modules/mammoth'));
  const JSZip = require(path.join(ROOT, 'node_modules/jszip'));
  const DESK = 'C:/Users/Zhaol/Desktop';
  const reportText = (await mammoth.extractRawText({
    path: path.join(DESK, '《服装产品传播》课程建设报告.docx'),
  })).value.trim();

  const z = await JSZip.loadAsync(fs.readFileSync(path.join(DESK, '服装产品传播 课程结构明细表.xlsx')));
  const ssx = await z.file('xl/sharedStrings.xml').async('string');
  const strs = [];
  const siRe = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(ssx)) !== null) {
    const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
    let t, buf = '';
    while ((t = tRe.exec(m[1])) !== null) buf += t[1];
    strs.push(buf);
  }
  const shx = await z.file('xl/worksheets/sheet1.xml').async('string');
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  const rowsOut = [];
  let rm;
  while ((rm = rowRe.exec(shx)) !== null) {
    const cRe = /<c\s+r="([A-Z]+)(\d+)"([^>]*)>([\s\S]*?)<\/c>/g;
    let c, cells = [];
    while ((c = cRe.exec(rm[1])) !== null) {
      const vm = c[4].match(/<v>([\s\S]*?)<\/v>/);
      if (!vm) continue;
      cells.push(/t="s"/.test(c[3]) ? (strs[+vm[1]] || '') : vm[1]);
    }
    if (cells.length) rowsOut.push(cells.join(' | '));
  }
  const sheetText = rowsOut.join('\n');
  log('建设报告 ' + reportText.length + ' 字 · 明细表 ' + sheetText.length + ' 字');

  const payload = JSON.stringify({
    notebookId: NB.id,
    materials: [
      { id: 'm1', kind: '课程标准', fileName: '《服装产品传播》课程建设报告.docx', text: reportText, chars: reportText.length },
      { id: 'm2', kind: '专业教学进程表', fileName: '服装产品传播 课程结构明细表.xlsx', text: sheetText, chars: sheetText.length },
    ],
  });
  await js(win, '(window.electronAPI||window.api).saveCourseMaterialsV2(' + payload + ')');
  log('素材已入池（走真实 IPC）');
  await js(win, '(function(){var n=[].slice.call(document.querySelectorAll("*")).filter(function(e){return e.children.length===0&&/课程资料/.test(e.textContent||"")});if(n[0]){n[0].click();return 1}return 0})()');
  await sleep(2000);
  await shot(win, '第0阶段-课程资料');
  mark('上传素材', t1, { 素材字数: reportText.length + sheetText.length });

  // ── 【3】提取语境档案（真实 API）────────────────────────────
  console.log('');
  console.log('【3】提取课程语境档案（真实 API）');
  PHASE = '语境提取';
  const t2 = Date.now();
  const ex = await js(win, '(window.electronAPI||window.api).extractCourseContextV2({notebookId:' + NB.id + '})');
  mark('语境提取', t2);
  await sleep(1200);
  await shot(win, '语境档案已提取');

  if (!ex || !ex.success) {
    console.error('❌ 提取失败：', ex && (ex.error || ex.__err));
    return;
  }
  const ctx = ex.data.context;
  const res = ctx.courseResources || {};
  console.log('');
  console.log('  ── 从老师文件里抽到的 ──');
  (ctx.chapters || []).forEach(function (ch) {
    log('  ' + ch.no + ' ' + ch.title + (ch.hours ? '（' + ch.hours + ' 学时）' : ''));
  });
  log('  软件：', (res.softwareTools || []).join('、') || '(未抽到)');
  log('  场景：', (res.industryScenarios || []).join('、') || '(未抽到)');
  log('  标准：', res.referencedStandard || '(未抽到)');
  log('  岗位：', ((ctx.programContext || {}).supportedJobRoles || []).join('、') || '(未抽到)');
  log('  总学时：', ctx.totalHours || '(未抽到)');
  console.log('');
  console.log('  ── ⚠ 系统列出「需要人补」的项（不偷偷兜底）──');
  const unres = ctx.unresolved || [];
  if (unres.length) unres.forEach(function (u) { log('  · ' + u.field + '：' + (u.askTeacher || u.reason)); });
  else log('  （无，素材已覆盖全部字段）');
  fs.writeFileSync(path.join(SHOT_DIR, 'course-context.json'), JSON.stringify(ctx, null, 2), 'utf8');

  // ── 【4】人工补填 + 确认档案 ────────────────────────────────
  console.log('');
  console.log('【4】补填缺失项并确认档案');
  PHASE = '确认档案';
  const t3 = Date.now();
  const patched = JSON.parse(JSON.stringify(ctx));
  // 老师明确给过、但素材里可能没写全的四项——按老师原话补
  if (!(patched.courseResources.softwareTools || []).length) {
    patched.courseResources.softwareTools = ['Office', 'Photoshop', 'Illustrator', 'Premiere Pro', 'After Effects'];
    log('  补：软件工具（老师原话）');
  }
  if (!(patched.courseResources.industryScenarios || []).length) {
    patched.courseResources.industryScenarios = ['文化传播', '访谈栏目', '实体门店与快闪店陈列', '舞台布景', '时装秀场直播', '校园开放日'];
    log('  补：行业场景（老师原话）');
  }
  if (!patched.courseResources.referencedStandard) {
    patched.courseResources.referencedStandard = '2025年中等职业教育服装陈列与展示设计专业教学标准';
    log('  补：对标教学标准（老师原话）');
  }
  await js(win, '(window.electronAPI||window.api).saveCourseContextV2(' + JSON.stringify({ artifactId: ex.data.artifactId, context: patched }) + ')');
  const conf = await js(win, '(window.electronAPI||window.api).confirmCourseContextV2(' + JSON.stringify({ artifactId: ex.data.artifactId, notebookId: NB.id }) + ')');
  log('确认档案：', conf && conf.success ? '✅' : '❌ ' + (conf && (conf.error || conf.__err)));
  mark('确认档案', t3);
  await sleep(1200);
  await shot(win, '档案已确认');

  // ── 【5】生成教学进度表（真实 API）──────────────────────────
  console.log('');
  console.log('【5】① 生成教学进度表（真实 API）');
  PHASE = '进度表';
  const t4 = Date.now();
  const sch = await js(win, '(window.electronAPI||window.api).generateScheduleV2(' + JSON.stringify({
    notebookId: NB.id, courseName: '服装产品传播',
  }) + ')');
  mark('进度表', t4);
  await sleep(1500);
  await shot(win, '进度表已生成');

  if (sch && sch.success) {
    const rows = (sch.data.schedule && sch.data.schedule.schedule) || [];
    log('进度表行数：' + rows.length);
    const chapters = {};
    rows.forEach(function (r) {
      const k = r.chapterTitle || r.chapter || '?';
      chapters[k] = (chapters[k] || 0) + 1;
    });
    console.log('  章节分布（看篇名是否逐字来自课标）：');
    Object.keys(chapters).forEach(function (k) { log('  · ' + k + '：' + chapters[k] + ' 次课'); });
    const ac = sch.data.anchorCheck;
    if (ac && ac.checked) {
      log('篇名溯源：' + (ac.unverified.length ? '⚠ ' + ac.unverified.length + ' 条查无出处' : '✅ 全部可溯源'));
    }
    const cc = sch.data.contentCheck;
    if (cc && cc.checked) {
      log('课次标题逐字沿用：' + (cc.total - cc.rewritten.length) + '/' + cc.total
        + (cc.rewritten.length ? ' ⚠ 被改写 ' + cc.rewritten.length + ' 条' : ' ✅ 全部逐字'));
      cc.rewritten.slice(0, 8).forEach(function (x) { log('   ⚠ 第' + x.session + '次「' + x.content + '」'); });
    }
    // 导出 Word 给老师看真实成品
    const ex2 = await js(win, 'window.electronAPI.exportScheduleWordV2(' + JSON.stringify({ notebookId: NB.id }) + ')');
    log('导出进度表 Word：' + (ex2 && ex2.success ? (ex2.data && ex2.data.filePath) : '未导出（' + JSON.stringify(ex2).slice(0, 80) + '）'));
    fs.writeFileSync(path.join(SHOT_DIR, 'schedule.json'), JSON.stringify(sch.data.schedule, null, 2), 'utf8');
  } else {
    console.error('❌ 进度表失败：', sch && (sch.error || sch.__err));
  }

  // ── 汇总 ────────────────────────────────────────────────────
  console.log('');
  console.log('═══════════ 阶段统计 ═══════════');
  stages.forEach(function (s) { console.log('  ' + JSON.stringify(s)); });
  const totalSec = stages.reduce(function (a, b) { return a + b.秒; }, 0);
  console.log('  合计耗时 ' + totalSec.toFixed(1) + 's · API 调用 ' + TOKENS.length + ' 次');
  fs.writeFileSync(path.join(SHOT_DIR, 'stages.json'), JSON.stringify({ stages: stages, calls: TOKENS }, null, 2), 'utf8');
  console.log('  快照与数据：' + SHOT_DIR);
  console.log('═══════════════════════════════');
}

main()
  .catch(function (e) { console.error('驱动异常：', e); })
  .then(function () { DONE = true; setTimeout(function () { app.quit(); }, 500); });
