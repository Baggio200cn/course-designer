/**
 * 007-backfill-lecture-topic-from-script.js
 *
 * v4.3.3 · 老师反馈（2026-05-31 二轮 · 新包测试）
 *
 * 现象：单节讲稿显示"第1节·未命名"，在线测验报"第N节没有对应的PPT"无法出题。
 * 根因：lecture_final 的 metadata.topic 为空（"未命名"），导致测验"按主题兜底匹配 PPT"失效；
 *   且部分讲稿 metadata.lessonNumber 也缺失（非文件导入路径，006 的文件名回填覆盖不到）。
 *
 * 本 migration 对 metadata.topic 为空（或 lessonNumber 缺）的 lecture_final，
 *   从 content.finalScript 正文解析"第N节·主题"回填 metadata：
 *   - topic：为空才补（不覆盖已有主题）
 *   - lessonNumber：仅当现值 ≤0 才用正文值补（不覆盖已有正整数节次，避免压掉 006 的文件名修复）
 *
 * 幂等。只动"能从正文解析出主题/节次、且当前缺失"的 lecture_final。
 */
'use strict';

const MIGRATION_ID = '007-backfill-lecture-topic-from-script';
const MIGRATION_VERSION = 1;

// 与 lecture-importer.service.js parseLessonMetaFromScript 保持一致（内联，避免 migration 依赖运行时模块）
function parseLessonMetaFromScript(script) {
  const head = String(script || '').replace(/\r/g, '').slice(0, 1200);
  let lessonNumber = null;
  let topic = '';
  const m = head.match(/第\s*(\d+)\s*节\s*[·•・]\s*([^·•・\n]{2,40}?)\s*[·•・]\s*课堂讲稿/);
  if (m) { lessonNumber = Number(m[1]) || null; topic = m[2].trim(); }
  if (!lessonNumber) {
    const mn = head.match(/第\s*(\d+)\s*节/);
    if (mn) lessonNumber = Number(mn[1]) || null;
  }
  if (!topic) {
    const mt = head.match(/第\s*\d+\s*节\s*[·•・]\s*([^·•・\n（()]{2,40})/);
    if (mt) topic = mt[1].trim();
  }
  if (/^未命名$/.test(topic.trim())) topic = '';
  return { lessonNumber, topic };
}

function run(db, log = console) {
  try {
    if (!db || typeof db._readData !== 'function') {
      log.warn(`[migration:${MIGRATION_ID}] db 不可用，跳过`);
      return { success: false, skipped: true };
    }
    const data = db._readData();
    const migrations = Array.isArray(data.migrations) ? data.migrations : [];
    if (migrations.some((m) => m.id === MIGRATION_ID && m.version >= MIGRATION_VERSION)) {
      log.log(`[migration:${MIGRATION_ID}] 已执行过 v${MIGRATION_VERSION}，跳过`);
      return { success: true, skipped: true };
    }

    let fixed = 0;
    let alreadyOk = 0;
    if (Array.isArray(data.artifacts)) {
      data.artifacts = data.artifacts.map((a) => {
        if (!a || typeof a !== 'object') return a;
        if (a.type !== 'lecture_final' || a.stage !== 'lecture') return a;
        const md = (a.metadata && typeof a.metadata === 'object') ? a.metadata : {};
        const hasTopic = String(md.topic || '').trim().length > 0;
        const hasLn = Number(md.lessonNumber) > 0;
        if (hasTopic && hasLn) { alreadyOk += 1; return a; }   // 已齐全
        const parsed = parseLessonMetaFromScript(a.content && a.content.finalScript);
        const nextTopic = hasTopic ? md.topic : (parsed.topic || '');
        const nextLn = hasLn ? Number(md.lessonNumber) : (parsed.lessonNumber || Number(md.lessonNumber) || 0);
        // 解析不到任何可补的内容 → 不动
        if (nextTopic === (md.topic || '') && nextLn === (Number(md.lessonNumber) || 0)) return a;
        fixed += 1;
        return { ...a, metadata: { ...md, topic: nextTopic, lessonNumber: nextLn } };
      });
    }

    migrations.push({ id: MIGRATION_ID, version: MIGRATION_VERSION, ranAt: new Date().toISOString(), fixed, alreadyOk });
    data.migrations = migrations;
    db._writeData(data);

    log.log(`[migration:${MIGRATION_ID}] 完成 · 从正文回填 ${fixed} 个 lecture_final 的 topic/lessonNumber（已齐全 ${alreadyOk} 个）`);
    return { success: true, stats: { fixed, alreadyOk } };
  } catch (e) {
    log.error(`[migration:${MIGRATION_ID}] 异常:`, e.message);
    return { success: false, error: e.message };
  }
}

module.exports = { run, MIGRATION_ID, MIGRATION_VERSION, parseLessonMetaFromScript };
