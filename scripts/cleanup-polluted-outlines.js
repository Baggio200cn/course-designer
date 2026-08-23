/**
 * 一次性数据修复（2026-08-14 确认边界洞事故）：删除被"空节确认"污染的 ppt_outline。
 * 事故：老师被自动跳进未生成课件的节点了确认 → 反污染过滤 0 命中静默放行 →
 *   全课聚合整包写入空节并滚雪球（第4节65页 / 第5节130页 / 第7节260页）。
 * 修复：删除第 4/5/7 节的污染 artifact（第4节真实 8 页已被覆盖、无法可靠还原，重新生成
 *   约 2 分钟；第5/7节从未真正生成过，纯污染）。第 1/2/3/6/10 节真实数据不动。
 * 安全带：应用在跑拒绝执行；整库备份；原子写。
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const DB_PATH = '\\\\localhost\\c$\\Users\\Zhaol\\AppData\\Roaming\\驭课 Agent\\course-designer-data.json';
const POLLUTED_LESSONS = new Set([4, 5, 7]);
const PAGE_SANITY_MAX = 40;   // 单节正常 ≤20 页，超 40 一定是聚合污染

let running = '';
try { running = execSync('tasklist /FO CSV', { encoding: 'utf8' }); } catch (_) {}
if (/electron\.exe|驭课/i.test(running)) {
  console.error('⛔ 驭课应用正在运行——请先完全关闭应用，再重新运行本脚本。');
  process.exit(2);
}

const raw = fs.readFileSync(DB_PATH, 'utf8');
const db = JSON.parse(raw);
const backupPath = DB_PATH.replace(/\.json$/, `.backup-pollution-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(backupPath, raw, 'utf8');
console.log('✅ 已备份整库 →', path.basename(backupPath));

const nb = (db.notebooks || []).find((n) => (n.name || '').includes('整洁代码'));
if (!nb) { console.error('未找到 notebook'); process.exit(1); }

const before = db.artifacts.length;
const removed = [];
db.artifacts = db.artifacts.filter((a) => {
  if (a.notebookId !== nb.id || a.type !== 'ppt_outline') return true;
  const ln = Number(a.metadata?.lessonNumber) || 0;
  const pageCount = (a.content?.pptPages || []).length;
  // 双保险：节次在污染清单 且 页数异常才删（防误删将来正常重生成的同节）
  if (POLLUTED_LESSONS.has(ln) && pageCount > PAGE_SANITY_MAX) {
    removed.push(`第${ln}节 outline #${a.id}（${pageCount} 页聚合污染）`);
    return false;
  }
  return true;
});
console.log(`✅ 删除污染 artifact ${before - db.artifacts.length} 份：`);
removed.forEach((r) => console.log('  🗑', r));
if (!removed.length) console.log('  （没有匹配的污染 artifact——可能已清理过）');

// 剩余各节实况
const rest = db.artifacts.filter((a) => a.notebookId === nb.id && a.type === 'ppt_outline');
console.log('✅ 保留的课件：');
rest.forEach((a) => console.log(`  第${a.metadata?.lessonNumber}节 ${(a.content?.pptPages || []).length}页 confirmed=${a.confirmed}`));

const tmp = DB_PATH + '.tmp-fix';
fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
fs.renameSync(tmp, DB_PATH);
console.log('✅ 已原子写回。重启应用后：第1/2/3/6/10节正常；第4节请重新生成一次（约2分钟）。');
