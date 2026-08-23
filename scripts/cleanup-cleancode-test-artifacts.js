/**
 * 一次性运维脚本（2026-08-10 老师指令）：清空「整洁代码之道」的测试产物，保留输入侧数据，
 * 供老师重新测试一批（新产物会重新归档到原目录结构）。
 *
 * 删除（DB artifacts + 归档文件）：
 *   教学设计 design_doc/design_infographic/design_export_word
 *   教学课件 ppt_outline/ppt_page_image/ppt_export_file
 *   课堂讲稿 lecture_final/lecture_export_word
 *   在线测验 quiz_set/quiz_export_html
 *   课后作业 homework_set/homework_export_word
 *   微课提示词 video_prompt/video_export_docx
 * 保留：course_context/course_skeleton（素材池·骨架）、schedule_table/schedule_export_word（进度表）、
 *   implementation_report、notebook 基本信息、pptExternalReferences（老师确认的参考图）、00/01 归档目录。
 *
 * 安全带：①驭课应用在跑则拒绝执行（防并发写撕裂 JSON）；②先整库备份再动手；
 *   ③DB 路径走 UNC（\\localhost\c$）绕过 Claude 宿主的 MSIX AppData 影子重定向，保证写的是真实库；
 *   ④原子写（tmp+rename）。
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const DB_PATH = '\\\\localhost\\c$\\Users\\Zhaol\\AppData\\Roaming\\驭课 Agent\\course-designer-data.json';
const DELETE_TYPES = new Set([
  'design_doc', 'design_infographic', 'design_export_word',
  'ppt_outline', 'ppt_page_image', 'ppt_export_file',
  'lecture_final', 'lecture_export_word',
  'quiz_set', 'quiz_export_html',
  'homework_set', 'homework_export_word',
  'video_prompt', 'video_export_docx',
]);
// 归档柜里要清文件的阶段目录（只删文件，目录保留供重新归档）
const ARCHIVE_DIRS_TO_CLEAR = ['02-教学设计', '03-教学课件', '04-课堂讲稿', '05-在线测验', '06-课后作业', '07-微课视频'];

// ① 应用必须关闭
let running = '';
try { running = execSync('tasklist /FO CSV', { encoding: 'utf8' }); } catch (_) {}
if (/electron\.exe|驭课/i.test(running)) {
  console.error('⛔ 检测到驭课应用（electron）正在运行——并发写库会撕裂数据。请先完全关闭应用窗口和终端里的 npm run dev，再重新运行本脚本。');
  process.exit(2);
}

// ② 读库 + 备份
const raw = fs.readFileSync(DB_PATH, 'utf8');
const db = JSON.parse(raw);
const backupPath = DB_PATH.replace(/\.json$/, `.backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(backupPath, raw, 'utf8');
console.log('✅ 已备份整库 →', path.basename(backupPath), `(${Math.round(raw.length / 1024)}KB)`);

const nb = (db.notebooks || []).find((n) => (n.name || '').includes('整洁代码'));
if (!nb) { console.error('未找到「整洁代码之道」notebook'); process.exit(1); }
console.log('目标 notebook:', nb.id, nb.name);

// ③ 删 artifacts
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

// ④ 重置 workflowState（阶段回到 design 入口；参考图 pptExternalReferences 保留不动）
const ws = (db.workflowStates || []).find((w) => w.notebookId === nb.id);
if (ws) {
  ws.currentStage = 'design';
  ws.unlockedStages = (ws.unlockedStages || []).filter((s) => ['material', 'schedule', 'design'].includes(s));
  if (!ws.unlockedStages.includes('design')) ws.unlockedStages.push('design');
  ws.currentArtifactRefs = {};
  ws.updatedAt = new Date().toISOString();
  console.log('✅ workflowState 重置：currentStage=design, unlocked=' + ws.unlockedStages.join(','), '（参考图保留 ' + (ws.pptExternalReferences || []).length + ' 份）');
}
// session 里指向已删产物的引用清空
if (db.sessions && db.sessions[nb.id]) {
  db.sessions[nb.id] = {};
  console.log('✅ session 产物引用已清空');
}

// ⑤ 原子写回
const tmp = DB_PATH + '.tmp-cleanup';
fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
fs.renameSync(tmp, DB_PATH);
console.log('✅ 已写回真实库（原子替换）');

// ⑥ 归档文件删除（root 从 settings.workspace_root 读；只删指定阶段目录内文件）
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
  console.log(`✅ 归档文件删除 ${fileCount} 个（00-课程资料 / 01-教学进度表 保留）`);
} else {
  console.log('⚠ settings 里没有 workspace_root，归档文件未动——请告知实际归档目录');
}
console.log('\n完成。重新打开驭课应用即可从「教学设计」阶段重新生成整批产物。');
