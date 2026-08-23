/**
 * 一次性运维脚本 R2（2026-08-11 老师指令）：清空「整洁代码之道」的下游测试产物重测。
 * 与第一轮（cleanup-cleancode-test-artifacts.js）的差异：
 *   ✅ 保留：教学设计（design_doc/design_infographic/design_export_word）+ 进度表 + 素材池 + 参考
 *   🗑 删除：课件 / 讲稿 / 在线测验 / 课后作业 / 微课提示词 / 教学实施报告（本轮新增）
 * 安全带同款：应用在跑拒绝执行；整库备份；UNC 直写真实库；原子替换。
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const DB_PATH = '\\\\localhost\\c$\\Users\\Zhaol\\AppData\\Roaming\\驭课 Agent\\course-designer-data.json';
// ⚠ 2026-08-12 计划变更：本脚本首次运行被"应用在跑"安全带拦截，**从未执行**；
//   其间老师已重新批量生成 5 节新课件——课件类型从删除清单摘除（误删=灾难），
//   现在只清上一批测试遗留的讲稿/测验/作业/微课/报告。
const DELETE_TYPES = new Set([
  'lecture_final', 'lecture_export_word',
  'quiz_set', 'quiz_export_html',
  'homework_set', 'homework_export_word',
  'video_prompt', 'video_export_docx',
  'implementation_report', 'report_export_pdf',
]);
const ARCHIVE_DIRS_TO_CLEAR = ['04-课堂讲稿', '05-在线测验', '06-课后作业', '07-微课视频', '08-教学实施报告'];

let running = '';
try { running = execSync('tasklist /FO CSV', { encoding: 'utf8' }); } catch (_) {}
if (/electron\.exe|驭课/i.test(running)) {
  console.error('⛔ 驭课应用正在运行——请先完全关闭应用（含 npm run dev 终端），再重新运行本脚本。');
  process.exit(2);
}

const raw = fs.readFileSync(DB_PATH, 'utf8');
const db = JSON.parse(raw);
const backupPath = DB_PATH.replace(/\.json$/, `.backup-r2-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(backupPath, raw, 'utf8');
console.log('✅ 已备份整库 →', path.basename(backupPath), `(${Math.round(raw.length / 1024)}KB)`);

const nb = (db.notebooks || []).find((n) => (n.name || '').includes('整洁代码'));
if (!nb) { console.error('未找到「整洁代码之道」notebook'); process.exit(1); }
console.log('目标 notebook:', nb.id, nb.name);

const before = db.artifacts.length;
const removed = {};
db.artifacts = db.artifacts.filter((a) => {
  if (a.notebookId === nb.id && DELETE_TYPES.has(a.type)) {
    removed[a.type] = (removed[a.type] || 0) + 1;
    return false;
  }
  return true;
});
console.log(`✅ DB 产物删除 ${before - db.artifacts.length} 条：`, JSON.stringify(removed));
const kept = {};
db.artifacts.filter((a) => a.notebookId === nb.id).forEach((a) => { kept[a.type] = (kept[a.type] || 0) + 1; });
console.log('✅ 保留产物：', JSON.stringify(kept));

// workflowState：设计已确认 → 回到课件阶段入口；参考（含配图参考/落盘路径）原样保留
const ws = (db.workflowStates || []).find((w) => w.notebookId === nb.id);
if (ws) {
  // 2026-08-12 变更：课件保留且已确认 → 讲稿入口开放，从讲稿阶段接着测
  ws.currentStage = 'lecture';
  ws.unlockedStages = (ws.unlockedStages || []).filter((s) => ['material', 'schedule', 'design', 'ppt', 'lecture'].includes(s));
  if (!ws.unlockedStages.includes('lecture')) ws.unlockedStages.push('lecture');
  ws.updatedAt = new Date().toISOString();
  console.log('✅ workflowState：currentStage=lecture, unlocked=' + ws.unlockedStages.join(','), '（参考保留 ' + (ws.pptExternalReferences || []).length + ' 份）');
}
if (db.sessions && db.sessions[nb.id]) { db.sessions[nb.id] = {}; console.log('✅ session 产物引用已清空'); }

const tmp = DB_PATH + '.tmp-cleanup2';
fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
fs.renameSync(tmp, DB_PATH);
console.log('✅ 已写回真实库（原子替换）');

const dec = (k) => {
  const v = db.settings[`api_key_${k}`];
  if (!v) return null;
  return db.settings[`api_key_${k}_encrypted`] ? Buffer.from(v, 'base64').toString('utf8') : v;
};
const root = dec('workspace_root');
if (root) {
  const courseDir = path.join(root, nb.name.replace(/[\\/:*?"<>|]/g, '_'));
  let fileCount = 0;
  for (const stageDir of ARCHIVE_DIRS_TO_CLEAR) {
    const full = path.join(courseDir, stageDir);
    if (!fs.existsSync(full)) continue;
    for (const f of fs.readdirSync(full)) {
      const fp = path.join(full, f);
      if (fs.statSync(fp).isFile()) { fs.unlinkSync(fp); fileCount++; console.log('  删归档:', stageDir + '/' + f); }
    }
  }
  console.log(`✅ 归档文件删除 ${fileCount} 个（00-课程资料 / 01-教学进度表 / 02-教学设计 保留）`);
} else {
  console.log('⚠ settings 里没有 workspace_root，归档文件未动');
}
console.log('\n完成。重新打开驭课应用即从「课件内容」阶段开始重测（教学设计与进度表原样保留）。');
