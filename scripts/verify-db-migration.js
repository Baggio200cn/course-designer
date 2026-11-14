#!/usr/bin/env node
'use strict';
/**
 * verify-db-migration.js — JSON 库 → Postgres 迁移的反向对账门禁（账本改造 批 1 · 2026-09-07）
 *
 * 做法：用 db-simple 真造一个 JSON 库（每个集合都有数据，含 ad-hoc 的 sessions / globalState /
 *   schoolPresets / settings），跑 migrate-json-to-pg 导进 pglite://memory，再反向导出，逐字段比较；
 *   然后用 db-pg 适配器把迁进去的数据读出来，和 db-simple 读出来的比——迁完不但"存得一样"，
 *   还要"读得一样"。另验：租户非空拒绝覆盖、--replace 语义、坏 id 记录被点名。
 *
 * 判据：全部 ✓ 且退出码 0。零外部依赖（pglite 内存库）。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

// electron 替身（db-simple 顶部经宿主适配层 host/electron 取 app；2026-09-30 第 3 批 electron 包已卸载，改为注册宿主）
const tmpRoot = path.join(os.tmpdir(), 'yuke-db-mig-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
fs.mkdirSync(tmpRoot, { recursive: true });
process.env.ELECTRON_USER_DATA = tmpRoot;
const electronStub = { app: { getPath: () => tmpRoot, isPackaged: false } };
require(path.join(ROOT, 'src/main/host/electron')).__setHost(electronStub);

const DatabaseManager = require(path.join(ROOT, 'src/main/database/db-simple.js'));
const DatabaseManagerPg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
const mig = require(path.join(ROOT, 'scripts/deploy/migrate-json-to-pg.js'));

const tick = () => new Promise((r) => setTimeout(r, 2));

async function seed(db) {
  const nb1 = await db.createNotebook({ name: '迁移测试课 A', totalHours: 32, hoursPerSession: 2, minutesPerHour: 45, school: '示范职业学院', courseMaterials: [{ name: '课标.docx', text: '课程标准正文' }] });
  await tick();
  const nb2 = await db.createNotebook({ name: '迁移测试课 B', totalHours: 16 });
  await tick();
  await db.createFramework(nb1.id, { modules: [{ name: 'M1' }] }); await tick();
  await db.createFramework(nb1.id, { modules: [{ name: 'M1' }, { name: 'M2' }] }); await tick();
  await db.createModule(nb1.id, { moduleNumber: 1, name: '模块一', hours: 8, objectives: ['o1'] }); await tick();
  await db.replaceModules(nb2.id, [{ moduleNumber: 1, name: 'B1', hours: 4 }, { moduleNumber: 2, name: 'B2', hours: 4 }]); await tick();
  for (const ln of [1, 2, 3]) {
    await db.createArtifact({ notebookId: nb1.id, type: 'design_doc', stage: 'design', content: { lessonMeta: { lessonNumber: ln, topic: `主题${ln}` }, teachingObjectives: { knowledge: ['k'] } }, metadata: { lessonNumber: ln, topic: `主题${ln}` }, status: 'confirmed', confirmed: true }); await tick();
    await db.createArtifact({ notebookId: nb1.id, type: 'ppt_outline', stage: 'ppt', content: { pptPages: [{ pageNumber: 1, title: '封面' }, { pageNumber: 2, title: '知识页', _lessonNumber: ln }] }, metadata: { lessonNumber: ln } }); await tick();
    await db.createArtifact({ notebookId: nb1.id, type: 'lecture_final', stage: 'lecture', content: { finalScript: '教师讲述：正文。'.repeat(20) }, metadata: { lessonNumber: ln }, status: 'confirmed', confirmed: true }); await tick();
  }
  const arts = await db.listArtifacts({ notebookId: nb1.id });
  await db.updateArtifact(arts[0].id, { dirty: true, dirtyReason: 'upstream changed' }); await tick();
  await db.updateArtifact(arts[1].id, { status: 'deleted', confirmed: false }); await tick();
  await db.markDownstreamDirty(nb1.id, 'design', 'design-confirmed'); await tick();
  const op = await db.createOperation({ notebookId: nb1.id, stage: 'ppt', action: 'generate', input: { a: 1, nested: { b: [1, 2] } }, output: { ok: true, count: 3 } }); await tick();
  await db.updateOperation(op.id, { status: 'completed', finishedAt: new Date().toISOString() }); await tick();
  await db.compressOperationDetail(op.id); await tick();
  for (let i = 0; i < 12; i++) { await db.createBackendEvent({ notebookId: nb1.id, scope: 'stage', type: 'artifact-updated', stage: 'ppt', payload: { i } }); await tick(); }
  await db.saveTeachingSchedule(nb1.id, { rows: [{ session: 1, topic: '主题1', hours: 2 }, { session: 2, topic: '主题2', hours: 2 }] }); await tick();
  await db.upsertWorkflowState(nb1.id, { currentStage: 'ppt', unlockedStages: ['material', 'schedule', 'design', 'ppt'], currentArtifactRefs: { design: arts[0].id } }); await tick();
  const res = await db.createResource({ name: '素材.md', originalName: '素材.md', type: 'doc', notebookId: nb1.id, storagePath: 'D:/x/素材.md', size: 12, tags: ['模块:1'] }); await tick();
  await db.addResourceTags(res.id, ['案例', '数据']); await tick();
  await db.upsertResourceByStoragePath({ name: '图.png', originalName: '图.png', type: 'image', notebookId: nb2.id, storagePath: 'D:/x/图.png', size: 99 }); await tick();
  await db.saveApiKey('ark', 'sk-test-key'); await tick();
  await db.saveSetting('theme', 'dark'); await tick();
  await db.saveSetting('layout', { cols: 3, expert: false }); await tick();
  await db.saveAgentMemory({ notebookId: nb1.id, summary: '记忆1', keywords: ['a'] }); await tick();
  await db.saveAgentMemory({ notebookId: nb2.id, summary: '记忆2', keywords: ['b'] }); await tick();
  await db.saveAgentPauseState({ notebookId: nb1.id, stage: 'ppt', reason: '等待老师', details: { x: 1 }, suggestions: ['s'] }); await tick();
  for (let i = 0; i < 5; i++) { await db.createGenerationAudit({ id: `ga_${i}`, notebookId: nb1.id, stage: 'ppt', createdAt: new Date(Date.now() + i).toISOString(), promptHash: 'h' + i }); await tick(); }
  await db.switchActiveLesson(nb1.id, 2); await tick();
  await db.setActiveArtifact(nb1.id, 'report', 12345); await tick();
  await db.replaceSchoolPresets([{ id: 'sp_1', name: '示范职业学院', hoursPerSession: 2, minutesPerHour: 45, usedCount: 3 }]); await tick();
  await db.setGlobalState('_recoverable', [{ id: arts[1].id, type: 'ppt_outline' }]); await tick();
  await db.setGlobalState('_recoverableUpdatedAt', new Date().toISOString()); await tick();
  return { nb1, nb2 };
}

(async () => {
  console.log('\n═══ verify-db-migration · JSON → Postgres 迁移反向对账 ═══\n');
  const originalNow = Date.now;
  const originalRandom = Math.random;
  const db = new DatabaseManager();
  try {
    Date.now = () => 1000;
    Math.random = () => 0;
    const first = db.createArtifact({ type: 'collision-probe' });
    const second = db.createArtifact({ type: 'collision-probe' });
    if (first.id === second.id) throw new Error('同一毫秒创建的产物 ID 重复');
    const probeData = db._readData();
    probeData.artifacts = probeData.artifacts.filter(item => item.type !== 'collision-probe');
    db._writeData(probeData);
  } finally {
    Date.now = originalNow;
    Math.random = originalRandom;
  }
  const { nb1, nb2 } = await seed(db);
  const jsonPath = db.dbPath;
  const data = mig.loadJson(jsonPath);
  const { counts, problems } = mig.inspect(data);
  ok(problems.length === 0, `源库清点无坏记录（${Object.entries(counts).map(([k, n]) => k + '=' + n).join(' ')}）`);
  ok(counts.artifacts === 9 && counts.notebooks === 2 && counts.backendEvents === 12 && counts.sessions === 1 && counts.schoolPresets === 1 && counts.globalState === 2, '源库每个集合都有数据（覆盖全部 15 张表）');

  // 1) 迁移 + 反向对账
  const tenant = 'mig-test';
  await mig.migrateData(data, tenant, { replace: true });
  const back = await mig.exportTenant(tenant);
  const diffs = mig.compare(data, back);
  ok(diffs.length === 0, `反向导出与源文件逐字段相等（差异 ${diffs.length}）`);
  diffs.slice(0, 10).forEach((d) => console.log('      · ' + d));

  // 2) 迁进去的数据，适配器读出来要和 db-simple 读出来一样
  const pg = DatabaseManagerPg.fromTenant(tenant);
  const norm = (v) => mig.normalize(v);
  const same = async (label, a, b) => ok(JSON.stringify(norm(a)) === JSON.stringify(norm(b)), label);
  await same('getAllNotebooks 一致', await db.getAllNotebooks(), await pg.getAllNotebooks());
  await same('getNotebookById 一致（含 teachingSchedule / courseMaterials）', await db.getNotebookById(nb1.id), await pg.getNotebookById(nb1.id));
  await same('listArtifacts 顺序与内容一致', await db.listArtifacts({ notebookId: nb1.id }), await pg.listArtifacts({ notebookId: nb1.id }));
  await same('getLatestArtifact(design_doc) 一致', await db.getLatestArtifact(nb1.id, 'design_doc', 'design'), await pg.getLatestArtifact(nb1.id, 'design_doc', 'design'));
  await same('getCurrentFramework 一致', await db.getCurrentFramework(nb1.id), await pg.getCurrentFramework(nb1.id));
  await same('getModulesByNotebook 一致', await db.getModulesByNotebook(nb2.id), await pg.getModulesByNotebook(nb2.id));
  await same('listOperations 一致（含压缩后的 _compressed）', await db.listOperations({ notebookId: nb1.id }), await pg.listOperations({ notebookId: nb1.id }));
  await same('listBackendEvents(limit 5) 一致', await db.listBackendEvents({ notebookId: nb1.id, limit: 5 }), await pg.listBackendEvents({ notebookId: nb1.id, limit: 5 }));
  await same('getWorkflowState 一致', await db.getWorkflowState(nb1.id), await pg.getWorkflowState(nb1.id));
  await same('listResources 一致', await db.listResources({ notebookId: nb1.id }), await pg.listResources({ notebookId: nb1.id }));
  await same('listResourceTags 一致', await db.listResourceTags(nb1.id), await pg.listResourceTags(nb1.id));
  await same('getApiKey 一致（base64 存、明文读）', await db.getApiKey('ark'), await pg.getApiKey('ark'));
  await same('getSetting(对象值) 一致', await db.getSetting('layout'), await pg.getSetting('layout'));
  await same('getAgentMemories 一致', await db.getAgentMemories(), await pg.getAgentMemories());
  await same('getAgentPauseState 一致', await db.getAgentPauseState(nb1.id), await pg.getAgentPauseState(nb1.id));
  await same('listGenerationAudit 一致', await db.listGenerationAudit(nb1.id), await pg.listGenerationAudit(nb1.id));
  await same('getSessionContext 一致', await db.getSessionContext(nb1.id), await pg.getSessionContext(nb1.id));
  await same('listSchoolPresets 一致', await db.listSchoolPresets(), await pg.listSchoolPresets());
  await same('getGlobalState(_recoverable) 一致', await db.getGlobalState('_recoverable'), await pg.getGlobalState('_recoverable'));

  // 3) 迁完还能正常写：确认一份产物、脏标传播
  const target = (await pg.listArtifacts({ notebookId: nb1.id, type: 'ppt_outline', stage: 'ppt' })).find((a) => a.status !== 'deleted');
  const updated = await pg.updateArtifact(target.id, { confirmed: true, status: 'confirmed' });
  ok(updated.confirmed === true && updated.lockedByUser === true && updated.dirty === false, '迁完可写：确认产物 → confirmed/lockedByUser/清脏');
  // 种数据时已从 design 传播过一次脏标（lecture 已 dirty），先清一份再传播，affected 才有意义
  const lec = (await pg.listArtifacts({ notebookId: nb1.id, type: 'lecture_final', stage: 'lecture' }))[0];
  await pg.clearArtifactDirty(lec.id);
  const dd = await pg.markDownstreamDirty(nb1.id, 'ppt', 'ppt-confirmed');
  ok(dd.affected >= 1 && dd.downstreamStages.includes('lecture'), `迁完可写：脏标传播 affected=${dd.affected}`);

  // 4) 安全语义
  let refused = '';
  try { await mig.migrateData(data, tenant, {}); } catch (e) { refused = e.message; }
  ok(/拒绝覆盖/.test(refused), '租户非空且无 --replace → 拒绝（' + refused.slice(0, 40) + '）');
  const again = await mig.migrateData(data, tenant, { replace: true });
  ok(again.counts.artifacts === 9 && mig.compare(data, await mig.exportTenant(tenant)).length === 0, '--replace 清掉重导后仍逐字段相等（幂等）');
  const bad = JSON.parse(JSON.stringify(data));
  bad.artifacts.push({ id: 'not-a-number', notebookId: nb1.id, type: 'x' });
  bad.workflowStates.push({ notebookId: nb1.id, currentStage: 'dup' });
  const insp = mig.inspect(bad);
  ok(insp.problems.length === 2 && /artifacts\[9\] id 不是安全整数/.test(insp.problems[0]) && /notebookId 重复/.test(insp.problems[1]), '坏 id / 重复 workflow 被点名（' + insp.problems.length + ' 条）');
  let forced = '';
  try { await mig.migrateData(bad, tenant, { replace: true }); } catch (e) { forced = e.message; }
  ok(/进不了库/.test(forced), '有坏记录且无 --force → 拒绝整体导入（不带病上库）');
  const f = await mig.migrateData(bad, tenant, { replace: true, force: true });
  ok(Array.isArray(f.counts._skipped) && f.counts._skipped.length === 2 && (await pg.listArtifacts({ notebookId: nb1.id })).length === 9, '--force 只跳过坏记录，其余照导');

  // 5) 服务器布局扫描
  const root = path.join(tmpRoot, 'data-root');
  fs.mkdirSync(path.join(root, 'users', 'YK-AAAA', 'userData'), { recursive: true });
  fs.mkdirSync(path.join(root, 'users', 'YK-EMPTY'), { recursive: true });
  fs.copyFileSync(jsonPath, path.join(root, 'users', 'YK-AAAA', 'userData', 'course-designer-data.json'));
  const found = mig.listTenantFiles(root);
  ok(found.length === 1 && found[0].tenant === 'YK-AAAA', '服务器布局扫描：只认有 JSON 库的用户目录');
  ok(fs.readFileSync(jsonPath, 'utf8') === JSON.stringify(data), '源 JSON 文件全程只读未被改动');

  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  await DatabaseManagerPg.closeAll();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
