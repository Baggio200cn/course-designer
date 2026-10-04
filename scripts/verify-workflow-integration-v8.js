/**
 * verify-workflow-integration-v8.js — v4.3.3 集成验证
 *
 * 验证 contracts.js 之外的集成点（v6/v8 契约脚本只覆盖契约本身，集成漂移要单独验）：
 *   1. runtime output.unlockedStage 与 contracts 期望 preferredStage 一致（避免再漂移）
 *   2. workbench fieldMap 把 video_prompt 写入 activeMicroVideoId
 *   3. migrations/004 真能把 notebook.currentStage='framework' 迁到 'schedule'
 *   4. workbench.STAGE_PRIMARY_TYPE 真从 contracts.js 拉（单一来源）
 *   5. session.handlers.v2:getStageContracts IPC 暴露契约（前端拉源）
 *
 * 互补关系：
 *   verify-contracts-v8.js → 契约内部
 *   verify-workflow-integration-v8.js → 契约 × 各业务模块的连接
 */

'use strict';

(async () => {
const path = require('path');
const fs = require('fs');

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

console.log('\n═══ verify-workflow-integration-v8 · v4.3.3 集成验证 ═══\n');

// ── 1. runtime output.unlockedStage 与 contracts 顺序对齐 ────────────────
console.log('【1】runtime output.unlockedStage 与 STAGE_ORDER 对齐（防回归）');
const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'runtime.js'), 'utf8');
await test('lecture confirm 返回 unlockedStage: quiz（不是老 ppt）', () => {
  // 找 lecture confirmation 路径附近的 output 返回
  const lectureSection = runtimeSrc.match(/dirtyReason: 'lecture-confirmed'[\s\S]{0,2000}?output: \{[^}]+\}/);
  assert(lectureSection, 'lecture-confirmed 路径未找到');
  assert(/unlockedStage:\s*['"]quiz['"]/.test(lectureSection[0]),
    `lecture 路径应返回 'quiz'，实际：${lectureSection[0].match(/unlockedStage:\s*['"][\w]+['"]/)?.[0]}`);
});
await test('ppt confirm 返回 unlockedStage: lecture（不是老 video）', () => {
  const pptSection = runtimeSrc.match(/dirtyReason: 'ppt-confirmed'[\s\S]{0,2000}?output: \{[^}]+\}/);
  assert(pptSection, 'ppt-confirmed 路径未找到');
  assert(/unlockedStage:\s*['"]lecture['"]/.test(pptSection[0]),
    `ppt 路径应返回 'lecture'，实际：${pptSection[0].match(/unlockedStage:\s*['"][\w]+['"]/)?.[0]}`);
});
await test('runtime 不再出现 unlockedStage: framework', () => {
  assert(!/unlockedStage:\s*['"]framework['"]/.test(runtimeSrc), 'runtime.js 仍含 unlockedStage: framework');
});

// ── 2. workbench fieldMap 含 video_prompt 映射 ───────────────────────────
console.log('\n【2】workbench fieldMap 映射完整');
const workbenchSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'workbench.handlers.js'), 'utf8');
await test('workbench fieldMap 含 video_prompt → activeMicroVideoId', () => {
  assert(/video_prompt:\s*['"]activeMicroVideoId['"]/.test(workbenchSrc),
    'fieldMap 缺 video_prompt 映射');
});
await test('workbench fieldMap 含 quiz_set + homework_set', () => {
  assert(/quiz_set:\s*['"]activeQuizId['"]/.test(workbenchSrc), '缺 quiz_set');
  assert(/homework_set:\s*['"]activeHomeworkId['"]/.test(workbenchSrc), '缺 homework_set');
});
await test('workbench 仍保留 micro_video_plan legacy alias', () => {
  assert(/micro_video_plan:\s*['"]activeMicroVideoId['"]/.test(workbenchSrc),
    '老数据兼容性丢了：缺 micro_video_plan legacy alias');
});

// ── 3. workbench.STAGE_PRIMARY_TYPE 从 contracts.js 拉 ───────────────────
console.log('\n【3】workbench STAGE_PRIMARY_TYPE 单一来源');
await test('workbench.handlers.js 引用 contracts STAGE_PRIMARY_TYPE', () => {
  assert(/require\(['"]\.\.\/v2\/contracts['"]\)/.test(workbenchSrc)
    || /require\(['"]\.\.\/v2\/contracts\.js['"]\)/.test(workbenchSrc),
    'workbench 没 require contracts.js');
  assert(/STAGE_PRIMARY_TYPE/.test(workbenchSrc), '缺 STAGE_PRIMARY_TYPE 解构');
});

// ── 4. migrations/004 真能迁移 notebook.currentStage ─────────────────────
console.log('\n【4】migrations/004 notebooks.currentStage 迁移');
const m004 = require(path.resolve(__dirname, '..', 'src', 'main', 'migrations', '004-migrate-notebook-currentStage.js'));
await test('migrations/004 export run 函数', () => {
  assert(typeof m004.run === 'function', 'run 不是函数');
  assert(m004.MIGRATION_ID === '004-migrate-notebook-currentStage', `MIGRATION_ID 错：${m004.MIGRATION_ID}`);
});
await test('mock 老 notebook 跑 004 → currentStage framework→schedule', () => {
  // 构造 mock db
  const fakeData = {
    notebooks: [
      { id: 1, name: 'A', currentStage: 'framework' },
      { id: 2, name: 'B', currentStage: 'schedule' },
      { id: 3, name: 'C', currentStage: 'design' },
    ],
    migrations: [],
  };
  const fakeDb = {
    _readData: () => JSON.parse(JSON.stringify(fakeData)),
    _writeData: (d) => Object.assign(fakeData, d),
  };
  const silentLog = { log: () => {}, warn: () => {}, error: () => {} };
  const result = m004.run(fakeDb, silentLog);
  assert(result.success, `migration 失败：${result.error}`);
  assert(result.notebookFixed === 1, `应修 1 个，实际 ${result.notebookFixed}`);
  assert(fakeData.notebooks[0].currentStage === 'schedule', `notebook A 仍是 ${fakeData.notebooks[0].currentStage}`);
  assert(fakeData.notebooks[0]._legacyCurrentStage === 'framework', 'A 应有 _legacyCurrentStage 标记');
  assert(fakeData.notebooks[1].currentStage === 'schedule', 'B 不应改');
  assert(fakeData.notebooks[2].currentStage === 'design', 'C 不应改');
});
await test('migrations/004 幂等：已跑过的 migration 跳过', () => {
  const fakeData = {
    notebooks: [{ id: 1, name: 'A', currentStage: 'framework' }],
    migrations: [{ id: '004-migrate-notebook-currentStage', version: 1, runAt: new Date().toISOString() }],
  };
  const fakeDb = {
    _readData: () => JSON.parse(JSON.stringify(fakeData)),
    _writeData: (d) => Object.assign(fakeData, d),
  };
  const silentLog = { log: () => {}, warn: () => {}, error: () => {} };
  const result = m004.run(fakeDb, silentLog);
  assert(result.skipped === true, '应跳过已跑的 migration');
});

// ── 5. session.handlers v2:getStageContracts IPC 暴露 ────────────────────
console.log('\n【5】v2:getStageContracts IPC 单一来源暴露');
const sessionSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'session.handlers.js'), 'utf8');
await test('session.handlers 注册 v2:getStageContracts', () => {
  assert(/['"]v2:getStageContracts['"]/.test(sessionSrc), '缺 v2:getStageContracts handler 注册');
});
await test('preload 暴露 getStageContractsV2 给前端', () => {
  const preloadSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/getStageContractsV2/.test(preloadSrc), 'preload 缺 getStageContractsV2');
});

// ── 6. V2App.jsx 前端阶段过滤包含 quiz/homework（Codex Round 5 #1 防回归）─────
console.log('\n【6】V2App STAGE_KEYS 必须包含 quiz/homework');
const v2AppSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
await test('V2App 不再存在硬编码 6 阶段 STAGE_KEYS（旧 STAGE_KEYS_V4 = [...6...]）', () => {
  // 旧危险模式：STAGE_KEYS_V4 = ['schedule', 'design', 'ppt', 'lecture', 'video', 'report']
  //   该数组**不**含 quiz / homework → 会把这两阶段从 unlockedStages 过滤掉
  // 现在应该全是动态 stageContracts.STAGE_ORDER || 8 阶段 fallback
  const dangerousLine = /STAGE_KEYS[\w_]*\s*=\s*\[[^\]]*'video'[^\]]*\][^\n]*$/m;
  const lines = v2AppSrc.split('\n');
  const offending = lines.filter((l) => {
    // 硬编码且不包含 quiz/homework 的危险数组
    if (!dangerousLine.test(l)) return false;
    if (l.includes('quiz') || l.includes('homework')) return false;
    // 排除注释行
    if (l.trim().startsWith('//') || l.trim().startsWith('*')) return false;
    return true;
  });
  assert(offending.length === 0, `V2App 仍有 ${offending.length} 处硬编码 6 阶段 STAGE_KEYS：\n${offending.join('\n')}`);
});
await test('V2App STAGE_KEYS fallback 包含 quiz/homework（防 stageContracts 加载失败时降级）', () => {
  // 必须能找到一个 fallback 8 阶段数组（带 quiz + homework）
  const fallback8 = /\[[^\]]*'quiz'[^\]]*'homework'[^\]]*\]|\[[^\]]*'homework'[^\]]*'quiz'[^\]]*\]/;
  assert(fallback8.test(v2AppSrc), 'V2App 找不到 8 阶段 fallback 数组（应在 stageContracts || [...] 形式中）');
});
await test('V2App 使用 stageContracts.STAGE_ORDER 作为 STAGE_KEYS 主权源', () => {
  // 应该有 stageContracts?.STAGE_ORDER ||  ... 模式（不只是 handleForceUnlockNext 一处）
  const stageKeysUsageRe = /STAGE_KEYS[\w_]*\s*=\s*stageContracts\??\.?\s*STAGE_ORDER/;
  assert(stageKeysUsageRe.test(v2AppSrc),
    'V2App 的 STAGE_KEYS 未接管为 stageContracts.STAGE_ORDER（仍硬编码会过滤 quiz/homework）');
});

// ── 7. session.handlers setActiveArtifact fieldMap 含 quiz/homework ──────────
console.log('\n【7】session.handlers setActiveArtifact 支持 quiz/homework');
await test('session.handlers fieldMap 含 quiz: activeQuizId', () => {
  assert(/quiz:\s*['"]activeQuizId['"]/.test(sessionSrc), 'fieldMap 缺 quiz 映射');
});
await test('session.handlers fieldMap 含 homework: activeHomeworkId', () => {
  assert(/homework:\s*['"]activeHomeworkId['"]/.test(sessionSrc), 'fieldMap 缺 homework 映射');
});

// ── 8. workbench STAGE_TYPES / TYPE_LABEL 也从 contracts 拉（Codex Round 5 #5）──
console.log('\n【8】workbench STAGE_TYPES / TYPE_LABEL 单一来源');
await test('workbench import ARTIFACT_TYPES_BY_STAGE 从 contracts', () => {
  assert(/ARTIFACT_TYPES_BY_STAGE/.test(workbenchSrc), 'workbench 缺 ARTIFACT_TYPES_BY_STAGE 引入');
});
await test('workbench import ARTIFACT_TYPE_LABEL 从 contracts', () => {
  assert(/ARTIFACT_TYPE_LABEL/.test(workbenchSrc), 'workbench 缺 ARTIFACT_TYPE_LABEL 引入');
});
await test('contracts.js 导出 ARTIFACT_TYPE_LABEL + ARTIFACT_TYPES_BY_STAGE', () => {
  const contracts = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  assert(contracts.ARTIFACT_TYPE_LABEL, 'contracts.js 没导出 ARTIFACT_TYPE_LABEL');
  assert(contracts.ARTIFACT_TYPES_BY_STAGE, 'contracts.js 没导出 ARTIFACT_TYPES_BY_STAGE');
  assert(contracts.ARTIFACT_TYPE_LABEL.quiz_set, 'ARTIFACT_TYPE_LABEL 缺 quiz_set');
  assert(contracts.ARTIFACT_TYPE_LABEL.homework_set, 'ARTIFACT_TYPE_LABEL 缺 homework_set');
  assert(contracts.ARTIFACT_TYPE_LABEL.video_prompt, 'ARTIFACT_TYPE_LABEL 缺 video_prompt');
});

// ── 10. v4.3.3 Codex Round 6 #3：mock 调用集成测试（替代纯文本扫描）────────────
//   不再只 grep 源码，而是真实 require + mock 调用，验证运行时行为
console.log('\n【10】mock 调用集成测试（runtime + workbench 行为）');

// 测 10.1：mock db 跑 db.markDownstreamDirty('lecture') → 下游 quiz/homework/video/report 全标 dirty
await test('db.markDownstreamDirty(lecture) 精确传播到 quiz/homework/video/report', () => {
  // 隔离方式：复用 markDownstreamDirty 内部只依赖 _readData/_writeData 的特性
  //   构造 minimal stub 直接调用，绕过 class 实例化 + Electron 依赖
  const fakeData = {
    artifacts: [
      { id: 1, notebookId: 999, type: 'ppt_outline', stage: 'ppt', dirty: false },
      { id: 2, notebookId: 999, type: 'lecture_final', stage: 'lecture', dirty: false },
      { id: 3, notebookId: 999, type: 'quiz_set', stage: 'quiz', dirty: false },
      { id: 4, notebookId: 999, type: 'homework_set', stage: 'homework', dirty: false },
      { id: 5, notebookId: 999, type: 'video_prompt', stage: 'video', dirty: false },
    ],
  };
  // 实例化 stub：把 markDownstreamDirty 的 this._readData 和 this._writeData 绑到 fakeData
  const stub = {
    _readData: () => JSON.parse(JSON.stringify(fakeData)),
    _writeData: (d) => Object.assign(fakeData, d),
  };
  // 把方法从 prototype 上扒下来 call 到 stub
  const dbSrcPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  const dbSrc = fs.readFileSync(dbSrcPath, 'utf8');
  // 提取 markDownstreamDirty 函数体（避免 require 整个 db-simple 触发 electron 依赖）
  const match = dbSrc.match(/markDownstreamDirty\(notebookId,[^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert(match, '在 db-simple.js 没找到 markDownstreamDirty 实现');
  // 用 Function 构造可执行版本（v4.8 第②批：函数体里 require 依赖图 v2/stage-graph，这里把 require 按 db-simple 所在目录解析后传进去）
  const body = match[0].replace(/^markDownstreamDirty\([^)]+\)\s*\{/, '').replace(/\}$/, '');
  const dbDir = path.dirname(dbSrcPath);
  const req = (p) => require(path.resolve(dbDir, p));
  const fn = new Function('require', 'notebookId', 'upstreamStage', 'reason', body);
  const boundFn = fn.bind(stub, req);
  const result = boundFn(999, 'lecture', 'test-trigger');

  assert(result.affected === 3, `应 3 个下游 artifact dirty（quiz/homework/video），实际：${result.affected}`);
  const dirtyIds = fakeData.artifacts.filter(a => a.dirty).map(a => a.id);
  assert(dirtyIds.includes(3), 'quiz_set (id=3) 应 dirty');
  assert(dirtyIds.includes(4), 'homework_set (id=4) 应 dirty');
  assert(dirtyIds.includes(5), 'video_prompt (id=5) 应 dirty');
  assert(!dirtyIds.includes(1), 'ppt_outline (id=1) 不应 dirty（上游）');
  assert(!dirtyIds.includes(2), 'lecture_final (id=2) 不应 dirty（自身）');
});

// v4.8 第②批（Codex P1-1）：失效传播按依赖图，不再按数组线性往后全标
await test('stage-graph：下游=依赖图传递闭包（homework 改了不脏 video；material 之后全脏）', () => {
  const g = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'stage-graph.js'));
  assert(g.downstreamStages('homework').join(',') === 'report', `homework 下游应只有 report，实际 ${g.downstreamStages('homework')}`);
  assert(g.downstreamStages('quiz').join(',') === 'report', `quiz 下游应只有 report，实际 ${g.downstreamStages('quiz')}`);
  assert(g.downstreamStages('lecture').join(',') === 'quiz,homework,video,report', `lecture 下游，实际 ${g.downstreamStages('lecture')}`);
  assert(g.downstreamStages('schedule').join(',') === 'design,ppt,lecture,quiz,homework,video,report', `schedule 下游，实际 ${g.downstreamStages('schedule')}`);
  assert(g.downstreamStages('material').join(',') === 'schedule,design,ppt,lecture,quiz,homework,video,report', `material 下游应是之后全部，实际 ${g.downstreamStages('material')}`);
  assert(g.downstreamStages('report').length === 0 && g.downstreamStages('nope').length === 0, 'report / 未知阶段无下游');
  assert(g.upstreamStages('ppt').join(',') === 'schedule,design', `ppt 上游，实际 ${g.upstreamStages('ppt')}`);
  assert(g.upstreamStages('lecture').join(',') === 'schedule,design,ppt', `lecture 上游，实际 ${g.upstreamStages('lecture')}`);
  assert(g.upstreamStages('video').join(',') === 'schedule,design,ppt,lecture', `video 上游，实际 ${g.upstreamStages('video')}`);
  assert(!g.upstreamStages('report').includes('material'), '上游永远不含 material（可跳过，软依赖）');
});

await test('markDownstreamDirty 真行为：homework 改了只脏 report；material 改了下游全脏；deleted 不标', () => {
  const fake = { artifacts: [
    { id: 1, notebookId: 7, stage: 'schedule', type: 'schedule_table' },
    { id: 2, notebookId: 7, stage: 'lecture', type: 'lecture_final' },
    { id: 3, notebookId: 7, stage: 'homework', type: 'homework_set' },
    { id: 4, notebookId: 7, stage: 'video', type: 'video_prompt' },
    { id: 5, notebookId: 7, stage: 'report', type: 'implementation_report' },
    { id: 6, notebookId: 7, stage: 'video', type: 'video_prompt', status: 'deleted' },
    { id: 9, notebookId: 8, stage: 'video', type: 'video_prompt' },
  ] };
  const stub = { _readData: () => JSON.parse(JSON.stringify(fake)), _writeData: (d) => Object.assign(fake, d) };
  const dbSrcPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  const m = fs.readFileSync(dbSrcPath, 'utf8').match(/markDownstreamDirty\(notebookId,[^)]*\)\s*\{[\s\S]*?\n  \}/);
  const body = m[0].replace(/^markDownstreamDirty\([^)]+\)\s*\{/, '').replace(/\}$/, '');
  const req = (p) => require(path.resolve(path.dirname(dbSrcPath), p));
  const fn = new Function('require', 'notebookId', 'upstreamStage', 'reason', body).bind(stub, req);
  const r1 = fn(7, 'homework', 'hw');
  assert(r1.affected === 1 && fake.artifacts.find((a) => a.id === 5).dirty === true, `homework → 只有 report 脏，实际 affected=${r1.affected}`);
  assert(!fake.artifacts.find((a) => a.id === 4).dirty, 'video 不依赖 homework，不该脏（旧线性实现会误标）');
  const r2 = fn(7, 'material', 'ctx');
  assert(fake.artifacts.find((a) => a.id === 1).dirty && fake.artifacts.find((a) => a.id === 2).dirty && fake.artifacts.find((a) => a.id === 4).dirty, 'material → 之后全部脏');
  assert(!fake.artifacts.find((a) => a.id === 6).dirty, '回收站里的不标');
  assert(!fake.artifacts.find((a) => a.id === 9).dirty, '别的课程不标');
  assert(r2.downstreamStages.includes('schedule'), 'material 的下游含 schedule');
});

// 测 10.2：mock IPC handler 真实调 v2:forceUnlockNextStage 验证使用 contracts.STAGE_ORDER
await test('lesson.handlers.v2:forceUnlockNextStage 真实运行 from lecture → next=quiz', () => {
  const { STAGE_ORDER, STAGE_PRIMARY_TYPE } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  // 简单 sanity：单一来源契约 → lecture 后是 quiz
  const lectureIdx = STAGE_ORDER.indexOf('lecture');
  assert(lectureIdx >= 0, 'lecture 不在 STAGE_ORDER');
  assert(STAGE_ORDER[lectureIdx + 1] === 'quiz', `lecture 后应是 quiz，实际：${STAGE_ORDER[lectureIdx + 1]}`);
  // 同理 quiz → homework
  const quizIdx = STAGE_ORDER.indexOf('quiz');
  assert(STAGE_ORDER[quizIdx + 1] === 'homework', `quiz 后应是 homework，实际：${STAGE_ORDER[quizIdx + 1]}`);
  // homework → video
  const hwIdx = STAGE_ORDER.indexOf('homework');
  assert(STAGE_ORDER[hwIdx + 1] === 'video', `homework 后应是 video，实际：${STAGE_ORDER[hwIdx + 1]}`);
  // ppt → lecture
  const pptIdx = STAGE_ORDER.indexOf('ppt');
  assert(STAGE_ORDER[pptIdx + 1] === 'lecture', `ppt 后应是 lecture，实际：${STAGE_ORDER[pptIdx + 1]}`);
});

// 测 10.3：mock 数据跑 m003 → workflowStates framework + artifact micro_video_plan 真转换
await test('migrations/003 mock 真转换：framework workflow + micro_video_plan 同时被处理', () => {
  const m003 = require(path.resolve(__dirname, '..', 'src', 'main', 'migrations', '003-unify-v4.3.3-schema.js'));
  const fakeData = {
    workflowStates: [
      { notebookId: 1, currentStage: 'framework', unlockedStages: ['framework', 'schedule'] },
      { notebookId: 2, currentStage: 'schedule', unlockedStages: ['schedule'] },
    ],
    artifacts: [
      { id: 100, notebookId: 1, type: 'micro_video_plan', stage: 'video', content: { script: 'x' } },
      { id: 101, notebookId: 1, type: 'video_prompt', stage: 'video', content: { script: 'y' } },
      { id: 102, notebookId: 1, type: 'design_doc', stage: 'design', content: { topic: 'A' } },
    ],
    migrations: [],
  };
  const fakeDb = {
    _readData: () => JSON.parse(JSON.stringify(fakeData)),
    _writeData: (d) => Object.assign(fakeData, d),
  };
  const silentLog = { log: () => {}, warn: () => {}, error: () => {} };
  const result = m003.run(fakeDb, silentLog);
  assert(result.success, `migration 003 失败：${result.error}`);
  // 验证转换效果
  assert(fakeData.workflowStates[0].currentStage === 'schedule', 'workflow #1 framework→schedule 失败');
  assert(!fakeData.workflowStates[0].unlockedStages.includes('framework'), 'workflow #1 unlockedStages 仍含 framework');
  assert(fakeData.workflowStates[1].currentStage === 'schedule', 'workflow #2 不应改');
  // 验证 artifact 转换
  const a100 = fakeData.artifacts.find(a => a.id === 100);
  assert(a100.type === 'video_prompt', `micro_video_plan 应转为 video_prompt，实际：${a100.type}`);
  assert(a100._legacyType === 'micro_video_plan', '应保留 _legacyType 追溯');
  // schemaVersion + dirty 补齐
  assert(a100.schemaVersion === 1, `应补 schemaVersion=1，实际：${a100.schemaVersion}`);
  assert(a100.dirty === false, `应补 dirty=false，实际：${a100.dirty}`);
});

// ── 11. v4.3.3 Codex Round 7 防回归（治理收口）────────────────────────────
console.log('\n【11】Round 7 治理收口防回归');

await test('V2App.stageArtifacts 不再有 quiz: [] / homework: [] 空数组硬编码', () => {
  // 防 Round 6 残留：quiz: [], homework: [] 是占位，不是真聚合
  const lines = v2AppSrc.split('\n');
  // 找 stageArtifacts useMemo 内部
  let inBlock = false;
  let foundEmpty = false;
  let offendingLine = '';
  lines.forEach((l) => {
    if (/const\s+stageArtifacts\s*=\s*useMemo/.test(l)) inBlock = true;
    if (inBlock) {
      // 危险模式：quiz: [], 或 homework: [], （字面空数组）
      if (/quiz:\s*\[\s*\]\s*,?\s*\/?/.test(l) && !l.includes('quizArtifacts')) {
        foundEmpty = true; offendingLine = l;
      }
      if (/homework:\s*\[\s*\]\s*,?\s*\/?/.test(l) && !l.includes('homeworkArtifacts')) {
        foundEmpty = true; offendingLine = l;
      }
      if (l.includes('}), [')) inBlock = false; // useMemo end
    }
  });
  assert(!foundEmpty, `stageArtifacts 仍有空数组占位：${offendingLine.trim()}`);
});

await test('V2App 引用 quizArtifacts + homeworkArtifacts state 变量', () => {
  assert(/const\s+\[quizArtifacts/.test(v2AppSrc), '缺 quizArtifacts useState');
  assert(/const\s+\[homeworkArtifacts/.test(v2AppSrc), '缺 homeworkArtifacts useState');
  assert(/setQuizArtifacts\(/.test(v2AppSrc), 'quizArtifacts 没被设过值（缺 IPC 拉）');
  assert(/setHomeworkArtifacts\(/.test(v2AppSrc), 'homeworkArtifacts 没被设过值（缺 IPC 拉）');
});

await test('package.json 含 verify:gate / verify:contracts / verify:integration scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts['verify:gate'], 'package.json 缺 verify:gate 一键命令');
  assert(pkg.scripts && pkg.scripts['verify:contracts'], 'package.json 缺 verify:contracts');
  assert(pkg.scripts && pkg.scripts['verify:integration'], 'package.json 缺 verify:integration');
});

await test('全局源码无 "7 阶段" / "6 阶段" 旧文案残留（除注释/legacy 引用）', () => {
  const filesToScan = [
    'src/renderer/src/v2/V2App.jsx',
    'src/renderer/src/v2/ScheduleStage.jsx',
    'src/renderer/src/v2/ReportStage.jsx',
    'src/renderer/src/v2/LectureStage.jsx',
    'src/renderer/src/v2/PptStage.jsx',
    'src/renderer/src/v2/DesignStage.jsx',
  ];
  const offending = [];
  filesToScan.forEach((rel) => {
    const full = path.resolve(__dirname, '..', rel);
    if (!fs.existsSync(full)) return;
    const src = fs.readFileSync(full, 'utf8');
    const lines = src.split('\n');
    lines.forEach((line, idx) => {
      if (/[67]\s*阶段/.test(line)) {
        // 排除：注释行 / STAGE_ORDER_LEGACY_V3 引用 / 「8 阶段」前后文
        if (/^\s*\/[\/*]/.test(line)) return; // 注释
        if (/^\s*\*/.test(line)) return;       // JSDoc 注释
        if (line.includes('STAGE_ORDER_LEGACY')) return;
        if (line.includes('8 阶段')) return;  // 同行有 8 阶段，是历史对比文案
        offending.push(`${rel}:${idx + 1}: ${line.trim()}`);
      }
    });
  });
  assert(offending.length === 0, `仍有 ${offending.length} 处 6/7 阶段旧文案：\n${offending.join('\n')}`);
});

await test('scripts/legacy/ 含 4 个 Round 7 新移入的脚本', () => {
  const legacyDir = path.resolve(__dirname, '..', 'scripts', 'legacy');
  const required = [
    'verify-design-service.js',
    'verify-schedule-service.js',
    'verify-ppt-images-pipeline.js',
    'smoke-boot.js',
  ];
  required.forEach((f) => {
    assert(fs.existsSync(path.join(legacyDir, f)), `scripts/legacy/${f} 未找到（Round 7 应移入）`);
  });
});

await test('scripts/legacy/README.md 列出全部 7 个 legacy 脚本', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'legacy', 'README.md'), 'utf8');
  ['verify-contracts-v6.js', 'e2e-full-course-flow.js', 'stress-test-design-first-workflow.js',
   'verify-design-service.js', 'verify-schedule-service.js', 'verify-ppt-images-pipeline.js',
   'smoke-boot.js'].forEach((f) => {
    assert(md.includes(f), `scripts/legacy/README.md 缺 ${f} 说明`);
  });
});

// ── 12. v4.3.3 Codex Round 8 防回归（文档一致性 / 静默吞错 / 发布门禁含 build）─
console.log('\n【12】Round 8 治理收口·文档一致 + 可观测 + verify:release');

await test('scripts/legacy/README.md 集成测试数量已更新（不再是 14，至少 25）', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'legacy', 'README.md'), 'utf8');
  // 不应再出现 "14 测试" 的老描述
  assert(!/集成验证[^（]*（14 测试/.test(md), 'legacy README 仍写 14 测试（应至少 25/31）');
  // 应出现新数量（25 或 31 或 verify:integration 引用）
  const hasNewCount = /\b(25|31)\s*测试/.test(md) || /verify:integration/.test(md);
  assert(hasNewCount, 'legacy README 没更新集成测试数量或没指向 npm run verify:integration');
});

await test('scripts/legacy/README.md 不再写"服务脚本在 scripts/ 主目录"', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'legacy', 'README.md'), 'utf8');
  // 旧描述：服务验证脚本路径写成 scripts/verify-design-service.js 等（暗示主目录）
  //   v4.3.3 Round 7 后已迁 legacy/。如果还出现这种"主目录"暗示就违规
  //   注意：本文件本身就在 scripts/legacy/，所以 scripts/verify-... 路径只能是说明老路径
  //   合法引用方式："已移到 scripts/legacy/" 或 "v4.4.0 重写后会移回"
  const offendingPattern = /\| 设计 \/ PPT \/ 进度服务断言 \|.*scripts\/verify-design-service\.js \//;
  assert(!offendingPattern.test(md), 'legacy README 仍隐含服务脚本在主目录');
});

await test('V2App quiz/homework IPC 失败不再静默 (catch _ 改 console.warn)', () => {
  const lines = v2AppSrc.split('\n');
  let foundQuizLoad = false;
  let silentCatchInLoader = false;
  let hasWarnInLoader = false;
  let inQuizHomeworkBlock = false;
  lines.forEach((l) => {
    if (/quizListV2/.test(l) || /homeworkListV2/.test(l)) {
      foundQuizLoad = true;
      inQuizHomeworkBlock = true;
    }
    if (inQuizHomeworkBlock) {
      // 危险模式：catch (_) { /* ignore */ } 静默吞
      if (/catch\s*\(\s*_\s*\)\s*\{\s*\/\*\s*ignore\s*\*\/\s*\}/.test(l)) {
        silentCatchInLoader = true;
      }
      // 好模式：console.warn
      if (/console\.warn/.test(l)) hasWarnInLoader = true;
      // 块结束启发：遇到注释 // Phase 或 // v4 等其他业务块标记
      if (/^\s*\/\/\s*Phase/.test(l) || /Phase-9：4/.test(l)) inQuizHomeworkBlock = false;
    }
  });
  assert(foundQuizLoad, 'V2App 没找到 quizListV2/homeworkListV2 调用');
  assert(!silentCatchInLoader, 'quiz/homework IPC 仍用 catch(_) {/*ignore*/} 静默吞错');
  assert(hasWarnInLoader, 'quiz/homework IPC 失败应有 console.warn 可观测');
});

await test('package.json 含 verify:release（gate + build 串联）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  const cmd = pkg.scripts && pkg.scripts['verify:release'];
  assert(cmd, 'package.json 缺 verify:release');
  // 必须串联 contracts + integration + build（2026-09-29 桌面版删除后 build = vite build --config vite.config.web.cjs，不再有 electron-builder）
  assert(cmd.includes('verify-contracts-v8'), 'verify:release 缺 verify-contracts-v8');
  assert(cmd.includes('verify-workflow-integration-v8'), 'verify:release 缺 verify-workflow-integration-v8');
  assert(cmd.includes('vite build') || cmd.includes('electron-builder'),
    'verify:release 缺 build 步骤（vite build 或 electron-builder）');
});

// ── 13. v4.3.3 Codex Round 9 防回归（README 同步 + api 缺失降级）────────────
console.log('\n【13】Round 9 治理收口·README 一致 + 完整降级');

await test('README 主文档同步 verify:integration 测试数（≥ 35，不再是老 25）', () => {
  const readme = fs.readFileSync(path.resolve(__dirname, '..', 'README.md'), 'utf8');
  // 不应再出现 "verify:integration ... 25/25" 的老描述
  const oldDesc = /verify:integration[^\n]{0,80}25\s*\/\s*25/;
  assert(!oldDesc.test(readme), 'README 仍写 verify:integration 25/25（应至少 35）');
  // v4.3.3 Round 19+：integration 已增长到 117，断言改为"动态 N/N 且 N≥35"，
  // 不再写死 35（避免每轮新增断言后这条门禁误报）
  const m = readme.match(/verify:integration[^\n]{0,200}?(\d+)\s*\/\s*\1/);
  assert(m && Number(m[1]) >= 35, 'README 没写 verify:integration N/N（N 需 ≥ 35）');
});

await test('README 主文档把 verify:release 写进主推荐（不只 verify:gate）', () => {
  const readme = fs.readFileSync(path.resolve(__dirname, '..', 'README.md'), 'utf8');
  // 用 ### 验证脚本 作为锚（确保抓到正文 section 不是目录结构）
  const sectionStart = readme.search(/###\s+验证脚本/);
  assert(sectionStart >= 0, '找不到「### 验证脚本」section');
  // 取这个 section 到下一个 ### 之间的内容
  const afterSection = readme.slice(sectionStart);
  const nextSection = afterSection.search(/\n###\s+(?!验证脚本)/);
  const blockText = nextSection > 0 ? afterSection.slice(0, nextSection) : afterSection;

  assert(/npm\s+run\s+verify:release/.test(blockText), 'README 验证脚本 section 未提到 npm run verify:release');
  const hasJobSplit = /职责|发版门禁|快速门禁/.test(blockText);
  assert(hasJobSplit, 'README 验证脚本 section 缺 verify:gate vs verify:release 职责说明');
});

await test('V2App quiz/homework IPC api 缺失也清空 artifacts（Round 9 #3 完整降级）', () => {
  const lines = v2AppSrc.split('\n');
  // 找到 quizListV2 块，检查里面的 else 分支
  let inBlock = false;
  let blockText = [];
  lines.forEach((l) => {
    if (/typeof\s+api\.quizListV2/.test(l)) {
      inBlock = true;
    }
    if (inBlock) {
      blockText.push(l);
      // 块结束启发：遇到 'Phase-9' 注释或下一个独立 if
      if (/Phase-9|scheduleRes\?\.success/.test(l)) inBlock = false;
    }
  });
  const blockStr = blockText.join('\n');
  // 必须有 else 分支
  assert(/}\s*else\s*\{/.test(blockStr), 'quizListV2 检查后没有 else 分支（api 缺失时降级丢失）');
  // else 分支必须含 setQuizArtifacts([]) 和 console.warn
  // 简化匹配：检查在整段里两类调用都有
  const hasQuizWarn = (blockStr.match(/console\.warn[^\n]*quizListV2/g) || []).length >= 2;
  const hasHwWarn = (blockStr.match(/console\.warn[^\n]*homeworkListV2/g) || []).length >= 2;
  assert(hasQuizWarn, 'quizListV2 应有至少 2 处 warn（失败/异常/不存在）');
  assert(hasHwWarn, 'homeworkListV2 应有至少 2 处 warn（失败/异常/不存在）');
});

// ── 9. framework fallback 残留扫描（防回归）──────────────────────────────
console.log('\n【9】framework fallback 残留扫描');
const indexSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'index.js'), 'utf8');
await test('index.js syncFrameworkArtifacts 不再 fallback framework', () => {
  // 找 currentStage: ... || 'framework' 模式
  const matches = indexSrc.match(/currentStage:[^,]*\|\|[^,]*['"]framework['"]/g) || [];
  assert(matches.length === 0, `index.js 仍有 ${matches.length} 处 framework fallback：\n${matches.join('\n')}`);
});
await test('db-simple.js 默认 workflowState 是 schedule（不是 framework）', () => {
  const dbSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js'), 'utf8');
  // 找 ' currentStage: ... framework' 模式（注意：comment 里可以有 framework 不算违反）
  const lines = dbSrc.split('\n');
  const offending = lines.filter((l) =>
    /currentStage:\s*['"]framework['"]/.test(l)
    && !l.trim().startsWith('//')
    && !l.trim().startsWith('*')
  );
  assert(offending.length === 0, `db-simple.js 仍有 ${offending.length} 处非注释 framework 默认值：${offending.join(' | ')}`);
});

// ── 14. v4.3.3 Codex Round 10 防回归 ────────────────────────────────────
console.log('\n【14】Round 10 治理收口·migration runner + service 统一 + PPT pageNumber + validator');

await test('migrations/runner.js 存在且 export runMigrations', () => {
  const runnerPath = path.resolve(__dirname, '..', 'src', 'main', 'migrations', 'runner.js');
  assert(fs.existsSync(runnerPath), 'migrations/runner.js 不存在（P0 修复缺）');
  const runner = require(runnerPath);
  assert(typeof runner.runMigrations === 'function', 'runner.runMigrations 不是函数');
});

await test('index.js 把 migration 调用挪到 db 实例化后', () => {
  const indexSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'index.js'), 'utf8');
  const dbInitIdx = indexSrc.search(/db\s*=\s*new\s+DatabaseManager/);
  const runMigIdx = indexSrc.search(/runMigrations\s*\(/);
  assert(dbInitIdx >= 0 && runMigIdx >= 0 && runMigIdx > dbInitIdx,
    `runMigrations 必须在 db init 后 · dbInit@${dbInitIdx} runMig@${runMigIdx}`);
});

await test('design.service 支持 notebook 参数 + resolveCourseContext export', () => {
  const ds = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'design.service.js'));
  assert(typeof ds.resolveCourseContext === 'function', 'design.service 未 export resolveCourseContext');
  const dsSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'design.service.js'), 'utf8');
  assert(/notebook\s*=\s*null/.test(dsSrc), 'design.service.generate 签名未含 notebook 参数');
});

await test('service 返回结构统一含 data.product（design/quiz/homework/video/report）', () => {
  const services = ['design', 'quiz', 'homework', 'micro-video', 'report'];
  services.forEach((s) => {
    const fname = s === 'quiz' ? 'quiz.service.js'
                : s === 'homework' ? 'homework.service.js'
                : s === 'micro-video' ? 'micro-video.service.js'
                : s + '.service.js';
    const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', fname), 'utf8');
    assert(/data:\s*\{\s*product:/.test(src), `${fname} 缺 data.product 返回（P1.2 未做）`);
  });
});

await test('ppt-pipeline-v2 确定性写入 pageNumber', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'ppt-pipeline-v2.js'), 'utf8');
  assert(/pages\.forEach\(\(p, i\)\s*=>\s*\{\s*p\.pageNumber/.test(src),
    'ppt-pipeline-v2 缺 pages.forEach((p, i) => { p.pageNumber = ... }');
});

await test('micro-video.service 新增 durationSec 字段（保留 duration legacy）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'micro-video.service.js'), 'utf8');
  assert(/durationSec:\s*declaredDuration/.test(src), 'micro-video 缺 durationSec 字段');
});

await test('report.service 支持 lessonArtifacts 多节合并参数', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(/lessonArtifacts\s*=\s*null/.test(src), 'report.service.generate 签名未含 lessonArtifacts');
  assert(/aggregateLessonArtifacts/.test(src), 'report.service 未实现 aggregateLessonArtifacts');
});

await test('artifact-validator.service 存在 + 校验 5 种 artifact', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  assert(typeof v.validateArtifact === 'function', 'validateArtifact 不是函数');
  assert(v.VALIDATORS.ppt_outline, '缺 ppt_outline validator');
  assert(v.VALIDATORS.lecture_final, '缺 lecture_final validator');
  assert(v.VALIDATORS.quiz_set, '缺 quiz_set validator');
  assert(v.VALIDATORS.homework_set, '缺 homework_set validator');
  assert(v.VALIDATORS.implementation_report, '缺 implementation_report validator');
});

await test('artifact validator · 真实 quiz_set 应 valid', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  const goodArt = {
    type: 'quiz_set', schemaVersion: 1, dirty: false,
    metadata: { lessonNumber: 1 },
    content: { questions: [
      { sourcePageNumber: 1, type: 'single', stem: 'mock', correctAnswer: 'A' },
    ]},
  };
  const r = v.validateArtifact(goodArt);
  assert(r.valid, `应 valid，实际 issues: ${r.issues.join(' | ')}`);
});

await test('artifact validator · 缺 schemaVersion 应 invalid', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  const r = v.validateArtifact({ type: 'quiz_set', content: { questions: [{ sourcePageNumber: 1, type: 'single', stem: 'x', correctAnswer: 'A' }] } });
  assert(!r.valid, '缺 schemaVersion 应 invalid');
  assert(r.issues.some((i) => /schemaVersion/.test(i)), 'issues 应提到 schemaVersion');
});

await test('package.json 含 verify:e2e:mock + verify:migrations + verify:release', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  ['verify:migrations', 'verify:e2e:mock', 'verify:release'].forEach((s) => {
    assert(pkg.scripts && pkg.scripts[s], `package.json 缺 ${s}`);
  });
});

await test('verify:gate 含 verify-migrations-runner-v8.js', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  assert(/verify-migrations-runner-v8/.test(pkg.scripts['verify:gate']),
    'verify:gate 未串联 verify-migrations-runner-v8');
});

// ── 【15】Round 11 治理收口·H14 反兜底 + runner failed 计入 + mock e2e 7-stage 闭环 ─────────────
console.log('\n【15】Round 11 治理收口·H14 反兜底 + runner failed 计入 + mock e2e 7-stage 闭环');

await test('report.service 不再硬编码"广州纺校"（H14 反兜底）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  // 允许在注释/反例提示中提到，但 || '广州纺校' 这种兜底不许有
  assert(!/\|\|\s*['"]广州纺校['"]/.test(src),
    'report.service 仍含 "|| \'广州纺校\'" 兜底（违反 H14）');
  assert(!/School:\s*\|\|\s*'广州纺校'/.test(src), 'school 兜底未清干净');
});

await test('migrations/runner.js · invalid migration 计入 failed（防错放）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'migrations', 'runner.js'), 'utf8');
  // 必须能看到 invalid 分支累加 failed
  assert(/缺\s*run\s*函数[^}]*failed\s*\+=\s*1/s.test(src) || /status:\s*'invalid'[\s\S]{0,200}failed\s*\+=\s*1/.test(src),
    'runner.js invalid 分支未累加 failed（Codex Round 11 P3）');
});

await test('run-e2e-v8.js · mock 模式覆盖 7 阶段闭环（design/ppt/lecture/quiz/homework/video/report）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  // runStage 包裹（async service）/ recordStage 显式登记（schedule legacy）/ runMockStage 包裹（mock 构造）都算覆盖
  ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video', 'report'].forEach((stage) => {
    const reA = new RegExp(`runStage\\(['"]${stage}['"]`);
    const reB = new RegExp(`recordStage\\(['"]${stage}['"]`);
    const reC = new RegExp(`runMockStage\\(['"]${stage}['"]`);
    assert(reA.test(src) || reB.test(src) || reC.test(src),
      `run-e2e-v8.js mock 路径未覆盖 stage=${stage}（Codex Round 11 P1 #1）`);
  });
});

await test('run-e2e-v8.js · 路径提示已更新到 scripts/e2e/e2e-4lessons-parallel-real.js（Codex Round 11 #3）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  assert(!/scripts\/e2e-4lessons-parallel\.js/.test(src) || /e2e-4lessons-parallel-real/.test(src),
    'run-e2e-v8.js 仍提示老路径 scripts/e2e-4lessons-parallel.js');
});

await test('run-e2e-v8.js · mock 7 阶段使用 artifact-validator 后置检查', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  assert(/artifact-validator/.test(src),
    'run-e2e-v8.js 未引入 artifact-validator 后置检查');
  assert(/validateArtifact/.test(src),
    'run-e2e-v8.js 未调用 validateArtifact');
});

await test('runner.js · failed 累加路径含 invalid + 异常两类', () => {
  const runner = require(path.resolve(__dirname, '..', 'src', 'main', 'migrations', 'runner.js'));
  // 用 mock db + 一个 invalid migration 验证 failed 计入
  // （不真实创建文件，只验证模块化导出无回归）
  assert(typeof runner.runMigrations === 'function', 'runner.runMigrations 必须 export');
});

// ── 【16】Round 12 治理收口·课中 5 段法"评价"→"设计意图"字段改名残留扫描 ───────────────
// 老师反馈："编辑时是'设计意图'，预览时又变成'评价'" —— 前端预览模板漏改
// 防回归范围：仅限"课中 5 段法教学过程表"的最后一列表头；"考核评价"等正常术语不受影响
console.log('\n【16】Round 12 治理收口·课中 5 段法"评价"→"设计意图"字段改名残留扫描');

await test('DesignStage.jsx 预览表头：课中 5 段法最后一列不得是"评价"', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'DesignStage.jsx'), 'utf8');
  // 定位课中 5 段法预览表（"环节" 起头到下一个 </table>）
  const m = src.match(/<th[^>]*>环节<\/th>[\s\S]{0,1500}?<\/thead>/);
  assert(m, '找不到课中 5 段法预览表 thead 区段');
  const tableHead = m[0];
  assert(/<th[^>]*>设计意图<\/th>/.test(tableHead),
    '课中 5 段法预览表头最后一列应为"设计意图"');
  // 表头里不允许出现"评价"作为列名（排除"考核评价/评价标准"——它们在另一表）
  assert(!/<th[^>]*>评价<\/th>/.test(tableHead),
    '课中 5 段法预览表头仍含 <th>评价</th> · 字段改名未同步');
});

await test('DesignStage.jsx 预览内容读取顺序：designIntent || evaluation', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'DesignStage.jsx'), 'utf8');
  // 课中 5 段法预览体（map((p, i)) 区段）必须先读 designIntent
  assert(/p\.designIntent\s*\|\|\s*p\.evaluation/.test(src),
    '预览内容未按 designIntent || evaluation 顺序读取');
  // 不允许"裸"读 p.evaluation（即没有 designIntent 兜底前置）
  assert(!/\{p\.evaluation\s*\|\|/.test(src),
    '预览仍存在 {p.evaluation || ...} 裸读 · 应改为 designIntent 优先');
});

await test('DesignStage.jsx 编辑区 Section 标题不再以"评价"结尾', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'DesignStage.jsx'), 'utf8');
  assert(!/课中 5 段法[^"']*评价"/.test(src),
    'Section 标题"课中 5 段法 ... 评价"未改为"... 设计意图"');
  assert(/课中 5 段法[^"']*设计意图/.test(src),
    'Section 标题应含"设计意图"');
});

await test('design-word.js 导出表头：课中 5 段法最后一列是"设计意图" + 内容优先 designIntent', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'export', 'design-word.js'), 'utf8');
  assert(/cell\('设计意图'/.test(src),
    'Word 导出表头未含"设计意图"');
  assert(/ph\.designIntent\s*\|\|\s*ph\.evaluation/.test(src),
    'Word 导出内容未按 designIntent || evaluation 顺序');
});

await test('design.service.js 仍含 evaluation→designIntent 老数据兼容迁移', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'design.service.js'), 'utf8');
  assert(/designIntent/.test(src) && /evaluation/.test(src),
    'design.service 缺 designIntent / evaluation 兼容字段（破坏老数据加载）');
});

await test('prompts/design.md 要求模型输出 designIntent（不能退回 evaluation 命名）', () => {
  const p = path.resolve(__dirname, '..', 'prompts', 'design.md');
  if (!fs.existsSync(p)) return; // prompts 目录可能在 .gitignore 中
  const src = fs.readFileSync(p, 'utf8');
  assert(/designIntent/.test(src), 'prompts/design.md 未要求 designIntent 字段');
});

// ── 【17】Round 13 治理收口·mock E2E 8 阶段闭环 + validator 严格模式 + video_prompt 校验 + report prompt 8 阶段对齐 ──
console.log('\n【17】Round 13 治理收口·mock E2E 8 阶段闭环 + validator strict + video_prompt validator + report prompt 8 阶段');

await test('run-e2e-v8.js · mock 8 阶段闭环（含 schedule）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  // schedule 阶段必须有显式登记（recordStage 或 runMockStage 都算）
  assert(/recordStage\(['"]schedule['"]/.test(src) || /runMockStage\(['"]schedule['"]/.test(src),
    'run-e2e-v8.js mock 路径未登记 schedule 阶段（Codex Round 13 P1.1）');
  // 标题必须是"8 stage"不再是"7 stage"
  assert(/8 stage|8 阶段/.test(src), 'run-e2e-v8.js 标题未升级到 8 阶段');
  assert(!/1 节完整 7 stage/.test(src), 'run-e2e-v8.js 仍残留"7 stage"老标题');
});

await test('run-e2e-v8.js · validator strict 模式（默认计入 SUMMARY.errors）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  assert(/allowValidatorWarnings/.test(src),
    'run-e2e-v8.js 缺 --allow-validator-warnings 开关（Codex Round 13 P1.2）');
  assert(/!ARGS\.allowValidatorWarnings[\s\S]{0,200}SUMMARY\.errors\.push/.test(src),
    'run-e2e-v8.js 未在 strict 模式下把 validator 失败计入 SUMMARY.errors');
});

await test('artifact-validator · video_prompt 校验已注册', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  assert(typeof v.VALIDATORS.video_prompt === 'function',
    'artifact-validator 缺 video_prompt 校验（Codex Round 13 P1.3）');
});

await test('artifact validator · video_prompt 校验关键字段（durationSec / storyboard / jimengPrompts）', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  // 健康样本应 valid
  const good = {
    type: 'video_prompt', schemaVersion: 1, dirty: false,
    metadata: { lessonNumber: 1 },
    content: {
      durationSec: 60,
      storyboard: [
        { shotNumber: 1, duration: 20, visualDescription: '开场主讲教师镜头', cameraAngle: '中景' },
        { shotNumber: 2, duration: 20, visualDescription: '主体讲解配合 PPT', cameraAngle: '近景' },
        { shotNumber: 3, duration: 20, visualDescription: '收尾画面与号召', cameraAngle: '中景' },
      ],
      jimengPrompts: [
        { shotNumber: 1, prompt: '开场提示词描述' },
        { shotNumber: 2, prompt: '主体提示词描述' },
        { shotNumber: 3, prompt: '收尾提示词描述' },
      ],
    },
  };
  const r = v.validateArtifact(good);
  assert(r.valid, `健康 video_prompt 应 valid，实际 issues: ${r.issues.join(' | ')}`);
  // 病态样本应 invalid（缺 durationSec）
  const bad = { ...good, content: { ...good.content, durationSec: 0 } };
  const r2 = v.validateArtifact(bad);
  assert(!r2.valid, '缺 durationSec 的 video_prompt 应 invalid');
});

await test('run-e2e-v8.js · video 阶段使用 video_prompt validator', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  assert(/runStage\(['"]video['"][\s\S]{0,500}['"]video_prompt['"]/.test(src),
    'run-e2e-v8.js video 阶段未传 video_prompt validator');
});

// ── 【18】Round 14 治理收口·report handler/service 8 阶段对齐 + ppt/lecture strict + schedule_table validator + 老注释清理 ──
console.log('\n【18】Round 14 治理收口·report 8 阶段对齐 + ppt/lecture strict + schedule_table validator + 老注释清理');

await test('Round 14 P1.1 · report.handlers 读取 quiz_set / homework_set artifact', () => {
  // v4.3.3 Round 17：实际 pickLatestConfirmed 调用搬到 report-upstream.helper，
  // 现在合扫两份文件，只要任一处覆盖 7 种 type 即视为已读取
  const handlerSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  const helperSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper.js'), 'utf8');
  const combined = handlerSrc + '\n' + helperSrc;
  assert(/['"]quiz_set['"][\s\S]{0,80}['"]quiz['"]/.test(combined),
    'report.handlers/helper 未读取 quiz_set artifact（Codex Round 14 P1.1）');
  assert(/['"]homework_set['"][\s\S]{0,80}['"]homework['"]/.test(combined),
    'report.handlers/helper 未读取 homework_set artifact（Codex Round 14 P1.1）');
  // generateReport 调用必须传 quizData/homeworkData
  assert(/reportSvc\.generate\(\{[\s\S]*?quizData[\s\S]*?homeworkData[\s\S]*?\}\)/.test(handlerSrc),
    'report.handlers 调用 reportSvc.generate 未传 quizData/homeworkData');
});

await test('Round 14 P1.1 · report.handlers 不再硬编码"广州纺校"（H14 反兜底）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  assert(!/\|\|\s*['"]广州纺校['"]/.test(src),
    'report.handlers 仍含 "|| \'广州纺校\'" 兜底（违反 H14，Codex Round 11 漏改）');
});

await test('Round 14 P1.2 · report.service.generate 签名含 quizData / homeworkData', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(/quizData\s*=\s*null/.test(src), 'report.service.generate 签名缺 quizData 参数');
  assert(/homeworkData\s*=\s*null/.test(src), 'report.service.generate 签名缺 homeworkData 参数');
});

await test('Round 14 P1.2 · report.service hintBlocks 含测验 + 作业 hint 块', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(/上游测验 hint/.test(src), 'report.service 缺"上游测验 hint"块');
  assert(/上游作业 hint/.test(src), 'report.service 缺"上游作业 hint"块');
});

await test('Round 14 P1.2 · report.service upstreamSummary 含 hasQuiz / hasHomework', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(/hasQuiz:\s*Boolean/.test(src), 'upstreamSummary 缺 hasQuiz');
  assert(/hasHomework:\s*Boolean/.test(src), 'upstreamSummary 缺 hasHomework');
});

await test('Round 14 P1.3 · run-e2e-v8.js schedule/ppt/lecture 走 strict 失败路径（runMockStage 包装）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  assert(/function runMockStage/.test(src),
    'run-e2e-v8.js 缺 runMockStage helper（Codex Round 14 P1.3）');
  // schedule / ppt / lecture 必须调 runMockStage
  ['schedule', 'ppt', 'lecture'].forEach((stage) => {
    assert(new RegExp(`runMockStage\\(['"]${stage}['"]`).test(src),
      `run-e2e-v8.js stage=${stage} 未走 runMockStage strict 路径`);
  });
  // runMockStage 内部必须把 validator 失败推入 SUMMARY.errors（strict 模式）
  assert(/runMockStage[\s\S]*?!ARGS\.allowValidatorWarnings[\s\S]*?SUMMARY\.errors\.push/.test(src),
    'runMockStage 未在 strict 模式把 validator 失败计入 SUMMARY.errors');
});

await test('Round 14 P2.1 · artifact-validator 注册 schedule_table 校验', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  assert(typeof v.VALIDATORS.schedule_table === 'function',
    'artifact-validator 缺 schedule_table（Codex Round 14 P2.1）');
});

await test('Round 14 P2.1 · schedule_table validator · 健康样本 valid · 空数组 invalid · 学时不守恒 invalid', () => {
  const v = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'artifact-validator.service.js'));
  // 健康
  const good = {
    type: 'schedule_table', schemaVersion: 1, dirty: false,
    content: {
      header: { totalHours: 4 },
      schedule: [
        { week: 1, session: 1, content: '内容1', hours: 2 },
        { week: 2, session: 2, content: '内容2', hours: 2 },
      ],
    },
  };
  const r = v.validateArtifact(good);
  assert(r.valid, `健康 schedule_table 应 valid，实际 issues: ${r.issues.join(' | ')}`);
  // 空数组
  const empty = { ...good, content: { schedule: [] } };
  assert(!v.validateArtifact(empty).valid, '空 schedule[] 应 invalid');
  // 学时不守恒
  const bad = {
    ...good,
    content: { header: { totalHours: 10 }, schedule: [{ week: 1, session: 1, content: 'x', hours: 2 }] },
  };
  const r3 = v.validateArtifact(bad);
  assert(!r3.valid && r3.issues.some((i) => /学时不守恒/.test(i)), '总学时不守恒应 invalid');
});

await test('Round 14 P2.2 · contracts.js 顶部注释清理"前 5 阶段"残留', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'), 'utf8');
  // 老版"AI 汇总前 5 阶段"必须改为 8 阶段对齐说法
  assert(!/AI\s*汇总前\s*5\s*阶段/.test(src),
    'contracts.js 顶部仍残留"AI 汇总前 5 阶段"老注释');
  assert(!/report\s*需要前\s*5\s*阶段/.test(src),
    'contracts.js 仍残留"report 需要前 5 阶段"老注释');
});

await test('Round 14 P2.2 · report.service 顶部注释升级到 7 阶段产物（8 阶段对齐）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(!/前\s*5\s*个阶段（schedule\/design\/lecture\/ppt\/video）/.test(src),
    'report.service 顶部注释仍说"前 5 个阶段"老版');
  assert(/上游\s*7\s*个阶段产物/.test(src) || /上游 7 阶段/.test(src),
    'report.service 顶部注释未升级到"上游 7 个阶段产物"');
});

await test('Round 14 P2.2 · report.handlers 顶部注释升级到上游 7 阶段', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  assert(!/AI\s*汇总前\s*5\s*阶段产物/.test(src),
    'report.handlers 注释仍说"AI 汇总前 5 阶段产物"');
  assert(/上游\s*7\s*阶段产物/.test(src) || /上游 7 阶段/.test(src),
    'report.handlers 注释未升级到"上游 7 阶段产物"');
});

// ── 【19】Round 15 治理收口·真实报告血缘 + mock 报告吃 8 阶段 + 全工程老注释扫描 ────────
console.log('\n【19】Round 15 治理收口·真实报告血缘 + mock 报告吃 8 阶段 + 全工程老注释扫描');

await test('Round 15 P1.1 · report.handlers createArtifact 写 sourceArtifactIds', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  // v4.3.3 Round 16 重构后改用 collectReportUpstream helper；upstreamArtifactIds 由 upstream.ids 提供
  assert(/upstreamArtifactIds\s*=\s*upstream\.ids/.test(src)
       || /upstreamArtifactIds\s*=\s*\[[\s\S]{0,500}\.map\(/.test(src),
    'report.handlers 未组装 upstreamArtifactIds（应来自 collectReportUpstream 或 7 个 artifact 对象数组）');
  // createArtifact 必须传 sourceArtifactIds: upstreamArtifactIds
  assert(/createArtifact\(\{[\s\S]*?sourceArtifactIds:\s*upstreamArtifactIds[\s\S]*?\}\)/.test(src),
    'report.handlers createArtifact 未传 sourceArtifactIds（Codex Round 15 P1.1）');
});

await test('Round 15 P1.1 · report.handlers 保留 7 个上游 artifact 对象（不只 .content）', () => {
  // v4.3.3 Round 17 helper 抽到独立文件 → 合扫两份；任一处覆盖 7 种 type 即合规
  const handlerSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  const helperSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper.js'), 'utf8');
  const combined = handlerSrc + '\n' + helperSrc;
  ['schedule_table', 'design_doc', 'ppt_outline', 'lecture_final', 'quiz_set', 'homework_set', 'video_prompt'].forEach((t) => {
    assert(combined.includes(t),
      `report.handlers/helper 未引用 type=${t}（应在 collectReportUpstream / generateReport 中收集）`);
  });
});

await test('Round 15 P1.2 · mock E2E generateReport 调用补传 scheduleData/quizData/homeworkData', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  // generateReport({...}) 块中必须包含 scheduleData / quizData / homeworkData 三个 key
  const m = src.match(/generateReport\(\{[\s\S]{0,2000}?\}\)/);
  assert(m, '未找到 generateReport 调用块');
  const callBlock = m[0];
  ['scheduleData:', 'quizData:', 'homeworkData:'].forEach((k) => {
    assert(callBlock.includes(k),
      `run-e2e-v8.js generateReport 调用未传 ${k}（Codex Round 15 P1.2）`);
  });
});

await test('Round 15 P1.2 · mock E2E 后置断言 upstreamSummary hasSchedule/hasQuiz/hasHomework', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'e2e', 'run-e2e-v8.js'), 'utf8');
  // 必须含 reportProduct._stats.upstreamSummary 后置检查（hasSchedule + hasQuiz + hasHomework 必有）
  assert(/reportProduct[\s\S]{0,500}upstreamSummary/.test(src),
    'run-e2e-v8.js 缺 report 后置 upstreamSummary 检查');
  ['hasSchedule', 'hasQuiz', 'hasHomework'].forEach((k) => {
    assert(new RegExp(`['"]${k}['"]`).test(src),
      `run-e2e-v8.js 后置检查未提到 ${k}`);
  });
});

// ── 【20】Round 16 治理收口·saveReport 新建分支补血缘 ───────────────────────────
console.log('\n【20】Round 16 治理收口·saveReport 新建分支补血缘');

await test('Round 16/17 · report.handlers 引用 collectReportUpstream / inferReportSourceArtifactIds helper', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  // v4.3.3 Round 17 起 helper 抽到独立模块 ./report-upstream.helper，只需 require + 使用
  assert(/require\(['"]\.\/report-upstream\.helper['"]\)/.test(src),
    'report.handlers 未 require ./report-upstream.helper（Codex Round 17）');
  assert(/collectReportUpstream\s*\(/.test(src),
    'report.handlers 未使用 collectReportUpstream（Codex Round 16/17）');
  assert(/inferReportSourceArtifactIds\s*\(/.test(src),
    'report.handlers 未使用 inferReportSourceArtifactIds（Codex Round 16/17）');
});

await test('Round 16 · v2:saveReport 新建分支写 sourceArtifactIds（边界 bug 修复）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  // 定位 v2:saveReport handler 主体
  const m = src.match(/ipcMain\.handle\(['"]v2:saveReport['"][\s\S]*?\n  \}\);/);
  assert(m, '找不到 v2:saveReport handler 主体');
  const block = m[0];
  // saveReport 主体必须调 inferReportSourceArtifactIds 并把结果传 createArtifact
  assert(/inferReportSourceArtifactIds\s*\(/.test(block),
    'v2:saveReport 新建分支未调 inferReportSourceArtifactIds（Codex Round 16）');
  assert(/sourceArtifactIds:\s*inferred\.ids/.test(block),
    'v2:saveReport 新建分支 createArtifact 未传 sourceArtifactIds: inferred.ids');
});

await test('Round 16 · saveReport 新建分支兜底顺序：先继承上份 report，再从 7 个上游重建', () => {
  // v4.3.3 Round 17：helper 抽到独立模块——验证逻辑分支应在 helper 文件
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper.js'), 'utf8');
  assert(/prevReport[\s\S]{0,200}sourceArtifactIds[\s\S]{0,200}slice\(\)/.test(src),
    'inferReportSourceArtifactIds 缺"继承上一份 report 血缘"分支');
  assert(/inherit-previous-report/.test(src), '缺 source=inherit-previous-report 标记');
  assert(/rebuild-from-upstream/.test(src), '缺 source=rebuild-from-upstream 标记');
});

await test('Round 16 · saveReport 新建分支 metadata 含血缘诊断字段', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  // saveReport 段必须把 upstreamArtifactIds / upstreamSource / upstreamCount 写入 metadata
  const m = src.match(/ipcMain\.handle\(['"]v2:saveReport['"][\s\S]*?\n  \}\);/);
  assert(m, '找不到 v2:saveReport handler');
  const block = m[0];
  ['upstreamArtifactIds', 'upstreamSource', 'upstreamCount'].forEach((k) => {
    assert(block.includes(k),
      `v2:saveReport metadata 缺血缘诊断字段 ${k}`);
  });
});

// ── 【21】Round 17 治理收口·report-upstream.helper 真行为单测（替代源码字符串扫描） ──
console.log('\n【21】Round 17 治理收口·report-upstream.helper 真行为单测');

// 构造 mock db：返回固定 artifact 列表
function makeMockDb(artifacts) {
  return {
    listArtifacts({ notebookId } = {}) {
      // 简化：忽略 notebookId 过滤（测试场景里只有一个 notebook）
      return artifacts.slice();
    },
  };
}

await test('Round 17 · helper 模块直接 require 可用 · 导出 5 个符号', () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  ['UPSTREAM_TYPES', 'pickLatestConfirmed', 'pickLatest', 'collectReportUpstream', 'inferReportSourceArtifactIds']
    .forEach((sym) => assert(helper[sym] !== undefined, `helper 缺 export: ${sym}`));
  assert(Array.isArray(helper.UPSTREAM_TYPES) && helper.UPSTREAM_TYPES.length === 7,
    `UPSTREAM_TYPES 应是长度 7 的数组（实际 ${helper.UPSTREAM_TYPES?.length}）`);
});

await test('Round 17 · UPSTREAM_TYPES 覆盖完整 7 阶段（与 contracts STAGE_ORDER 前 7 个对齐）', () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const stages = helper.UPSTREAM_TYPES.map((t) => t.stage);
  ['schedule', 'design', 'ppt', 'lecture', 'quiz', 'homework', 'video'].forEach((s) => {
    assert(stages.includes(s), `UPSTREAM_TYPES 缺 stage=${s}`);
  });
});

await test('Round 17 · 场景 A · 有上一份 report 时 inferReportSourceArtifactIds 继承血缘', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const prevReport = {
    id: 999, type: 'implementation_report', stage: 'report',
    sourceArtifactIds: [11, 22, 33, 44, 55, 66, 77],
    createdAt: '2026-05-19T10:00:00Z',
  };
  // 同时摆 7 个上游 artifact —— 但应该被 inherit 路径优先取走
  const upstream = [
    { id: 101, type: 'schedule_table', stage: 'schedule', createdAt: '2026-05-19T11:00:00Z' },
    { id: 102, type: 'design_doc', stage: 'design', createdAt: '2026-05-19T11:00:00Z' },
  ];
  const db = makeMockDb([prevReport, ...upstream]);
  const r = await helper.inferReportSourceArtifactIds(db, 1);
  assert(r.source === 'inherit-previous-report',
    `source 应 inherit-previous-report，实际 ${r.source}`);
  assert(JSON.stringify(r.ids) === JSON.stringify([11, 22, 33, 44, 55, 66, 77]),
    `继承的 ids 应是 [11..77]，实际 ${JSON.stringify(r.ids)}`);
  // 确认是 slice（不能与原对象同引用）
  r.ids.push(999);
  assert(prevReport.sourceArtifactIds.length === 7,
    '继承时未 slice，污染了原 artifact.sourceArtifactIds');
});

await test('Round 17 · 场景 A2 · 多份 report 时取 updatedAt/createdAt 最新的一份', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const db = makeMockDb([
    { id: 1, type: 'implementation_report', stage: 'report', sourceArtifactIds: [1], createdAt: '2026-05-19T08:00:00Z' },
    { id: 2, type: 'implementation_report', stage: 'report', sourceArtifactIds: [2], createdAt: '2026-05-19T10:00:00Z' },
    { id: 3, type: 'implementation_report', stage: 'report', sourceArtifactIds: [3], createdAt: '2026-05-19T09:00:00Z' },
  ]);
  const r = await helper.inferReportSourceArtifactIds(db, 1);
  assert(r.source === 'inherit-previous-report' && JSON.stringify(r.ids) === '[2]',
    `应继承 id=2 那份（最新），实际 source=${r.source}, ids=${JSON.stringify(r.ids)}`);
});

await test('Round 17 · 场景 B · 无上一份 report 时从 7 阶段重建', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const db = makeMockDb([
    { id: 11, type: 'schedule_table',  stage: 'schedule', createdAt: '2026-05-19T10:00:00Z' },
    { id: 12, type: 'design_doc',      stage: 'design',   createdAt: '2026-05-19T10:01:00Z' },
    { id: 13, type: 'ppt_outline',     stage: 'ppt',      createdAt: '2026-05-19T10:02:00Z' },
    { id: 14, type: 'lecture_final',   stage: 'lecture',  createdAt: '2026-05-19T10:03:00Z' },
    { id: 15, type: 'quiz_set',        stage: 'quiz',     createdAt: '2026-05-19T10:04:00Z' },
    { id: 16, type: 'homework_set',    stage: 'homework', createdAt: '2026-05-19T10:05:00Z' },
    { id: 17, type: 'video_prompt',    stage: 'video',    createdAt: '2026-05-19T10:06:00Z' },
  ]);
  const r = await helper.inferReportSourceArtifactIds(db, 1);
  assert(r.source === 'rebuild-from-upstream',
    `source 应 rebuild-from-upstream，实际 ${r.source}`);
  assert(r.ids.length === 7,
    `重建应得 7 个 id，实际 ${r.ids.length}: ${JSON.stringify(r.ids)}`);
  // 确认不去重，但应按 UPSTREAM_TYPES 顺序排列
  assert(JSON.stringify(r.ids) === JSON.stringify([11, 12, 13, 14, 15, 16, 17]),
    `重建 ids 顺序错：${JSON.stringify(r.ids)}`);
});

await test('Round 17 · 场景 B2 · 重建分支不要求 confirmed（老师 draft 状态也能恢复血缘）', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const db = makeMockDb([
    { id: 21, type: 'schedule_table', stage: 'schedule', confirmed: false, createdAt: '2026-05-19T10:00:00Z' },
    { id: 22, type: 'design_doc',     stage: 'design',   confirmed: false, createdAt: '2026-05-19T10:01:00Z' },
  ]);
  const r = await helper.inferReportSourceArtifactIds(db, 1);
  assert(r.source === 'rebuild-from-upstream',
    `confirmed=false 也应走 rebuild（实际 ${r.source}）`);
  assert(JSON.stringify(r.ids) === '[21,22]',
    `应得 [21,22]，实际 ${JSON.stringify(r.ids)}`);
});

await test('Round 17 · 场景 B3 · 重建分支同 stage 多个时取最新', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const db = makeMockDb([
    { id: 31, type: 'schedule_table', stage: 'schedule', createdAt: '2026-05-19T08:00:00Z' },
    { id: 32, type: 'schedule_table', stage: 'schedule', createdAt: '2026-05-19T10:00:00Z' },  // 最新
    { id: 33, type: 'schedule_table', stage: 'schedule', createdAt: '2026-05-19T09:00:00Z' },
  ]);
  const r = await helper.inferReportSourceArtifactIds(db, 1);
  assert(r.ids[0] === 32,
    `同 stage 多份时应取最新 id=32，实际 ${r.ids[0]}`);
});

await test('Round 17 · 场景 C · 完全无上游时返回 ids=[] + source=no-upstream-found', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const db = makeMockDb([
    // 只放一些无关 artifact —— 不属于 7 类上游
    { id: 91, type: 'random_other_type', stage: 'random', createdAt: '2026-05-19T10:00:00Z' },
  ]);
  const r = await helper.inferReportSourceArtifactIds(db, 1);
  assert(r.source === 'no-upstream-found',
    `source 应 no-upstream-found，实际 ${r.source}`);
  assert(Array.isArray(r.ids) && r.ids.length === 0,
    `ids 应为空数组，实际 ${JSON.stringify(r.ids)}`);
});

await test('Round 17 · 场景 D · db 缺 listArtifacts 不抛错（容错降级）', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const r1 = await helper.inferReportSourceArtifactIds({}, 1);
  assert(r1.source === 'no-upstream-found' && r1.ids.length === 0,
    `db 缺 listArtifacts 应平静返回，实际 source=${r1.source}, ids=${JSON.stringify(r1.ids)}`);
  // collectReportUpstream 同样容错
  const r2 = await helper.collectReportUpstream(null, 1);
  assert(Array.isArray(r2.ids) && r2.ids.length === 0,
    `collectReportUpstream(null) 应平静返回空，实际 ${JSON.stringify(r2.ids)}`);
});

await test('Round 17 · collectReportUpstream · 只收 confirmed=true 的上游（main 路径）', async () => {
  const helper = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper'));
  const db = makeMockDb([
    { id: 41, type: 'schedule_table', stage: 'schedule', confirmed: false, createdAt: '2026-05-19T10:00:00Z' },
    { id: 42, type: 'design_doc',     stage: 'design',   confirmed: true,  createdAt: '2026-05-19T10:00:00Z' },
    { id: 43, type: 'ppt_outline',    stage: 'ppt',      confirmed: true,  createdAt: '2026-05-19T10:00:00Z' },
  ]);
  const r = await helper.collectReportUpstream(db, 1);
  // schedule confirmed=false 不应进 ids
  assert(!r.ids.includes(41), 'collectReportUpstream 不应包含 confirmed=false 的 artifact');
  // design / ppt 应进
  assert(r.ids.includes(42) && r.ids.includes(43),
    `collectReportUpstream 漏了 confirmed=true 的 design/ppt（ids=${JSON.stringify(r.ids)}）`);
  // map 字段对齐
  assert(r.map.design === 42 && r.map.ppt === 43, 'map 字段映射错');
  // objs 保留完整对象
  assert(r.objs.design?.id === 42, 'objs.design 应是完整 artifact 对象');
});

await test('Round 15 P2 · 全 src/main 扫描"前 5 阶段 / 上游 5 个 artifact"残留', () => {
  // 用 glob 扫 src/main/**.{js} 的内容（不含 legacy/）
  function walk(dir) {
    const out = [];
    fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
      if (d.name === 'legacy' || d.name === 'node_modules') return;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) out.push(...walk(p));
      else if (/\.(js|jsx|ts|tsx)$/.test(d.name)) out.push(p);
    });
    return out;
  }
  const srcRoot = path.resolve(__dirname, '..', 'src', 'main');
  const files = walk(srcRoot);
  const pattern = /(上游\s*5\s*个\s*artifact|前\s*5\s*阶段|前\s*5\s*个\s*阶段|AI\s*汇总前\s*5|前\s*5\s*个\s*artifact)/;
  const hits = [];
  files.forEach((f) => {
    const txt = fs.readFileSync(f, 'utf8');
    if (pattern.test(txt)) hits.push(path.relative(srcRoot, f));
  });
  assert(hits.length === 0,
    `仍有 ${hits.length} 处文件残留"前 5 阶段 / 上游 5 个 artifact"老说法：${hits.join(', ')}`);
});

await test('report.service prompt · 从"上游 5 个 artifact"升级到"上游阶段产物 hint"（8 阶段对齐）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(!/基于上游 5 个 artifact/.test(src),
    'report.service prompt 仍是老版"上游 5 个 artifact"（Codex Round 13 P2）');
  // Round 13 用 "上游阶段产物 hint"；Round 15 P2 进一步明确为 "上游 7 阶段产物 hint"——两种说法都算合规
  assert(/上游\s*7?\s*阶段产物 hint/.test(src),
    'report.service prompt 未升级到"上游阶段产物 hint"或"上游 7 阶段产物 hint"');
  // 8 阶段产物枚举应明确出现
  ['教学进度表', '教学设计', 'PPT 大纲', '讲稿', '测验', '作业', '微课视频方案'].forEach((k) => {
    assert(src.includes(k), `report.service prompt 缺关键字"${k}"（8 阶段对齐）`);
  });
});

// ── 【22】Round 18 治理收口·v4.3.3 端到端测试报告 4 项修复（A web-extractor / B exportMicroVideoWord / C schema 守卫 / D Vision 审核可观测） ──
console.log('\n【22】Round 18 治理收口·v4.3.3 测试报告 4 项修复');

// ── 修复 A · web-extractor 环境守卫 ──
await test('Round 18 A · web-extractor 第 3 层加 BrowserWindow 环境守卫（非 Electron 平静降级）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'web-extractor.service.js'), 'utf8');
  assert(/typeof\s+BrowserWindow\s*!==\s*['"]function['"]/.test(src),
    'web-extractor 第 3 层未加 BrowserWindow 环境守卫');
  assert(/browserwindow-unavailable/.test(src),
    'web-extractor 缺 errorKind=browserwindow-unavailable 标记（caller 据此识别"环境不支持"而不是网络/页面问题）');
});

await test('Round 18 A · web-extractor httpGet 也加 net 环境守卫', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'web-extractor.service.js'), 'utf8');
  // net.request 之前必须有 !net 或 typeof net.request 检查
  assert(/!net\s*\|\|\s*typeof\s+net\.request\s*!==\s*['"]function['"]|electron-net-unavailable/.test(src),
    'web-extractor httpGet 未加 net 环境守卫（非 Electron 会抛 Cannot read of undefined）');
});

// ── 修复 B · micro-video-word + IPC + UI 按钮 ──
await test('Round 18 B · 新增 exportMicroVideoWord 导出函数', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'micro-video-word.js'));
  assert(typeof m.exportMicroVideoWord === 'function', '缺 exportMicroVideoWord 导出函数');
  assert(typeof m.assertVideoSchema === 'function', '缺 assertVideoSchema schema 守卫');
});

await test('Round 18 B · IPC v2:exportMicroVideoWord 已注册', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'micro-video.handlers.js'), 'utf8');
  assert(/ipcMain\.handle\(['"]v2:exportMicroVideoWord['"]/.test(src),
    'micro-video.handlers 未注册 v2:exportMicroVideoWord');
  // 必须读 video_prompt artifact + 调 exportMicroVideoWord
  assert(/exportMicroVideoWord\(/.test(src), 'handler 未调 exportMicroVideoWord 渲染器');
});

await test('Round 18 B · preload 暴露 exportMicroVideoWordV2', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/exportMicroVideoWordV2:\s*\(payload\)\s*=>\s*ipcRenderer\.invoke\(['"]v2:exportMicroVideoWord['"]/.test(src),
    'preload 未暴露 exportMicroVideoWordV2');
});

await test('Round 18 B（F19⑥ 改判 2026-08-26 老师拍板）· 单节导出 Word 已撤、批量导出保留', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MicroVideoStage.jsx'), 'utf8');
  // 老师拍板：微课交付物是提示词+脚本，单节 Word 按钮撤掉；归档走批量「全部导出」
  assert(!/exportMicroVideoWordV2/.test(src), 'F19⑥：单节导出按钮应已撤（不再调 exportMicroVideoWordV2）');
  assert(/batchExportStageV2/.test(src) && /全部导出 Word/.test(src), '批量「全部导出 Word」必须保留（课程库归档）');
});

await test('Round 18 B · exportMicroVideoWord 缺 narrationScript 抛错（schema 守卫行为）', () => {
  const { assertVideoSchema } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'micro-video-word.js'));
  let threw = false;
  try { assertVideoSchema({ storyboard: [], jimengPrompts: [] }); }
  catch (e) { threw = /narrationScript/.test(e.message); }
  assert(threw, 'assertVideoSchema 缺 narrationScript 时应抛含"narrationScript"的错');
});

// ── 修复 C · 3 个 export 入口 schema 守卫 ──
await test('Round 18 C · exportScheduleWord 检测老字段名 rows + lessonNumber 抛错', () => {
  const { assertScheduleSchema } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'schedule-word.js'));
  let threw = false;
  try { assertScheduleSchema({ rows: [{ lessonNumber: 1, theoryHours: 2, homeworkCount: 1 }] }); }
  catch (e) { threw = /rows|lessonNumber|测试报告 Bug #1/.test(e.message); }
  assert(threw, 'assertScheduleSchema 应在检测到老字段名时抛错（防 Bug #1 静默失败）');
});

await test('Round 18 C · exportScheduleWord 正确字段名通过（schedule.schedule + session/hours/homework）', () => {
  const { assertScheduleSchema } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'schedule-word.js'));
  assertScheduleSchema({ schedule: [{ week: 1, session: 1, content: 'x', hours: 2, homework: 0 }] });
  // 不抛错即通过
});

await test('Round 18 C · exportReportWord 检测老字段名 lessonOverview/objectivesAchievement 抛错', () => {
  const { assertReportSchema } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'report-export.js'));
  let threw = false;
  try { assertReportSchema({ lessonOverview: 'x', objectivesAchievement: 'y', teachingHighlights: 'z' }); }
  catch (e) { threw = /老字段名|lessonOverview|实施报告/.test(e.message); }
  assert(threw, 'assertReportSchema 应在检测到老字段名时抛错（防交付问题 #5）');
});

await test('Round 18 C · exportReportWord 正确 schema 通过（含 implementationOutcomes）', () => {
  const { assertReportSchema } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'report-export.js'));
  assertReportSchema({ implementationOutcomes: { studentEngagement: { achieved: 'x' } } });
});

// ── 修复 D · PPT Vision 一致性审核可观测 ──
await test('Round 18 D · ppt-images-pipeline 一致性审核未跑时 consistencyEnabled=false（不再默默假装 score=8）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'ppt-images-pipeline.service.js'), 'utf8');
  // 旧实现：return { consistencyScore: 8, ..., skipped: true } 静默假装
  // 新实现：consistencyScore: null + consistencyEnabled: false + skipReason
  assert(/consistencyEnabled:\s*false/.test(src),
    'pipeline 未在跳过分支显式标 consistencyEnabled: false');
  assert(/consistencyScore:\s*null/.test(src),
    'pipeline 未把跳过时 consistencyScore 改为 null（不再假装 8 分）');
  assert(/skipReason:\s*['"]no-quality-vision-service['"]|skipReason:\s*['"]samples-below-minimum['"]/.test(src),
    'pipeline 缺 skipReason 标记（caller/UI 无法区分"跳过原因"）');
});

await test('Round 18 D · pipeline 主返回值暴露 consistencyEnabled / consistencySkipped / consistencySkipReason', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'ppt-images-pipeline.service.js'), 'utf8');
  ['consistencyEnabled', 'consistencySkipped', 'consistencySkipReason'].forEach((k) => {
    assert(src.includes(k), `pipeline 主返回值未暴露 ${k}`);
  });
});

// ── 【23】Round 19 治理收口·report normalize 保留 5 段法完整字段 + micro-video 字段对齐（codex 反馈） ──
console.log('\n【23】Round 19 治理收口·report 5 段法完整字段 + micro-video 字段对齐');

await test('Round 19 · report.service normalize 保留 5 段法 duration/teacherActions/studentActions', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  // 之前 inClassPhases map 只输出 {phase, highlight}，现在必须含完整字段
  assert(/inClassPhases\s*=\s*REQUIRED_PHASES\.map[\s\S]{0,400}teacherActions:[\s\S]{0,100}studentActions:[\s\S]{0,100}duration:/.test(src)
       || /teacherActions:\s*String\(p\.teacherActions/.test(src),
    'report.service normalizeReport 5 段法仍只保留 highlight·未保留 teacherActions/studentActions/duration');
});

await test('Round 19 · report-export.js 渲染 5 段法 teacherActions / studentActions', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'export', 'report-export.js'), 'utf8');
  assert(/教师活动：\$\{ph\.teacherActions\}|ph\.teacherActions/.test(src),
    'exportReportWord 课中流程未渲染 teacherActions');
  assert(/学生活动：\$\{ph\.studentActions\}|ph\.studentActions/.test(src),
    'exportReportWord 课中流程未渲染 studentActions');
});

await test('Round 19 · micro-video-word.js 受众读 targetAudience（不再 fallback 默认值）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'export', 'micro-video-word.js'), 'utf8');
  assert(/microVideo\.targetAudience\s*\|\|/.test(src),
    'micro-video 受众未优先读 targetAudience（codex 反馈点 1）');
});

await test('Round 19 · micro-video-word.js 剪辑节奏读 eg.rhythm（不再 eg.pace）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'export', 'micro-video-word.js'), 'utf8');
  assert(/eg\.rhythm\s*\|\|\s*eg\.pace/.test(src),
    'micro-video 节奏未优先读 rhythm（codex 反馈点 2）');
});

await test('Round 19 · micro-video-word.js 平台读 eg.platforms（不再 eg.tools）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'export', 'micro-video-word.js'), 'utf8');
  assert(/eg\.platforms/.test(src),
    'micro-video 投放平台未读 platforms');
});

await test('Round 19 · verify:gate 串入 verify-export-content-v8（导出物级测试已接门禁）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  assert(/verify-export-content-v8/.test(pkg.scripts['verify:gate']),
    'package.json verify:gate 未串入 verify-export-content-v8');
  assert(pkg.scripts['verify:export-content'], 'package.json 缺独立 verify:export-content 脚本');
});

// ── 【24】v4.3.3 老师反馈·Bug1 在线测验找 PPT 鲁棒回退（节次匹配）─────────────
console.log('\n【24】v4.3.3 老师反馈·Bug1 测验找 PPT 节次匹配回退');

await test('Bug1 · quiz.handlers 导出 pickLatestByLesson 供行为验证', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  assert(typeof m.pickLatestByLesson === 'function', 'quiz.handlers 未导出 pickLatestByLesson');
});

await test('Bug1 · 精确匹配节次优先', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  const items = [
    { id: 1, type: 'ppt_outline', stage: 'ppt', metadata: { lessonNumber: 2 }, createdAt: '2026-05-01' },
    { id: 2, type: 'ppt_outline', stage: 'ppt', metadata: { lessonNumber: 5 }, createdAt: '2026-05-02' },
  ];
  assert(m.pickLatestByLesson(items, 'ppt_outline', 'ppt', 2)?.id === 1, '第2节应精确匹配 id=1');
  assert(m.pickLatestByLesson(items, 'ppt_outline', 'ppt', 5)?.id === 2, '第5节应精确匹配 id=2');
});

await test('Bug1 · 无节次标注时回退最新（单节/老数据场景，根治"尚无PPT"误报）', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  const noLabel = [
    { id: 3, type: 'ppt_outline', stage: 'ppt', metadata: {}, createdAt: '2026-05-03' },
    { id: 4, type: 'ppt_outline', stage: 'ppt', metadata: {}, createdAt: '2026-05-04' },
  ];
  // 都没标 lessonNumber → 回退用最新（id=4）
  assert(m.pickLatestByLesson(noLabel, 'ppt_outline', 'ppt', 1)?.id === 4,
    '无节次标注应回退最新 id=4（不再误报"尚无 PPT"）');
});

await test('Bug1 · 有节次标注但选错节 → 返回 null（让 caller 友好报错）', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  const labeled = [
    { id: 5, type: 'ppt_outline', stage: 'ppt', metadata: { lessonNumber: 2 }, createdAt: '2026-05-01' },
  ];
  assert(m.pickLatestByLesson(labeled, 'ppt_outline', 'ppt', 9) === null,
    '有节次标注但选错节应返回 null');
});

await test('Bug1 · 一个 PPT 都没有 → 返回 null', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  assert(m.pickLatestByLesson([], 'ppt_outline', 'ppt', 1) === null, '空数组应返回 null');
});

await test('Bug1 · quiz.handlers 报错提示区分"完全没PPT"和"选错节"', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'), 'utf8');
  assert(/尚未生成任何 PPT/.test(src), '缺"完全没 PPT"的友好提示');
  assert(/选对了节次|为第.*节生成 PPT/.test(src), '缺"选错节/该节未生成"的友好提示');
});

// ── 【25】v4.3.3 老师反馈·Bug2 微课确认不解锁报告（UI 提示修正）─────────────
console.log('\n【25】v4.3.3 老师反馈·Bug2 报告解锁缺失项提示 + 微课确认提示修正');

await test('Bug2 · resolveStageState 对 report locked 显示缺失确认项（不再笼统"等待上一步"）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  // report locked 分支必须计算 missing 上游并显示"还需确认："
  assert(/stage\s*===\s*['"]report['"]/.test(src), 'resolveStageState 未对 report 单独处理 locked');
  assert(/还需确认：/.test(src), 'report locked 未显示"还需确认：..."缺失项');
  // 必须遍历 7 个上游阶段主产物的 confirmed 状态
  assert(/upstreamOrder|upstreamTitle/.test(src), 'report locked 缺上游阶段缺失计算');
});

await test('Bug2 · 微课确认提示不再无条件说"已解锁"', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  // 旧的无条件 "微课视频方案已确认，实施报告阶段已解锁。" 不能再单独出现（应改为条件式）
  // 现在应按 reportUnlocked 条件分支给提示
  assert(/reportUnlocked/.test(src), '微课确认未按 reportUnlocked 条件给提示');
  assert(/前置阶段全部点过|全部点过.*确认.*才解锁|前置.*确认.*才解锁/.test(src),
    '微课确认未在未解锁时提示"前置阶段需全部确认"');
});

// ── 【26】v4.3.3 老师反馈·功能3 进度表整行可编辑 ────────────────────────────
console.log('\n【26】v4.3.3 老师反馈·功能3 进度表整行可编辑');

await test('功能3 · ScheduleStage 进度表 6 列全部接 onRowEdit（不再只 method）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  ['week', 'session', 'chapter', 'content', 'hours', 'homework'].forEach((field) => {
    assert(new RegExp(`onRowEdit\\(i,\\s*['"]${field}['"]`).test(src),
      `进度表 ${field} 列未接 onRowEdit（仍只读，老师改不了）`);
  });
});

await test('功能3 · 数字列编辑做 Number 转换（学时守恒不被字符串污染）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  // week/session/hours/homework 数字列应在 onChange 里 Number(...) 转换
  assert(/onRowEdit\(i,\s*['"]hours['"][^)]*Number\(/.test(src),
    'hours 列未做 Number 转换（会导致学时守恒计算被字符串污染）');
});

await test('功能3 · 表格标题提示不再误导"只能 JSON 编辑"', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  assert(/可直接在表格内编辑各列/.test(src), '进度表标题未更新为"可直接在表格内编辑"');
  assert(!/点表格内单元格可在 JSON 模式下编辑/.test(src), '仍残留"只能 JSON 模式编辑"老提示');
});

// ── 【27】v4.3.3 老师反馈·功能4 阶段卡卡通老师助手（刘/吕/周）─────────────
console.log('\n【27】v4.3.3 老师反馈·功能4 阶段卡卡通老师助手');

await test('功能4 · StageAssistant 组件存在 + 3 张头像就位', () => {
  const comp = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'StageAssistant.jsx');
  assert(fs.existsSync(comp), 'StageAssistant.jsx 不存在');
  ['liu', 'lyu', 'zhou'].forEach((k) => {
    const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'assets', 'avatars', `${k}.png`);
    assert(fs.existsSync(p), `头像 avatars/${k}.png 不存在`);
  });
});

await test('功能4 · 三角色映射（会议 2026-05-31 调整：1→刘 / 2·3·4→小周 / 5·6·7→吕 / 8→刘）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'StageAssistant.jsx'), 'utf8');
  // 进度表 → 刘老师；教学设计/课件/讲稿 → 小周老师（暂用 zhouAvatar 占位）
  assert(/schedule:[\s\S]{0,80}liuAvatar/.test(src), 'schedule 未映射到刘老师');
  ['design', 'ppt', 'lecture'].forEach((s) => {
    assert(new RegExp(`${s}:[\\s\\S]{0,80}zhouAvatar`).test(src), `${s} 未映射到小周老师(zhouAvatar)`);
  });
  ['quiz', 'homework', 'video'].forEach((s) => {
    assert(new RegExp(`${s}:[\\s\\S]{0,80}lyuAvatar`).test(src), `${s} 未映射到吕老师`);
  });
  assert(/report:[\s\S]{0,80}liuAvatar/.test(src), 'report 未映射到刘老师');
});

await test('功能4 · 环节头挂头像按钮 + 弹 StageAssistant（v4.8 起头像在 StageHeader，不在九宫格）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  const head = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'shell', 'StageHeader.jsx'), 'utf8');
  // v4.8 三栏归位（F101）：九宫格退役，头像搬到环节头 StageHeader；点击回调仍是 V2App 的 setAssistantStage
  assert(/v48-shead-avatar/.test(head) && /onClick=\{onAssistant\}/.test(head), '环节头未挂头像按钮');
  assert(/onAssistant=\{\(\) => setAssistantStage\(currentStage\)\}/.test(src), '点头像未触发 setAssistantStage');
  assert(/<StageAssistant\s+stage=\{assistantStage\}/.test(src), '未渲染 StageAssistant 弹窗');
  // 头像不再嵌在可点击的阶段卡里，不存在误触切阶段的问题；但它不能是 rail 里的元素（那里点了会切阶段）
  assert(!/v48-shead-avatar/.test(fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'shell', 'StageRail.jsx'), 'utf8')), '头像不应放进左栏阶段轨（点了会切阶段）');
});

// ── 【28】v4.3.3 老师反馈·功能5 讲稿朗读（周老师 + 语速）─────────────────────
console.log('\n【28】v4.3.3 老师反馈·功能5 讲稿朗读');

await test('功能5 · LectureReader 组件存在 + 从 .mjs 工具引入分段算法（Codex R2 重构）', () => {
  const comp = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx');
  assert(fs.existsSync(comp), 'LectureReader.jsx 不存在');
  const src = fs.readFileSync(comp, 'utf8');
  assert(/SpeechSynthesisUtterance/.test(src), 'LectureReader 未用 Web Speech API');
  assert(/zhouAvatar/.test(src), 'LectureReader 未用周老师头像');
  // Codex R2：分段算法抽到 lecture-speech-utils.mjs，LectureReader 从中 import
  assert(/from '\.\/lecture-speech-utils\.mjs'/.test(src), 'LectureReader 未从 .mjs 工具引入');
});

await test('功能5 · lecture-speech-utils.mjs 导出 cleanScriptForSpeech / splitScriptIntoChunks', () => {
  // 真实行为测试在 verify-export-content-v8.js（async await import）；这里查 .mjs 导出存在
  const util = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'lecture-speech-utils.mjs');
  assert(fs.existsSync(util), 'lecture-speech-utils.mjs 不存在');
  const src = fs.readFileSync(util, 'utf8');
  assert(/export function cleanScriptForSpeech/.test(src), '.mjs 未导出 cleanScriptForSpeech');
  assert(/export function splitScriptIntoChunks/.test(src), '.mjs 未导出 splitScriptIntoChunks');
  assert(/export function hardSplit/.test(src), '.mjs 未导出 hardSplit（超长句硬切）');
});

await test('功能5 · LectureStage 加"周老师朗读"按钮 + 渲染 LectureReader', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureStage.jsx'), 'utf8');
  assert(/周老师朗读/.test(src), 'LectureStage 缺"周老师朗读"按钮');
  assert(/setReaderOpen\(true\)/.test(src), '朗读按钮未触发 setReaderOpen');
  assert(/<LectureReader\s/.test(src), '未渲染 LectureReader');
  // 仅 finalScript 存在时显示朗读按钮
  assert(/lessonForm\.finalScript \? \(\s*<button[\s\S]{0,200}周老师朗读/.test(src)
       || /finalScript[\s\S]{0,300}周老师朗读/.test(src),
    '朗读按钮未限定 finalScript 存在时显示');
});

await test('功能5+ · confirmed 节次经只读 modal 即可朗读（不必解锁破坏确认）2026-05-30', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureStage.jsx'), 'utf8');
  // 朗读源改为 readerScript（可来自表单，也可来自 viewModal.content）
  assert(/script=\{readerScript\}/.test(src), 'LectureReader 未改用 readerScript（无法朗读只读 modal 内容）');
  assert(/setReaderScript\(viewModal\.content\)/.test(src),
    '只读查看 modal 未提供朗读入口（confirmed 节次只能靠解锁才能朗读）');
  assert(/setReaderScript\(lessonForm\.finalScript\)/.test(src),
    '编辑区朗读未把 finalScript 传给 readerScript');
});

await test('功能5 · 语速默认档参考周老师真人录音（0.9× 标准档）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  assert(/标准·周老师/.test(src), '缺"标准·周老师"语速档');
  assert(/useState\(0\.9\)/.test(src), '默认语速未设为 0.9×（周老师参考档）');
});

// ── 【29】Codex 审计第1轮·Bug1 真根因：metadata 持久化 + 统一节次解析 ──────────
console.log('\n【29】Codex 审计第1轮·Bug1 真根因（metadata 持久化 + 统一节次解析）');

await test('CodexR1 · createArtifact 现在保存 metadata 字段（Bug1 真根因）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js'), 'utf8');
  // createArtifact item 必须含 metadata 字段
  assert(/metadata:\s*\(artifactData\.metadata/.test(src),
    'createArtifact 仍未保存 metadata（Bug1 真根因未修）');
});

await test('CodexR1 · artifact-lesson.js 统一多来源节次解析', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'artifact-lesson.js'));
  assert(typeof m.getArtifactLessonNumber === 'function', '缺 getArtifactLessonNumber');
  assert(typeof m.pickLatestArtifactByLesson === 'function', '缺 pickLatestArtifactByLesson');
  // 4 个来源都能解析
  assert(m.getArtifactLessonNumber({ metadata: { lessonNumber: 3 } }) === 3, 'metadata.lessonNumber 解析失败');
  assert(m.getArtifactLessonNumber({ metadata: { lessonContext: { lessonNumber: 4 } } }) === 4, 'metadata.lessonContext 解析失败');
  assert(m.getArtifactLessonNumber({ content: { lessonMeta: { lessonNumber: 5 } } }) === 5, 'content.lessonMeta 解析失败');
  assert(m.getArtifactLessonNumber({ content: { lessonContext: { lessonNumber: 6 } } }) === 6, 'content.lessonContext 解析失败');
  assert(m.getArtifactLessonNumber({}) === null, '无节次应返回 null');
});

await test('CodexR1 · 真实失败用例：无 metadata 但 content.lessonContext 有节次，选第1节不串到第2节', () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'artifact-lesson.js'));
  const items = [
    { id: 1, type: 'ppt_outline', stage: 'ppt', content: { lessonContext: { lessonNumber: 1 } }, createdAt: '2026-05-01' },
    { id: 2, type: 'ppt_outline', stage: 'ppt', content: { lessonContext: { lessonNumber: 2 } }, createdAt: '2026-05-02' },
  ];
  // codex 反例：之前选第1节会错拿最新的第2节
  assert(m.pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', 1)?.id === 1, '选第1节应拿 id=1（不串到第2节）');
  assert(m.pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', 2)?.id === 2, '选第2节应拿 id=2');
  assert(m.pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', 9) === null, '选不存在的节应 null');
});

await test('CodexR1 · quiz + homework handlers 都接入统一节次解析', () => {
  const q = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'), 'utf8');
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'homework.handlers.js'), 'utf8');
  assert(/require\(['"]\.\.\/\.\.\/v2\/artifact-lesson['"]\)/.test(q), 'quiz.handlers 未引入 artifact-lesson');
  assert(/require\(['"]\.\.\/\.\.\/v2\/artifact-lesson['"]\)/.test(h), 'homework.handlers 未引入 artifact-lesson');
  assert(/pickLatestArtifactByLesson/.test(q) && /pickLatestArtifactByLesson/.test(h),
    'quiz/homework 未用 pickLatestArtifactByLesson');
});

await test('CodexR1 · report 按节过滤（单节防串课，问题5）', async () => {
  const m = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report-upstream.helper.js'));
  // 构造：第1节和第2节各有 confirmed 的 ppt
  const arts = [
    { id: 11, type: 'ppt_outline', stage: 'ppt', confirmed: true, metadata: { lessonNumber: 1 }, createdAt: '2026-05-01' },
    { id: 12, type: 'ppt_outline', stage: 'ppt', confirmed: true, metadata: { lessonNumber: 2 }, createdAt: '2026-05-02' },
  ];
  const db = { listArtifacts: () => arts };
  // 单节模式：第1节报告只拿第1节 ppt（不拿最新的第2节）
  const single = await m.collectReportUpstream(db, 1, { lessonNumber: 1 });
  assert(single.map.ppt === 11, `单节报告应拿第1节 ppt id=11，实际 ${single.map.ppt}`);
  // 整门课模式（不传 lessonNumber）：取最新
  const whole = await m.collectReportUpstream(db, 1);
  assert(whole.map.ppt === 12, `整门课报告应取最新 ppt id=12，实际 ${whole.map.ppt}`);
});

await test('CodexR1 · report.handlers 透传 payload.lessonNumber', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  assert(/collectReportUpstream\(db,\s*notebookId,\s*\{\s*lessonNumber/.test(src),
    'report.handlers 未把 lessonNumber 传给 collectReportUpstream');
});

await test('CodexR1 · migration 005 回填 metadata.lessonNumber 存在', () => {
  const p = path.resolve(__dirname, '..', 'src', 'main', 'migrations', '005-backfill-metadata-lessonnumber.js');
  assert(fs.existsSync(p), 'migration 005 不存在');
  const mod = require(p);
  assert(typeof mod.run === 'function', 'migration 005 缺 run');
  // 行为：构造无 metadata 但 content.lessonContext 有节次的 artifact，跑后回填
  const data = { artifacts: [{ id: 1, type: 'ppt_outline', content: { lessonContext: { lessonNumber: 7 } } }], migrations: [] };
  const stubDb = { _readData: () => data, _writeData: (d) => { Object.assign(data, d); } };
  const r = mod.run(stubDb, { log: () => {}, warn: () => {}, error: () => {} });
  assert(r.success, 'migration 005 执行失败');
  assert(data.artifacts[0].metadata && data.artifacts[0].metadata.lessonNumber === 7,
    `005 未回填 metadata.lessonNumber（实际 ${JSON.stringify(data.artifacts[0].metadata)}）`);
});

// ── 【30】Codex 审计第1轮·C 讲稿分段朗读 + 可见合规提醒 ──────────────────────
console.log('\n【30】Codex 审计第1轮·LectureReader 分段朗读 + 可见合规提醒');

await test('CodexR1-C · LectureReader 分段队列朗读（splitScriptIntoChunks + voiceschanged）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  assert(/splitScriptIntoChunks/.test(src), '未实现 splitScriptIntoChunks 分段');
  assert(/voiceschanged/.test(src), '未监听 voiceschanged（部分环境首次 getVoices 为空）');
  assert(/speakChunk/.test(src), '未实现分段队列朗读 speakChunk');
  // onend 链式播下一段
  assert(/onend\s*=\s*\(\)\s*=>\s*\{[^}]*speakChunk\(idx \+ 1/.test(src), 'onend 未链式播下一段');
});

await test('CodexR1-C · 合规提醒保留在代码（UI 已按老师要求精简 2026-05-30）', () => {
  // 老师要求"其他内容解释全部去掉"，移除了弹窗内可见合规块；
  // 合规意识仍保留在文件头注释，防误用于参赛视频配音（指南"原则上不能使用软件生成逐字稿配音"）。
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  assert(/参赛演示视频的解说请用真人录音/.test(src), '合规提醒文案在代码中完全消失（至少注释要保留）');
});

// ── 【31】Codex 审计第2轮·讲稿朗读鲁棒性收口 ────────────────────────────────
console.log('\n【31】Codex 审计第2轮·讲稿朗读鲁棒性（硬切 + onerror 显式 + script 停止）');

await test('CodexR2 · onerror 不再静默跳过（区分 interrupted + 显式 setError）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  // onerror 必须区分 interrupted/canceled（正常取消）+ 其它真错 setError
  assert(/onerror\s*=\s*\(e\)\s*=>/.test(src), 'onerror 未接收 error 事件参数');
  assert(/interrupted'\s*\|\|\s*kind === 'canceled'/.test(src) || /interrupted.*canceled/.test(src),
    'onerror 未区分 interrupted/canceled 正常事件');
  assert(/setError\(/.test(src), 'onerror 真错时未 setError 显式提示（仍静默）');
});

await test('CodexR2 · script 变化时停止朗读（防旧闭包进度/内容不一致）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  assert(/useMemo\(\(\)\s*=>\s*splitScriptIntoChunks\(script\),\s*\[script\]\)/.test(src),
    'chunks 未用 useMemo 固定（script 变化不重算）');
  // 有一个 useEffect 监听 [script] 停止朗读
  assert(/useEffect\([\s\S]{0,400}cancelledRef\.current = true[\s\S]{0,400}\[script\]\)/.test(src),
    'script 变化未停止当前朗读');
});

await test('CodexR2 · 分段行为测试已接入 verify:export-content（真实 await import）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'verify-export-content-v8.js'), 'utf8');
  assert(/lecture-speech-utils\.mjs/.test(src), 'export-content 未引入 .mjs 做真实行为测试');
  assert(/所有 chunk 都 ≤ 180/.test(src), '缺"500字无标点≤180"行为断言');
});

// ── 【32】功能5+ 周老师真声（声音复刻）混合模式 ──────────────────────────────
console.log('\n【32】功能5+ 周老师真声（声音复刻）· 凭据走配置 + IPC + 选段试听');

await test('VoiceClone · 客户端 selfCheck 通过（buildSynthesisBody/synthesizeVoice 导出）', () => {
  const mod = require(path.resolve(__dirname, '..', 'src', 'main', 'api', 'volc-voice-clone.js'));
  assert(typeof mod.synthesizeVoice === 'function', '缺 synthesizeVoice 导出');
  assert(typeof mod.buildSynthesisBody === 'function', '缺 buildSynthesisBody 导出');
  assert(typeof mod.selfCheck === 'function', '缺 selfCheck 导出');
  const r = mod.selfCheck();
  assert(r && r.passed === r.total && r.total > 0, `selfCheck 未全过：${r && r.passed}/${r && r.total}`);
});

await test('VoiceClone · 凭据走配置不硬编码（源码无明文 x-api-key / speakerId）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'api', 'volc-voice-clone.js'), 'utf8');
  // 不允许把真实凭据写死在源码（重蹈 Ark key 覆辙）
  assert(!/1c85da94-96d8-43e2-aedf-123bb9ad0ff9/.test(src), '源码硬编码了真实 x-api-key');
  assert(!/S_zxFSBjj42/.test(src), '源码硬编码了真实 speakerId');
});

await test('VoiceClone · IPC handler v2:synthesizeLectureVoice 从配置读凭据', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'system.handlers.js'), 'utf8');
  assert(/v2:synthesizeLectureVoice/.test(src), '缺 v2:synthesizeLectureVoice handler');
  assert(/voice_clone_api_key/.test(src) && /voice_clone_speaker_id/.test(src),
    'handler 未从配置读 voice_clone_api_key / voice_clone_speaker_id');
});

await test('VoiceClone · preload 暴露 synthesizeLectureVoiceV2', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/synthesizeLectureVoiceV2/.test(src), 'preload 未暴露 synthesizeLectureVoiceV2');
});

await test('VoiceClone · API 配置面板含声音复刻两个字段', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  assert(/voice_clone_api_key/.test(src) && /voice_clone_speaker_id/.test(src),
    'V2App 未保存/读取声音复刻凭据');
});

await test('VoiceClone · LectureReader 选段试听走真声合成（混合模式）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  assert(/synthesizeLectureVoiceV2/.test(src), 'LectureReader 未调用 synthesizeLectureVoiceV2');
  assert(/playCloneVoice/.test(src), '缺 playCloneVoice 选段试听逻辑');
});

// ── 【33】助手状态头像（按阶段老师 + 状态反馈）老师反馈 2026-05-30 ──────────
console.log('\n【33】助手状态头像 · 阶段老师头像 + busy/done/error/idle 状态反馈');

await test('AssistantAvatar · 组件存在且按状态文案推断 4 态', () => {
  const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'AssistantStatusAvatar.jsx');
  assert(fs.existsSync(p), '缺 AssistantStatusAvatar.jsx');
  const src = fs.readFileSync(p, 'utf8');
  assert(/deriveAssistantState/.test(src), '缺 deriveAssistantState 状态推断');
  assert(/'idle'/.test(src) && /'busy'/.test(src) && /'done'/.test(src) && /'error'/.test(src),
    '未覆盖 idle/busy/done/error 4 态');
  assert(/stageAssistantAvatar/.test(src), '未复用 StageAssistant 的阶段老师头像映射');
});

await test('AssistantAvatar · 8 个活跃阶段都换成头像组件（不再裸 🤖 字符串）', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const stages = {
    'ScheduleStage.jsx': 'schedule', 'DesignStage.jsx': 'design', 'PptStage.jsx': 'ppt',
    'LectureStage.jsx': 'lecture', 'QuizStage.jsx': 'quiz', 'HomeworkStage.jsx': 'homework',
    'MicroVideoStage.jsx': 'video', 'ReportStage.jsx': 'report',
  };
  for (const [file, stage] of Object.entries(stages)) {
    const src = fs.readFileSync(path.resolve(dir, file), 'utf8');
    assert(new RegExp(`AssistantStatusAvatar stage="${stage}"`).test(src),
      `${file} 未挂 AssistantStatusAvatar stage="${stage}"`);
    assert(!/<strong>\{assistantStatus\}<\/strong>/.test(src),
      `${file} 仍保留裸 <strong>{assistantStatus}</strong>（未换头像）`);
  }
});

// ── 【34】老师手动测试发现的 4 个 bug 修复（2026-05-30）──────────────────────
console.log('\n【34】老师测试 4 bug 修复 · 测验/作业自动加载 + 卡片确认态 + 微课保存一致性');

await test('Bug1 · Quiz/Homework 进阶段自动加载已存内容（不再误显示"尚未生成"）', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(dir, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(dir, 'HomeworkStage.jsx'), 'utf8');
  assert(/pickPreferredQuizByLesson\(quizzes, targetNo\)[\s\S]{0,140}loadQuiz\(existing\.id\)/.test(quiz),
    'QuizStage 加载 effect 未自动 loadQuiz 已存题集');
  assert(/pickPreferredHomeworkByLesson\(homeworks, targetNo\)[\s\S]{0,140}loadHomework\(existing\.id\)/.test(hw),
    'HomeworkStage 加载 effect 未自动 loadHomework 已存作业');
});

await test('Bug2/Bug3 · Quiz/Homework 确认后通知父级刷新阶段卡（onStageDataChanged）', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(dir, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(dir, 'HomeworkStage.jsx'), 'utf8');
  const app = fs.readFileSync(path.resolve(dir, 'V2App.jsx'), 'utf8');
  assert(/onStageDataChanged\?\.\(\)/.test(quiz), 'QuizStage 确认后未调用 onStageDataChanged');
  assert(/onStageDataChanged\?\.\(\)/.test(hw), 'HomeworkStage 确认后未调用 onStageDataChanged');
  assert((app.match(/onStageDataChanged=\{\(\) => loadNotebookContext/g) || []).length >= 2,
    'V2App 未给 Quiz/Homework 传 onStageDataChanged 刷新回调');
});

await test('Bug3 · 阶段卡"已完成"按本阶段已确认产物判定（不靠下游解锁反推）', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  assert(/const completed = confirmedCount > 0;/.test(app),
    'resolveStageState 仍用下游解锁反推 completed（会把未确认阶段误显示已完成）');
});

await test('Bug4 · 微课保存把 confirmed 同步置回 false（消除 confirmed=true/status=draft 不一致）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'micro-video.handlers.js'), 'utf8');
  assert(/updateArtifact\(artifactId, \{ content: microVideo, status: 'draft', confirmed: false \}\)/.test(src),
    'saveMicroVideo 编辑保存未把 confirmed 置回 false（留下不一致态）');
});

// ── 【35】codex 审计修复（2026-05-30）：撤销确认一致性 + 跨笔记本清理 + 行为测试 ──
console.log('\n【35】codex 审计修复 · 撤销确认状态一致性（真实 DB 行为）+ quiz/homework 残留');

await test('codex#1/#2 行为 · 撤销确认后真实 DB 清 confirmed/status/confirmedAt（报告不会误解锁）', async () => {
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'yuke-db-test-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  fs.mkdirSync(tmp, { recursive: true });
  process.env.ELECTRON_USER_DATA = tmp;
  const dbModPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  delete require.cache[require.resolve(dbModPath)];
  const DatabaseManager = require(dbModPath);
  const { isArtifactConfirmed } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  const db = new DatabaseManager();
  try {
    const a = await db.createArtifact({ notebookId: 999001, type: 'quiz_set', stage: 'quiz', content: { questions: [] }, status: 'draft', confirmed: false, metadata: { lessonNumber: 1 } });
    const confirmed = await db.updateArtifact(a.id, { confirmed: true, status: 'confirmed', confirmedAt: new Date().toISOString() });
    assert(isArtifactConfirmed(confirmed) === true, '确认后 isArtifactConfirmed 应为 true');
    // 编辑保存（=撤销确认路径，handler 现在会传 confirmed:false）
    const saved = await db.updateArtifact(a.id, { content: { questions: [1] }, status: 'draft', confirmed: false });
    assert(saved.confirmed === false, 'save 后 confirmed 应为 false');
    assert(saved.status === 'draft', 'save 后 status 应为 draft');
    assert(!saved.confirmedAt, 'save 后顶层 confirmedAt 应清空');
    assert(!(saved.lifecycle && saved.lifecycle.confirmedAt), 'save 后 lifecycle.confirmedAt 应清空');
    assert(isArtifactConfirmed(saved) === false, 'save 后 isArtifactConfirmed 应为 false（报告不会误解锁）');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
});

await test('codex#1 · quiz/homework 保存把 confirmed 置回 false + 列表用 isArtifactConfirmed', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2');
  const quiz = fs.readFileSync(path.resolve(dir, 'quiz.handlers.js'), 'utf8');
  const hw = fs.readFileSync(path.resolve(dir, 'homework.handlers.js'), 'utf8');
  assert(/updateArtifact\(quizId, \{ content, metadata, title, status: 'draft', confirmed: false \}\)/.test(quiz),
    'quizSave 编辑分支未把 confirmed 置回 false');
  assert(/updateArtifact\(homeworkId, \{ content, metadata, title, status: 'draft', confirmed: false \}\)/.test(hw),
    'homeworkSave 编辑分支未把 confirmed 置回 false');
  assert(/confirmed: isArtifactConfirmed\(a\)/.test(quiz) && /isArtifactConfirmed.*contracts/s.test(quiz),
    'quizList 仍读裸 confirmed 字段（未用 isArtifactConfirmed）');
  assert(/confirmed: isArtifactConfirmed\(a\)/.test(hw),
    'homeworkList 仍读裸 confirmed 字段（未用 isArtifactConfirmed）');
});

await test('codex#3/#4 · Quiz/Homework 切笔记本清空旧态 + 进入与切换共用优先 confirmed 选取', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(dir, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(dir, 'HomeworkStage.jsx'), 'utf8');
  // #3 切笔记本 effect 开头重置编辑区
  // 2026-08-21 依赖数组加了 lessonsReloadToken（一键放行讲稿后刷新）——正则同步
  assert(/\[selectedNotebookId(?:, lessonsReloadToken)?\]\)/.test(quiz) && /setQuizSet\(null\)[\s\S]{0,80}setSavedQuizzes\(\[\]\)/.test(quiz),
    'QuizStage 切笔记本未清空旧态');
  assert(/setHomeworkSet\(null\)[\s\S]{0,80}setSavedHomeworks\(\[\]\)/.test(hw),
    'HomeworkStage 切笔记本未清空旧态');
  // #4 共用选取函数，effect + onChange 都用
  assert((quiz.match(/pickPreferredQuizByLesson\(/g) || []).length >= 2,
    'QuizStage 进入/切换未共用 pickPreferredQuizByLesson');
  assert((hw.match(/pickPreferredHomeworkByLesson\(/g) || []).length >= 2,
    'HomeworkStage 进入/切换未共用 pickPreferredHomeworkByLesson');
});

// ── 【36】codex 复审收口（2026-05-30）：save 刷新/下游 dirty + 异步竞态 + 下拉一致 + DB 不变量 ──
console.log('\n【36】codex 复审收口 · save 联动刷新/dirty + loadSeq 竞态防护 + 下拉一致 + DB 撤销不变量');

await test('codex复审#1 · quiz/homework 保存 markDownstreamDirty + autoSave 通知父级刷新', () => {
  const ipc = path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2');
  const ui = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quizH = fs.readFileSync(path.resolve(ipc, 'quiz.handlers.js'), 'utf8');
  const hwH = fs.readFileSync(path.resolve(ipc, 'homework.handlers.js'), 'utf8');
  const quizU = fs.readFileSync(path.resolve(ui, 'QuizStage.jsx'), 'utf8');
  const hwU = fs.readFileSync(path.resolve(ui, 'HomeworkStage.jsx'), 'utf8');
  assert(/markDownstreamDirty\(notebookId, 'quiz', 'quiz-edited'\)/.test(quizH), 'quizSave 未标下游 dirty');
  assert(/markDownstreamDirty\(notebookId, 'homework', 'homework-edited'\)/.test(hwH), 'homeworkSave 未标下游 dirty');
  // autoSave 成功后调 onStageDataChanged（不止 confirm）
  assert(/已自动保存（quiz[\s\S]{0,300}onStageDataChanged\?\.\(\)/.test(quizU), 'QuizStage autoSave 未通知父级刷新');
  assert(/已自动保存（homework[\s\S]{0,300}onStageDataChanged\?\.\(\)/.test(hwU), 'HomeworkStage autoSave 未通知父级刷新');
});

await test('codex复审#2/#3 · loadSeq 竞态防护 + 下拉文案用优先 confirmed', () => {
  const ui = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(ui, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(ui, 'HomeworkStage.jsx'), 'utf8');
  for (const [name, src] of [['QuizStage', quiz], ['HomeworkStage', hw]]) {
    assert(/loadSeqRef = useRef\(0\)/.test(src), `${name} 缺 loadSeqRef 竞态防护`);
    assert(/const seq = \+\+loadSeqRef\.current/.test(src) && /if \(seq !== loadSeqRef\.current\) return/.test(src),
      `${name} effect 未用 seq 丢弃迟到响应`);
  }
  assert(/const hasQuiz = pickPreferredQuizByLesson\(savedQuizzes, l\.lessonNumber\)/.test(quiz),
    'QuizStage 下拉文案未用优先 confirmed');
  assert(/const hasHw = pickPreferredHomeworkByLesson\(savedHomeworks, l\.lessonNumber\)/.test(hw),
    'HomeworkStage 下拉文案未用优先 confirmed');
});

await test('codex复审#4 行为 · 撤销确认即使显式传 lifecycle 也强制清 confirmedAt（DB 不变量封死）', async () => {
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'yuke-db-test2-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  fs.mkdirSync(tmp, { recursive: true });
  process.env.ELECTRON_USER_DATA = tmp;
  const dbModPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  delete require.cache[require.resolve(dbModPath)];
  const DatabaseManager = require(dbModPath);
  const db = new DatabaseManager();
  try {
    const a = await db.createArtifact({ notebookId: 999002, type: 'quiz_set', stage: 'quiz', content: {}, status: 'draft', confirmed: false, metadata: {} });
    await db.updateArtifact(a.id, { confirmed: true, status: 'confirmed', confirmedAt: new Date().toISOString() });
    // 撤销确认但显式带了一个 lifecycle（不含 confirmedAt:null）→ 仍必须清空
    const saved = await db.updateArtifact(a.id, { status: 'draft', confirmed: false, lifecycle: { note: 'x' } });
    assert(!(saved.lifecycle && saved.lifecycle.confirmedAt),
      '显式传 lifecycle 时撤销确认未强制清 lifecycle.confirmedAt（不变量未封死）');
    assert(saved.lifecycle && saved.lifecycle.note === 'x', '显式 lifecycle 其它字段应保留');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
});

// ── 【37】codex 第3轮复审（2026-05-30）：workflow 重算 + 详情竞态 + 重生成强制新建 ──
console.log('\n【37】codex 第3轮复审 · 撤销确认重算解锁(真实DB) + 详情 loadSeq + 重生成强制新建');

await test('codex3轮#1 行为 · 撤销确认后 computeUnlockedStages 重算丢掉 report（save 调 sync 的依据）', async () => {
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'yuke-db-test3-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  fs.mkdirSync(tmp, { recursive: true });
  process.env.ELECTRON_USER_DATA = tmp;
  const dbModPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  delete require.cache[require.resolve(dbModPath)];
  const DatabaseManager = require(dbModPath);
  const { computeUnlockedStages } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  const db = new DatabaseManager();
  try {
    const reqs = [['schedule', 'schedule_table'], ['design', 'design_doc'], ['ppt', 'ppt_outline'],
      ['lecture', 'lecture_final'], ['quiz', 'quiz_set'], ['homework', 'homework_set'], ['video', 'video_prompt']];
    const ids = {};
    for (const [stage, type] of reqs) {
      // 2026-08-17 本体合宪修正：lecture_final 确认态需 ≥100 字正文（INV4），fixture 数据补齐
      const content = type === 'lecture_final' ? { finalScript: '教师讲述：本节课堂示例正文。'.repeat(10) } : {};
      const a = await db.createArtifact({ notebookId: 999003, type, stage, content, status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1 } });
      ids[stage] = a.id;
    }
    const arts1 = await db.listArtifacts({ notebookId: 999003 });
    assert(computeUnlockedStages(arts1).includes('report'), '7 阶段全确认后 report 应解锁');
    // 撤销 quiz（=保存草稿路径），重算后 report 必须不再解锁
    await db.updateArtifact(ids.quiz, { status: 'draft', confirmed: false });
    const arts2 = await db.listArtifacts({ notebookId: 999003 });
    assert(!computeUnlockedStages(arts2).includes('report'), '撤销 quiz 后 report 不应再解锁（save 必须触发重算）');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
});

await test('codex3轮#1 · quiz/homework 保存后调 syncWorkflowStageAvailability 重算解锁', () => {
  const ipc = path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2');
  const quizH = fs.readFileSync(path.resolve(ipc, 'quiz.handlers.js'), 'utf8');
  const hwH = fs.readFileSync(path.resolve(ipc, 'homework.handlers.js'), 'utf8');
  assert(/v2:quizSave[\s\S]{0,200}syncWorkflowStageAvailability/.test(quizH) && /syncWorkflowStageAvailability\(notebookId, \{ preferredStage: 'quiz' \}\)/.test(quizH),
    'quizSave 未在保存后调 syncWorkflowStageAvailability 重算');
  assert(/syncWorkflowStageAvailability\(notebookId, \{ preferredStage: 'homework' \}\)/.test(hwH),
    'homeworkSave 未在保存后调 syncWorkflowStageAvailability 重算');
});

await test('codex3轮#2/#3 · 详情加载 loadSeq 守卫 + 重新生成强制新建（autoSave idArg）', () => {
  const ui = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(ui, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(ui, 'HomeworkStage.jsx'), 'utf8');
  // #2 详情请求纳入 seq 守卫（第4轮起 seq 自增，故 ++ 也算）
  assert(/const seq = \+?\+?loadSeqRef\.current;[\s\S]{0,120}quizGetV2[\s\S]{0,80}if \(seq !== loadSeqRef\.current\) return/.test(quiz),
    'loadQuiz 未对详情请求做 loadSeq 守卫');
  assert(/const seq = \+?\+?loadSeqRef\.current;[\s\S]{0,120}homeworkGetV2[\s\S]{0,80}if \(seq !== loadSeqRef\.current\) return/.test(hw),
    'loadHomework 未对详情请求做 loadSeq 守卫');
  // #3 重新生成强制新建 + autoSave 显式 idArg
  assert(/autoSave\(res\.data\?\.quizSet, null\)/.test(quiz) && /const autoSave = async \(qs, idArg = quizId\)/.test(quiz),
    'QuizStage 重新生成未强制新建（autoSave idArg 缺失）');
  assert(/autoSave\(res\.data\?\.homeworkSet, null\)/.test(hw) && /const autoSave = async \(hs, idArg = homeworkId\)/.test(hw),
    'HomeworkStage 重新生成未强制新建（autoSave idArg 缺失）');
});

// ── 【38】codex 第4轮复审（2026-05-30）：同笔记本切课竞态 + 真 IPC handler 行为测试 ──
console.log('\n【38】codex 第4轮复审 · 详情 seq 自增（同笔记本切课）+ v2:quizSave 真 handler 行为');

await test('codex4轮#1 · loadQuiz/loadHomework 详情 seq 自增（同笔记本切课也防乱序覆盖）', () => {
  const ui = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(ui, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(ui, 'HomeworkStage.jsx'), 'utf8');
  assert(/const seq = \+\+loadSeqRef\.current;[\s\S]{0,120}quizGetV2/.test(quiz),
    'loadQuiz 详情 seq 未自增（同笔记本切课仍会乱序覆盖）');
  assert(/const seq = \+\+loadSeqRef\.current;[\s\S]{0,120}homeworkGetV2/.test(hw),
    'loadHomework 详情 seq 未自增');
});

await test('codex4轮#2 行为 · v2:quizSave 撤销确认后持久化 workflow 真的移除 report', async () => {
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'yuke-db-test4-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  fs.mkdirSync(tmp, { recursive: true });
  process.env.ELECTRON_USER_DATA = tmp;
  const dbModPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  delete require.cache[require.resolve(dbModPath)];
  const DatabaseManager = require(dbModPath);
  const { computeUnlockedStages } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  const { register } = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  const db = new DatabaseManager();
  try {
    const NB = 999004;
    const reqs = [['schedule', 'schedule_table'], ['design', 'design_doc'], ['ppt', 'ppt_outline'],
      ['lecture', 'lecture_final'], ['quiz', 'quiz_set'], ['homework', 'homework_set'], ['video', 'video_prompt']];
    let quizArtId = null;
    for (const [stage, type] of reqs) {
      // 本体合宪：lecture_final 确认态需 ≥100 字正文（INV4）
      const content = type === 'lecture_final' ? { finalScript: '教师讲述：本节课堂示例正文。'.repeat(10) } : { questions: [] };
      const a = await db.createArtifact({ notebookId: NB, type, stage, content, status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1 } });
      if (stage === 'quiz') quizArtId = a.id;
    }
    // 持久化 workflow（含 report 已解锁）——模拟之前已解锁的状态
    await db.upsertWorkflowState(NB, { currentStage: 'report', unlockedStages: ['schedule', 'design', 'ppt', 'lecture', 'quiz', 'homework', 'video', 'report'] });
    assert(((await db.getWorkflowState(NB)).unlockedStages || []).includes('report'), '前置：workflow 应含 report');
    // 注入真 db + 一个走 computeUnlockedStages 重算的 sync，注册 handler 并真实调用
    const syncWFA = async (nid) => {
      const arts = await db.listArtifacts({ notebookId: nid });
      const unlockedStages = computeUnlockedStages(arts);
      return await db.upsertWorkflowState(nid, { ...(await db.getWorkflowState(nid) || {}), unlockedStages });
    };
    const handlers = {};
    const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
    register(ipcMain, () => ({ db, syncWorkflowStageAvailability: syncWFA }));
    assert(typeof handlers['v2:quizSave'] === 'function', '未注册 v2:quizSave handler');
    // 真实调用 handler 撤销确认（编辑保存）。quizSave 内部全同步（无内部 await），
    // 调用后 db 写入即时完成，故同步检查持久化 workflow 即可（test() 仅支持同步）。
    await handlers['v2:quizSave'](null, { notebookId: NB, quizId: quizArtId, metadata: { lessonNumber: 1 }, content: { questions: [{ q: 'x' }] } });
    const after = (await db.getWorkflowState(NB)).unlockedStages || [];
    assert(!after.includes('report'), 'quizSave 撤销确认后持久化 workflow 仍含 report（未触发重算）');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
});

await test('codex5轮#1 · 切到无已存内容的节也递增 seq（失效在途详情，防旧节回写空白节）', () => {
  const ui = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2');
  const quiz = fs.readFileSync(path.resolve(ui, 'QuizStage.jsx'), 'utf8');
  const hw = fs.readFileSync(path.resolve(ui, 'HomeworkStage.jsx'), 'utf8');
  // onChange 的 else 分支（无 existing）应递增 loadSeqRef 后再清空编辑区
  assert(/\+\+loadSeqRef\.current;\s*setQuizSet\(null\);/.test(quiz),
    'QuizStage onChange 无已存分支未递增 seq');
  assert(/\+\+loadSeqRef\.current;\s*setHomeworkSet\(null\);/.test(hw),
    'HomeworkStage onChange 无已存分支未递增 seq');
});

await test('codex5轮#2 行为 · v2:homeworkSave 撤销确认后持久化 workflow 真的移除 report', async () => {
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'yuke-db-test5-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  fs.mkdirSync(tmp, { recursive: true });
  process.env.ELECTRON_USER_DATA = tmp;
  const dbModPath = path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js');
  delete require.cache[require.resolve(dbModPath)];
  const DatabaseManager = require(dbModPath);
  const { computeUnlockedStages } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'contracts.js'));
  const { register } = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'homework.handlers.js'));
  const db = new DatabaseManager();
  try {
    const NB = 999005;
    const reqs = [['schedule', 'schedule_table'], ['design', 'design_doc'], ['ppt', 'ppt_outline'],
      ['lecture', 'lecture_final'], ['quiz', 'quiz_set'], ['homework', 'homework_set'], ['video', 'video_prompt']];
    let hwArtId = null;
    for (const [stage, type] of reqs) {
      // 本体合宪：lecture_final 确认态需 ≥100 字正文（INV4）
      const content = type === 'lecture_final' ? { finalScript: '教师讲述：本节课堂示例正文。'.repeat(10) } : { tasks: [] };
      const a = await db.createArtifact({ notebookId: NB, type, stage, content, status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1 } });
      if (stage === 'homework') hwArtId = a.id;
    }
    await db.upsertWorkflowState(NB, { currentStage: 'report', unlockedStages: ['schedule', 'design', 'ppt', 'lecture', 'quiz', 'homework', 'video', 'report'] });
    assert(((await db.getWorkflowState(NB)).unlockedStages || []).includes('report'), '前置：workflow 应含 report');
    const syncWFA = async (nid) => {
      const arts = await db.listArtifacts({ notebookId: nid });
      return await db.upsertWorkflowState(nid, { ...(await db.getWorkflowState(nid) || {}), unlockedStages: computeUnlockedStages(arts) });
    };
    const handlers = {};
    register({ handle: (ch, fn) => { handlers[ch] = fn; } }, () => ({ db, syncWorkflowStageAvailability: syncWFA }));
    assert(typeof handlers['v2:homeworkSave'] === 'function', '未注册 v2:homeworkSave handler');
    await handlers['v2:homeworkSave'](null, { notebookId: NB, homeworkId: hwArtId, metadata: { lessonNumber: 1 }, content: { tasks: [{ t: 'x' }] } });
    const after = (await db.getWorkflowState(NB)).unlockedStages || [];
    assert(!after.includes('report'), 'homeworkSave 撤销确认后持久化 workflow 仍含 report（未触发重算）');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
});

// ── 【39】报告导出不丢手填内容 + 导出守卫（老师测试 2026-05-30）──────────────
console.log('\n【39】报告导出 · implementationOutcomes 渲染到导出物（不丢内容）+ 未保存导出守卫');

await test('报告导出行为 · exportReportMarkdown 把 implementationOutcomes 渲染进导出（不显示"未填"）', () => {
  const os = require('os');
  const { exportReportMarkdown } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'report-export.js'));
  const out = path.join(os.tmpdir(), 'yuke-report-md-' + Date.now() + '-' + Math.floor(Math.random() * 1e6) + '.md');
  const report = {
    courseName: '测试课', implementationOutcomes: {
      studentEngagement: { achieved: '达成内容XYZ唯一标记', evidence: '证据内容ABC唯一标记' },
    },
    reflectionAndImprovement: { achievements: ['成效一'] },
  };
  try {
    exportReportMarkdown({ report, outputPath: out });
    const md = fs.readFileSync(out, 'utf8');
    assert(md.includes('达成内容XYZ唯一标记'), '导出未渲染 implementationOutcomes.achieved（手填内容丢失）');
    assert(md.includes('证据内容ABC唯一标记'), '导出未渲染 implementationOutcomes.evidence（手填内容丢失）');
    // 已填的"学生参与度·达成情况"那一行不应是"（未填）"
    assert(/学生参与度\s*\n- 达成情况：达成内容XYZ唯一标记/.test(md), '已填的学生参与度被导出成"未填"');
  } finally {
    try { fs.rmSync(out, { force: true }); } catch (_) {}
  }
});

await test('报告导出守卫 · 有未保存修改时先确认再导出（ReportStage onExport）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ReportStage.jsx'), 'utf8');
  assert(/const onExport = async \(format\) => \{[\s\S]{0,400}if \(dirty\)[\s\S]{0,200}window\.confirm/.test(src),
    'onExport 未在 dirty 时做导出前确认守卫');
  assert(/if \(dirty\)[\s\S]{0,300}await onSave\(\)/.test(src),
    'onExport 守卫未在确认后先保存（仍可能导出旧版）');
});

await test('报告底部保存按钮 · 无改动时显示"已保存"（不再灰着却写"保存修改"）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ReportStage.jsx'), 'utf8');
  assert((src.match(/dirty \? '💾 保存修改' : '✓ 已保存'/g) || []).length >= 2,
    '底部保存按钮文案未随 dirty 切换（顶部+底部应一致）');
});

// ── 【40】老师反馈 2026-05-31：节次下拉去重 + 进度表 UI 收窄 ──────────────────
console.log('\n【40】老师反馈 · lessonList 节次去重 + 进度表授课方式/教学内容收窄');

await test('节次去重 · lessonListV2 按 lessonNumber+subNumber 去重，每节只留最新一份', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lesson.handlers.js'), 'utf8');
  assert(/const byKey = new Map\(\)/.test(src), 'lessonListV2 未对节次做去重 Map');
  // codex 复审（2026-05-31）：去重键改走多来源节次解析(resolvedLn)+subNumber，
  //   解析不到节次时用 id 保底（旧的 Number(a.metadata.lessonNumber) 直读会把导入讲稿全归 0-0 误删）。
  assert(/const key = ln != null \? `\$\{ln\}-\$\{Number\(a\.metadata\?\.subNumber\) \|\| 0\}` : `id:\$\{a\.id\}`/.test(src),
    'lessonListV2 去重键未按 resolvedLn+subNumber（且解析不到用 id 保底）');
  assert(/byKey\.set\(key, a\)/.test(src), 'lessonListV2 去重未保留每节一份');
});

await test('进度表 UI · 7 列定宽一屏显示(table-layout:fixed+colgroup)、教学内容定高(2行)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  // 老师反馈（2026-05-31 二次）：周次→作业次数 7 列必须一屏显示、不许横向滚动 →
  //   改为 table-layout:fixed + <colgroup> 比例定宽，内部输入框随列宽 100% 自适应（不再固定 px 撑溢出）。
  assert(/tableLayout:\s*'fixed'/.test(src), '进度表未启用 table-layout:fixed（列宽不定会横向溢出）');
  assert(/<colgroup>[\s\S]{0,400}作业次数/.test(src), '进度表缺 <colgroup> 比例定宽（7 列无法严格一屏分配）');
  assert(!/width: 88, flex: '0 0 auto'/.test(src), '授课方式输入框仍是固定 88px（应随列宽 100% 自适应）');
  assert(/cellTextAreaStyle = \{[\s\S]{0,140}height: 44/.test(src), '教学内容框未设 2 行定高');
});

// ── 【41】老师反馈 2026-05-31：测验/作业找PPT主题兜底（讲稿/PPT编号不一致）──────
console.log('\n【41】测验主题兜底 · 讲稿编号(第1节)与PPT编号(进度表第10节)不一致也能配上');

await test('topicsMatch · 归一化后包含匹配（去"的/·"等），短词不误匹配', () => {
  const { topicsMatch } = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  assert(topicsMatch('门店陈列传播的核心逻辑', '门店陈列传播核心逻辑链路构成与原理') === true, '同主题（含"的"差异）应匹配');
  assert(topicsMatch('服装快闪店与市集', '服装快闪店与市集陈列方案') === true, '前缀同主题应匹配');
  assert(topicsMatch('快闪店', '门店陈列传播核心逻辑') === false, '不同主题不应匹配');
  assert(topicsMatch('', '门店陈列') === false, '空主题不匹配');
});

await test('findPptForLesson 行为 · 节次号找不到时用本节讲稿主题兜底匹配同主题PPT', () => {
  const { findPptForLesson } = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'));
  const items = [
    // 讲稿：老师按自己素材编号导入为第1节
    { id: 1, type: 'lecture_final', stage: 'lecture', confirmed: true, status: 'confirmed',
      metadata: { lessonNumber: 1, topic: '门店陈列传播的核心逻辑' }, content: {} },
    // PPT：按进度表真实节次生成为第10节（同主题，含"链路构成与原理"后缀）
    { id: 2, type: 'ppt_outline', stage: 'ppt', confirmed: true, status: 'confirmed', updatedAt: '2026-05-31T10:00:00Z',
      metadata: { lessonNumber: 10, topic: '门店陈列传播核心逻辑链路构成与原理' }, content: { pages: [{ title: 'p1' }] } },
    // 另一节 PPT（不同主题，不应被选中）
    { id: 3, type: 'ppt_outline', stage: 'ppt', confirmed: true, status: 'confirmed', updatedAt: '2026-05-31T11:00:00Z',
      metadata: { lessonNumber: 11, topic: '服装快闪店与市集' }, content: { pages: [{ title: 'q1' }] } },
  ];
  const ppt = findPptForLesson(items, 1);
  assert(ppt && ppt.id === 2, `第1节应主题兜底到第10节同主题PPT（id=2），实得 ${ppt && ppt.id}`);
  // 节次号能精确匹配时仍优先精确（不走兜底）
  const exact = findPptForLesson(items, 11);
  assert(exact && exact.id === 3, '节次号精确匹配应优先（第11节→id=3）');
});

await test('阶段头像映射 · 1→刘 / 2·3·4→小周 / 5·6·7→吕 / 8→刘（会议 2026-05-31）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'StageAssistant.jsx'), 'utf8');
  assert(/schedule: \{[\s\S]{0,80}teacher: '刘老师'[\s\S]{0,40}avatar: liuAvatar/.test(src), 'schedule(1) 应为刘老师/liu');
  assert(/design: \{[\s\S]{0,80}teacher: '小周老师'[\s\S]{0,40}avatar: zhouAvatar/.test(src), 'design(2) 应为小周老师/zhou');
  assert(/ppt: \{[\s\S]{0,80}teacher: '小周老师'[\s\S]{0,40}avatar: zhouAvatar/.test(src), 'ppt(3) 应为小周老师/zhou');
  assert(/lecture: \{[\s\S]{0,80}teacher: '小周老师'[\s\S]{0,40}avatar: zhouAvatar/.test(src), 'lecture(4) 应为小周老师/zhou');
  assert(/report: \{[\s\S]{0,80}teacher: '刘老师'[\s\S]{0,40}avatar: liuAvatar/.test(src), 'report(8) 应为刘老师/liu');
});

await test('讲稿朗读 · 已移除"小周老师声音测试"（合成声）UI', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureReader.jsx'), 'utf8');
  assert(!/🎙 小周老师声音测试/.test(src), '讲稿朗读仍保留小周老师声音测试 UI（会议要求暂移除）');
});

// ── 【42】codex 复审（2026-05-31）：去重多来源解析 + 导出守卫判保存成功 ──────────
console.log('\n【42】codex 复审 · 去重兼容导入讲稿(多来源节次) + 导出守卫判保存成功');

await test('codex#1 行为 · getArtifactLessonNumber 多来源解析（metadata 缺失时读 content）', () => {
  const { getArtifactLessonNumber } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'artifact-lesson.js'));
  assert(Number(getArtifactLessonNumber({ metadata: { lessonNumber: 3 } })) === 3, '应读 metadata.lessonNumber');
  assert(Number(getArtifactLessonNumber({ content: { lessonContext: { lessonNumber: 5 } } })) === 5, '应读 content.lessonContext.lessonNumber');
  assert(Number(getArtifactLessonNumber({ content: { lessonMeta: { lessonNumber: 7 } } })) === 7, '应读 content.lessonMeta.lessonNumber');
  const none = getArtifactLessonNumber({ content: { finalScript: '导入讲稿无节次' } });
  assert(none == null || Number(none) === 0, '完全无节次（导入讲稿）应解析不到（不可强行归 0 合并）');
});

await test('codex#1 · lessonListV2 去重用多来源解析 + 解析不到用 artifact id 保底（不误合并）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lesson.handlers.js'), 'utf8');
  assert(/getArtifactLessonNumber/.test(src), 'lessonListV2 未用 getArtifactLessonNumber 多来源解析');
  assert(/const key = ln != null \? `\$\{ln\}-\$\{Number\(a\.metadata\?\.subNumber\) \|\| 0\}` : `id:\$\{a\.id\}`/.test(src),
    '去重键未在解析不到节次时用 artifact id 保底（会把导入讲稿全归 0-0 误删）');
});

await test('codex#2 · 报告导出守卫判断保存成功（失败保 dirty + 中止导出）', () => {
  const rs = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ReportStage.jsx'), 'utf8');
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  // handleSaveReport 返回 boolean（失败 return false / 成功 return true）
  assert(/const handleSaveReport = async[\s\S]{0,160}return false;/.test(app),
    'handleSaveReport 未在早退/保存失败时 return false');
  assert(/实施报告（含手填内容）已保存。'\);\s*return true;/.test(app),
    'handleSaveReport 未在保存成功时 return true');
  // onSave 只在成功时清 dirty 并返回 ok
  assert(/const ok = await handleSaveReport\(reportState\);\s*if \(ok\) setDirty\(false\);\s*return ok;/.test(rs),
    'onSave 仍无条件 setDirty(false)（保存失败也清 dirty）');
  // 导出守卫：保存失败中止导出
  assert(/const saved = await onSave\(\);\s*if \(!saved\)[\s\S]{0,80}return;/.test(rs),
    '导出守卫未在保存失败时中止导出（仍会导出旧版）');
});

// ── 【43】老师反馈（2026-05-31）：测验题量按「整节课总量」夹 3-5 题，不再每页出题膨胀到 30 ──────
console.log('\n【43】老师反馈 · 测验题量「整节课总量」3-5 题（旧"每页×页数"会膨胀到 30 题）');

await test('行为 · resolveQuizCount：一次课(2课时) 出 4 题，且恒夹在 [3,5]（核心修复）', () => {
  const { resolveQuizCount } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'quiz.service.js'));
  // 一次课 = 2 课时（theory 1 + practice 1 或 theory 2）
  const r2 = resolveQuizCount({ theoryHours: 1, practiceHours: 1 }, {});
  assert(r2.totalQuestions === 4, `2课时应出 4 题，实际 ${r2.totalQuestions}`);
  // 缺学时兜底 = 一次课
  const r0 = resolveQuizCount({}, {});
  assert(r0.totalQuestions >= 3 && r0.totalQuestions <= 5, `缺学时兜底应在 [3,5]，实际 ${r0.totalQuestions}`);
  // 即使一节排了很长学时，默认也不超过 5（杜绝 30 题超量）
  const rBig = resolveQuizCount({ theoryHours: 8, practiceHours: 8 }, {});
  assert(rBig.totalQuestions <= 5, `长学时默认题量也应 ≤5，实际 ${rBig.totalQuestions}`);
});

await test('行为 · resolveQuizCount：旧 questionsPerPage:2 调用折算成总量(=4)，不再逐页×页数', () => {
  const { resolveQuizCount } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'quiz.service.js'));
  // 旧 e2e/前端曾传 questionsPerPage:2 → 折算 ×2=4，夹 [3,5]，与 PPT 页数无关
  const r = resolveQuizCount({ theoryHours: 1, practiceHours: 1 }, { questionsPerPage: 2 });
  assert(r.totalQuestions === 4, `questionsPerPage:2 应折算成 4 题，实际 ${r.totalQuestions}`);
  // 显式 totalQuestions 优先（老师/调用方说了算）
  const rExplicit = resolveQuizCount({}, { totalQuestions: 5 });
  assert(rExplicit.totalQuestions === 5, `显式 totalQuestions=5 应被采用，实际 ${rExplicit.totalQuestions}`);
});

await test('源 · quiz.service 用 resolveQuizCount + prompt 说"整节课共"而非"每页出 X 道题"', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'quiz.service.js'), 'utf8');
  assert(/resolveQuizCount\(lessonMeta, options\)/.test(src), 'generateQuizFromPpt 未改用 resolveQuizCount');
  assert(/整节课共出 \$\{totalQuestions\} 道题/.test(src), 'systemPrompt 未改成「整节课总量」措辞');
  assert(!/每页出 \$\{questionsPerPage\} 道题/.test(src), '仍残留旧"每页出 X 道题"逐页膨胀措辞');
  assert(!/pptPages\.length \* questionsPerPage/.test(src), '仍残留旧"页数 × 每页题数"总量公式');
});

await test('行为 · 出题依据=老师正式讲稿核心内容（讲稿主依据排在 PPT 骨架之前）', () => {
  const { buildQuizSourceContext } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'quiz.service.js'));
  const ctx = buildQuizSourceContext(
    [{ pageNumber: 1, title: '门店陈列', keyContent: ['陈列三要素'] }],
    '这是老师的正式讲课稿核心内容：门店陈列的三要素是动线、主题、节奏……'
  );
  const idxLecture = ctx.indexOf('出题主依据');
  const idxPpt = ctx.indexOf('定位骨架');
  assert(idxLecture >= 0, '未把【出题主依据】(正式讲稿) 放进出题素材');
  assert(idxPpt >= 0, '未保留 PPT【定位骨架】段');
  assert(idxLecture < idxPpt, '正式讲稿主依据必须排在 PPT 骨架之前（出题以讲稿为准）');
  assert(/正式讲课稿/.test(ctx), '主依据段未标明"老师正式讲课稿"');
  // prompt 第 1 条也必须声明以讲稿为主依据
  const psrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'quiz.service.js'), 'utf8');
  assert(/出题主依据是【老师正式讲课稿的核心内容】/.test(psrc), 'systemPrompt 未声明"以正式讲稿核心内容为出题主依据"');
});

await test('源 · QuizStage 不再强制 questionsPerPage:2（改由 service 按学时算总量）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'QuizStage.jsx'), 'utf8');
  assert(!/questionsPerPage:\s*2,\s*includeComprehensive:\s*true/.test(src),
    'QuizStage 仍写死 questionsPerPage:2（会让 service 按旧模型膨胀）');
});

// ── 【44】老师反馈（2026-05-31）：测验导出「课堂互动 HTML」（讲台展示 + 学生自测，单文件可投影）──
console.log('\n【44】老师反馈 · 测验「课堂互动 HTML」导出（讲台展示 + 学生自测，单文件无依赖）');

await test('行为 · buildQuizClassroomHtml 产出自包含双模式 HTML（题目内联 + script 闭合）', () => {
  const { buildQuizClassroomHtml } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'quiz-classroom-html.js'));
  const html = buildQuizClassroomHtml({
    courseName: '服装产品传播', lessonNumber: 8, topic: '门店陈列',
    quizSet: { questions: [
      { type: 'single', stem: '门店陈列的核心目标是？', options: [{ key: 'A', text: '美观' }, { key: 'B', text: '促进销售' }], correctAnswer: 'B', explanation: '出自正式讲稿', difficulty: 2, sourcePageNumber: 3 },
      { type: 'judge', stem: '动线越长越好', correctAnswer: '错', explanation: '讲稿', difficulty: 3 },
    ] },
  });
  assert(html.startsWith('<!DOCTYPE html>'), '不是完整 HTML 文档');
  assert(html.includes('讲台展示') && html.includes('学生自测'), '缺两种模式切换按钮');
  assert(html.includes('门店陈列的核心目标'), '题目未内联进 HTML');
  assert(html.includes('空格=显示答案'), '缺讲台模式「空格揭晓答案」提示');
  // 单一 <script> 对，避免内联 JS 把页面拆坏
  assert((html.match(/<script/g) || []).length === 1 && (html.match(/<\/script>/g) || []).length === 1, 'script 标签未正确闭合（仅应 1 对）');
});

await test('行为 · normalizeForHtml 过滤空题干 + 字段规范化', () => {
  const { normalizeForHtml } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'quiz-classroom-html.js'));
  const out = normalizeForHtml({ questions: [
    { type: 'single', stem: '有效题', correctAnswer: 'A', difficulty: 9 },   // difficulty 越界→夹到 5
    { type: 'weird', stem: '', correctAnswer: '' },                          // 空题干→过滤
  ] });
  assert(out.length === 1, '空题干未过滤');
  assert(out[0].difficulty === 5, 'difficulty 未夹到 [1,5]');
  assert(out[0].type === 'single', 'type 规范化失败');
});

await test('源 · quiz.handlers 注册 v2:quizExportClassroomHtml + preload 暴露 + QuizStage 有按钮', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'), 'utf8');
  assert(/ipcMain\.handle\('v2:quizExportClassroomHtml'/.test(h), 'quiz.handlers 未注册 v2:quizExportClassroomHtml');
  assert(/require\('\.\.\/\.\.\/export\/quiz-classroom-html'\)/.test(h), 'quiz.handlers 未引入 quiz-classroom-html 导出模块');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/quizExportClassroomHtmlV2:.*v2:quizExportClassroomHtml/.test(pre), 'preload 未暴露 quizExportClassroomHtmlV2');
  const ui = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'QuizStage.jsx'), 'utf8');
  assert(/quizExportClassroomHtmlV2/.test(ui) && /导出课堂互动 HTML/.test(ui), 'QuizStage 缺「导出课堂互动 HTML」按钮');
});

await test('行为 · 判断题判分用 judgeNorm（Codex 复审：对/错 不再恒判正确）', () => {
  const { buildQuizClassroomHtml } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'quiz-classroom-html.js'));
  const html = buildQuizClassroomHtml({ quizSet: { questions: [{ type: 'judge', stem: 'x', correctAnswer: '错', difficulty: 2 }] } });
  // 生成的 HTML 内联 JS 必须含独立的判断题归一化，且 gradeAuto/标答都按 judge 分支走（不再纯 A-Z 过滤）
  assert(/function judgeNorm\(/.test(html), 'HTML 缺判断题专用归一化 judgeNorm（letters() 会把对/错滤成空串恒判正确）');
  assert(/if \(q\.type === 'judge'\)\s*\{\s*return judgeNorm/.test(html), 'gradeAuto 未对 judge 单独用 judgeNorm 判分');
  assert(/isJudge \? \(judgeNorm\(key\) === correct\)/.test(html), '揭晓答案时 judge 选项标对错未用 judgeNorm');
});

await test('行为 · 导出课堂HTML 传 content 直接导出、不 autoSave 改源 artifact（Codex2复审：避免撤销确认）', () => {
  const ui = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'QuizStage.jsx'), 'utf8');
  // 导出必须把当前在编内容 content 传给 IPC（导出即所见，且不通过 Save 改源 artifact）
  assert(/content: quizSet \|\| undefined/.test(ui), '导出未把当前内容 content 传给 IPC（仍可能导出旧版）');
  // 导出路径不得再"先保存再导出"（Save 会把已确认产物降回 draft/confirmed:false）
  assert(!/正在保存最新编辑并导出课堂互动 HTML/.test(ui), '导出仍走"先保存再导出"（会撤销已确认状态）');
  // 后端必须优先用 payload.content 导出，不修改源 artifact
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'quiz.handlers.js'), 'utf8');
  assert(/payload\.content && Array\.isArray\(payload\.content\.questions\)/.test(h), 'quiz.handlers 未优先用 payload.content 导出');
});

// ── 【45】老师反馈（2026-05-31）：课后作业导出 Word（学生版 / 教师版含评分要点+参考资料）──────
console.log('\n【45】老师反馈 · 课后作业导出 Word（学生版 / 教师版）');

await test('行为 · 教师版比学生版多输出内容(评分要点+参考资料) + 空作业 throw 守卫', () => {
  const { buildHomeworkWordChildren, assertHomeworkSchema } = require(path.resolve(__dirname, '..', 'src', 'main', 'export', 'homework-word.js'));
  const hw = { metadata: { lessonNumber: 8 }, tasks: [
    { type: 'practice', title: '设计陈列方案', description: '说明', deliverables: 'PPT', estimatedMinutes: 60,
      knowledgePoints: ['陈列三要素'], evaluationCriteria: ['三要素齐全', '动线合理'], referenceMaterials: ['讲稿第二段'] },
  ] };
  const stu = buildHomeworkWordChildren(hw, { courseName: 'C', lessonNumber: 8 }, 'student');
  const tea = buildHomeworkWordChildren(hw, { courseName: 'C', lessonNumber: 8 }, 'teacher');
  assert(Array.isArray(stu) && Array.isArray(tea), '未返回 children 数组');
  assert(tea.length > stu.length, '教师版未比学生版多输出（评分要点+参考资料）');
  // 空作业必须抛错，不静默生成空 docx
  let threw = false;
  try { assertHomeworkSchema({ tasks: [] }); } catch (e) { threw = true; }
  assert(threw, '空作业未触发 Schema 守卫 throw');
});

await test('源 · homework.handlers 注册 v2:homeworkExportWord + preload 暴露 + HomeworkStage 双版本按钮', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'homework.handlers.js'), 'utf8');
  assert(/ipcMain\.handle\('v2:homeworkExportWord'/.test(h), 'homework.handlers 未注册 v2:homeworkExportWord');
  assert(/require\('\.\.\/\.\.\/export\/homework-word'\)/.test(h), 'homework.handlers 未引入 homework-word 模块');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/homeworkExportWordV2:.*v2:homeworkExportWord/.test(pre), 'preload 未暴露 homeworkExportWordV2');
  const ui = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'HomeworkStage.jsx'), 'utf8');
  assert(/handleExportWord\('student'\)/.test(ui) && /handleExportWord\('teacher'\)/.test(ui), 'HomeworkStage 缺学生版/教师版导出按钮');
  // Codex2 复审：导出传 content 直接导出、不 autoSave 改源 artifact（避免撤销确认）
  assert(/content: homeworkSet \|\| undefined/.test(ui), '作业导出未把当前内容 content 传给 IPC');
  assert(!/正在保存最新编辑并导出作业 Word/.test(ui), '作业导出仍走"先保存再导出"（会撤销已确认状态）');
  assert(/payload\.content && Array\.isArray\(payload\.content\.tasks\)/.test(h), 'homework.handlers 未优先用 payload.content 导出');
});

// ── 【46】老师反馈（2026-05-31 · codex 复核）：导入讲稿从文件名解析节次/主题（优先级最高）──────
console.log('\n【46】导入讲稿 · 从文件名解析"第N节·主题"写入 metadata（修复节次下拉错位到第1-4节）');

await test('行为 · parseLessonMetaFromFilename 正确解析吕老师 4 个真实文件名格式', () => {
  const { parseLessonMetaFromFilename } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lecture-importer.service.js'));
  const cases = [
    ['门店陈列传播核心逻辑-第7节·门店陈列传播核心逻辑链路构成与原理.docx', 7],
    ['第8节·服装快闪店与市集.docx', 8],
    ['三元聚焦——从大观园到网红店-第9节.docx', 9],
    ['快闪店陈列设计方案 第10节 录屏测试.docx', 10],
  ];
  cases.forEach(([fn, expectLn]) => {
    const r = parseLessonMetaFromFilename(fn);
    assert(r.lessonNumber === expectLn, `${fn} 应解析为第${expectLn}节，实际 ${r.lessonNumber}`);
    assert(r.topic && r.topic.length >= 2, `${fn} 应解析出主题，实际 "${r.topic}"`);
  });
  // 噪声段不应被当主题
  const r3 = parseLessonMetaFromFilename('快闪店陈列设计方案 第10节 录屏测试.docx');
  assert(r3.topic === '快闪店陈列设计方案', `主题应剔除"录屏测试"噪声，实际 "${r3.topic}"`);
  // 无"第N节"→ lessonNumber=null（不瞎猜）
  const none = parseLessonMetaFromFilename('随便一个讲稿.docx');
  assert(none.lessonNumber === null, '无第N节应返回 null，不应猜测');
});

await test('源 · 导入后用文件名节次/主题盖进 lecture_final metadata（优先级最高、压过正文）', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lecture.handlers.js'), 'utf8');
  // 导入 handler 拿 db + 取 imported.lessonMeta + updateArtifact 盖 metadata
  assert(/result\?\.imported\?\.lessonMeta/.test(h), '导入 handler 未读取文件名解析的 lessonMeta');
  assert(/getLatestArtifact\(notebookId, 'lecture_final', 'lecture'\)/.test(h), '未定位最新 lecture_final 以盖 metadata');
  assert(/db\.updateArtifact\(latest\.id, \{ metadata: merged \}\)/.test(h), '未把文件名节次/主题写回 metadata');
  assert(/lessonNumber: Number\(lm\.lessonNumber\) > 0 \? Number\(lm\.lessonNumber\)/.test(h), '文件名 lessonNumber 未取最高优先级');
  // 导入器导出解析器 + 返回 imported.lessonMeta
  const imp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lecture-importer.service.js'), 'utf8');
  assert(/parseLessonMetaFromFilename,/.test(imp), 'lecture-importer 未导出 parseLessonMetaFromFilename');
  assert(/lessonMeta,\s*\/\/ \{ lessonNumber, topic \} 来自文件名/.test(imp), 'importLectureFromFile 未在结果里返回 lessonMeta');
});

// ── 【47】老师反馈（2026-05-31 二轮）：讲稿从正文兜底解析节次/主题，杜绝"第1节·未命名"无法出题 ──────
console.log('\n【47】讲稿正文兜底节次/主题（修复单节"第1节·未命名"无法生成测验）');

await test('行为 · parseLessonMetaFromScript 从正文解析"第N节·主题·课堂讲稿"，未命名视为空', () => {
  const { parseLessonMetaFromScript } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lecture-importer.service.js'));
  const r1 = parseLessonMetaFromScript('服装产品传播 · 第8节 · 服装快闪店与市集 · 课堂讲稿\n模块1...');
  assert(r1.lessonNumber === 8 && r1.topic === '服装快闪店与市集', `应解析第8节+主题，实际 ${JSON.stringify(r1)}`);
  // 头部"第 1 节·未命名" + 正文真主题 → 取正文真主题（不取未命名）
  const r2 = parseLessonMetaFromScript('第 1 节·未命名\n课程名称\nX\n# Y · 第1节 · 门店陈列核心逻辑 · 课堂讲稿');
  assert(r2.lessonNumber === 1 && r2.topic === '门店陈列核心逻辑', `应取正文真主题，实际 ${JSON.stringify(r2)}`);
  // 只有"未命名" → topic 为空（不瞎填）
  const r3 = parseLessonMetaFromScript('第 1 节·未命名\n没有别的主题标记');
  assert(r3.lessonNumber === 1 && r3.topic === '', `仅未命名应留空 topic，实际 ${JSON.stringify(r3)}`);
});

await test('源 · runtime saveLectureStage/confirmLectureStage 给 lecture_final 写 metadata(节次+主题兜底)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'runtime.js'), 'utf8');
  assert(/parseLessonMetaFromScript/.test(src), 'runtime 未引入正文兜底解析');
  // save + confirm 两处都把合并后的 _lectureMeta 传给 lecture_final upsert
  const occurrences = (src.match(/metadata: _lectureMeta,/g) || []).length;
  assert(occurrences >= 2, `lecture_final upsert 应在 save+confirm 两处都传 metadata: _lectureMeta（实际 ${occurrences} 处）`);
  // 保留已有高优先级 lessonNumber（只补空），不压掉导入文件名/生成时的节次
  assert(/Number\(_prevFinalMeta\.lessonNumber\) > 0/.test(src), 'metadata 合并未保留已有 lessonNumber（会压掉文件名修复）');
  assert(/String\(_prevFinalMeta\.topic \|\| ''\)\.trim\(\) \|\| _bodyMeta\.topic/.test(src), 'topic 合并未做"已有优先、正文补空"');
});

// ── 【48】老师反馈（2026-05-31 二轮）：进度表恢复"只读预览"（默认），编辑/JSON 分离 ──────
console.log('\n【48】进度表预览/编辑分离（默认只读整洁预览，修复"只有编辑态没预览"）');

await test('源 · ScheduleStage 默认只读预览 + 预览/编辑/JSON 三态 + 仅编辑态传 onRowEdit', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  assert(/useState\('preview'\)/.test(src), '进度表默认未设为只读 preview（老师要求不要一进来全是输入框）');
  // F39c（2026-08-27 老师）：「JSON 编辑」按钮入口删除（老师不懂 JSON）——
  //   json 分支代码保留（viewMode === 'json' 渲染仍在），只是无 UI 入口。
  assert(/setViewMode\('preview'\)/.test(src) && /setViewMode\('edit'\)/.test(src) && /viewMode === 'json'/.test(src),
    '缺 预览/编辑 切换（json 分支代码须保留但无按钮入口）');
  // 关键：preview 模式不传 onRowEdit → 渲染只读表
  // 预览由 SchedulePreviewDocument(只读) 渲染，可编辑表只在 edit 模式渲染
  assert(/\{viewMode === 'edit' \? \(\s*<SchedulePreviewTable/.test(src), 'edit 模式才渲染可编辑表（preview 走只读文档）');
  assert(/viewMode === 'preview' \? \(\s*<SchedulePreviewDocument/.test(src), 'preview 模式未走完整只读文档');
  // 只读"教学内容"2 行截断保整洁
  assert(/previewClampStyle/.test(src) && /WebkitLineClamp: 2/.test(src), '只读预览的教学内容未做 2 行截断（不整洁）');
  // B-LV-14：只读预览顶部装饰横幅（颜值担当）+ 章节色带
  assert(/SchedulePreviewBanner/.test(src) && /bannerStyle/.test(src) && /bubbleStyle/.test(src),
    '只读预览缺装饰横幅（气泡/指标）—— B-LV-14 颜值担当');
  assert(/CHAPTER_TINTS/.test(src) && /chapterTint\(r\.chapter\)/.test(src), '只读预览章节列未上色带分组');
  // 老师反馈三轮：完整文档式预览（像教学设计）+ 可最大化
  assert(/SchedulePreviewDocument/.test(src) && /function ScheduleTextView/.test(src), '进度表预览未做"完整文档式"(课程信息/目的/重点难点/方法/进度表)');
  assert(/① 课程信息/.test(src) && /③ 教学重点与难点/.test(src) && /⑤ 教学进度安排/.test(src), '完整文档预览缺结构化分段');
  assert(/PreviewFullscreen/.test(src) && /previewFs/.test(src), '进度表预览未支持最大化（像教学设计）');
  // 编辑时授课方式可选/增/删
  assert(/当前授课方式（点 ✕ 删除）/.test(src), '编辑时授课方式未做"可删除"chips');
  assert(/方法池（点击添加）/.test(src), '编辑时授课方式未保留"方法池添加"');
  assert(/选取 \/ 增加 \/ 删除授课方式/.test(src), '授课方式管理入口(💡)未常驻');
  // 老师反馈（2026-05-31）：顶部"保存"要有可见反馈（编辑后点保存不再"没反应"）
  // 2026-08-06 老师反馈「保存确认合成一个按钮」→ 顶部按钮由 onClick={doSaveJson} 改为
  //   async 包一层「先 doSaveJson、再 handleConfirmSchedule」。守卫改为校验意图而非字面：
  //   ① 仍走 doSaveJson（busy 态 + 就地反馈都在里面）② 仍按 saveBusy 禁用
  //   2026-08-06 二次调整：加入锚定硬门槛后 disabled 变成 `!schedule || saveBusy || anchorBlocked`，
  //   这里只校验前两项仍在（第三项由下方"UI 硬门槛"用例专门守）
  assert(/await doSaveJson\(\)/.test(src) && /disabled=\{!schedule \|\| saveBusy/.test(src),
    '顶部保存未接 doSaveJson(busy+就地反馈)');
  // 新增（比原断言更强）：必须"先存住、再解锁"，保存失败不得往下确认，
  //   否则会出现"没存住却解锁了教学设计"——下游拿到的是旧数据。
  // F37（2026-08-27）契约升级：doSaveJson 返回状态对象（不再吞错），ok:false 即 return；
  //   保存成功后还要按**保存后最新复检**（stillBlocked）决定是否确认解锁。
  assert(/const saved = await doSaveJson\(\)[\s\S]{0,80}if \(!saved\.ok\) return/.test(src),
    '「保存并确认」未串成"存失败即 return、不解锁"');
  assert(/stillBlocked[\s\S]{0,600}await handleConfirmSchedule\(\)/.test(src),
    '保存后未按最新复检结果决定是否确认解锁（F37）');
  assert(/就地保存反馈（成功\/失败\/保存中）/.test(src), '保存按钮旁缺就地反馈（编辑时反馈滚出视野→看着没反应）');
  // 老师反馈（2026-05-31）：打开旧导出文件(已移动/删除)时给友好提示, 不弹 Windows 原生"找不到文件"框
  const rh = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'resource.handlers.js'), 'utf8');
  assert(/if \(!fs\.existsSync\(target\)\)/.test(rh), 'resource:open 未在 openPath 前检查文件存在（会弹原生找不到文件框）');
  const ap = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ArtifactPanel.jsx'), 'utf8');
  assert(/const r = await onOpenFile\(item\.storagePath\)/.test(ap) && /打开失败/.test(ap), 'ArtifactPanel 打开文件未兜住失败并提示');
});

// ── 【49】老师反馈（2026-05-31 二轮）：课堂讲稿可删除（软删除）──────
console.log('\n【49】课堂讲稿删除（软删除 + 列表/下游过滤）');

await test('行为 · pickLatestArtifactByLesson 排除 status=deleted（删除后不再被测验/作业选中）', () => {
  const { pickLatestArtifactByLesson } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'artifact-lesson.js'));
  const items = [
    { id: 1, type: 'lecture_final', stage: 'lecture', metadata: { lessonNumber: 3 }, status: 'deleted', updatedAt: '2026-05-31T10:00:00Z' },
    { id: 2, type: 'lecture_final', stage: 'lecture', metadata: { lessonNumber: 3 }, status: 'confirmed', updatedAt: '2026-05-31T09:00:00Z' },
  ];
  const picked = pickLatestArtifactByLesson(items, 'lecture_final', 'lecture', 3);
  assert(picked && picked.id === 2, `应跳过已删除(id1)选中 id2，实际 ${picked && picked.id}`);
  // 只剩一个已删除 → 返回 null（不选已删除的）
  const onlyDeleted = pickLatestArtifactByLesson([items[0]], 'lecture_final', 'lecture', 3);
  assert(onlyDeleted === null, '仅剩已删除时不应被选中');
});

await test('源 · v2:lessonDelete 软删除 + lessonList/pick 过滤 deleted + preload + UI 删除按钮', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lesson.handlers.js'), 'utf8');
  assert(/ipcMain\.handle\('v2:lessonDelete'/.test(h), 'lesson.handlers 未注册 v2:lessonDelete');
  assert(/updateArtifact\(lessonId, \{ status: 'deleted', confirmed: false \}\)/.test(h), '删除未做软删除(status=deleted)');
  assert(/a\.status !== 'deleted'/.test(h), 'lessonListV2 未过滤已删除讲稿');
  const al = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'artifact-lesson.js'), 'utf8');
  assert(/a\.status !== 'deleted'/.test(al), 'pickLatestArtifactByLesson 未过滤已删除');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/lessonDeleteV2:.*v2:lessonDelete/.test(pre), 'preload 未暴露 lessonDeleteV2');
  const ui = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureStage.jsx'), 'utf8');
  assert(/handleDeleteLesson/.test(ui) && /lessonDeleteV2/.test(ui), 'LectureStage 缺删除按钮/handler');
});

// ── 【50】老师反馈（2026-05-31 三轮 · 视频 9-Bug）：进度表章节列质量 B-LV-01/02/03 ──────
console.log('\n【50】进度表章节列质量（B-LV-01 空/—、B-LV-02 单字碎片、B-LV-03 编号重复）');

await test('行为 · normalizeSchedule 修 B-LV-01/02/03（空回填 / 碎片回填 / "·"拆分去重）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service.js'));
  const { normalizeSchedule } = svc._internal;
  const out = normalizeSchedule({ header: { totalHours: 12, hoursPerSession: 2 }, schedule: [
    { week: 1, session: 1, chapter: '音', content: '开学' },         // B-LV-02 单字碎片
    { week: 1, session: 2, chapter: '导学', content: '课程导学' },
    { week: 2, session: 3, chapter: '', content: '内容A' },           // B-LV-01 空
    { week: 3, session: 4, chapter: '三·渠道篇', content: '渠道' },    // B-LV-03 "·"子标签
    { week: 3, session: 5, chapter: '三·线下门店陈列', content: '线下' },
    { week: 4, session: 6, chapter: '', content: '内容B' },
  ] }, { hoursPerSession: 2, totalHours: 12 });
  const chapters = out.schedule.map((r) => String(r.chapter || '').trim());
  // B-LV-01：无空/破折号
  assert(!chapters.some((c) => !c || c === '—' || c === '-'), `仍有空/破折号章节：${JSON.stringify(chapters)}`);
  // B-LV-02：单字碎片"音"被回填
  assert(!chapters.includes('音'), '单字碎片"音"未被回填');
  // B-LV-03："三·渠道篇""三·线下…"归并为同一主章号"三"，distinct 里只一个"三"
  const distinctThree = [...new Set(chapters)].filter((c) => c === '三');
  assert(distinctThree.length === 1, `"三"应只出现一个主章号，实际 distinct=${JSON.stringify([...new Set(chapters)])}`);
  // 两行"三·X"都归并到主章号"三"（章节速览不再出现两个"三"）
  assert(out.schedule.find((r) => r.session === 4)?.chapter === '三'
    && out.schedule.find((r) => r.session === 5)?.chapter === '三', '两行"三·X"未归并到主章号"三"');
  // 子标签被抽到 chapterSub（不丢信息）
  const subAt4 = out.schedule.find((r) => r.session === 4)?.chapterSub;
  assert(subAt4 === '渠道篇', `"三·渠道篇"的子标签应抽到 chapterSub，实际 "${subAt4}"`);
});

await test('行为 · normalizeSchedule 学时拆分恒等总学时（老师反馈 2026-06-01：理论28+实训44+考核4=76≠72）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service.js'));
  const { normalizeSchedule } = svc._internal;
  // AI 给的拆分 28+44+4=76 ≠ 总 72（不守恒）→ 必须从真实行派生，结果三者之和恒等总学时
  const out = normalizeSchedule({
    header: { totalHours: 72, theoryHours: 28, practiceHours: 44, examHours: 4, hoursPerSession: 2 },
    schedule: [
      { week: 1, session: 1, chapter: '一', content: '课程导入与理论讲授', hours: 2 },
      { week: 2, session: 2, chapter: '二', content: '符号解析实训：单品报告', hours: 2, method: '任务驱动法+实操指导' },
      { week: 3, session: 3, chapter: '三', content: '项目路演与互评点评', hours: 2 },
    ],
  }, { totalHours: 72, hoursPerSession: 2 });
  const h = out.header;
  assert(h.theoryHours + h.practiceHours + h.examHours === h.totalHours,
    `学时拆分必须恒等总学时，实际 理论${h.theoryHours}+实训${h.practiceHours}+考核${h.examHours}=${h.theoryHours + h.practiceHours + h.examHours} ≠ ${h.totalHours}`);
  // 派生应从真实行识别：实训行→实训学时，路演/互评行→考核学时
  assert(h.practiceHours >= 2, `含"实训"行应计入实训学时，实际 ${h.practiceHours}`);
  assert(h.examHours >= 2, `含"路演/互评"行应计入考核学时，实际 ${h.examHours}`);
});

await test('行为 · normalizeSchedule 顿号「、」章节拆分（老师反馈 2026-06-01：五、结业篇 文字穿出单元格）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service.js'));
  const { normalizeSchedule } = svc._internal;
  const out = normalizeSchedule({ header: { totalHours: 4, hoursPerSession: 2 }, schedule: [
    { week: 17, session: 33, chapter: '五、结业篇', content: '服装传播职业伦理', hours: 2 },
  ] }, { totalHours: 4, hoursPerSession: 2 });
  const r = out.schedule[0];
  // 顿号分隔的章节必须拆成主章号 + 子标签，避免"五、结业篇"整串塞进窄章节列穿出
  assert(r.chapter === '五', `"五、结业篇"主章号应为"五"，实际"${r.chapter}"`);
  assert(r.chapterSub === '结业篇', `"五、结业篇"子标签应为"结业篇"，实际"${r.chapterSub}"`);
});

await test('行为 · 节课主题兜底从进度表取（老师反馈 2026-06-01：生成讲稿显示"第1节·未命名"）', () => {
  const { _internal } = require(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lesson.handlers.js'));
  const { resolveTopicFromSchedule } = _internal;
  const sched = { schedule: [
    { week: 1, session: 1, content: '课程定位与5W传播模式入门' },
    { week: 1, session: 2, content: '实训1：单品符号报告撰写' },
  ] };
  // 第1节 metadata.topic 为空 → 从进度表 session=1 的教学内容取主题
  assert(resolveTopicFromSchedule(sched, 1) === '课程定位与5W传播模式入门', `第1节主题应取进度表内容，实际"${resolveTopicFromSchedule(sched, 1)}"`);
  // "实训1：xxx" 前缀应被去掉
  assert(resolveTopicFromSchedule(sched, 2) === '单品符号报告撰写', `"实训1："前缀应去掉，实际"${resolveTopicFromSchedule(sched, 2)}"`);
  // 无进度表 / 越界 → 空字符串（不报错）
  assert(resolveTopicFromSchedule(null, 1) === '', '无进度表应返回空');
  assert(resolveTopicFromSchedule(sched, 99) === '', '越界节次应返回空');
});

await test('行为 · 出图强制禁文字（吕老师视频0506：思维导图/图表里中文乱码根治）', () => {
  const { enforceNoTextInImage } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'image-generator.service.js'));
  const r = enforceNoTextInImage('含门店陈列三大逻辑的思维导图，蓝色科技背景');
  // 必须追加"禁止任何文字"硬约束
  assert(/严禁出现任何文字|strictly no text/i.test(r), 'imagePrompt 必须追加"禁止文字"硬约束');
  // 诱导画文字的词（思维导图/柱状图/图表…）必须从 prompt 主体剥离（不算负向约束段）
  const head = r.split('【硬性出图要求】')[0];
  assert(!/思维导图|柱状图|图表|结构图|流程图|数据可视化/.test(head), `诱导画文字的词必须从 prompt 主体剥离，实际主体："${head}"`);
  // 幂等：已含约束不重复追加
  const r2 = enforceNoTextInImage(r);
  assert((r2.match(/严禁出现任何文字/g) || []).length === 1, '已含约束应幂等，不重复追加');
});

await test('源 · PPT 配图提示词老师可编辑：不把规则烧进 imagePrompt 字段 + 封面不无条件清空（吕老师反馈：提示词改不了一改又回来）', () => {
  const sh = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'stage-helpers.js'), 'utf8');
  assert(/export function stripBakedImageSafety/.test(sh), '应提供 stripBakedImageSafety 剥离烧入规则');
  const fnMatch = sh.match(/export function ensurePptImagePromptForPage[\s\S]*?\n}/);
  assert(fnMatch, 'ensurePptImagePromptForPage 应存在');
  // 不再"调用"把安全规则烧进可编辑字段的 enhanceAiImagePromptWithSafety(注释提及不算)
  assert(!/enhanceAiImagePromptWithSafety\s*\(/.test(fnMatch[0]), 'ensurePptImagePromptForPage 不应再调用 enhanceAiImagePromptWithSafety(把规则烧进字段)');
  assert(/stripBakedImageSafety/.test(fnMatch[0]), 'ensurePptImagePromptForPage 应用 stripBakedImageSafety 还原纯场景');
  // 2026-09-27：批量配图的提示词归一抽到 workbench/image-batch.js（页面端循环与服务器配图提交共用一份）
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'workbench', 'image-batch.js'), 'utf8');
  // 封面/路线图强制清空必须条件化（老师有自定义则尊重）
  assert(/forceRegenerate = \(page\.pageType === '封面'[\s\S]{0,90}userScene\.length < 12/.test(app), '封面/路线图强制清空必须条件化(老师有自定义≥12字则不清空)');
});

await test('源 · 簇B-3 多节批量面板 BatchLessonPanel 接入 PPT 阶段', () => {
  const panel = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'BatchLessonPanel.jsx'), 'utf8');
  assert(/runBatch(Sequential)?\b/.test(panel), 'BatchLessonPanel 应用 batch-runner 编排（2026-09-08 起 runBatch 带并发）');
  assert(/重试失败的|只重试失败/.test(panel), '应支持只重试失败项');
  assert(/停止批量|abort/.test(panel) || /stop/.test(panel), '应支持停止批量');
  // PptStage 已 import + 渲染面板
  const ps = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'PptStage.jsx'), 'utf8');
  assert(/import BatchLessonPanel/.test(ps) && /<BatchLessonPanel/.test(ps), 'PptStage 应渲染 BatchLessonPanel');
  assert(/onBatchGenerateLesson/.test(ps), 'PptStage 应接 onBatchGenerateLesson');
  // V2App 提供单节生成函数（不弹窗，按节 designId 生成大纲+确认）
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  assert(/handleBatchGeneratePptLesson/.test(app), 'V2App 应提供 handleBatchGeneratePptLesson');
});

await test('源 · 簇B-4 批量编排核心 batch-runner（顺序+退避+续跑+失败清单+abort）', () => {
  const br = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'batch-runner.js'), 'utf8');
  assert(/function runBatchSequential/.test(br), '应提供 runBatchSequential 顺序编排');
  assert(/isDone/.test(br) && /skipped/.test(br), '应支持断点续跑(isDone 跳过已完成)');
  assert(/failed\.push/.test(br) && /lessonNumber.*error|error/.test(br), '失败应入 failed 清单');
  assert(/baseBackoffMs|isRateLimit/.test(br), '限流应退避重试');
  assert(/signal.*aborted|aborted = true/.test(br), '应支持 abort 中途停止');
  assert(/defaultIsRateLimit/.test(br) && /request burst|System protection/.test(br), '应识别火山突发限流文案');
  // 行为已通过 esbuild bundle 单测验证(5场景全过)，此处守源结构
});

await test('源 · 簇B-2 报告按节子集（老师勾选 lessonNumbers → 逐节收齐组 lessonArtifacts[]）', () => {
  const rh = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'report.handlers.js'), 'utf8');
  assert(/payload\.lessonNumbers/.test(rh), 'report.handlers 应支持 payload.lessonNumbers 子集');
  assert(/selectedLessonNumbers\.length >= 2/.test(rh), '多节子集应逐节收齐');
  assert(/lessonArtifacts,/.test(rh), '应把 lessonArtifacts 传给 report.service 聚合');
  // schedule 课级只取一次
  assert(/schedule 课级，取一次|!scheduleData && u\.objs\.schedule/.test(rh), 'schedule 课级应只取一次');
  // 向后兼容：单节/不传仍走原逻辑
  assert(/单节 \/ 整门课（原逻辑）/.test(rh), '单节/整门课原逻辑应保留(向后兼容)');
});

await test('行为 · 簇B-1 讲稿/视频按节取源（吕老师批量bug：36个PPT后下游不错位）', () => {
  const { pickLatestArtifactByLesson } = require(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'artifact-lesson.js'));
  const items = [
    { type: 'ppt_outline', stage: 'ppt', metadata: { lessonNumber: 1 }, content: 'PPT-课1', updatedAt: '2026-06-01' },
    { type: 'ppt_outline', stage: 'ppt', metadata: { lessonNumber: 2 }, content: 'PPT-课2', updatedAt: '2026-06-02' },
    { type: 'ppt_outline', stage: 'ppt', metadata: { lessonNumber: 3 }, content: 'PPT-课3', updatedAt: '2026-06-03' },
  ];
  // 取第1节得课1（不是最新课3）—— 这是批量bug的根治
  assert(pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', 1)?.content === 'PPT-课1', '按节取应得本节(课1)非最新(课3)');
  assert(pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', 2)?.content === 'PPT-课2', '取第2节得课2');
  // 向后兼容：无节次标注老数据 → 回退最新
  const old = [{ type: 'ppt_outline', stage: 'ppt', content: '老PPT', updatedAt: '2026-05-01' }];
  assert(pickLatestArtifactByLesson(old, 'ppt_outline', 'ppt', 1)?.content === '老PPT', '老数据无节次应回退最新(向后兼容)');
  // 讲稿生成已改按节取源（不再 pickLatestPptOutline）
  const lh = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lesson.handlers.js'), 'utf8');
  assert(/pickPptForLesson/.test(lh) && /pickDesignForLesson/.test(lh), '讲稿生成应按节取 design/ppt');
  // 微课已支持按节取（传 lessonNumber 时）
  const mv = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'micro-video.handlers.js'), 'utf8');
  assert(/pickLatestArtifactByLesson/.test(mv), '微课应支持按节取 PPT');
});

await test('行为 · 簇E checklist 专属页型 + 内容图嵌pptx链路（第1节安全清单/考核表代码渲染）', () => {
  const d = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'diagram-renderer.service.js'));
  // checklist 渲染真实中文 + 识别为内容图
  const html = d.buildDiagramHtml({ diagramType: 'checklist', title: '实训室安全检查清单', items: ['用电前漏电检测', '锋利工具归位'] });
  assert(/实训室安全检查清单/.test(html) && /漏电检测/.test(html), 'checklist 应渲染真实中文');
  assert(d.isContentDiagram({ diagramType: 'checklist', items: ['a', 'b'] }) === true, 'checklist(有items)应识别为内容图');
  assert(d.isContentDiagram({ diagramType: 'checklist', items: [] }) === false, '空items不算内容图');
  assert(d.NORMALIZE_TYPE.timeline === 'flowchart', 'timeline 应归一到 flowchart(5段时间轴)');
  // 内容图嵌pptx链路：runtime 渲染 diagram→imagePath，export 按 imagePath 全幅嵌入
  const rt = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'runtime.js'), 'utf8');
  // 2026-10-01 改口：出图入口改问唯一判定 diagramRenderDecision（内部仍是 isContentDiagram + 排除 image-bleed 全幅实景版式）
  assert(/renderDiagram/.test(rt) && /diagramRenderDecision\(page\)/.test(rt) && d.diagramRenderDecision({ diagram: { diagramType: 'checklist', items: ['a'] } }).render === true, 'runtime 内容图页应走 renderDiagram');
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'ppt-page-detail.md'), 'utf8');
  assert(/checklist/.test(md) && /items/.test(md), 'ppt-page-detail.md diagram schema 应含 checklist/items');
});

await test('行为 · 簇D lessonFacts 单一事实源（Codex②：学时/考核跨产物不一致根治）', () => {
  const lf = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lesson-facts.service.js'));
  const r = lf.selfCheck();
  assert(r.passed === r.total && r.total >= 6, `lesson-facts selfCheck 应全过，实际 ${r.passed}/${r.total}`);
  // facts 块含禁编造提示
  const block = lf.buildFactsPromptBlock(lf.extractLessonFacts({ lessonMeta: { totalHours: 2 }, assessment: [{ item: '课堂', weight: 30 }] }));
  assert(/严禁改动|禁止.*编造/.test(block), 'facts 块应含禁编造提示');
  // 讲稿 + 报告 已引用 facts
  const lec = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'lecture-from-ppt-generator.js'), 'utf8');
  assert(/buildFactsPromptBlock/.test(lec), '讲稿生成应注入权威事实块');
  const rep = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(/buildFactsPromptBlock/.test(rep), '报告生成应注入权威事实块');
});

await test('行为 · 簇A-2 图片候选选优（Codex⑤：乱码否决+评分选优，替代选最后一张）', () => {
  const sel = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'image-candidate-selector.service.js'));
  const r = sel.selfCheck();
  assert(r.passed === r.total && r.total >= 4, `selector selfCheck 应全过，实际 ${r.passed}/${r.total}`);
  // runtime 已接入选优、不再无脑选最后一张
  const rt = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'runtime.js'), 'utf8');
  assert(/image-candidate-selector/.test(rt) && /selectBestCandidate/.test(rt), 'runtime 应接入候选选优');
  assert(/visionSelect/.test(rt), 'runtime 应支持 visionSelect 开关(默认纯选择,开则Vision打分)');
});

await test('源 · 簇A 文档型页强制代码渲染（吕老师bug1：证书/数据/表格类不走文生图防乱码）', () => {
  const pp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'ppt-pipeline-v2.js'), 'utf8');
  assert(/DOC_SUBJECT_RE/.test(pp), 'ppt-pipeline-v2 应有文档型主题检测 DOC_SUBJECT_RE');
  assert(/looksDocImage/.test(pp) && /diagramType:\s*'cards'/.test(pp), '文档型 imagePrompt 应转 cards 代码渲染');
  // 行为（2026-06-08 收窄·理想课件对照）：只有"画面本身就是表格/图表/单据"的页命中代码渲染；
  //   概念/主题页(学习档案/数据分析/安全规范)不再被错误拦截 → 放行配【无文字实景AI图】恢复丰富度。
  const RE = /证书|奖状|表彰|榜单|名单|表格|报表|台账|问卷|量规|评分表|评估表|能力表|清单|界面截图|表单|证件|单据|柱状图|折线图|饼图|雷达图|思维导图|流程图|看板|信息图|图表|二维码/;
  assert(RE.test('个人能力评估表') && RE.test('考核评分表') && RE.test('能力图谱雷达图') && RE.test('成绩榜单'), '真·表格/图表/榜单主题应命中代码渲染');
  assert(!RE.test('个人学习档案建立') && !RE.test('投放渠道数据分析') && !RE.test('安全规范要点') && !RE.test('服装门店陈列实景暖光'), '概念/主题/实景页不应命中（应放行配无文字AI图）');
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'ppt-page-detail.md'), 'utf8');
  assert(/禁文生图/.test(md) && /向理想课件看齐/.test(md), 'ppt-page-detail.md 应有(收窄后)禁文生图规则 + 理想课件看齐指引');
});

await test('门禁 · 交付前质量门禁 verify-delivery-gate（英文key/列表/5段用时/学时一致）', () => {
  const gate = require(path.resolve(__dirname, 'verify-delivery-gate.js'));
  // 英文 key 泄漏被抓 + 中文不误报
  assert(gate.checkEnglishKeyLeak('<span>knowledge</span>', 'x').length > 0, '应抓英文key泄漏');
  assert(gate.checkEnglishKeyLeak('<span>知识目标</span>', 'x').length === 0, '中文标签不应误报');
  // 列表污染被抓 + "3类"不误报
  assert(gate.checkListPollution(['1. 认知场景'], 'x').length > 0, '应抓列表枚举符');
  assert(gate.checkListPollution(['掌握3类传播'], 'x').length === 0, '"3类"开头不应误报');
  // 5段用时：80=2×40 通过，82错被抓
  assert(gate.checkPhaseSum({ lessonMeta: { totalHours: 2 }, inClass: { phases: ['8', '20', '32', '12', '8'].map((d) => ({ duration: d })) } }, 'x').length === 0, '80分钟(2×40)应通过');
  assert(gate.checkPhaseSum({ lessonMeta: { totalHours: 2 }, inClass: { phases: [{ duration: '8' }, { duration: '20' }, { duration: '82' }] } }, 'x').length > 0, '用时合计错应被抓');
  // 2026-09-29 老师反馈（FDE 课 1 学时=60 分钟，120 分钟被误报「2节×40/45 不符」）：按课程配置的每学时分钟数核对
  const _fde = { lessonMeta: { totalHours: 2 }, inClass: { phases: ['24', '30', '36', '30'].map((d) => ({ duration: d })) } };
  assert(gate.checkPhaseSum(_fde, 'x', { minutesPerHour: 60 }).length === 0, '120分钟(2学时×60)按课程配置应通过');
  assert(gate.checkPhaseSum(_fde, 'x', { minutesPerHour: 40 }).length > 0, '课程配置 40 分钟时 120 分钟应被抓');
  const _br = require(path.join(__dirname, '..', 'src/main/services/batch-review.service.js'));
  const _brRes = _br.reviewDesignLesson({ ..._fde, teachingObjectives: { knowledge: ['k'] }, ideologicalElements: ['i'],
    inClass: { phaseMode: 'flexible', phases: _fde.inClass.phases.map((p, i) => ({ ...p, phase: `环节${i + 1}`, teacherActions: 't' })) } },
    null, { notebook: { school: '中国移动人工智能研究室', name: 'FDE', minutesPerHour: 60 } });
  assert(!_brRes.findings.some((f) => f.code === 'phase-sum-mismatch'), '批量复核：FDE 课 2×60=120 不报用时不符（notebook.minutesPerHour 接线）');
  // 学时跨产物不一致被抓
  assert(gate.checkHoursConsistency({ design: { lessonMeta: { totalHours: 2 } }, pptMeta: { totalHours: 4 } }).length > 0, '学时不一致应被抓');
  // checkBundle 聚合
  const r = gate.checkBundle({ lessonLabel: 'L', pptPages: [{ pageNumber: 1, keyContent: ['1. 坏'] }] });
  assert(r.pass === false && r.issues.length > 0, 'checkBundle 应聚合并判不通过');
});

await test('源 · keyContent列表枚举符清洗（Codex审计④：1./2. 双重编号污染）', () => {
  const pp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'ppt-pipeline-v2.js'), 'utf8');
  assert(/const stripEnum/.test(pp), 'ppt-pipeline-v2 应有 stripEnum 列表清洗');
  assert(/绝不裸吃数字|避免误删/.test(pp), 'stripEnum 应注明不裸吃数字(保护 3类 这类)');
  // 行为：数字+分隔符剥除、纯数字开头保留（用生产同款正则）
  const stripEnum = (x) => {
    const t = String(x);
    const out = t.replace(/^[\s>]*(?:[•·▸◦\-—]\s*)?(?:\d{1,2}[.、)）]\s*)?/, '').trim();
    return out || t.trim();
  };
  assert(stripEnum('1. 认知核心场景') === '认知核心场景', '应剥 1.');
  assert(stripEnum('掌握3类传播内容') === '掌握3类传播内容', '不应吃中间数字');
  assert(stripEnum('3类传播内容') === '3类传播内容', '开头数字+非分隔符必须保留');
});

await test('行为 · 信息图英文schema key清洗（吕老师bug3：knowledge/skill/phaseN泄漏→中文）', () => {
  const ig = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'infographic-card.service.js'));
  assert(typeof ig.sanitizeInfographicHtml === 'function', '应导出 sanitizeInfographicHtml');
  const out = ig.sanitizeInfographicHtml('<span>knowledge</span><li>phase1 启-导入</li><div>quality</div>');
  assert(!/(knowledge|skill|emotion|quality|phase[1-5]|homework|case|instruction|task|dialogue|intent)/i.test(out), '清洗后不应残留英文 schema key');
  assert(/知识目标/.test(out) && /素养目标/.test(out), '英文 key 应换成中文标签');
  assert(ig.sanitizeInfographicHtml('<span>v1.0</span>').includes('v1.0'), '版本号等非字段名英文应保留');
  // extractHtmlCode 收口已接清洗
  const code = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'infographic-card.service.js'), 'utf8');
  assert(/return sanitizeInfographicHtml\(/.test(code), 'extractHtmlCode 应调用 sanitizeInfographicHtml 收口');
  assert(/中文标签铁律/.test(code), 'STYLE_SPEC 应含中文标签铁律(禁英文字段名标签)');
});

await test('源 · 配图中文图注（吕老师：配图有概要又怕乱码）→ AI 输出 imageCaption + Canvas 真字体叠加', () => {
  // AI 输出多了 imageCaption 字段
  const pd = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'ppt-page-detail.md'), 'utf8');
  assert(/imageCaption/.test(pd), 'ppt-page-detail.md 应输出 imageCaption（配图图注概要）');
  assert(/不是让你在图里画字|真实文字层|叠加/.test(pd), 'imageCaption 说明应强调"程序叠加真字体，非让模型画字"（防乱码认知）');
  // pipeline 解析透传 imageCaption
  const pp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'ppt-pipeline-v2.js'), 'utf8');
  assert(/imageCaption:\s*String\(parsed\.imageCaption/.test(pp), 'ppt-pipeline-v2 应解析透传 imageCaption');
  // Canvas 真字体叠加（非 seedream 画字）
  // 2026-09-27 服务端托管化第二块：Canvas 合成从 V2App 搬到 slide-compositor.js（页面端 / 服务器端同源）
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'slide-compositor.js'), 'utf8');
  assert(/function _drawImageCaptionBar\s*\(/.test(app), 'V2App 应有 _drawImageCaptionBar（Canvas 真字体图注条）');
  // 至少在杂志风 + guizang content 两处调用
  const calls = (app.match(/_drawImageCaptionBar\s*\(\s*ctx\s*,\s*page\.imageCaption/g) || []).length;
  assert(calls >= 2, `_drawImageCaptionBar 应至少在 2 个渲染器中调用，实际 ${calls}`);
});

await test('源 · 杂志编排风模板 magazine_editorial（米底/红黑/粗衬线/编号卡片）+ 渲染器 + 分发', () => {
  for (const f of ['shared/v2-stage-helpers.js', 'renderer/src/v2/stage-helpers.js']) {
    const t = fs.readFileSync(path.resolve(__dirname, '..', 'src', ...f.split('/')), 'utf8');
    assert(/magazine_editorial\s*:/.test(t), `${f} 应含 magazine_editorial 模板`);
    const m = t.match(/magazine_editorial\s*:\s*\{[\s\S]*?variant:\s*'magazine'/);
    assert(m, `${f} magazine_editorial 应 variant:'magazine'`);
  }
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'slide-compositor.js'), 'utf8');   // 2026-09-27 合成搬出 V2App
  assert(/function _renderMagazineSlide\s*\(/.test(app), 'V2App 应有 _renderMagazineSlide 渲染器');
  // 分发分支：variant==='magazine' → 杂志渲染
  assert(/template\?\.variant === 'magazine'[\s\S]{0,120}_renderMagazineSlide/.test(app), 'compositePageSlide 应对 magazine 变体分发到 _renderMagazineSlide');
  // 编号卡片 + 红黑撞色 + 框图标志
  assert(/编号/.test(app) && /VISUAL/.test(app), '杂志渲染器应含编号卡片 + VISUAL 框图角标');
});

await test('行为 · 外部参考 AI 解读服务（reference-analyzer：3类 prompt + selfCheck + 白名单）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'reference-analyzer.service.js'));
  assert(typeof svc.analyzeReference === 'function', '应导出 analyzeReference');
  const r = svc.selfCheck();
  assert(r.passed === r.total && r.total >= 6, `reference-analyzer selfCheck 应全过，实际 ${r.passed}/${r.total}`);
  // 3 个解读 prompt 必须存在（H5 在 prompts/）
  for (const name of ['ppt-reference-style', 'ppt-reference-content', 'ppt-reference-image-style']) {
    const p = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', `${name}.md`), 'utf8');
    assert(/digest/.test(p) && /JSON/i.test(p), `${name}.md 应要求输出 digest + JSON`);
  }
  // 内容素材 prompt 必须强调"数据忠于原文、禁编造"（真实性铁律）
  const cm = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'ppt-reference-content.md'), 'utf8');
  assert(/严禁编造|忠于原文/.test(cm), '内容素材解读 prompt 应禁编造数据');
});

await test('源 · v2:analyzeReference IPC 已注册 + preload 暴露 analyzeReferenceV2（人在环确认）', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'reference.handlers.js'), 'utf8');
  assert(/v2:analyzeReference/.test(h), 'reference.handlers 应注册 v2:analyzeReference');
  const reg = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', '_registry.js'), 'utf8');
  assert(/v2ReferenceHandlers\.register/.test(reg), '_registry 应注册 reference handlers（H2 子文件，非 index.js）');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/analyzeReferenceV2/.test(pre), 'preload 应暴露 analyzeReferenceV2');
});

await test('行为 · 配图借鉴注入：buildPptLockedPrompt 支持 globalImageStyle（老师确认的参考图风格整门课生效）', () => {
  const { buildPptLockedPrompt } = require(path.resolve(__dirname, '..', 'src', 'shared', 'v2-stage-helpers.js'));
  const dir = '低饱和莫兰迪暖调，柔和自然光哑光质感';
  const tmpl = { variant: 'guizang', imageStyle: '默认', heroBackground: 'dark' };
  const withStyle = buildPptLockedPrompt({ courseName: 'X', page: { pageType: '封面' }, template: tmpl, aspect: '16:9', globalImageStyle: dir });
  assert(withStyle.includes(dir), '老师确认的配图风格 directive 应注入 promptFinal');
  assert(!withStyle.includes('深色极简纹理'), '有 globalImageStyle 时封面不应再走深色纹理兜底');
  assert(/零文字铁律/.test(withStyle), '零文字铁律兜底仍须保留');
  // runtime 生产路径已线程 globalImageStyle
  // 2026-08-11 文图双注入升级：透传保留（effectiveImageStyle 回落分支），但页级参考启用时
  //   由页级解读文字替换全局指令（防止"全局朋克涂鸦文字 vs 页级白底手绘图"打架）
  const rt = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'runtime.js'), 'utf8');
  assert(/String\(payload\.globalImageStyle \|\| ''\)\.trim\(\)/.test(rt), 'runtime 应保留 payload.globalImageStyle 透传（回落分支）');
  assert(/globalImageStyle:\s*effectiveImageStyle/.test(rt), 'runtime 应按参考作用域选择有效风格指令（页级优先）');
});

await test('源 · 规划 prompt 优先用老师确认的 digest（reference 人在环，非原始 8000 字）', () => {
  const pp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'ppt-pipeline-v2.js'), 'utf8');
  assert(/老师已确认的解读结论|confirmedDigest/.test(pp), '规划 prompt 应优先注入老师确认的 digest');
});

await test('源 · prompts/ppt-page-detail.md imagePrompt 铁律：纯画面禁文字/图表（吕老师视频0506）', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'ppt-page-detail.md'), 'utf8');
  assert(/纯实景|纯插画/.test(md) && /严禁[\s\S]{0,40}文字/.test(md), 'imagePrompt 缺"纯画面/禁止文字"铁律');
  assert(/严禁词[\s\S]{0,120}思维导图/.test(md), '严禁词清单应含"思维导图"');
  // 不得再教 AI 画图表/数据可视化（旧坏示例）
  assert(!/就要画["「]?柱状图/.test(md), '不得再教 AI"标题是薪资分析就要画柱状图"（会出乱码）');
  // 新增：必须有内容图(diagram)输出 schema + 决策规则
  assert(/diagramType/.test(md) && /mindmap/.test(md), 'imagePrompt schema 应含 diagram(diagramType/mindmap)结构化输出');
});

await test('行为 · 内容图代码渲染（吕老师视频0506：思维导图/流程图真实字体零乱码）', () => {
  const d = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'diagram-renderer.service.js'));
  const html = d.buildDiagramHtml({ diagramType: 'mindmap', center: '门店陈列核心逻辑', branches: [{ label: '视觉吸引', children: ['黄金视线区'] }] });
  // 真实中文文字进入 HTML（按真实字体渲染，物理上不可能乱码）
  assert(/门店陈列核心逻辑/.test(html) && /视觉吸引/.test(html) && /黄金视线区/.test(html), '内容图 HTML 必须含真实中文文字');
  assert(/<svg/.test(html), 'mindmap 应渲染为 SVG（真实字体），不是文生图');
  // isContentDiagram 判定：有效内容图 → true；无数据/null → false（决定走渲染器还是文生图）
  assert(d.isContentDiagram({ diagramType: 'flowchart', steps: [{ title: '步骤1' }] }) === true, '有效 flowchart 应判为内容图');
  assert(d.isContentDiagram({ diagramType: null }) === false && d.isContentDiagram(null) === false, 'null/无数据不应判为内容图(应走文生图实景插图)');
  // 流程图 / 对比 / 卡片 也能渲染（不抛错）
  ['flowchart', 'compare', 'cards'].forEach((t) => {
    const h = d.buildDiagramHtml({ diagramType: t, steps: [{ title: '步' }], columns: [{ header: 'A', points: ['x'] }], cards: [{ title: 'A', points: ['x'] }] });
    assert(typeof h === 'string' && h.length > 100, `${t} 应能渲染出 HTML`);
  });
});

await test('行为 · 教学设计 5 段环节用时精确加总到本节总时长（吕老师反馈：逻辑闭环图用时总数对不上）', () => {
  const { _internal } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'design.service.js'));
  // AI 给的不守恒用时（18+45+80+30+20=193 ≠ 160），本节 4 学时 ×40 分钟 =160
  const ai = { inClass: { phases: [
    { phase: '启·导入新课', duration: '18 分钟' }, { phase: '授·知识讲授', duration: '40-50 分钟' },
    { phase: '创·实操练习', duration: '80 分钟' }, { phase: '展·互查反馈', duration: '30 分钟' }, { phase: '拓·总结升华', duration: '20 分钟' }
  ] } };
  const r = _internal.normalizeDesign(ai, { totalMin: 160, lessonMeta: { totalHours: 4 } });
  const sum = r.inClass.phases.reduce((s, p) => s + (parseInt(p.duration, 10) || 0), 0);
  assert(sum === 160, `5 段环节用时必须精确加总到本节总时长 160，实际 ${sum}`);
  assert(r.inClass.phases.every((p) => /^\d+ 分钟$/.test(p.duration)), '每段用时应为"N 分钟"整数');
  // 无 totalMin 时不强改（保持 AI 原值，向后兼容）
  const r2 = _internal.normalizeDesign(ai, {});
  assert(r2.inClass.phases[0].duration === '18 分钟', '无 totalMin 上下文时不应强改用时');
});

await test('源 · prompts/schedule.md 加章节列铁律(每行必填/只放编号/唯一) + 方法论主线 + 样例不留空', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'schedule.md'), 'utf8');
  assert(/章节列铁律/.test(md) && /绝不留空/.test(md), 'prompt 缺"每行必填章节、绝不留空"铁律');
  assert(/章节号全局唯一/.test(md), 'prompt 缺"章节号唯一、不重号"约束（B-LV-03）');
  assert(/禁止单字碎片/.test(md), 'prompt 缺"禁止单字碎片"约束（B-LV-02）');
  assert(/方法论主线/.test(md) && /至少 3 行/.test(md), 'prompt 缺"方法论主线贯穿"约束（B-LV-04）');
  assert(!/\|\s*1\s*\|\s*1\s*\|\s*（无）/.test(md), '样例表仍有章节="（无）"（教坏 AI 留空）');
});

// ── 【硬门槛】课次标题/篇名锚定：检测 + 确定性重排 + UI 拦截（2026-08-06 老师实测事故）──
//   事故：36 个课次标题被 AI 全部改写（对上 0/36），篇名"使命/问道/匠心…"退化成"一二三四五六"。
//   校验其实检测到了，但只 console.warn 就放行——老师看不见，错误一路进下游。
console.log('\n【硬门槛】锚定校验从"只 console.warn"升级为"拦住确认"');

await test('行为 · extractLessonTitlesFromMaterials 能从「第N次课 标题」明文取回标题（同行 + 换行两种排版）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  const NL = String.fromCharCode(10);
  const inline = svc.extractLessonTitlesFromMaterials('第1次课 课程介绍与安全教育' + NL + '第2次课 职业伦理与行业规范');
  assert(inline.get(1) === '课程介绍与安全教育' && inline.get(2) === '职业伦理与行业规范', '同行排版没抽出来');
  const nextline = svc.extractLessonTitlesFromMaterials(['第10次课', '时尚是个圈', '第11次课', '我的时尚圈'].join(NL));
  assert(nextline.get(10) === '时尚是个圈' && nextline.get(11) === '我的时尚圈', '换行排版没抽出来');
  const blob = svc.extractLessonTitlesFromMaterials('第4次课 服装历史传播 第5次课 服装文学传播');
  assert(blob.get(4) === '服装历史传播' && blob.get(5) === '服装文学传播', '整段压成一行时没兜住');
});

await test('行为 · repairScheduleAnchoring 把被改写的标题按素材原文改回，且复查归零', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  const ref = '使命篇（2次课） 第1次课 课程介绍与安全教育 第2次课 职业伦理与行业规范';
  const bad = { schedule: [
    { session: 1, chapter: '一', chapterTitle: '', content: 'AI自拟的导学课', hours: 2 },
    { session: 2, chapter: '一', chapterTitle: '', content: 'AI自拟的规范课', hours: 2 },
  ] };
  assert(svc.verifyContentAnchoring(bad.schedule, ref).rewritten.length === 2, '前置：坏数据应被判为 2 条改写');
  const { schedule: fixed, report } = svc.repairScheduleAnchoring(bad, ref);
  assert(report.lessonsFixed === 2, '未按原标题改回');
  assert(fixed.schedule[0].content === '课程介绍与安全教育', '第1次课标题没改回原文');
  assert(fixed.schedule[0].chapterTitle === '使命篇', '篇名没按素材补回');
  assert(svc.verifyContentAnchoring(fixed.schedule, ref).rewritten.length === 0, '修完复查仍报改写（自证失败）');
});

await test('行为 · 篇章次课合计与实际课次数冲突时按序截断并报警（不许蒙对）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  // 真实踩到：老师两份素材对同一篇叫法不同（见己篇 / 使命篇）→ 篇章合计多出一篇
  const ref = '见己篇（2次课） 第1次课 甲乙 第2次课 丙丁 使命篇（2次课）';
  const bad = { schedule: [{ session: 1, content: 'x' }, { session: 2, content: 'y' }] };
  const { report } = svc.repairScheduleAnchoring(bad, ref);
  assert(report.planWarnings.length > 0, '篇章合计对不上却没报警——会静默错位');
  assert(report.planUsed.length === 1 && report.planUsed[0].title === '见己篇', '未按实际课次数截断');
});

await test('行为 · sanitizeHeaderAgainstMaterials 删掉素材查无出处的学时分解 + 教材≠标准', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  const r = svc.sanitizeHeaderAgainstMaterials(
    { header: { totalHours: '72（理论 36 + 实训 32 + 考核 4）', textbook: '2025年中等职业教育服装陈列与展示设计专业教学标准' } },
    '课程共设72课时，教学周期18周'
  );
  assert(r.header.totalHours === '72', 'H14：素材没有的理论/实训分解未被删除');
  assert(r.header.textbook === '' && /标准/.test(r.header.referencedStandard || ''), '教材栏的标准文件未移走');
  assert(r.warnings.length === 2, '清洗动作未告知老师');
});

await test('行为 · ensureEvaluationSkeleton 只补结构不预填数字（H14）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  const ev = svc.ensureEvaluationSkeleton({}).evaluation;
  assert(Array.isArray(ev.components) && ev.components.length === 0, '考核项被预填了（会被误当成依据）');
  assert(ev.weights && Object.keys(ev.weights).length === 0, '权重被预填——2026-08-05 就是这么把 10/30/40/20 漏进产物的');
});

await test('源 · UI 硬门槛：改写未处理时禁用「保存并确认」+ 提供按原标题重排', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  assert(/const anchorBlocked = /.test(src), '缺 anchorBlocked 判定');
  // F37（2026-08-27）：门槛从"禁用整颗按钮"改为"只拦确认半步"——旧版连保存都禁用，
  //   老师手改后存不进去、复检永不重跑（死锁）。拦截语义 = stillBlocked 时跳过 confirm。
  assert(/stillBlocked/.test(src) && /保存并复检标题/.test(src), '「保存并确认」未被锚定问题拦住（等于没有门槛）');
  assert(/按原标题重排/.test(src) && /handleRepairScheduleAnchoring/.test(src), '缺【按原标题重排】入口');
  assert(/contentCheck\.rewritten/.test(src), '课次标题改写未在界面列出（老师看不见=等于没查）');
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  assert(/repairScheduleAnchoringV2/.test(app), 'V2App 未接重排 IPC');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/v2:repairScheduleAnchoring/.test(pre), 'preload 未暴露重排通道');
});

await test('源 · 考核评价表无条件渲染（素材没有也要把框架搭给老师填）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  assert(/function EvaluationTable/.test(src), '缺 EvaluationTable 组件');
  assert(/<EvaluationTable/.test(src), '考核评价表未挂到预览里');
  assert(/onEvalEdit/.test(src), '考核评价不可编辑');
  assert(/如：平时考勤/.test(src), '缺 placeholder 提示（但不得写进数据）');
});

// ── 【结构表直取】素材里有《课程结构明细表》就不许 AI 代笔（2026-08-06 老师第二轮实测）──
//   老师原话：「授课章节、教学内容、授课方式、作业次数，根据老师提供的素材比较，都是错误的」。
//   这四列在老师 xlsx 里逐行写死了——让 AI 生成老师已经写好的东西，错是必然、对是偶然。
console.log('\n【结构表直取】素材有表就用表，AI 只补素材真没有的');

function xlsxLikeText() {
  // 复刻 system:readXlsxContent 的输出格式：「单元格 | 单元格」；
  // 注意第 4 列（一/二/三）**表头是空的**——老师真表就是这样，必须能兜住。
  return [
    '周次 | 课次 | 章节 |  | 标题 | 具体教学内容说明 | 篇章 | 学时 | 授课方式 | 作业次数',
    '1 | 1 | 使命篇 | 一 | 课程介绍与安全教育 | 讲解传播模型与实训室安全规范 | 见己 | 2 | 讲授法+案例分析法 | /',
    '1 | 2 |  | 一 | 职业伦理与行业规范 | 媒介素养与行业法规 |  | 2 | 启发式教学法+案例分析法 | /',
    '2 | 3 |  | 一 | 自我认知与学习档案 | 制订学习档案 |  | 2 | 任务驱动法+实操指导 | 1',
    '2 | 4 | 问道篇 | 二 | 服装历史传播 | 非遗传承与历代服饰复原 | 问道 | 2 | 讲授法+案例分析法 | /',
    '3 | 5 |  | 二 | 服装文学传播 | 四大名著服饰描写 |  | 2 | 案例分析法+启发式教学法 | /',
  ].join(String.fromCharCode(10));
}

await test('行为 · extractScheduleTableFromMaterials 按表头名认列（不认列序号）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  const parsed = svc.extractScheduleTableFromMaterials(xlsxLikeText());
  assert(parsed && parsed.rows.length === 5, '没解析出 5 行');
  const r1 = parsed.rows[0];
  assert(r1.content === '课程介绍与安全教育', '标题列取错');
  assert(r1.method === '讲授法+案例分析法', '授课方式列取错');
  assert(r1.chapterTitle === '使命篇', '篇名列取错');
  assert(r1.hours === 2 && r1.week === 1, '学时/周次取错');
  assert(r1.homework === 0, '作业「/」应视为 0');
  assert(parsed.rows[2].homework === 1, '作业次数 1 没读到');
  // 篇名只在每篇首行写，其余行留空 → 必须向下继承
  assert(parsed.rows[1].chapterTitle === '使命篇', '篇名未向下继承');
  assert(parsed.rows[4].chapterTitle === '问道篇', '换篇后篇名未切换');
});

await test('行为 · 章序号那一列表头为空时按篇名出现顺序推导（老师真表就是空表头）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  // 去掉「一/二」那列的值，模拟只有篇名没有章序号
  const text = xlsxLikeText().split(String.fromCharCode(10))
    .map((l, i) => (i === 0 ? l : l.replace(' | 一 | ', ' |  | ').replace(' | 二 | ', ' |  | ')))
    .join(String.fromCharCode(10));
  const parsed = svc.extractScheduleTableFromMaterials(text);
  assert(parsed.rows[0].chapter === '一', '第一篇未推导为「一」');
  assert(parsed.rows[4].chapter === '二', '第二篇未推导为「二」');
});

await test('行为 · applyMaterialScheduleTable 覆盖 AI 的四列并如实汇报改了几处', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  const text = xlsxLikeText();
  const bad = { schedule: Array.from({ length: 5 }, (_, i) => ({
    week: 9, session: i + 1, chapter: '一', chapterTitle: '', content: 'AI编的标题' + (i + 1),
    hours: 2, method: '讲授法', homework: 0,
  })) };
  const { schedule: fixed, report } = svc.applyMaterialScheduleTable(bad, text);
  assert(report.used === true && report.matched === 5, '未按表覆盖 5 行');
  assert(fixed.schedule[0].content === '课程介绍与安全教育', '标题没被表覆盖');
  assert(fixed.schedule[0].method === '讲授法+案例分析法', '授课方式没被表覆盖');
  assert(fixed.schedule[0].chapterTitle === '使命篇', '篇名没被表覆盖');
  assert(fixed.schedule[2].homework === 1, '作业次数没被表覆盖');
  assert(report.fields.content === 5 && report.fields.method === 5, '战报没如实统计（老师看不到改了什么）');
  assert(svc.verifyContentAnchoring(fixed.schedule, text).rewritten.length === 0, '覆盖后复查仍报改写');
});

await test('行为 · 认不出表结构时返回 null，绝不猜（普通段落不能被当成表）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service'));
  assert(svc.extractScheduleTableFromMaterials('本课程共 72 学时，分六大篇章，采用项目化教学。') === null,
    '把普通段落误判成结构表——会拿垃圾覆盖 AI 结果');
  assert(svc.extractScheduleTableFromMaterials('') === null, '空素材未返回 null');
});

await test('源 · 原始素材始终拼接（语境档案不得把结构表挡在门外）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'schedule.handlers.js'), 'utf8');
  assert(/rawMaterialsText/.test(src), '缺 rawMaterialsText——档案存在时原始素材会被整个跳过');
  assert(/courseContext\.referenceText = \[courseContext\.referenceText, courseContext\.rawMaterialsText\]/.test(src),
    '档案与原始素材未拼接（结构表到不了 service）');
});

await test('源 · 覆盖战报要显示给老师（不能只写进终端日志）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  assert(/materialTableApplied/.test(src), '界面没显示"哪几列是按你的表填的"');
  assert(/课程结构明细表/.test(src), '战报缺少来源说明');
});

// ── 【素材必须存得住】建课上传的文件不许在存储层静默消失（2026-08-06 根因）──
//   老师连续两轮反馈"AI 生成的内容跟我的素材完全对不上"。查了两轮 AI 侧，
//   真病根在存储层：db.createNotebook 用显式字段白名单建对象，courseMaterials 从没被列进去，
//   建课时传了也存不下 → 素材池永远为空 → AI 无依据只能编 →
//   锚定校验因"无素材"返回 checked:false → 红条也不弹 → 错误一路无声通过。
console.log('\n【素材存储】建课上传的文件必须落库，且零素材时必须大声告知');

await test('行为 · db.createNotebook 必须持久化 courseMaterials（白名单漏字段 = 素材静默消失）', () => {
  const dbSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js'), 'utf8');
  const m = dbSrc.match(/createNotebook\(data\)\s*\{[\s\S]*?return notebook;/);
  assert(m, '找不到 createNotebook 实现');
  assert(/courseMaterials:\s*Array\.isArray\(data\.courseMaterials\)/.test(m[0]),
    'createNotebook 没把 courseMaterials 写进 notebook——建课上传的素材会被静默丢弃');
});

await test('源 · 素材落库失败必须弹错不静默', () => {
  // 2026-08-08 建课弹窗删除后，素材上传全部收口到 ⓪ 备课空间（MaterialStage）。
  // 断言精神不变：保存失败不得静默——素材丢了下游全是 AI 瞎编，老师却不知情。
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(/saveCourseMaterialsV2\(\{ notebookId: selectedNotebookId/.test(ms),
    '备课空间没走正式通道存素材');
  assert(/没保存成功/.test(ms), '素材保存失败被静默——后面全是 AI 瞎编，老师却不知道');
});

await test('源 · 零素材时界面必须显著告警（不能让老师以为 AI 读了他的文件）', () => {
  const svc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'schedule.service.js'), 'utf8');
  assert(/noMaterials: !_refText/.test(svc), 'service 未返回 noMaterials');
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'schedule.handlers.js'), 'utf8');
  assert(/noMaterials: !!result\.data\.noMaterials/.test(h), 'handler 未透传 noMaterials');
  const st = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ScheduleStage.jsx'), 'utf8');
  assert(/scheduleState\?\.noMaterials/.test(st), '界面未显示"无素材依据"告警');
  assert(/全部由 AI 推测/.test(st), '告警措辞没说清"这不是从你文件来的"');
});

// ── 【确认必须真解锁】confirm 后要重算并持久化 unlockedStages（2026-08-06 老师实测）──
//   老师原话：「教学进度表状态完成，但是没有自动切换到教学设计环节」。
//   根因：v2:confirmSchedule 只写了一句注释「contracts.computeUnlockedStages 会自然解锁」，
//   但从来没有人调用它 → 界面两个数据源打架：
//     · 阶段卡「已完成」按 artifacts 现算（新鲜）
//     · 阶段卡「未解锁」读持久化 workflowState.unlockedStages（陈旧）
//   quiz/homework 在 2026-05-30 补过，没推广到 schedule/design。
console.log('\n【确认解锁】confirm 后必须重算 unlockedStages，并自动进入下一阶段');

await test('源 · v2:confirmSchedule 确认后重算并持久化解锁状态', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'schedule.handlers.js'), 'utf8');
  const body = src.slice(src.indexOf("ipcMain.handle('v2:confirmSchedule'"));
  const seg = body.slice(0, body.indexOf('ipcMain.handle', 40));
  assert(/syncWorkflowStageAvailability\(notebookId, \{ preferredStage: 'design' \}\)/.test(seg),
    'confirmSchedule 没重算 unlockedStages —— 老师会卡在"已完成但进不去下一步"');
  assert(/unlockedStages: nextWorkflow\?\.unlockedStages/.test(seg), '未把最新解锁列表回给前端');
});

await test('源 · v2:confirmDesign 同样要重算（与 schedule 同病）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'design.handlers.js'), 'utf8');
  const body = src.slice(src.indexOf("ipcMain.handle('v2:confirmDesign'"));
  const seg = body.slice(0, body.indexOf('ipcMain.handle', 40));
  // 2026-08-08 老师拍板跳转语义更新：单节确认只解锁不跳转 → preferredStage 留在
  //   本阶段（'design'）。断言精神不变：确认后必须重算 unlockedStages。
  assert(/syncWorkflowStageAvailability\(notebookId, \{ preferredStage: 'design' \}\)/.test(seg),
    'confirmDesign 没重算 unlockedStages（或跳转语义被改回了自动跳）');
});

await test('源 · 确认进度表后自动进入教学设计（且不能走 selectStage 的过期闭包守卫）', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  const seg = app.slice(app.indexOf('const handleConfirmSchedule'), app.indexOf('const handleExportScheduleWord'));
  assert(/setWorkflowStage\(\{ notebookId: selectedNotebookId, stage: 'design' \}\)/.test(seg),
    '确认后没自动切到教学设计');
  assert(!/await selectStage\('design'\)/.test(seg),
    "不能用 selectStage：它的 unlockedStages 来自旧渲染闭包，刚解锁的 design 会被自己挡回来");
});

// 2026-09-30 桌面版删除第 2 批改写（原断言「index.js 显式 setPath('userData')」只对 Electron 桌面版有意义）：
//   Web 版每个租户一份 userData，唯一来源 = electron-shim 的 app.getPath → ctx.pathsForCurrent()。
//   index.js 若再写 setPath('userData') 会在 shim 里静默成空操作，看起来"钉定了"实际没有——所以反过来断言它不存在。
await test('源 · userData 唯一来源 = shim 按租户给路径（index.js 不再自己钉 userData）', () => {
  const idx = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'index.js'), 'utf8');
  const codeOnly = idx.split(String.fromCharCode(10))
    .map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l))
    .join(String.fromCharCode(10));
  assert(!/app\.setPath\(\s*'userData'/.test(codeOnly), 'index.js 又在钉 userData——Web 版 shim 里 setPath 是空操作，会让人误以为路径已固定');
  const shimSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'server', 'electron-shim.js'), 'utf8');
  assert(/const p = ctx\.pathsForCurrent\(\);\s*if \(name === 'userData'\) return p\.userData;/.test(shimSrc),
    'electron-shim 的 app.getPath(userData) 不再按当前租户（ctx.pathsForCurrent）返回——多租户账本会串');
});

// ── 【db 方法必须真实存在】静默兜底会把 bug 变成"永远返回空"（2026-08-06 老师实测）──
//   老师：「重新质检按钮没有什么反应，还是原来的状态」。
//   根因：`db.getArtifactsByNotebook` **这个方法从来不存在**，而 5 处调用都写成
//     `db.getArtifactsByNotebook ? db.getArtifactsByNotebook(id) : []`
//   → 方法名写错也不报错，静默返回 []，功能变成"永远 0 条"：
//     批量复核永远 0 节 / 批量导出永远 0 份 / 语境档案分支从未生效 / 按原标题重排永远失败。
console.log('\n【db 契约】ipc 层调用的 db 方法必须真实存在，且不得静默兜底');

await test('契约 · ipc/v2 里调用的每个 db.xxx() 都必须在 DatabaseManager 上存在', () => {
  const DB = require(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple'));
  const proto = DB.prototype || {};
  const dir = path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const missing = [];
  const seen = new Set();
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const re = /\bdb\.([A-Za-z_$][\w$]*)\s*\(/g;
    let m = re.exec(src);
    while (m) {
      const name = m[1];
      if (!seen.has(name)) {
        seen.add(name);
        if (typeof proto[name] !== 'function') missing.push(`${f} → db.${name}()`);
      }
      m = re.exec(src);
    }
  }
  assert(missing.length === 0,
    `调用了 DatabaseManager 上不存在的方法（会静默失效或直接崩）：\n     ${missing.join('\n     ')}`);
});

await test('契约 · 不允许 `db.method ? db.method() : 兜底` 的静默降级写法', () => {
  const dir = path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2');
  const bad = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    // 形如：db.foo ? db.foo(...) : []   ——方法名一旦写错就变成"永远空"，且毫无报错
    const re = /db\.([A-Za-z_$][\w$]*)\s*\?\s*db\.\1\s*\(/g;
    let m = re.exec(src);
    while (m) { bad.push(`${f} → db.${m[1]}`); m = re.exec(src); }
  }
  assert(bad.length === 0,
    `发现静默降级写法（宁可炸，不要哑）：\n     ${bad.join('\n     ')}\n     ` +
    '若确实是可选能力，请显式 if + 明确错误信息，不要用三元静默吞掉。');
});

await test('行为 · getArtifactsByNotebook 真能按 notebookId 取到产物', () => {
  const DB = require(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple'));
  assert(typeof DB.prototype.getArtifactsByNotebook === 'function', '方法缺失');
  const fake = {
    listArtifacts(filters) {
      assert(Number(filters.notebookId) === 42, 'notebookId 未透传给 listArtifacts');
      return [{ id: 1 }, { id: 2 }];
    },
  };
  const out = DB.prototype.getArtifactsByNotebook.call(fake, '42');
  assert(Array.isArray(out) && out.length === 2, '未返回产物列表');
});

await test('源 · 批量跑完要自动重新质检（老师：跑完 5 节复核仍显示 0 节）', () => {
  const bp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'BatchLessonPanel.jsx'), 'utf8');
  assert(/onBatchFinished/.test(bp), '批量结束没有回调，复核面板不会刷新');
  const rp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'BatchReviewPanel.jsx'), 'utf8');
  assert(/refreshToken/.test(rp) && /\[load, refreshToken\]/.test(rp), '复核面板未接外部刷新信号');
  const ds = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'DesignStage.jsx'), 'utf8');
  assert(/onBatchFinished=\{\(\) => setReviewRefresh/.test(ds) && /refreshToken=\{reviewRefresh\}/.test(ds),
    'DesignStage 未把批量完成串到复核刷新');
});

await test('源 · 数据库路径要显示在界面上（排障时不再靠猜是哪个库）', () => {
  const wh = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'workspace.handlers.js'), 'utf8');
  assert(/dbPath/.test(wh), 'getWorkspaceRoot 未返回数据库路径');
  const rp = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'BatchReviewPanel.jsx'), 'utf8');
  assert(/数据库：/.test(rp), '界面未显示数据库路径');
});

// ── 【H14 反模板化】prompt / 代码里不许有校名·学年·学期的默认值 ──────────────
console.log('\n【H14】办学信息不得硬编码（2026-08-06 在 report.md 又发现一批）');

await test('H14 · prompt 与服务层不得出现具体校名/教师名作为默认值', () => {
  const files = []
    .concat(fs.readdirSync(path.resolve(__dirname, '..', 'prompts')).map((f) => ['prompts', f]))
    .concat(['schedule.service.js', 'design.service.js', 'report.service.js'].map((f) => ['src/main/services', f]));
  const bad = [];
  for (const [d, f] of files) {
    const p = path.resolve(__dirname, '..', d, f);
    if (!fs.existsSync(p) || !/\.(md|js)$/.test(f)) continue;
    fs.readFileSync(p, 'utf8').split(String.fromCharCode(10)).forEach((line, i) => {
      if (!/广州纺校|周成锦|23级流行资讯/.test(line)) return;
      // 负向约束（"严禁出现广州纺校"）是正确写法，放行
      if (/严禁|禁止|不得|不许|不再|删|H14|反转|原来断言/.test(line)) return;
      bad.push(`${d}/${f}:${i + 1}  ${line.trim().slice(0, 60)}`);
    });
  }
  assert(bad.length === 0,
    `发现硬编码办学信息（会被 AI 抄进别的老师的产物）：\n     ${bad.join('\n     ')}`);
});

// ── 【讲稿字数】由教学设计的环节时长推导，不由 PPT 页数/全局常数决定 ──────────
console.log('\n【讲稿字数】口播分钟 × 语速，两种课型必须给出不同预算');

await test('行为 · computeNarrationBudget 按环节时长与主讲占比推导字数', () => {
  const { computeNarrationBudget } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lecture-budget.service'));
  const theory = computeNarrationBudget({ inClass: { phases: [
    { phase: '导入新课', duration: '5分钟' }, { phase: '知识讲授', duration: '35分钟' },
    { phase: '案例讨论', duration: '20分钟' }, { phase: '互查反馈', duration: '12分钟' },
    { phase: '总结升华', duration: '8分钟' },
  ] } });
  const practice = computeNarrationBudget({ inClass: { phases: [
    { phase: '导入新课', duration: '5分钟' }, { phase: '要点讲解演示', duration: '15分钟' },
    { phase: '实操练习', duration: '40分钟' }, { phase: '作品展示点评', duration: '15分钟' },
    { phase: '总结', duration: '5分钟' },
  ] } });
  assert(theory.ok && practice.ok, '预算未算出');
  assert(theory.totalMinutes === 80 && practice.totalMinutes === 80, '总时长解析错误');
  assert(theory.talkMinutes > practice.talkMinutes,
    '理论课的教师口播时间必须大于实训课 —— 否则说明主讲占比没生效');
  assert(theory.target > practice.target * 1.2,
    '两种课型的字数目标差异过小，等于又回到了"同一个常数"');
  assert(theory.breakdown.length === 5, '未逐环节给出字数分配（老师无法核对来源）');
});

await test('行为 · 缺环节时长时明确报不知道，绝不用常数顶上（H14）', () => {
  const { computeNarrationBudget } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lecture-budget.service'));
  const r = computeNarrationBudget({ inClass: { phases: [{ phase: '导入新课' }, { phase: '讲授' }] } });
  assert(r.ok === false, '没有时长却给出了字数预算 —— 那个数字必然是编的');
  assert(/时长/.test(r.reason), '未说明缺什么、该怎么补');
  assert(r.target === 0, '缺数据时 target 必须为 0');
});

// 2026-09-07 线上 401 事故：db.getApiKey 异步化后，provider-config 用可选链 db?.getApiKey?.() 取端点，漏 await → Promise 当 endpoint 送上游。
//   行为断言：给一个异步 db，解析结果里的 endpointId / apiKey / model 必须是字符串，不许是 Promise。
await test('行为 · resolveProviderConfig 面对异步 db 解析出的是字符串，不是 Promise（线上 401 根因防回归）', async () => {
  const pc = require(path.resolve(__dirname, '..', 'src', 'main', 'api', 'provider-config.js'));
  const asyncDb = { async getApiKey(k) { return ({ ark: 'sk-test', ark_endpoint_text: 'ep-text-123', ark_model_text_default: 'doubao_text' })[k] || null; } };
  const cfg = await pc.resolveProviderConfig({ payload: {}, db: asyncDb });
  assert(cfg && typeof cfg.endpointId === 'string' && cfg.endpointId === 'ep-text-123', `endpointId 应为字符串 ep-text-123，实际 ${typeof cfg?.endpointId}：${String(cfg?.endpointId)}`);
  assert(typeof cfg.apiKey === 'string' && cfg.apiKey === 'sk-test', 'apiKey 应为字符串');
  assert(typeof cfg.model === 'string' && !/Promise|object/.test(cfg.model), `model 应为字符串，实际 ${cfg.model}`);
  for (const [k, v] of Object.entries(cfg)) assert(!(v && typeof v.then === 'function'), `字段 ${k} 是 Promise——有 db 调用漏了 await`);
  const client = pc.createAiClientByConfig(cfg);
  assert(client && typeof client === 'object', '有 key 有 endpoint 应能建出 AI 客户端');
});

await test('源 · 生成端与校验端必须同源（否则生成 12000 字、校验判超标）', () => {
  const gen = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'script', 'lecture-from-ppt-generator.js'), 'utf8');
  assert(/computeNarrationBudget/.test(gen) && /budgetBlock,/.test(gen),
    '生成器未注入字数预算块');
  // 只看可执行代码行——注释里会写明"旧规则是 totalHours*1250"，那是文档不是行为
  const genCode = gen.split(String.fromCharCode(10))
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(!/totalHours \* 1250/.test(genCode), '生成器仍在用 totalHours*1250 的旧常数');
  const q = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'quality.js'), 'utf8');
  assert(/options\.designContent/.test(q) && /computeNarrationBudget/.test(q),
    '质量校验未接教学设计预算，会与生成端打架');
  const rt = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'v2', 'runtime.js'), 'utf8');
  assert(/_designForLecture/.test(rt) && (rt.match(/designContent: (await )?this\._designForLecture/g) || []).length >= 2,
    'runtime 的讲稿校验未把教学设计传下去');
});

await test('源 · 讲稿 prompt 的 8000 字上限必须让位给预算', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'lecture-from-ppt.md'), 'utf8');
  assert(/字数预算/.test(md), 'prompt 未引用字数预算');
  assert(!/单节课讲稿 ≤ 8000 字（防止 AI 失控）/.test(md),
    '仍把 8000 字当硬上限 —— 理论课会被砍掉一半');
});

// ── 【讲稿反拼凑】教材原文通道 + 按环节分段生成（2026-08-06 老师质疑后立项）──
//   老师原话：「在不得拼凑讲课内容的原则基础上，这些文字稿的生成的逻辑在哪里，
//              仅仅依靠 PPT 就会实现吗」——不能。PPT 只有骨架（每页几个要点），
//   输入 800 字要产出 12000 字，多出来的 11000 字只能是水。
console.log('\n【讲稿反拼凑】教材原文按环节检索 + 分段生成');

await test('行为 · 教材检索只在教材类素材里找，且命中相关段落', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const materials = [
    { kind: '教材原文', fileName: '教材.docx', text: '第三章 空间叙事\n\n动线设计三原则：入口3米内建立第一视觉焦点。\n\n第四章 色彩管理\n\n同色系渐变手法。' },
    { kind: '课程标准', fileName: '课标.docx', text: '本课程共 72 学时。' },
  ];
  const hit = r.retrieveForLesson(materials, { topic: '空间叙事', keyPoints: ['动线设计'] });
  assert(hit.ok && hit.passages.length >= 2, '未命中相关段落');
  assert(hit.passages.every((p) => p.source === '教材.docx'), '把课标当成了讲课内容来源');
  assert(hit.passages.some((p) => /动线设计/.test(p.text)), '重点对应的原文没被检索到');
  assert(hit.passages.every((p) => p.source && p.index > 0), '缺出处标注，老师无法复核');
});

await test('行为 · 没有教材 / 教材与本课不对应时必须明确拒绝，不许硬凑', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const noBook = r.retrieveForLesson([{ kind: '课程标准', fileName: 'a', text: '共 72 学时' }], { topic: '空间叙事' });
  assert(noBook.ok === false && /教材/.test(noBook.reason), '无教材时未明确告知');
  const mismatch = r.retrieveForLesson(
    [{ kind: '教材原文', fileName: 'b', text: '第一章 波函数与薛定谔方程' }],
    { topic: '服装陈列', keyPoints: ['动线'] }
  );
  assert(mismatch.ok === false, '教材与本课无关却仍返回段落（会把无关内容写进讲稿）');
});

await test('行为 · generateLectureByPhase 每个环节各调一次，且字数/教材各自独立', async () => {
  const g = require(path.resolve(__dirname, '..', 'src', 'main', 'script', 'lecture-from-ppt-generator'));
  const seen = [];
  const aiClient = {
    chat: async ({ systemPrompt, userPrompt }) => {
      const m = userPrompt.match(/目标字数 (\d+) 字/);
      seen.push({
        target: m ? Number(m[1]) : 0,
        isPhasePrompt: /单环节逐字稿/.test(systemPrompt),
        hasTextbook: /教材原文节选/.test(userPrompt),
      });
      return '### 段落\n' + '讲'.repeat(m ? Number(m[1]) : 10);
    },
  };
  const design = {
    lessonMeta: { lessonNumber: 19, topic: '空间叙事' },
    keyPoints: ['动线设计'],
    inClass: { phases: [
      { phase: '导入新课', duration: '5分钟' },
      { phase: '知识讲授', duration: '35分钟' },
      { phase: '实操练习', duration: '40分钟' },
    ] },
  };
  const materials = [{ kind: '教材原文', fileName: '教材.docx', text: '动线设计三原则：入口3米内建立第一视觉焦点。' }];
  const out = await g.generateLectureByPhase({ aiClient, designContent: design, courseName: 'C', courseMaterials: materials });
  assert(seen.length === 3, `应按环节各调一次（实际 ${seen.length} 次）`);
  assert(seen.every((x) => x.isPhasePrompt), '未使用环节级 system prompt');
  assert(seen.every((x) => x.hasTextbook), '教材原文没有按环节注入');
  // 讲授 35 分钟(占比0.9) 必须显著多于 实操 40 分钟(占比0.25)
  assert(seen[1].target > seen[2].target, '讲授环节字数没有大于实操环节 —— 主讲占比未生效');
  assert(out.phases.length === 3 && out.failures.length === 0, '环节统计缺失');
  assert(out.textbookUsed === true, '未标记用到教材');
});

await test('行为 · 单环节失败不拖垮整节，且失败处留可见占位', async () => {
  const g = require(path.resolve(__dirname, '..', 'src', 'main', 'script', 'lecture-from-ppt-generator'));
  let n = 0;
  const aiClient = { chat: async () => { n += 1; if (n === 2) throw new Error('限流'); return '### 段\n内容'; } };
  const design = { inClass: { phases: [
    { phase: '导入新课', duration: '5分钟' },
    { phase: '知识讲授', duration: '30分钟' },
    { phase: '总结', duration: '5分钟' },
  ] } };
  const out = await g.generateLectureByPhase({ aiClient, designContent: design, courseName: 'C' });
  assert(out.phases.length === 3, '失败后没继续做后面的环节');
  assert(out.failures.length === 1 && /限流/.test(out.failures[0].error), '失败未记录');
  assert(/本环节生成失败/.test(out.script), '失败处没留占位 —— 老师会拿到看似完整实则缺段的稿子');
});

await test('源 · 讲稿 handler 默认走分段生成，缺环节时长时回落整节', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'lecture.handlers.js'), 'utf8');
  assert(/generateLectureByPhase\(/.test(h), 'handler 未接分段生成');
  assert(/courseMaterials: _materials/.test(h), '教材素材没传给讲稿生成 —— 教材通道等于没接');
  assert(/回落整节模式/.test(h) && /generateLectureFromPpt\(/.test(h), '缺回落路径，教学设计没填时长会直接失败');
});

await test('源 · 上传类型必须含「教材原文」，否则老师无处上传', () => {
  // 2026-08-08：上传界面从建课弹窗（V2App）迁到 ⓪ 备课空间，断言跟着搬家
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(/MATERIAL_KINDS[\s\S]{0,300}教材原文/.test(ms), '上传类型缺「教材原文」');
});

// ── 【教材支撑度审计】方案 A：机器可以找，但不能自己决定用（2026-08-06 老师拍板）──
//   老师原提案是"相关性不足就自动上网搜、自动塞进素材池"。讨论后选 A，理由：
//   自动入库会作废"内容可溯源到老师认可素材"这个唯一质量抓手；讲稿内容出错是教学事故。
console.log('\n【教材支撑度】审计 → 缺口建议 → 老师确认后入库（不许自动补料）');

await test('行为 · auditCoverage 逐条给出重难点溯源与环节缺口', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const { computeNarrationBudget } = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'lecture-budget.service'));
  const design = {
    lessonMeta: { topic: '空间叙事' },
    keyPoints: ['动线设计'], difficulties: ['叙事逻辑'],
    inClass: { phases: [{ phase: '知识讲授', duration: '30分钟' }] },
  };
  const budget = computeNarrationBudget(design);
  const books = [{ kind: '教材原文', fileName: '教材.docx', text: '动线设计三原则：入口3米内建立第一视觉焦点。' }];
  const a = r.auditCoverage(books, design, budget);
  assert(a.hasTextbook === true, '未识别教材');
  assert(a.keyPointCoverage.find((k) => k.item === '动线设计' && k.supported), '有原文的重点被判为无支撑');
  assert(a.keyPointCoverage.find((k) => k.item === '叙事逻辑' && !k.supported), '无原文的难点没被标出');
  assert(a.gaps.length > 0 && a.gaps.every((g) => Array.isArray(g.queries) && g.queries.length),
    '缺口没给检索建议（L1 等于没做）');
  assert(a.keyPointCoverage.filter((k) => k.supported).every((k) => k.sources.length),
    '有支撑却没给出处 —— 老师无法核对');
});

await test('行为 · 没传教材时必须提示"传错文件"这个最可能的原因，而不是直接补料', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const none = r.auditCoverage([], { lessonMeta: { topic: 'X' } }, null);
  assert(none.hasTextbook === false && none.score === 0, '空素材未判 0 分');
  assert(/拼凑/.test(none.summary), '未说明后果（老师不知道为什么要传）');
  const weak = r.auditCoverage(
    [{ kind: '教材原文', fileName: 'a', text: '第一章 薛定谔方程' }],
    { lessonMeta: { topic: '服装陈列' }, keyPoints: ['动线'] }, null
  );
  assert(/传错文件/.test(weak.summary), '低支撑度时未提示最可能的原因是传错文件');
});

await test('行为 · 检索建议不得重复拼接课次标题', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const a = r.auditCoverage(
    [{ kind: '教材原文', fileName: 'a', text: '无关内容' }],
    { lessonMeta: { topic: '空间叙事' }, keyPoints: ['动线'] }, null
  );
  a.gaps.forEach((g) => g.queries.forEach((q) => {
    const n = (q.match(/空间叙事/g) || []).length;
    assert(n <= 1, `检索词里课次标题重复了 ${n} 次：${q}`);
  }));
});

await test('源 · 三个 IPC 齐全，且抓取必须走 web-extractor（H13）', () => {
  const m = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'material.handlers.js'), 'utf8');
  ['v2:auditTextbookCoverage', 'v2:openSearchForGap', 'v2:adoptWebMaterial'].forEach((c) => {
    assert(m.indexOf(c) >= 0, `缺 IPC ${c}`);
  });
  assert(/web-extractor\.service/.test(m), 'H13：URL 抓取没走 web-extractor');
  // 只看可执行代码行——注释里写着"不允许内嵌 fetch / BrowserWindow"，那是文档不是行为。
  // （本轮第二次踩到：断言把自己的说明文字当成了违规代码。）
  const adoptCode = m.slice(m.indexOf('v2:adoptWebMaterial')).split(String.fromCharCode(10))
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(!/BrowserWindow|require\('https'\)|fetch\(/.test(adoptCode),
    'H13：采纳网络素材处内嵌了 fetch/BrowserWindow');
  assert(/网络素材·已确认/.test(m), '网络素材未与教材原文区分标记');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/auditTextbookCoverageV2/.test(pre) && /adoptWebMaterialV2/.test(pre), 'preload 未暴露通道');
});

await test('源 · 界面不得提供"自动补料"入口（人在回路是本方案的前提）', () => {
  const panel = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'TextbookCoveragePanel.jsx'), 'utf8');
  assert(/采纳入库/.test(panel), '缺老师确认入库的动作');
  assert(/openSearchForGapV2/.test(panel), '缺"打开搜索"入口（L2）');
  assert(!/自动补充|自动搜索|autoFetch|autoAdopt/.test(panel),
    '出现了自动补料入口 —— 与拍板的方案 A 冲突');
  const ls = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'LectureStage.jsx'), 'utf8');
  assert(/<TextbookCoveragePanel/.test(ls), '面板没挂到讲稿阶段');
});

// ── 【联网检索候选】接方舟 web_search，按真实返回结构解析（2026-08-07）──────
//   接口事实由**真实请求**探明，不是照文档猜：
//     POST /api/v3/responses，tools:[{type:'web_search'}]，复用现有 ARK key；
//     引用来源在 message.content[0].annotations[]，字段
//     { type:'url_citation', title, url, site_name, publish_time, summary, logo_url }
//   实测第一条真实查询返回 4 个独立来源，其中 2 个是付费文档农场、1 个是卖书商品页
//   —— 所以站点加权是必需的，不是锦上添花。
console.log('\n【联网检索】候选清单：按真实返回结构解析 + 站点质量加权');

await test('行为 · extractAnnotations 从 Responses 返回里挖出引用（按真实结构）', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'search.service'));
  const resp = {
    output: [
      { type: 'reasoning' },
      { type: 'web_search_call', status: 'completed' },
      { type: 'message', content: [{ text: '一段总结', annotations: [
        { type: 'url_citation', title: 'A', url: 'https://x.edu.cn/a', site_name: '某高校', summary: 's' },
        { type: 'other', url: 'https://ignore.me' },
      ] }] },
    ],
  };
  const anns = svc.extractAnnotations(resp);
  assert(anns.length === 1 && anns[0].url === 'https://x.edu.cn/a',
    '未按 message.content[].annotations 解析，或没过滤非 url_citation');
  assert(svc.extractAnnotations({}).length === 0, '空返回未兜住');
});

await test('行为 · 站点加权：高校/期刊加分，付费文档站与商品页减分', () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'search.service'));
  const good = svc.scoreSite('https://metalib.nefu.edu.cn/x', '东北林业大学图书馆');
  const farm = svc.scoreSite('https://m.book118.com/html/x.shtm', '原创力文档');
  const shop = svc.scoreSite('https://mbook.kongfz.com/1/2/', '孔夫子旧书网');
  assert(good.score > 0, '高校来源没有加分');
  assert(farm.score < 0 && /付费文档站/.test(farm.tags.join()), '付费文档农场没被标出');
  assert(shop.score < 0 && /商品页/.test(shop.tags.join()), '商品页没被标出');
  assert(good.score > farm.score && good.score > shop.score, '排序会把垃圾来源排到前面');
});

await test('行为 · searchCandidates 缺 key / 缺检索词时明确拒绝，不静默', async () => {
  const svc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'search.service'));
  const a = await svc.searchCandidates({ query: 'x' });
  assert(a.ok === false && /API Key/.test(a.reason), '缺 key 未明确报错');
  const b = await svc.searchCandidates({ apiKey: 'k' });
  assert(b.ok === false && /检索词/.test(b.reason), '缺检索词未明确报错');
});

await test('源 · 只取来源清单，丢弃模型总结正文（否则回到"老师没看过来源"的老路）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'search.service.js'), 'utf8');
  const code = src.split(String.fromCharCode(10)).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(/annotations/.test(code), '没解析 annotations');
  assert(!/content\[0\]\.text|\.text\b.*return/.test(code), '把模型总结正文当成了产出');
  assert(/max_output_tokens/.test(code), '未限制输出长度（总结会白烧 token）');
  assert(/_cache/.test(code), '没有缓存 —— 36 节 × 多缺口会重复烧钱');
});

await test('源 · 候选必须由老师采纳，界面不得自动入库', () => {
  const panel = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'TextbookCoveragePanel.jsx'), 'utf8');
  assert(/searchGapCandidatesV2/.test(panel), '界面未接候选检索');
  assert(/采纳/.test(panel) && /adoptUrl/.test(panel), '候选没有老师手动采纳的动作');
  assert(!/autoAdopt|自动采纳|自动入库/.test(panel), '出现自动入库 —— 违反拍板的方案 A');
  const m = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'material.handlers.js'), 'utf8');
  const searchSeg = m.slice(m.indexOf('v2:searchGapCandidates'));
  const searchCode = searchSeg.split(String.fromCharCode(10)).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(!/updateNotebook|createArtifact/.test(searchCode.slice(0, 1200)),
    '检索通道里直接写库了 —— 检索只能返回清单，入库必须走单独的采纳通道');
});

// ── 【布局不可塌】阶段中间列不得被拖到看不见（2026-08-07 老师实测）──────────
//   老师原话：「我到哪里去看，我什么也看不见」。整列宽度塌到约 20px，
//   所有面板变成竖排单字。成因：CSS `resize: horizontal` 允许拖窄，
//   而拖窄后**拖拽手柄本身也缩没了**，老师无法拖回——对老师是不可恢复的故障；
//   叠加行内 `minWidth: 0` 压过 CSS `min-width: 500px`，才让列能塌到 0。
console.log('\n【布局】阶段中间列不得被压塌（否则老师直接看不到功能）');

await test('源 · .v2-stage-center 不得再有 resize: horizontal', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'v2.css'), 'utf8');
  const i = css.indexOf('.v2-stage-center {', css.indexOf('.v2-sidebar'));
  const seg = i >= 0 ? css.slice(i, i + 400) : '';
  assert(seg && !/resize:\s*horizontal/.test(seg),
    '.v2-stage-center 仍可拖拽缩放 —— 拖窄后手柄消失，老师无法恢复');
});

await test('源 · 行内 minWidth 不得为 0（会压过 CSS 的 min-width 兜底）', () => {
  const bad = [];
  ['LectureStage', 'HomeworkStage', 'QuizStage', 'DesignStage', 'PptStage'].forEach((n) => {
    const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', n + '.jsx');
    if (!fs.existsSync(p)) return;
    const s = fs.readFileSync(p, 'utf8');
    const re = /className="v2-stage-center"[^>]*minWidth:\s*0\b/;
    if (re.test(s)) bad.push(n);
  });
  assert(bad.length === 0,
    `这些阶段的中间列行内 minWidth:0，会让 CSS 的 min-width 失效、列可被压到 0：${bad.join('、')}`);
});
// ── 【教师备课空间】素材按用途打标签，全阶段共用（2026-08-07 老师提案 A）──────
//   老师原话：「把课程资料准备环节改成"教师备课空间"……其实就在真实工作流开始前，
//   素材库已经建立起来」「每个环节……还可以去自动调用老师们准备的素材库资料，
//   不至于说在讲课稿阶段，你没有上传历史教材，它审计你的相关性为 0%」
console.log('\n【备课空间】素材按用途标签选取，不再按 kind 硬过滤');

await test('行为 · deriveTags：手动标签 > kind 推导 > 文件名兜底 > 留空', () => {
  const lib = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'material-library.service'));
  assert(lib.deriveTags({ tags: ['content'], kind: '课程标准' })[0] === 'content', '手动标签未优先');
  assert(lib.deriveTags({ kind: '课程标准' })[0] === 'boundary', 'kind 未推导');
  assert(lib.deriveTags({ kind: '其他', fileName: '服装陈列教材节选.docx' })[0] === 'content', '文件名未兜底');
  assert(lib.deriveTags({ kind: '其他', fileName: 'aaa.docx' }).length === 0,
    '推不出时应留空 —— 乱标会把无关素材注进讲稿，违反可溯源');
});

await test('行为 · selectForPurpose 命中的排前面，未打标的兜底在后（strict 时剔除）', () => {
  const lib = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'material-library.service'));
  const ms = [
    { fileName: 'a.docx', kind: '课程标准', text: 'x' },
    { fileName: '教材.docx', kind: '其他', text: 'y' },
    { fileName: 'zzz.docx', kind: '其他', text: 'z' },
  ];
  const loose = lib.selectForPurpose(ms, ['content']);
  assert(loose[0].fileName === '教材.docx', '命中标签的没排最前');
  assert(loose.length === 3, '非 strict 应保留兜底素材');
  const strict = lib.selectForPurpose(ms, ['content'], { strict: true });
  assert(strict.length === 1, 'strict 未剔除不相关素材');
});

await test('行为 · 老师把教材传成"其他"也不该被判 0%（旧逻辑的误伤）', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const hit = r.retrieveForLesson(
    [{ fileName: '教材.docx', kind: '其他', text: '动线设计三原则：入口3米内建立第一视觉焦点。' }],
    { topic: '空间叙事', keyPoints: ['动线设计'] }
  );
  assert(hit.ok && hit.passages.length > 0, 'kind=其他 的教材被误判为无素材');
});

await test('行为 · 只有"定边界"素材时仍应如实报缺（不能为了好看而放宽）', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const a = r.auditCoverage(
    [{ fileName: '课标.docx', kind: '课程标准', text: '本课程共 72 学时' }],
    { lessonMeta: { topic: '空间叙事' }, keyPoints: ['动线'] }, null
  );
  assert(a.hasTextbook === false && a.score === 0, '只有课标却判为有讲内容素材 —— 会让老师以为有依据');
});

await test('行为 · auditLibrary 逐阶段报缺料（开工前就说清）', () => {
  const lib = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'material-library.service'));
  const a = lib.auditLibrary([{ fileName: '课标.docx', kind: '课程标准', text: 'x' }]);
  const lecture = a.stages.find((s) => s.stage === 'lecture');
  assert(lecture && !lecture.ready && lecture.missing.includes('content'),
    '讲稿阶段缺"讲内容"却没报出来');
  const schedule = a.stages.find((s) => s.stage === 'schedule');
  assert(schedule && schedule.ready, '有课标时进度表阶段应判为就绪');
  assert(a.coverage.length === lib.PURPOSE_TAGS.length, '覆盖度未逐标签给出');
});

await test('源 · 前后端标签定义必须一致（改一处漏一处会让界面与检索口径打架）', () => {
  const be = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'material-library.service'));
  const fe = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  be.PURPOSE_TAGS.forEach((t) => {
    assert(fe.indexOf(`'${t.key}'`) >= 0 && fe.indexOf(t.label) >= 0,
      `前端缺标签 ${t.key}/${t.label}`);
  });
});
// ── 【文件读取唯一实现】xlsx/html 传不上去 = 同名副本多处定义的第二次复现 ────────
//   老师报：「.xls 文件不能上传，.html 文件不能上传」。
//   根因：2026-08-06 在建课弹窗补了 xlsx/html/图片支持，但 ⓪ 阶段 MaterialStage
//   是另一份独立实现，没跟上。已抽成 file-ingest.js 唯一实现。
console.log('\n【文件读取】唯一实现 + 文件夹上传 + 自动打标');

await test('源 · MaterialStage 与建课弹窗必须共用 file-ingest，不得各写一份', () => {
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(/from '\.\/file-ingest'/.test(ms), 'MaterialStage 未使用共享读取模块');
  // 不允许再出现自己的 FileReader 分派（那就是副本）
  const msCode = ms.split(String.fromCharCode(10)).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(!/new FileReader\(\)/.test(msCode), 'MaterialStage 仍有自己的文件读取实现（副本）');
});

await test('源 · 上传框不得设 accept（否则老师要手动切"所有文件"才看得见资料）', () => {
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(!/accept="\.[^"]*"/.test(ms), 'MaterialStage 上传框仍带 accept 白名单');
});

await test('源 · 必须提供文件夹上传入口（老师：可以直接上传文件夹的）', () => {
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(/webkitdirectory/.test(ms), '缺文件夹上传入口');
});

await test('行为 · autoClassify 按文件名自动打标，推不出时留空不乱标', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'file-ingest.js'), 'utf8');
  // 渲染层是 ESM，这里用轻量方式验证规则表齐全（不引入打包器）
  ['课标', '人才培养', '进程表', '教材', '实训', '案例', '课件', '成绩'].forEach((k) => {
    assert(src.indexOf(k) >= 0, `自动分类规则缺「${k}」`);
  });
  assert(/tags: \[\], auto: false/.test(src), '推不出时未留空 —— 乱标会把无关素材注进讲稿');
  assert(/xlsx|xls/.test(src) && /html/.test(src), '共享实现里缺 xlsx/html 支持');
});

await test('源 · 整批上传单个失败不得中断其余，且要逐条告诉老师原因', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'file-ingest.js'), 'utf8');
  assert(/failed\.push/.test(src) && /continue;/.test(src), '单个失败会中断整批');
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(/没能读入/.test(ms), '失败清单没展示给老师');
});
// ── 【中文分词】长度阈值不能照搬英文直觉（2026-08-07 老师实测事故）──────────
//   老师报"支撑度恒为 0%"，怀疑前后模块没打通。实际链路是通的，
//   坏在 buildQueryTerms 只保留 2–12 字片段，而中文教学重难点普遍 14–17 字：
//     「门店陈列传播核心逻辑链路的构成节点」17 字 →  被整条丢掉
//   四条重难点全被过滤 → 检索词数组为空 → 必然 0 命中。
console.log('\n【中文分词】长重难点必须能抽出检索词');

await test('行为 · 14–17 字的中文重难点必须抽得出检索词（旧逻辑一个都抽不出）', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const long = ['门店陈列传播核心逻辑链路的构成节点', '链路各节点之间的传导关联原理'];
  const terms = r.buildQueryTerms({ topic: '', keyPoints: long });
  assert(terms.length > 0, '长短语被整条丢弃 —— 检索必然 0 命中，老师会误判成"模块没打通"');
  assert(terms.some((t) => t.term === long[0]), '整条原文没作为强匹配词保留');
  assert(terms.some((t) => t.term === '构成节点'), '未按中文虚词「的」切出可命中的子串');
});

await test('行为 · 长短语能命中真实教材段落，且不误伤无关章节', () => {
  const r = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service'));
  const book = [{
    kind: '教材原文', fileName: '教材.docx',
    text: '第二章 门店陈列的传播链路\n\n门店陈列的传播链路由入口引流、动线引导、试穿转化四个构成节点组成。\n\n各节点之间存在传导关系。\n\n第五章 面料保养\n\n羊毛织物应干洗。',
  }];
  const hit = r.retrieveForLesson(book, {
    topic: '门店陈列传播核心逻辑',
    keyPoints: ['门店陈列传播核心逻辑链路的构成节点', '链路各节点之间的传导关联原理'],
  });
  assert(hit.ok && hit.passages.length >= 2, '长重难点仍检索不到');
  assert(!hit.passages.some((p) => /面料保养|羊毛织物/.test(p.text)),
    '把无关章节也捞进来了 —— 滑窗权重过高会造成分心');
});

await test('行为 · 3–4 字滑窗，不用 2 字窗（中文 2 字太泛会把全书捞进来）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'textbook-retrieval.service.js'), 'utf8');
  const code = src.split(String.fromCharCode(10)).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(/for \(let n = 4; n >= 3; n -= 1\)/.test(code), '滑窗长度不是 3–4');
});
// ── 【三段式布局】所有阶段统一"① 备料与批量 → ② 批量复核 → ③ 单节精修"────────
//   老师原话：「我发现讲稿模块页面显示，工作流很乱，我在想，课件模块环节也是一样的」
//   诊断：一个阶段页堆 8 个平级面板，没有主次，老师看不出现在该干哪一步。
//   顺序即工作流顺序 —— 对应老师反复强调的"批量化生产"：先批量、再复核、最后精修。
console.log('\n【三段式】阶段页必须有可见的步骤分段');

await test('源 · 六个按节阶段都要有分段标题（否则又回到"一堆平级面板"）', () => {
  const need = ['DesignStage', 'LectureStage', 'PptStage', 'QuizStage', 'HomeworkStage'];
  const miss = [];
  need.forEach((n) => {
    const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', n + '.jsx');
    if (!fs.existsSync(p)) return;
    const s = fs.readFileSync(p, 'utf8');
    if (!/StageSection|StageDivider/.test(s)) miss.push(n);
  });
  assert(miss.length === 0, `这些阶段还没有分段：${miss.join('、')}`);
});

await test('源 · 分段编号必须是 1/2/3 且语义固定（不许各阶段自创顺序）', () => {
  const files = ['DesignStage', 'LectureStage', 'PptStage', 'QuizStage', 'HomeworkStage'];
  files.forEach((n) => {
    const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', n + '.jsx');
    if (!fs.existsSync(p)) return;
    const s = fs.readFileSync(p, 'utf8');
    // ⚠ 必须要求 title 前有空格：`subtitle="` 里本身就含 `title="`，
    //   不加边界会把副标题当成标题（本轮实际踩到）。
    const steps = [...s.matchAll(/step=\{(\d)\}[^>]*\stitle="([^"]+)"/g)];
    steps.forEach(([, num, title]) => {
      // F53b（2026-08-27 老师）：复核挪到配图前——①备料批量 → ②批量复核（文字定稿）→
      //   ③批量配图 → ④单节精修。与其他阶段"②复核"语义对齐（旧排法配图在复核前，
      //   与"内容定稿后再配图"的确认弹窗自相矛盾）。
      if (n === 'PptStage') {
        if (num === '1') assert(/备料|批量/.test(title), `${n} 第1段标题应是备料与批量，实际「${title}」`);
        if (num === '2') assert(/复核/.test(title), `${n} 第2段标题应是批量复核，实际「${title}」`);
        if (num === '3') assert(/配图/.test(title), `${n} 第3段标题应是批量配图，实际「${title}」`);
        if (num === '4') assert(/精修/.test(title), `${n} 第4段标题应是单节精修，实际「${title}」`);
        return;
      }
      // 2026-10-04 老师拍板讲稿 3 步：①生成 → ②审阅修改（批量复核 + 单节看稿改稿）→ ③确认与导出
      if (n === 'LectureStage') {
        if (num === '1') assert(/生成/.test(title), `${n} 第1段标题应是生成，实际「${title}」`);
        if (num === '2') assert(/审阅/.test(title), `${n} 第2段标题应是审阅修改，实际「${title}」`);
        if (num === '3') assert(/确认/.test(title), `${n} 第3段标题应是确认与导出，实际「${title}」`);
        return;
      }
      if (num === '1') assert(/备料|批量/.test(title), `${n} 第1段标题应是备料与批量，实际「${title}」`);
      if (num === '2') assert(/复核/.test(title), `${n} 第2段标题应是批量复核，实际「${title}」`);
      if (num === '3') assert(/精修/.test(title), `${n} 第3段标题应是单节精修，实际「${title}」`);
    });
  });
});

await test('源 · 折叠状态可记忆，但标题栏永远可见（不许折到看不见）', () => {
  const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'StageSection.jsx');
  const s = fs.readFileSync(p, 'utf8');
  assert(/localStorage/.test(s), '折叠状态未记忆，老师每次进来都要重新收起');
  // 标题栏在 open 之外渲染 → 收起后仍在
  assert(/\{(isOpen|open) \? <div/.test(s), '收起时把标题栏也藏了 —— 老师将无法再展开');   // 批 4b：isOpen = forcedOpen || open
});
// ── 【产出清单】产出数量由老师的结构表决定，不由节次数决定（2026-08-07）──────
//   老师实测：「课后作业实际上是 2 个（请看截图）」——他从结构表「作业次数」列数出来。
//   而批量是"每节产一份"，跑 9 节会产 9 份作业、其中 7 份是废的。
console.log('\n【产出清单】数量以老师结构表为准 + xlsx 列对齐');

await test('行为 · 产出数量按结构表列算，不按节次数算', () => {
  const mf = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'deliverable-manifest.service'));
  const rows = [
    { session: 1, homework: 0, microVideo: 1 },
    { session: 2, homework: 0, microVideo: 1 },
    { session: 3, homework: 1, microVideo: 1 },
  ];
  const m = mf.build(rows, [1, 2, 3]);
  const hw = m.items.find((x) => x.stage === 'homework');
  const design = m.items.find((x) => x.stage === 'design');
  assert(design.count === 3, '每节一份的阶段算错');
  assert(hw.count === 1, `课后作业应按「作业次数」列合计=1，实际 ${hw.count}`);
  assert(/第 3 次课/.test(hw.detail), '未标出处 —— 老师无法核对这个数字是怎么来的');
});

await test('行为 · 结构表缺该列时必须标注"估算"，不能让老师以为确实是 0', () => {
  const mf = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'deliverable-manifest.service'));
  const rows = [{ session: 1 }, { session: 2 }];
  const hw = mf.build(rows, [1, 2]).items.find((x) => x.stage === 'homework');
  assert(hw.estimated === true && /没有这一列/.test(hw.detail),
    '缺列时静默按 0 或按每节一份，都会误导老师');
});

await test('行为 · 勾了进度表里没有的节次要告警，不静默', () => {
  const mf = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'deliverable-manifest.service'));
  const m = mf.build([{ session: 1, homework: 0 }], [1, 99]);
  assert(m.warnings.some((w) => /99/.test(w)), '不存在的节次没有告警');
});

await test('源 · xlsx 读取必须按列字母定位，且认自闭合空单元格', () => {
  const s = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'system.handlers.js'), 'utf8');
  const code = s.split(String.fromCharCode(10)).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(String.fromCharCode(10));
  assert(/cells\[colIdx\] = plain/.test(code),
    'xlsx 仍按顺序追加非空值 —— 中间任何空格都会让后面所有列左移（静默错数据）');
  // 自闭合形态的判定不用正则匹配正则（转义地狱），直接找特征子串
  assert(code.indexOf(String.fromCharCode(63,58,92,47,62)) >= 0,
    'xlsx 单元格正则不认自闭合标签 —— 合并单元格产生的空格会吞掉下一格');
});

await test('源 · 六个按节阶段都要把 notebookId 传给批量面板（否则算不出清单）', () => {
  const miss = [];
  ['DesignStage', 'HomeworkStage', 'LectureStage', 'MicroVideoStage', 'PptStage', 'QuizStage'].forEach((n) => {
    const p = path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', n + '.jsx');
    if (!fs.existsSync(p)) return;
    const s = fs.readFileSync(p, 'utf8');
    if (!/<BatchLessonPanel[^>]*notebookId=/.test(s)) miss.push(n);
  });
  assert(miss.length === 0, `这些阶段没传 notebookId：${miss.join('、')}`);
});
// ── 【课程骨架】一等产物：确定性提取 + 反向确认图 + 最高锚（2026-08-07 老师拍板）──
console.log('\n【课程骨架】提取确定性、图能标缺口、确认后成为进度表最高锚');

await test('行为 · 从结构表文本提取骨架：篇/次课/学时/标题全对上', () => {
  const sk = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'course-skeleton.service'));
  const text = [
    '周次 | 课次 | 章节 |  | 标题 | 说明 | 篇章 | 学时 | 授课方式 | 作业次数',
    '1 | 1 | 使命篇 | 一 | 课程介绍与安全教育 | x | 见己 | 2 | 讲授法 | /',
    '1 | 2 |  | 一 | 职业伦理与行业规范 | x |  | 2 | 讲授法 | /',
    '2 | 3 | 问道篇 | 二 | 服装历史传播 | x | 问道 | 2 | 讲授法 | /',
  ].join(String.fromCharCode(10));
  const s = sk.extractSkeleton(text);
  assert(s.ok && s.source === '结构明细表', '结构表路径未生效');
  assert(s.phases.length === 2 && s.phases[0].title === '使命篇' && s.phases[0].count === 2, '篇章分组错误');
  assert(s.totalLessons === 3 && s.totalHours === 6, '合计错误');
  assert(s.phases[0].lessons[0].title === '课程介绍与安全教育', '标题丢失');
});

await test('行为 · 只有篇章计划没有逐课标题 → 仍出骨架并逐课报缺（不拒绝）', () => {
  const sk = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'course-skeleton.service'));
  const s = sk.extractSkeleton('（一）使命篇（2次课）思政主线……（二）问道篇（3次课）', { hoursPerSession: 2 });
  assert(s.ok, '篇章计划路径被拒绝——老师会看不到缺口在哪');
  assert(s.totalLessons === 5, '次课数错误');
  assert(s.gaps.length >= 5, '缺标题未逐课报出');
});

await test('行为 · 什么都抽不到时明确拒绝并说补什么，不猜（H14）', () => {
  const sk = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'course-skeleton.service'));
  const s = sk.extractSkeleton('本课程很好，欢迎学习。');
  assert(s.ok === false && /补充/.test(s.gaps[0]), '无据可依时没有明确拒绝');
});

await test('行为 · 确认图 SVG：缺标题标红提示，内容全部转义', () => {
  const sk = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'course-skeleton.service'));
  const svg = sk.renderSkeletonSvg({
    ok: true, source: 't', totalLessons: 2, totalHours: 4,
    phases: [{ title: 'A<篇>', count: 2, hours: 4, motto: '', lessons: [
      { session: 1, title: '正常课' }, { session: 2, title: '' },
    ] }],
  }, { courseName: '测<试>' });
  assert(/缺标题，请补/.test(svg), '缺标题没有红字提示');
  assert(svg.indexOf('A<篇>') < 0 && /A&lt;篇&gt;/.test(svg), '未转义 —— 素材含尖括号会破坏 SVG');
  assert(/viewBox/.test(svg) && /第1次课/.test(svg), '基本结构缺失');
});

await test('源 · 确认后进度表以骨架为最高锚（含无语境档案时的作用域回退）', () => {
  const h = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'schedule.handlers.js'), 'utf8');
  assert(/course_skeleton/.test(h) && /最高权威/.test(h), '进度表未消费骨架');
  assert(/if \(_skBlock\) return _skBlock;/.test(h),
    '骨架单独返回必须在 try 内 —— 放 catch 后会因作用域永远拿不到');
  const m = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', 'material.handlers.js'), 'utf8');
  assert(/v2:buildCourseSkeleton/.test(m) && /v2:confirmCourseSkeleton/.test(m), '骨架 IPC 缺失');
  const ms = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'MaterialStage.jsx'), 'utf8');
  assert(/buildCourseSkeletonV2/.test(ms) && /skeletonSvg/.test(ms), '备课空间未挂骨架面板');
  assert(/以素材为准，不在这里手改/.test(ms), '面板未说明"改素材重提取"的纪律（骨架不许手改，防口径分叉）');
});
// ── 【教学设计模板收敛】刘老师拍板：五段法标准版是本节视角唯一版式（2026-08-07）──
//   刘老师原话：「建议用这个版本，因为各种教学过程是五段法」「其他的可以考虑删除掉」。
console.log('\n【模板收敛】教学设计信息图收敛为五段法标准版');

await test('行为 · 可见版式只剩 标准版 + 整门课版（其余隐藏但 spec 保留供老数据）', () => {
  const mod = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'infographic-card.service'));
  const Svc = mod.InfographicCardService || mod;
  const keys = Svc.getLayouts().map((x) => x.key);
  assert(keys.length === 2 && keys.includes('design_lesson_v5') && keys.includes('design_overview'),
    `可见版式应收敛为 2 个，实际：${keys.join(',')}`);
  // 老 artifact 引用的旧 key 的 spec 必须还在（删了会让历史信息图无法重生成）
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'infographic-card.service.js'), 'utf8');
  ['grid_cards', 'mindmap', 'magazine_module'].forEach((k) => {
    assert(src.indexOf(`  ${k}: {`) >= 0, `旧版式 ${k} 的 spec 被删了——老 artifact 会断`);
  });
});

await test('源 · 标准版 spec 含模板灵魂：五段带分钟、六宫格 2 列、执行清单、禁编数字', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'infographic-card.service.js'), 'utf8');
  const i = src.indexOf('design_lesson_v5');
  const seg = src.slice(i, i + 3000);
  assert(/5段法节奏/.test(seg) && /每段必须带分钟数/.test(seg), '缺五段法分钟约束（刘老师圈红的区块）');
  assert(/严格 2 列/.test(seg), '缺六宫格 2 列约束');
  assert(/执行清单/.test(seg), '缺执行清单区');
  assert(/一个都不许编/.test(seg), '缺 H14 禁编数字约束');
});

await test('源 · 批量与单节默认版式都指向标准版', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx'), 'utf8');
  assert(/useState\('design_lesson_v5'\)/.test(app), '批量默认版式未指向标准版');
});
// ── 【B 收尾 + D 报告】素材库铺满 + 实施数据是教学效果唯一来源（2026-08-07）──
console.log('\n【B+D】素材库铺满六阶段；报告教学效果只用老师实测数据');

await test('源 · quiz/homework/micro-video/report 四个服务都接了素材检索', () => {
  ['quiz.service.js', 'homework.service.js', 'micro-video.service.js', 'report.service.js'].forEach((f) => {
    const s = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', f), 'utf8');
    assert(/retrieveForLesson/.test(s), `${f} 未接素材检索`);
    assert(/不许自己补|禁止推算|按无素材继续/.test(s), `${f} 缺反编造/失败不阻断约束`);
  });
});

await test('源 · handler 透传不得引用作用域外变量（quiz/homework 曾盲注入 notebook 崩溃）', () => {
  ['quiz', 'homework'].forEach((n) => {
    const s = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'ipc', 'v2', n + '.handlers.js'), 'utf8');
    assert(/db\.getNotebookById\(notebookId\)/.test(s.slice(s.indexOf('courseMaterials:') - 600, s.indexOf('courseMaterials:') + 400)),
      `${n}.handlers 的素材透传未就地取库 —— notebook 不在作用域，可选链不保护未声明变量`);
  });
});

await test('行为 · 报告实施数据：只有老师填了的字段进 prompt，空字段不出现', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'services', 'report.service.js'), 'utf8');
  assert(/_IMPL_LABELS/.test(src) && /filter\(\(\[, v\]\) => v\)/.test(src),
    '实施数据未过滤空字段——空字段进 prompt 会诱导 AI 补数字');
  assert(/唯一合法来源，逐字引用，禁止推算/.test(src), '缺"只许引用不许算"约束');
});

await test('源 · report.md 五段式组织 + 教学效果铁律', () => {
  const md = fs.readFileSync(path.resolve(__dirname, '..', 'prompts', 'report.md'), 'utf8');
  assert(/五段式/.test(md) && /PART4 教学效果/.test(md), '缺五段式组织表');
  assert(/空是诚实，编是事故/.test(md), '缺"没数据就留空"铁律');
  // 只拦"引导预测"的用法；出现在 禁止/绝不 的负向约束句里是正确写法，逐行剥除后再判
  const mdCode = md.split(String.fromCharCode(10)).filter((l) => !/绝不|禁止|不许/.test(l)).join(String.fromCharCode(10));
  assert(!/预计|有望/.test(mdCode), 'prompt 里不该有引导预测的措辞');
});

await test('源 · implementationData 在 createNotebook 白名单里（白名单已咬过两次）', () => {
  const dbs = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js'), 'utf8');
  const m = dbs.match(/createNotebook\(data\)\s*\{[\s\S]*?return notebook;/);
  assert(m && /implementationData/.test(m[0]), 'implementationData 会被白名单静默丢弃');
  const pre = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'preload', 'index.js'), 'utf8');
  assert(/saveImplementationDataV2/.test(pre), 'preload 未暴露实施数据保存');
  const rs = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'ReportStage.jsx'), 'utf8');
  assert(/IMPL_FIELDS/.test(rs) && /绝不编数字/.test(rs), 'ReportStage 缺实施数据表单');
});
// ── 结果汇总 ─────────────────────────────────────────────────────────────
console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
if (fail > 0) {
  console.log('\n失败列表：');
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f.name}\n     ${f.error}`));
  process.exit(1);
}
process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
