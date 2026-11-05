'use strict';
/**
 * cases.js — 驭课评测 · 考题清单（2026-10-05 老师确认：3 门课 23 节 × 3 类产物 = 69 题；训练 15 节 / 留出 8 节）
 *
 *   考题 = 课程 × 节次 × 产物（教学设计 / 课件文字 / 讲稿）。
 *   · 留出题（heldout）：爬山过程中**永远不读它的产物和失败记录**，只在做决定（保留 / 回滚 / 发版 / 换模型）时看分数。
 *   · 已经被反复核查、据此改过系统的节（FDE 第 1 节、广纺织第 1 / 2 / 4 节）只能是训练题。
 *   · 改这张表 = 改考卷：成绩与旧成绩不可比，必须在 DECISIONS 记录原因。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FIXTURE_DIR = path.join(__dirname, 'fixtures');
const DEFAULT_TEXT_EP = 'ep-20260429110329-cgh4p';   // 与夜跑同一个生成端点（scripts/autopilot/gap-engine.js TEXT_EP）
const PRODUCTS = ['design', 'ppt', 'lecture'];

const COURSES = {
  fde: {
    lessons: [1, 2, 3, 4, 5, 6, 7, 8, 9], heldout: [3, 6, 9], smoke: 2,
    why: '工具名跨节容易串（每节一套工具）；技术文档数字多，容易编数字；成人学员称呼',
  },
  clean: {
    lessons: [1, 2, 3, 4, 5, 6, 7, 8], heldout: [3, 6, 8], smoke: 4,
    why: '教材正文篇幅长，容易丢重点；概念课容易写空话、编案例',
  },
  gz: {
    lessons: [1, 2, 3, 4, 5, 7], heldout: [3, 7], smoke: 5,
    why: '五段法、提示词受保护；素材是参考课件（要点少），容易用常识补充而出错；第 5、7 节没有专属素材，最容易编造',
  },
};

function allCases() {
  const out = [];
  for (const [course, cfg] of Object.entries(COURSES)) {
    for (const lesson of cfg.lessons) {
      for (const product of PRODUCTS) {
        out.push({ id: `${course}-L${lesson}-${product}`, course, lesson, product, split: cfg.heldout.includes(lesson) ? 'heldout' : 'train', smoke: cfg.smoke === lesson, why: cfg.why });
      }
    }
  }
  return out;
}

/** 按卷 / 分组 / 产物 / 课程 / 节次筛题 */
function casesFor({ suite = 'full', split = 'all', products = [], courses = [], lessons = [] } = {}) {
  return allCases().filter((c) => (suite !== 'smoke' || c.smoke)
    && (split === 'all' || c.split === split)
    && (!products.length || products.includes(c.product))
    && (!courses.length || courses.includes(c.course))
    && (!lessons.length || lessons.includes(c.lesson)));
}

const _fx = new Map();
function courseFixture(course) {
  if (!_fx.has(course)) _fx.set(course, JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'courses', `${course}.json`), 'utf8')));
  return _fx.get(course);
}

/** 上游锚（冻结的已确认教学设计 / 课件）：scripts/evals/freeze-anchors.js 从一次基线运行里挑出来写入 */
const approvedAnchors = require('./fixtures/approved-20261018/manifest.json');
const approvedTextAnchors = require('./fixtures/approved-20261021/manifest.json');
function anchorEntry(course, kind, lesson) {
  const key = `${course}/${kind}-L${lesson}`;
  const recent = approvedTextAnchors.entries[key];
  return recent ? { ...recent, directory: 'approved-20261021' } : approvedAnchors.entries[key];
}
function anchorPath(course, kind, lesson) {
  const entry = anchorEntry(course, kind, lesson);
  return entry ? path.join(FIXTURE_DIR, entry.directory || 'approved-20261018', entry.file) : path.join(FIXTURE_DIR, 'anchors', course, `${kind}-L${lesson}.json`);
}
function loadAnchor(course, kind, lesson) {
  const p = anchorPath(course, kind, lesson);
  const entry = anchorEntry(course, kind, lesson);
  if (!fs.existsSync(p)) { if (entry) throw new Error(`已确认上游文件缺失：${p}`); return null; }
  const anchor = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (entry) {
    const digest = crypto.createHash('sha256').update(JSON.stringify(anchor.content)).digest('hex');
    if (digest !== entry.contentHash || anchor.confirmation?.contentHash !== digest || !anchor.confirmation?.confirmedBy) throw new Error(`已确认上游指纹不匹配：${p}`);
  }
  return anchor;
}

function loadApprovedAnchor(course, kind, lesson) {
  return anchorEntry(course, kind, lesson) ? loadAnchor(course, kind, lesson) : null;
}
module.exports = { COURSES, PRODUCTS, DEFAULT_TEXT_EP, FIXTURE_DIR, allCases, casesFor, courseFixture, anchorPath, loadAnchor, loadApprovedAnchor };
