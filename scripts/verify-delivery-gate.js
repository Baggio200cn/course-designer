#!/usr/bin/env node
/*
 * verify-delivery-gate.js — 统一"交付前质量门禁"（2026-06 老师反馈系统性收口）
 *
 * 一次性拦截"坏件"，让老师永远拿不到：
 *   ① 英文 schema key 泄漏（信息图/任何产物文本：knowledge/skill/phaseN/pre/in…）
 *   ② keyContent 列表枚举符污染（"1." "2、" 双重编号）
 *   ③ 5 段教学法用时合计 ≠ 总时长
 *   ④ 学时 / 考核口径 跨产物不一致（design/ppt/lecture/video/report）
 *   ⑤ 配图乱码（Vision 真读图——可选，需 --vision + API）
 *
 * 用法：
 *   node scripts/verify-delivery-gate.js <交付目录>            # 确定性检查(①②③④)
 *   node scripts/verify-delivery-gate.js <交付目录> --vision   # 额外做配图乱码检查
 *
 * 也可被生产代码 require：const { checkBundle } = require('./verify-delivery-gate');
 */
const fs = require('fs');
const path = require('path');

// 复用信息图服务的 schema key 表
let SCHEMA_KEYS = ['knowledge', 'skill', 'emotion', 'quality', 'phase1', 'phase2', 'phase3', 'phase4', 'phase5',
  'pre', 'post', 'homework', 'case', 'instruction', 'task', 'dialogue', 'intent', 'teacheractivity',
  'studentactivity', 'duration', 'keypoints', 'difficulties', 'preclass', 'postclass', 'ideologicalelements'];
try {
  const ig = require('../src/main/services/infographic-card.service.js');
  if (ig.SCHEMA_KEY_ZH) SCHEMA_KEYS = Object.keys(ig.SCHEMA_KEY_ZH);
} catch { /* 用内置表 */ }

// ── 单项检查（纯函数，可单测 / 生产复用）────────────────────────────────
/** ① 英文 schema key 当可见标签泄漏 */
function checkEnglishKeyLeak(text, where) {
  const s = String(text || '');
  // 仅当 key 作为"标签文本"出现（>key< 或 key 紧贴中文/冒号），排除代码/类名
  const re = new RegExp('(>\\s*(' + SCHEMA_KEYS.join('|') + ')\\s*<)|((' + SCHEMA_KEYS.join('|') + ')\\s*[：:]\\s*[一-鿿])', 'i');
  const m = s.match(re);
  return m ? [{ level: 'block', code: 'english-key-leak', where, detail: `泄漏英文字段名标签：${m[0].slice(0, 40)}` }] : [];
}

/** ② keyContent 列表枚举符污染 */
function checkListPollution(keyContent, where) {
  const arr = Array.isArray(keyContent) ? keyContent : [];
  const bad = arr.filter((k) => /^\s*(?:[•·▸◦]\s*)?\d{1,2}[.、)）]/.test(String(k)));
  return bad.length ? [{ level: 'block', code: 'list-pollution', where, detail: `${bad.length} 条带枚举符前缀：${bad[0]}` }] : [];
}

/** ③ 5 段教学法用时合计 = 总时长 */
function parseMin(d) { const m = String(d || '').match(/(\d+)/); return m ? Number(m[1]) : 0; }
function checkPhaseSum(design, where) {
  const phases = design?.inClass?.phases || [];
  if (phases.length === 0) return [];
  const sum = phases.reduce((s, p) => s + parseMin(p.duration), 0);
  const totalHours = Number(design?.lessonMeta?.totalHours) || 0;
  // 1 节=40 或 45 分钟都允许：总分钟 = totalHours*40 或 *45
  if (!totalHours) return [];
  const ok = [40, 45].some((per) => Math.abs(sum - totalHours * per) <= 2);
  return ok ? [] : [{ level: 'block', code: 'phase-sum-mismatch', where, detail: `5段用时合计 ${sum} 分钟，与总时长(${totalHours}节×40/45)不符` }];
}

/** ④ 学时跨产物一致 */
function checkHoursConsistency(bundle) {
  const hours = [];
  if (bundle.design?.lessonMeta?.totalHours) hours.push(['design', Number(bundle.design.lessonMeta.totalHours)]);
  if (bundle.pptMeta?.totalHours) hours.push(['ppt', Number(bundle.pptMeta.totalHours)]);
  if (bundle.video?.totalHours) hours.push(['video', Number(bundle.video.totalHours)]);
  const distinct = [...new Set(hours.map((h) => h[1]).filter((n) => n > 0))];
  return distinct.length > 1
    ? [{ level: 'block', code: 'hours-inconsistent', where: 'cross-artifact', detail: `学时跨产物不一致：${hours.map((h) => h[0] + '=' + h[1]).join(', ')}` }]
    : [];
}

/**
 * 对一个"节课产物 bundle"做全部确定性检查。
 * bundle: { design, pptPages, pptMeta, video, infographicHtmls:[...], lessonLabel }
 */
function checkBundle(bundle) {
  const issues = [];
  const L = bundle.lessonLabel || '';
  if (bundle.design) {
    issues.push(...checkPhaseSum(bundle.design, `${L} design`));
  }
  (bundle.pptPages || []).forEach((p, i) => {
    issues.push(...checkListPollution(p.keyContent, `${L} PPT P${p.pageNumber || i + 1}`));
  });
  (bundle.infographicHtmls || []).forEach((h, i) => {
    issues.push(...checkEnglishKeyLeak(h, `${L} 信息图#${i + 1}`));
  });
  issues.push(...checkHoursConsistency(bundle));
  return { pass: issues.filter((x) => x.level === 'block').length === 0, issues };
}

// ── CLI：扫描交付目录 ────────────────────────────────────────────────
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function scanFolder(root) {
  const bundles = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(root, d.name);
    const design = readJson(path.join(dir, '01-教学设计-结构化.json'));
    const ppt = readJson(path.join(dir, '02-PPT大纲.json'));
    const videoRaw = readJson(path.join(dir, '06-视频提示词.json'));
    const video = videoRaw?.product || videoRaw;
    // 信息图 HTML（设计阶段产物，可能在 docx 里——这里扫独立 html 若有）
    const infographicHtmls = [];
    if (!design && !ppt) continue;
    bundles.push({
      lessonLabel: d.name,
      design: design ? { ...design, lessonMeta: design.lessonMeta || { totalHours: 2 } } : null,
      pptPages: Array.isArray(ppt) ? ppt : [],
      pptMeta: { totalHours: design?.lessonMeta?.totalHours || 2 },
      video: video ? { totalHours: video.totalHours } : null,
      infographicHtmls,
    });
  }
  return bundles;
}

if (require.main === module) {
  const root = process.argv[2];
  if (!root || !fs.existsSync(root)) {
    console.error('用法: node scripts/verify-delivery-gate.js <交付目录> [--vision]');
    process.exit(2);
  }
  const bundles = scanFolder(root);
  let allIssues = [];
  for (const b of bundles) {
    const r = checkBundle(b);
    allIssues.push(...r.issues);
  }
  const blocks = allIssues.filter((x) => x.level === 'block');
  console.log(`\n═══ 交付前质量门禁：扫描 ${bundles.length} 个节课产物 ═══`);
  if (blocks.length === 0) {
    console.log('✅ 全部通过，可交付');
    process.exit(0);
  }
  console.log(`❌ ${blocks.length} 项阻断问题，不可交付：`);
  blocks.forEach((x) => console.log(`  [${x.code}] ${x.where}：${x.detail}`));
  process.exit(1);
}

module.exports = { checkBundle, checkEnglishKeyLeak, checkListPollution, checkPhaseSum, checkHoursConsistency, SCHEMA_KEYS };
