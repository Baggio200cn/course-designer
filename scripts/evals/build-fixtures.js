#!/usr/bin/env node
'use strict';
/**
 * build-fixtures.js — 评测考题的固定输入（课程夹具）生成器（2026-10-05 Evals 重审）
 *
 *   把老师真实上传的那批素材，按**产品自己的读取规则**转成文字后冻结进仓库：
 *     · 文字抽取 = 备课空间上传走的同一条链（renderer file-ingest.parseBase64ToText → system:read*Content）；
 *     · 用途标签 = 同一个 autoClassify（按文件名）；
 *     · 进度表 = 老师的进度表 docx 第二张表逐行照录（周次 / 课次 / 章 / 内容 / 学时 / 方式 / 作业次数）。
 *   只存抽出的文字，不存 pptx / docx 原件（仓库不放二进制；评测也只需要文字）。
 *
 *   夹具一旦冻结就是「考题」的一部分：改夹具 = 改考卷，成绩与旧成绩不可比，必须在 DECISIONS 记录原因。
 *   素材原件只在本机（SOURCES 里的路径）；原件挪走不影响评测，只影响重建夹具。
 *
 * 用法：node scripts/evals/build-fixtures.js [--only fde,clean,gz] [--check]
 *   --check  只比对不写盘：教学内容不一致或原件不可核验 → 退出码 1。
 *     仅忽略 courseFacts.updatedAt 的构建时钟；其余字段与素材一律保留。
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(__dirname, 'fixtures/courses');
const DESK = 'C:/Users/Zhaol/Desktop';
const LIB = `${DESK}/驭课测试素材库-2026-08-25`;

/** 课程夹具定义。notebook 字段取自老师的进度表表头与上传指南里的「课程基本信息」；没有依据的字段不填。 */
const SOURCES = {
  fde: {
    title: 'FDE 智能体课（非五段法 · 成人学员 · 素材按节编号）',
    notebook: {
      name: 'cwc工作室智能体课程系列-anthropic团队提供', school: '移动智能体培训学校', department: 'AI研究室', teacher: '梁梓',
      className: '', semester: '2026至2027', totalHours: 18, hoursPerSession: 2, minutesPerHour: 60, textbook: '',
    },
    scheduleDocx: `${DESK}/cwc works/cwc工作室智能体课程系列-anthropic团队提供-教学进度表.docx`,
    materials: ['01-how-we-claude-code.md', '02-rightmodel.md', '03-ship-your-first-managed-agent.md', '04-agents-that-remember.md', '05-eval-driven-agent-development.md',
      '06-agent-decomposition.md', '07-research-desk.md', '08-production-ready-agent.md', '09-agent-battle.md'].map((f) => `${DESK}/cwc works/${f}`),
    tagOverrides: [[/^[0-9]{2}-.*[.]md$/, { kind: '其他', tags: ['content'] }]],
  },
  clean: {
    title: '整洁代码之道（非五段法 · 高职学生 · 教材正文式素材）',
    notebook: {
      name: '整洁代码之道', school: '火炬职业学院', department: '光电信息工程', teacher: '赵亮', className: '光电通信专业2025', semester: '2026-2027第2学期',
      totalHours: 20, hoursPerSession: 2, minutesPerHour: 45, textbook: '《Clean Code》', softwareTools: 'Python 3.10+、pytest',
      jobTargets: '大型光学类智能工厂生产线现场班长或初级管理者', industryScenarios: '机器视觉产线检测、AI 智能体编程协作', learnerProfile: '已修先修课程：Python 入门',
    },
    scheduleDocx: `${LIB}/整洁代码之道/01-课程标准与边界/整洁代码之道-教学进度表.docx`,
    // 上次真实上传的清单（见素材库 README）；Clean Code 原著 epub 不入夹具（整本书的文字不进仓库）
    materials: ['01-课程标准与边界/00_课程总览.md', '02-教材正文/第01课_导论_整洁代码为何在agent时代升维.md', '02-教材正文/第02课_命名之道.md', '02-教材正文/第03课_函数上_短小与单一职责.md',
      '02-教材正文/第04课_函数下_参数副作用与DRY.md', '02-教材正文/第05课_注释与格式.md', '02-教材正文/第06课_对象数据结构与得墨忒耳律.md', '02-教材正文/第07课_错误处理与边界.md',
      '02-教材正文/第08课_单元测试_agent的护栏.md', '03-参考书与全文/pdf_fulltext.txt'].map((f) => `${LIB}/整洁代码之道/${f}`),
    // 老师上次上传后改定的用途标签（素材库 README「上次上传时的标注」）；按文件名自动分类认不出「第NN课_…」这类教材正文
    tagOverrides: [[/^第\d+课_/, { kind: '教材原文', tags: ['content', 'example'] }], [/^pdf_fulltext/, { kind: '教材原文', tags: ['content'] }]],
  },
  gz: {
    title: '广纺织服装产品传播（五段法 · 中职学生 · 提示词受保护）',
    fivePhase: true,
    notebook: {
      name: '服装产品传播', school: '广州市纺织服装职业学校', department: '服装科', teacher: '刘勤、周成锦、吕智嫔', className: '25级服装陈列与展示设计专业',
      semester: '2026-2027第2学期', totalHours: 72, hoursPerSession: 2, minutesPerHour: 40, textbook: '',
    },
    scheduleDocx: `${LIB}/服装产品传播（广纺织）/01-课程标准与边界/服装产品传播-教学进度表测试1.docx`,
    materials: ['01-课程标准与边界/《服装产品传播》课程建设报告（文本还原）.md', '01-课程标准与边界/服装产品传播 课程结构明细表.xlsx',
      '02-教学课件参考/服装产品传播 - 第01课-开学安全教育与课程整体介绍.pptx', '02-教学课件参考/服装产品传播 - 第02课-课个人学习档案建立与能力图谱1.0绘制.pptx',
      '02-教学课件参考/服装产品传播 - 第03课-服装产品传播起因与文化基因解读.pptx', '02-教学课件参考/服装产品传播 - 第04课-四大名著的服装符号学智慧解析.pptx',
      '03-行业案例与素材/服装产品传播-行业报告与案例资源库.md'].map((f) => `${LIB}/服装产品传播（广纺织）/${f}`),
  },
};

const lfOnly = (s) => String(s).replace(/\r\n/g, '\n');

/** 产品的主进程解析器（system:read*Content），不经登录态（系统上下文，不设路径闸） */
function loadParsers() {
  const H = {};
  const fakeIpc = { handle: (name, fn) => { H[name] = fn; } };
  const m = require(path.join(ROOT, 'src/main/ipc/system.handlers.js'));
  (m.register || m)(fakeIpc, () => ({ db: null, mainWindow: null }));
  const api = {};
  for (const [k, ch] of [['readPdfContent', 'system:readPdfContent'], ['readPptxContent', 'system:readPptxContent'], ['readDocxContent', 'system:readDocxContent'],
    ['readEpubContent', 'system:readEpubContent'], ['readXlsxContent', 'system:readXlsxContent']]) {
    api[k] = (payload) => H[ch]({ sender: {} }, payload);
  }
  return { api, H };
}

/** 进度表 docx 第二张表 → 行（与 v2:saveSchedule 认的字段同名） */
async function scheduleFromDocx(file) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const xml = await zip.file('word/document.xml').async('string');
  const cellText = (tc) => [...tc.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => [...p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join('')).join(' ').trim()
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const tables = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map((t) => [...t[0].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((tr) => [...tr[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((tc) => cellText(tc[0]))));
  const body = tables.find((t) => t[0] && t[0].join('|').includes('教学内容') && t[0].join('|').includes('学时'));
  if (!body) throw new Error(`进度表里没找到课次表：${file}`);
  const rows = [];
  let lastWeek = '';
  for (const r of body.slice(1)) {
    if (/^合计/.test(r[0] || '')) continue;
    // 周次列在同一周的第二次课上是纵向合并格（内容为空）→ 沿用上一行
    const cells = r.slice();
    while (cells.length < 7) cells.unshift('');
    const [week, session, chapter, content, hours, method, homework] = cells.slice(-7);
    if (week) lastWeek = week;
    const n = Number(session);
    if (!(n > 0) || !content) throw new Error(`进度表行解析失败：${JSON.stringify(r)}`);
    rows.push({ week: Number(week || lastWeek) || 0, session: n, chapter: chapter || '', chapterTitle: '', content, hours: Number(hours) || 0, method: method || '', homework: Number(homework) > 0 ? Number(homework) : 0 });
  }
  // 「教学目的」标题后的那一段：老师写的课程定位，进课程简介（notebook.description）
  const paras = [...xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, '').matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => [...p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join('').trim()).filter(Boolean);
  const pi = paras.findIndex((x) => /^教学目的/.test(x));
  const purpose = pi >= 0 ? String(paras[pi + 1] || '') : '';
  const head = tables.find((t) => t[0] && /学校/.test(t[0][0] || '')) || [];
  const assess = tables.find((t) => t[0] && /考核项/.test(t[0][0] || ''));
  return { rows, head, purpose, assessment: assess ? assess.slice(1).map(([name, weight]) => ({ name, weight })) : [] };
}

async function buildCourse(id, src, { api, ingest }) {
  const materials = [];
  for (const file of src.materials) {
    const fileName = path.basename(file);
    const base64 = fs.readFileSync(file).toString('base64');
    const r = await ingest.parseBase64ToText(fileName, base64, api, { maxChars: 60000 });
    if (!r.ok) throw new Error(`${id}：${r.error}`);
    const text = lfOnly(r.text);
    if (text.trim().length < 20) throw new Error(`${id}：「${fileName}」读不到文字`);
    const ov = (src.tagOverrides || []).find(([re]) => re.test(fileName));
    const cls = ov ? { ...ov[1], auto: false } : ingest.autoClassify(fileName);
    materials.push({ id: `m_${id}_${materials.length + 1}`, fileName, kind: cls.kind, tags: cls.tags, autoTagged: cls.auto, text, chars: text.length });
  }
  const sch = await scheduleFromDocx(src.scheduleDocx);
  // 课程级事实（2026-10-05 基线第一段发现缺它：广纺织设计的下节预告线上取自「课程级事实·下一节」，夹具里没有 → 评测里一半会编）。
  //   规则：按产品自己的确定性草稿（course-facts.buildCourseFactsDraft，零 AI）生成；只有当它从素材里的进程表 / 结构明细表
  //   解析出的每节标题与进度表**逐节一致**时才放进夹具，视同老师看过并确认（线上广纺织课程即此状态）。解析不出或对不上的课程不放。
  let courseFacts = null;
  try {
    const cf = require(path.join(ROOT, 'src/main/services/course-facts.service.js'));
    const draft = cf.buildCourseFactsDraft({ ...src.notebook, description: sch.purpose, courseMaterials: materials }, {});
    const ok = Array.isArray(draft.lessons) && draft.lessons.length > 0 && sch.rows.every((r) => { const l = draft.lessons.find((x) => Number(x.session) === r.session); return l && String(l.title || '').trim() === r.content; });
    // 固定输入的时间也固定；产品草稿的实时 updatedAt 不能让同一考卷每天变样。
    if (ok) courseFacts = { ...draft, updatedAt: '2026-10-05T00:00:00.000Z', confirmed: true, confirmedAt: '2026-10-05T00:00:00.000Z' };
  } catch (_) { courseFacts = null; }
  return {
    id, title: src.title,
    note: '由 scripts/evals/build-fixtures.js 生成；勿手改。改夹具 = 改考卷，须在 DECISIONS 记录。',
    notebook: { ...src.notebook, description: sch.purpose, ...(courseFacts ? { courseFacts } : {}) },
    // 非五段法课程默认「其他学校参考」版式模式，课件开工前要有三类已确认参考（ppt-reference-gate）。线上是老师上传并确认的，
    //   评测用固定文本代替：内容素材 = 老师写的课程定位原文；风格 / 配图风格 = 中性描述。五段法（广纺织）不需要。
    ...(src.fivePhase ? {} : { pptReferences: [
      { purpose: 'style', confirmed: true, name: '风格参考（评测固定文本）', digest: '简洁专业的培训课件：每页一个核心观点，要点不超过四条，图示优先于大段文字，标题用结论句。' },
      { purpose: 'content', confirmed: true, name: '内容素材（评测固定文本）', digest: sch.purpose },
      { purpose: 'imageStyle', confirmed: true, name: '配图风格（评测固定文本）', digest: '扁平插画，蓝紫主色，画面里不出现文字。' },
    ] }),
    schedule: sch.rows,
    scheduleAssessment: sch.assessment,
    materials,
  };
}

const stable = (o) => JSON.stringify(o, null, 1) + '\n';
function comparableFixture(course) {
  const copy = JSON.parse(JSON.stringify(course));
  if (copy.notebook && copy.notebook.courseFacts && typeof copy.notebook.courseFacts === 'object') delete copy.notebook.courseFacts.updatedAt;
  return stable(copy);
}

async function main() {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? String(args[onlyIdx + 1] || '').split(',').filter(Boolean) : Object.keys(SOURCES);
  const check = args.includes('--check');
  const ingest = await import(pathToFileURL(path.join(ROOT, 'src/renderer/src/v2/file-ingest.js')).href);
  const quiet = console.log; const quietErr = console.error;
  const { api } = loadParsers();
  let drift = 0;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const id of only) {
    const src = SOURCES[id];
    if (!src) { quietErr(`未知课程：${id}`); process.exit(2); }
    const missing = [src.scheduleDocx, ...src.materials].filter((f) => !fs.existsSync(f));
    if (missing.length) { quietErr(`${id}：素材原件不在本机，无法核验（现有夹具不受影响）：\n  ${missing.join('\n  ')}`); if (check) { drift += 1; continue; } process.exit(1); }
    const course = await buildCourse(id, src, { api, ingest });
    const out = path.join(OUT_DIR, `${id}.json`);
    const text = stable(course);
    if (check) {
      const cur = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
      const same = cur !== null && comparableFixture(cur) === comparableFixture(course);
      if (!same) drift += 1;
      quiet(`${same ? '✓' : '✗'} ${id}：${same ? '夹具与当前解析器一致' : '夹具与按当前解析器重建的结果不一致（考题会变样）'}`);
    } else {
      fs.writeFileSync(out, text, 'utf8');
      quiet(`✓ ${id}：${course.schedule.length} 次课 · 素材 ${course.materials.length} 份 ${course.materials.reduce((s, m) => s + m.chars, 0)} 字 · 课程级事实 ${course.notebook.courseFacts ? '有（与进度表逐节一致）' : '无'} → ${path.relative(ROOT, out)}`);
      course.materials.forEach((m) => quiet(`    ${String(m.chars).padStart(6)} 字  [${m.tags.join('+') || '未标'}]  ${m.fileName}`));
    }
  }
  process.exit(drift ? 1 : 0);
}
module.exports = { comparableFixture, buildCourse, loadParsers, SOURCES };
if (require.main === module) main().catch((e) => { console.error('build-fixtures 失败：', e && e.stack || e); process.exit(1); });
