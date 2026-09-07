/**
 * verify-migrations-runner-v8.js — v4.3.3 Codex Round 10 P0
 *
 * 验证 src/main/migrations/runner.js 真实跑通：
 *   1. 临时 DB 构造老数据（framework workflowState / micro_video_plan / 缺 schemaVersion 的 artifact）
 *   2. 调 runMigrations(db, { migrationDir, log }) 真实执行 001-004
 *   3. 断言：
 *      a) data.migrations 数组追加了 4 条记录
 *      b) workflowState framework → schedule
 *      c) micro_video_plan → video_prompt（_legacyType 保留）
 *      d) 所有 artifact 补 schemaVersion=1 + dirty=false
 *      e) notebook.currentStage=framework → schedule
 *   4. 跑两次：第二次 skipped（幂等性）
 *
 * 这覆盖了上一轮 Codex 第 7 轮 #1 真实使用路径 bug。
 */

'use strict';

(async () => {
const fs = require('fs');
const path = require('path');
const os = require('os');

let pass = 0;
let fail = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    pass += 1;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
    failures.push({ name, error: err.message });
    fail += 1;
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

console.log('\n═══ verify-migrations-runner-v8 · v4.3.3 真实执行链路验证 ═══\n');

// ── 构造临时 DB ────────────────────────────────────────────────────────
const tmpDb = path.join(os.tmpdir(), `migration-runner-test-${Date.now()}.json`);
const fakeData = {
  notebooks: [
    { id: 1, name: 'A', currentStage: 'framework' },
    { id: 2, name: 'B', currentStage: 'schedule' },
  ],
  workflowStates: [
    { notebookId: 1, currentStage: 'framework', unlockedStages: ['framework', 'schedule'] },
    { notebookId: 2, currentStage: 'schedule', unlockedStages: ['schedule', 'design'] },
  ],
  artifacts: [
    {
      id: 100, notebookId: 1, type: 'design_doc', stage: 'design',
      content: { topic: 'A', _legacy: true },
      // 缺 schemaVersion, dirty, status, confirmed
    },
    {
      id: 101, notebookId: 1, type: 'micro_video_plan', stage: 'video',
      content: { duration: 75 },
    },
    {
      id: 102, notebookId: 1, type: 'design_doc', stage: 'design',
      content: { topic: 'old version', size: 500 },
      status: 'deleted',  // 可恢复
    },
    {
      id: 103, notebookId: 2, type: 'ppt_outline', stage: 'ppt',
      content: { pages: [{ pageNumber: 1, title: 'A' }] },
      confirmed: true, status: 'confirmed',
    },
    {
      // migration 006：已导入讲稿，metadata.lessonNumber=1(正文历史值)，但文件名是第8节
      id: 104, notebookId: 2, type: 'lecture_final', stage: 'lecture',
      title: 'B-正式讲稿',
      content: { finalScript: '正文写第1节...'.repeat(20), instruction: '导入自现有讲稿文件：服装快闪店与市集-第8节·快闪店运营策略.docx' },
      metadata: { lessonNumber: 1 },
      confirmed: true, status: 'confirmed',
    },
    {
      // migration 007：非导入讲稿，metadata.topic 空，正文有"第9节·主题·课堂讲稿"
      id: 105, notebookId: 2, type: 'lecture_final', stage: 'lecture',
      title: 'B-正式讲稿',
      content: { finalScript: '服装产品传播 · 第9节 · 三元聚焦从大观园到网红店 · 课堂讲稿\n模块1...'.repeat(10) },
      metadata: {},
      confirmed: true, status: 'confirmed',
    },
  ],
  migrations: [],
  globalState: {},
  settings: { app_version: '4.3.3' },
};
fs.writeFileSync(tmpDb, JSON.stringify(fakeData), 'utf8');

// 创建一个 minimal stub db（实现 _readData / _writeData）
const stubDb = {
  _readData: () => JSON.parse(fs.readFileSync(tmpDb, 'utf8')),
  _writeData: (d) => fs.writeFileSync(tmpDb, JSON.stringify(d, null, 2), 'utf8'),
};

// ── 1. runner.js 存在且 export runMigrations ─────────────────────────
console.log('【1】runner.js 模块结构');
await test('runner.js 文件存在', () => {
  const runnerPath = path.resolve(__dirname, '..', 'src', 'main', 'migrations', 'runner.js');
  assert(fs.existsSync(runnerPath), 'src/main/migrations/runner.js 不存在');
});
await test('runner.js export runMigrations 函数', () => {
  const runner = require(path.resolve(__dirname, '..', 'src', 'main', 'migrations', 'runner.js'));
  assert(typeof runner.runMigrations === 'function', 'runner.runMigrations 不是函数');
});

// ── 2. 首次跑 ───────────────────────────────────────────────────────
console.log('\n【2】首次 runMigrations 真实执行');
const { runMigrations } = require(path.resolve(__dirname, '..', 'src', 'main', 'migrations', 'runner.js'));
const migrationDir = path.resolve(__dirname, '..', 'src', 'main', 'migrations');
const silentLog = { log: () => {}, warn: () => {}, error: () => {} };
let firstResult;
await test('runner 不报错执行', () => {
  firstResult = runMigrations(stubDb, { migrationDir, log: silentLog });
  assert(firstResult, 'runMigrations 返回空');
  assert(firstResult.success === true, `success 应 true，实际：${firstResult.success}`);
});
await test('runner 至少扫描到 5 个 migration（001-005，含 metadata.lessonNumber 回填）', () => {
  // v4.3.3 Codex 审计第1轮：新增 005-backfill-metadata-lessonnumber，total 从 4 → 5
  assert(firstResult.total >= 5, `total 应 >= 5，实际：${firstResult.total}`);
});
await test('首次全部执行（executed === total, skipped=0）', () => {
  // 改为动态：首次跑全新 db 时所有 migration 都应 executed（未来加 migration 不用改这条）
  assert(firstResult.executed === firstResult.total, `executed 应 === total(${firstResult.total})，实际：${firstResult.executed}`);
  assert(firstResult.skipped === 0, `skipped 应 0，实际：${firstResult.skipped}`);
  assert(firstResult.failed === 0, `failed 应 0，实际：${firstResult.failed}`);
});

// ── 3. 断言 DB 被正确改造 ───────────────────────────────────────────
console.log('\n【3】DB 数据规范化（关键 P0 验证）');
const dbAfter = stubDb._readData();

await test('data.migrations 数组追加了 ≥ 4 条记录', () => {
  assert(Array.isArray(dbAfter.migrations), 'migrations 不是数组');
  assert(dbAfter.migrations.length >= 4, `migrations 长度应 >= 4，实际：${dbAfter.migrations.length}`);
});
await test('notebooks.currentStage framework → schedule (migration 004)', () => {
  const a = dbAfter.notebooks.find(n => n.id === 1);
  assert(a.currentStage === 'schedule', `notebook A 应是 schedule，实际：${a.currentStage}`);
  assert(a._legacyCurrentStage === 'framework', 'A 应保留 _legacyCurrentStage 标记');
});
await test('workflowStates framework → schedule (migration 003)', () => {
  const w = dbAfter.workflowStates.find(w => w.notebookId === 1);
  assert(w.currentStage === 'schedule', `workflow 应 schedule，实际：${w.currentStage}`);
  assert(!w.unlockedStages.includes('framework'), 'unlockedStages 仍含 framework');
});
await test('artifact micro_video_plan → video_prompt (migration 003)', () => {
  const a = dbAfter.artifacts.find(a => a.id === 101);
  assert(a.type === 'video_prompt', `type 应 video_prompt，实际：${a.type}`);
  assert(a._legacyType === 'micro_video_plan', '应保留 _legacyType 标记');
});
await test('所有 artifact 补齐 schemaVersion=1 + dirty=false (migration 003)', () => {
  dbAfter.artifacts.forEach(a => {
    assert(a.schemaVersion === 1, `artifact ${a.id} schemaVersion 应 1，实际：${a.schemaVersion}`);
    assert(a.dirty === false, `artifact ${a.id} dirty 应 false，实际：${a.dirty}`);
  });
});
await test('导入讲稿按文件名回填 lessonNumber/topic (migration 006)', () => {
  // 老数据 metadata.lessonNumber=1（正文历史值），文件名是"第8节·快闪店运营策略" → 应被改为 8
  const a = dbAfter.artifacts.find(a => a.id === 104);
  assert(a.metadata.lessonNumber === 8, `第8节文件名应回填 lessonNumber=8，实际：${a.metadata.lessonNumber}`);
  assert(String(a.metadata.topic || '').includes('快闪店'), `topic 应从文件名补齐，实际："${a.metadata.topic}"`);
});
await test('非导入讲稿从正文回填 topic/lessonNumber (migration 007)', () => {
  // metadata.topic 空、正文有"第9节·三元聚焦…·课堂讲稿" → 回填 lessonNumber=9 + topic
  const a = dbAfter.artifacts.find(a => a.id === 105);
  assert(a.metadata.lessonNumber === 9, `应从正文回填 lessonNumber=9，实际：${a.metadata.lessonNumber}`);
  assert(String(a.metadata.topic || '').includes('三元聚焦'), `topic 应从正文补齐（不再"未命名"），实际："${a.metadata.topic}"`);
});

// ── 4. 幂等性：第二次跑全 skipped ─────────────────────────────────────
console.log('\n【4】幂等性 · 第二次跑全 skipped');
let secondResult;
await test('第二次 runMigrations 不报错', () => {
  secondResult = runMigrations(stubDb, { migrationDir, log: silentLog });
});
await test('第二次跑 skipped >= 4（不重复执行）', () => {
  assert(secondResult.skipped >= 4, `skipped 应 >= 4，实际：${secondResult.skipped}`);
  assert(secondResult.executed === 0, `executed 应 0，实际：${secondResult.executed}`);
});

// ── 5. db 不可用时降级 ─────────────────────────────────────────────
console.log('\n【5】db 缺失时降级（不抛错）');
await test('db=null 时 runner 返回 error 不抛异常', () => {
  const r = runMigrations(null, { migrationDir, log: silentLog });
  assert(r.success === false, 'success 应 false');
  assert(/db unavailable|unavailable/i.test(r.error || ''), '应有 db unavailable 错误');
});
await test('db 缺 _readData 时视为非 JSON 后端：平静跳过、不算失败（批 1：Postgres 适配器没有整库 JSON）', () => {
  const r = runMigrations({ notExist: true }, { migrationDir, log: silentLog });
  assert(r.success === true && r.executed === 0 && r.failed === 0, 'success 应 true 且 0 执行 0 失败');
  // 线上 2026-09-07 22:14 实况：db-pg 的 _readData 是「调用即抛」的方法，typeof 判不出 → 9 个迁移全跑全失败。按 kind 判。
  const r2 = runMigrations({ kind: 'pg', _readData() { throw new Error('gone'); } }, { migrationDir, log: silentLog });
  assert(r2.success === true && r2.failed === 0 && r2.note === 'non-json backend', 'db-pg（kind=pg，_readData 调用即抛）也应平静跳过，不能 9 个全失败');
  assert(r.note === 'non-json backend', '应标明 non-json backend');
});

// ── 6. index.js 真把 runner 接进 db init 后 ─────────────────────────
console.log('\n【6】index.js 集成（防回归）');
const indexSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'index.js'), 'utf8');
await test('index.js require migrations/runner', () => {
  assert(/require\(['"]\.\/migrations\/runner['"]\)/.test(indexSrc), 'index.js 没 require runner');
});
await test('index.js 调 runMigrations 在 db = new DatabaseManager() 之后', () => {
  const dbInitIdx = indexSrc.search(/db\s*=\s*new\s+DatabaseManager/);
  const runMigIdx = indexSrc.search(/runMigrations\s*\(/);
  assert(dbInitIdx >= 0, '找不到 db = new DatabaseManager()');
  assert(runMigIdx >= 0, '找不到 runMigrations() 调用');
  assert(runMigIdx > dbInitIdx,
    `runMigrations 必须在 db init 之后 · dbInit@${dbInitIdx}, runMig@${runMigIdx}`);
});
await test('index.js 内联 migration scan 旧代码已移除', () => {
  // 旧的代码片段：if (fs.existsSync(migrationDir)) { migrationFiles.forEach... }
  const lines = indexSrc.split('\n');
  // 寻找 "migrationFiles.forEach" 不应再出现（已挪到 runner.js）
  const offending = lines.filter(l => /migrationFiles\s*\.\s*forEach/.test(l));
  assert(offending.length === 0, `index.js 仍含内联 migration 扫描代码：${offending.join(' | ')}`);
});

// ── 7. D7 防回归（2026-07-13 v4.5.0 版本测试）：confirmed 双字段语义 ─────────
console.log('\n【7】D7·markArtifactConfirmed（confirmed 双字段一步写齐）');
await test('db.markArtifactConfirmed 一步写齐 confirmed+status', async () => {
  const DatabaseManager = require(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js'));
  const db = new DatabaseManager();
  const tmpDb7 = path.join(os.tmpdir(), `d7-confirm-test-${Date.now()}.json`);
  fs.writeFileSync(tmpDb7, JSON.stringify({
    notebooks: [{ id: 1, name: 'T' }],
    artifacts: [{ id: 900, notebookId: 1, type: 'quiz_set', stage: 'quiz', content: {}, status: 'generated', confirmed: false }],
    workflowStates: [],
  }), 'utf8');
  db.dbPath = tmpDb7;
  assert(typeof db.markArtifactConfirmed === 'function', 'markArtifactConfirmed 不存在');
  const a = await db.markArtifactConfirmed(900);
  assert(a.confirmed === true, 'confirmed 未置 true');
  assert(a.status === 'confirmed', `status 应为 confirmed，实际 ${a.status}`);
  try { fs.unlinkSync(tmpDb7); } catch (_) {}
});
await test('契约语义防松动：confirmed=true 但 status=generated 不得视为已确认', () => {
  const contracts = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  const unlocked = contracts.computeUnlockedStages([
    { id: 1, type: 'schedule_table', stage: 'schedule', confirmed: true, status: 'confirmed' },
    { id: 2, type: 'design_doc', stage: 'design', confirmed: true, status: 'generated' },
  ]);
  assert(unlocked.includes('design'), 'design 应解锁（schedule 已确认）');
  assert(!unlocked.includes('ppt'), 'status=generated 不该被当成已确认（D7 双字段语义）');
});

// 清理临时文件
try { fs.unlinkSync(tmpDb); } catch (_) {}

console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
if (fail > 0) {
  console.log('\n失败列表：');
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f.name}\n     ${f.error}`));
  process.exit(1);
}
process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
