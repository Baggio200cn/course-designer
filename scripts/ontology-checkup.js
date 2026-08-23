/**
 * 本体全库体检（P1 立法配套）：对真实库存量数据跑全部不变量，输出结构化报告。
 * 只读（UNC 路径），不修改任何数据——交付前跑一次，"数据健康"从感觉变成报告。
 * 用法：node scripts/ontology-checkup.js [可选: 库文件路径]
 */
const fs = require('fs');
const path = require('path');
const ontology = require(path.join(__dirname, '..', 'src', 'main', 'v2', 'ontology.js'));

const DB_PATH = process.argv[2]
  || '\\\\localhost\\c$\\Users\\Zhaol\\AppData\\Roaming\\驭课 Agent\\course-designer-data.json';

const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
const report = ontology.checkupAll(db);

const nbName = (id) => (db.notebooks || []).find((n) => n.id === id)?.name || id;
console.log(`═══ 驭课本体体检报告 ═══`);
console.log(`扫描产物：${report.checkedArtifacts} 份`);
if (!report.violations.length) {
  console.log('✅ 全部不变量通过——数据健康。');
  process.exit(0);
}
const hard = report.violations.filter((x) => x.level === 'hard');
const soft = report.violations.filter((x) => x.level === 'soft');
console.log(`发现违规：hard ${hard.length} 条 / soft ${soft.length} 条\n`);
for (const x of [...hard, ...soft]) {
  console.log(`[${x.level.toUpperCase()}·${x.inv}] 《${nbName(x.notebookId)}》第${x.lessonNumber || '?'}节 ${x.type} #${x.artifactId}`);
  console.log(`   ${x.message}`);
}
process.exit(hard.length ? 1 : 0);
