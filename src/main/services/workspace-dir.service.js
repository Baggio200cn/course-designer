/**
 * workspace-dir.service.js — 课程工作目录（2026-08-05）
 *
 * 由来（两条老师需求 + 一条竞品诊断，本质是同一件事）：
 *   ① 老师：「存储路径可以自由选择，不是总是自动存储在 C 盘，造成 C 盘压力过大」
 *   ② 老师：「每个阶段测试完，要把真实的内容下载，我们进行审核修改，没问题后再进行下一阶段」
 *   ③ 竞品诊断（WorkBuddy）：老师转投它，**不是因为它更懂职教教学法**（它没有 8 阶段工作流、
 *      没有 rubric、没有判官），而是因为它把产物**直接交到老师手上**——在硬盘上建目录树，
 *      老师用文件管理器就能浏览、复制、发给同事，不依赖它的应用。
 *      → 我们输在"最后一公里交付"，不是输在教学质量。
 *
 * 因此本服务的核心主张：
 *   **产物一生成就自动落盘到分类目录，而不是等老师逐个点「导出」再选路径。**
 *   老师要审核时，文件已经在那了，直接打开改。
 *
 * 目录结构（阶段序号对齐 9 阶段 STAGE_ORDER）：
 *   <工作根目录>/<课程名>/
 *     ├─ 00-课程资料/      老师上传的课标/人培方案原件 + 提取的语境档案
 *     ├─ 01-教学进度表/
 *     ├─ 02-教学设计/      第01次课-课程介绍与安全教育.docx …
 *     ├─ 03-教学课件/
 *     ├─ 04-课堂讲稿/
 *     ├─ 05-在线测验/
 *     ├─ 06-课后作业/
 *     ├─ 07-微课视频/
 *     └─ 08-教学实施报告/
 *
 * ⚠ 与 userData 的关系：userData 存的是**数据库**（course-designer-data.json，程序读写）；
 *   本目录存的是**给老师看的成品文件**。两者可以分开放，也可以都放 D 盘。
 */
const fs = require('fs');
const path = require('path');

let _app = null;
try { _app = require('../host/electron').app; } catch (_) { /* 非 Electron 环境（脚本/测试） */ }

/** 阶段 → 目录名（序号与 STAGE_ORDER 对齐，改序号要同步 contracts.js） */
const STAGE_DIR = {
  material: '00-课程资料',
  schedule: '01-教学进度表',
  design:   '02-教学设计',
  ppt:      '03-教学课件',
  lecture:  '04-课堂讲稿',
  quiz:     '05-在线测验',
  homework: '06-课后作业',
  video:    '07-微课视频',
  report:   '08-教学实施报告',
};

/** Windows/macOS 都不允许的文件名字符 + 控制字符 */
function safeName(name, fallback = '未命名') {
  const s = String(name || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')   // 去控制字符（用转义，勿写裸字节：会让 grep/diff 判成二进制）
    .replace(/^\.+/, '')          // 防隐藏文件/相对路径
    .trim()
    .slice(0, 80);
  return s || fallback;
}

/** 默认工作根目录：文档/驭课课程（不放 C 盘 AppData，老师找得到） */
function defaultRoot() {
  try {
    if (_app && typeof _app.getPath === 'function') {
      return path.join(_app.getPath('documents'), '驭课课程');
    }
  } catch (_) { /* ignore */ }
  return path.join(process.env.USERPROFILE || process.cwd(), 'Documents', '驭课课程');
}

/**
 * 读工作根目录（老师可自定义；未设则用默认）
 * @param {object} db  需实现 getApiKey/saveApiKey（复用既有设置存储，不新建表）
 */
async function getRoot(db) {
  try {
    const saved = db && typeof db.getApiKey === 'function' ? await db.getApiKey('workspace_root') : '';
    const s = String(saved || '').trim();
    if (s) return s;
  } catch (_) { /* ignore */ }
  return defaultRoot();
}

async function setRoot(db, dir) {
  const s = String(dir || '').trim();
  if (!s) throw new Error('目录不能为空');
  fs.mkdirSync(s, { recursive: true });          // 先验证可写，再存
  fs.accessSync(s, fs.constants.W_OK);
  if (db && typeof db.saveApiKey === 'function') await db.saveApiKey('workspace_root', s);
  return s;
}

/**
 * 取（并自动创建）某课程某阶段的目录
 * @returns {string} 绝对路径
 */
async function ensureStageDir({ db, courseName, stage }) {
  const root = await getRoot(db);
  const dirName = STAGE_DIR[stage] || `99-${safeName(stage, '其他')}`;
  const full = path.join(root, safeName(courseName, '未命名课程'), dirName);
  fs.mkdirSync(full, { recursive: true });
  return full;
}

/**
 * 生成节课产物的标准文件名：第01次课-主题.docx
 * 补零到 2 位，保证文件管理器里按名称排序＝按课次排序（23 节时很关键）。
 */
function lessonFileName({ lessonNumber, topic, ext = 'docx' }) {
  const n = Number(lessonNumber) || 0;
  const pad = n > 0 ? String(n).padStart(2, '0') : '00';
  const t = safeName(topic, '未命名');
  return `第${pad}次课-${t}.${ext}`;
}

/** 课程根目录（给"打开文件夹"用） */
async function courseDir({ db, courseName }) {
  const full = path.join(await getRoot(db), safeName(courseName, '未命名课程'));
  fs.mkdirSync(full, { recursive: true });
  return full;
}

/** 列出某阶段已归档的文件（供界面显示"已导出 N 份"） */
async function listStageFiles({ db, courseName, stage }) {
  try {
    const dir = await ensureStageDir({ db, courseName, stage });
    return fs.readdirSync(dir)
      .filter((f) => !f.startsWith('.'))
      .map((f) => {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        return { name: f, path: p, size: st.size, mtime: st.mtime.toISOString() };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  } catch (_) { return []; }
}

module.exports = {
  STAGE_DIR, safeName, defaultRoot, getRoot, setRoot,
  ensureStageDir, lessonFileName, courseDir, listStageFiles,
};
