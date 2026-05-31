/**
 * 006-backfill-lecture-lessonnumber-from-import-filename.js
 *
 * v4.3.3 · 老师反馈（2026-05-31 · codex 复核）
 *
 * 根因：导入讲稿时只读 DOCX 正文/内部字段定节次，但老师真实素材文件名是"第7-10节·主题"、
 *   而正文首行仍是历史"第1-4节"，导致下拉节次错位（第7节被识别成第1节）。
 *   v4.3.3 已在【导入时】改为以文件名为准，但**已经导入过**的老数据修不到。
 *
 * 本 migration 对已导入的 lecture_final（content.instruction 形如
 *   "导入自现有讲稿文件：{文件名}"）反解析文件名里的"第N节·主题"，回填 metadata：
 *   - lessonNumber：文件名解析到正整数节次时，以文件名为准（覆盖历史错值）
 *   - topic：仅当 metadata.topic 为空时用文件名主题补齐（不覆盖已有主题）
 *
 * 只动"导入讲稿且文件名能解析出节次"的 artifact，幂等。
 */
'use strict';

const MIGRATION_ID = '006-backfill-lecture-lessonnumber-from-import-filename';
const MIGRATION_VERSION = 1;

// 与 lecture-importer.service.js parseLessonMetaFromFilename 保持一致（内联，避免 migration 依赖运行时模块）
const _NOISE = new Set([
  '未命名', '录屏测试', '测试', '正式稿', '讲稿', '课堂讲稿', '完整讲稿', '逐字稿',
  'docx', 'doc', 'txt', 'md', 'v2', 'v1', '水墨风版', '思维导图实训', '导出',
]);
function parseLessonMetaFromFilename(filename) {
  const base = String(filename || '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.[A-Za-z0-9]+$/, '');
  const lnMatch = base.match(/第\s*(\d+)\s*节/);
  const lessonNumber = lnMatch ? (Number(lnMatch[1]) || null) : null;
  const cleaned = base
    .replace(/第\s*\d+\s*节/g, '·')
    .replace(/[（(][^）)]*[）)]/g, ' ');
  const segs = cleaned
    .split(/[·\-_\s]+/)
    .map((s) => s.trim())
    .filter((s) => s && !_NOISE.has(s) && !/^\d+$/.test(s));
  const topic = segs.sort((a, b) => b.length - a.length)[0] || '';
  return { lessonNumber, topic };
}

// 从 artifact 提取"导入自现有讲稿文件：{文件名}"里的文件名
function extractImportFilename(a) {
  const instr = String(a && a.content && a.content.instruction || '');
  const m = instr.match(/导入自现有讲稿文件[：:]\s*(.+?)\s*$/);
  return m ? m[1].trim() : '';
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
        const fn = extractImportFilename(a);
        if (!fn) return a;                       // 非"导入讲稿"产物 → 不动
        const lm = parseLessonMetaFromFilename(fn);
        if (!lm.lessonNumber) return a;          // 文件名无"第N节" → 不动（不瞎猜）
        const md = (a.metadata && typeof a.metadata === 'object') ? a.metadata : {};
        const sameLn = Number(md.lessonNumber) === lm.lessonNumber;
        const hasTopic = String(md.topic || '').trim().length > 0;
        if (sameLn && hasTopic) { alreadyOk += 1; return a; }   // 已正确
        fixed += 1;
        return {
          ...a,
          metadata: {
            ...md,
            lessonNumber: lm.lessonNumber,                          // 文件名为准（覆盖历史错值）
            topic: String(md.topic || '').trim() || lm.topic,       // topic 仅补空
          },
        };
      });
    }

    migrations.push({ id: MIGRATION_ID, version: MIGRATION_VERSION, ranAt: new Date().toISOString(), fixed, alreadyOk });
    data.migrations = migrations;
    db._writeData(data);

    log.log(`[migration:${MIGRATION_ID}] 完成 · 从导入文件名回填 ${fixed} 个 lecture_final 的 lessonNumber/topic（已正确 ${alreadyOk} 个）`);
    return { success: true, stats: { fixed, alreadyOk } };
  } catch (e) {
    log.error(`[migration:${MIGRATION_ID}] 异常:`, e.message);
    return { success: false, error: e.message };
  }
}

module.exports = { run, MIGRATION_ID, MIGRATION_VERSION, parseLessonMetaFromFilename, extractImportFilename };
