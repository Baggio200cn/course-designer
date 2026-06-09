/**
 * realtest-resolution-2026-06-10.js — 导出取源 + 按节持久化「逻辑复刻断言」
 *
 * 说明：upsertStageArtifact / 微课导出 handler 依赖 Electron app 单例，headless 无法直接调；
 *   真机 IPC 点测留给 Baggio。这里把【生产代码里那段决策逻辑】1:1 复刻出来，
 *   用【对抗性数据】断言：导出取的是「当前节」、批量 3 节各得各的不互相覆盖。
 *   复刻逻辑与 src/main/ipc/v2/micro-video.handlers.js / src/main/index.js 完全对齐（见各处注释行号）。
 */
'use strict';
let pass = 0, fail = 0;
function assert(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name}  ${detail || ''}`); }
}

// ════════════════════════════════════════════════════════════════════
// 测试 1：微课导出取源（复刻 micro-video.handlers.js L233-238）
//   wantId 优先 → wantLn 次之 → 兜底 confirmed/[0]
// ════════════════════════════════════════════════════════════════════
function resolveExportTarget(videos, payload) {
  const wantId = payload.artifactId ? Number(payload.artifactId) : null;
  const wantLn = Number(payload.lessonNumber) || Number(payload.lessonMeta && payload.lessonMeta.lessonNumber) || null;
  let target = null;
  if (wantId) target = videos.find((a) => Number(a.id) === wantId) || null;
  if (!target && wantLn) target = videos.find((a) => Number(a.metadata?.lessonNumber || a.content?.lessonNumber) === wantLn) || null;
  if (!target) target = videos.find((a) => a.confirmed) || videos[0];
  return target;
}
// 旧 BUG 行为（修复前）：videos.find(a=>a.confirmed)||videos[0]  —— 永远取全局最新confirmed
function resolveExportTarget_OLD(videos) {
  return videos.find((a) => a.confirmed) || videos[0];
}

console.log('\n═══ 测试 1：微课导出取源（吕老师"导出停在上一节"新Bug）═══');
{
  // 对抗场景：屏幕在做 L16（草稿，未confirmed），但 L2 是更早就 confirmed 的"全局最新confirmed"
  const videos = [
    { id: 201, confirmed: true,  metadata: { lessonNumber: 2 },  content: { lessonNumber: 2 } },   // 上一节，已确认
    { id: 216, confirmed: false, metadata: { lessonNumber: 16 }, content: { lessonNumber: 16 } },  // 当前屏幕这一节，草稿
  ];
  // 前端导出按钮传：{ artifactId: 当前state.artifactId, lessonNumber: 当前节 }
  const t1 = resolveExportTarget(videos, { artifactId: 216, lessonNumber: 16 });
  assert('传 artifactId=216 → 取 L16（当前节，即使是草稿）', t1 && t1.id === 216, `实取 id=${t1 && t1.id}`);

  const t2 = resolveExportTarget(videos, { artifactId: null, lessonNumber: 16 });
  assert('只传 lessonNumber=16 → 取 L16（按节匹配）', t2 && t2.id === 216, `实取 id=${t2 && t2.id}`);

  const tOld = resolveExportTarget_OLD(videos);
  assert('对照：旧逻辑会错取 L2（证明这就是"停在上一节"的根因）', tOld && tOld.id === 201, `旧取 id=${tOld && tOld.id}`);

  // 兜底：前端没传任何定位 → 退回 confirmed（保持旧兼容）
  const t3 = resolveExportTarget(videos, {});
  assert('兜底：无定位参数 → 退回 confirmed（不崩）', t3 && t3.id === 201, `实取 id=${t3 && t3.id}`);
}

// ════════════════════════════════════════════════════════════════════
// 测试 2：批量按节持久化不互相覆盖（复刻 index.js L735-765 的 refId 决策）
//   传 lessonNumber>0 → 找本节已有则更新，找不到则【新建】，绝不回退单一 refKey
// ════════════════════════════════════════════════════════════════════
function makeFakeDb() {
  const artifacts = [];
  let seq = 1000;
  return {
    artifacts,
    listArtifacts({ notebookId, type, stage }) {
      return artifacts.filter((a) => a.notebookId === notebookId && a.type === type && a.stage === stage);
    },
    create(notebookId, patch) { const a = { id: ++seq, notebookId, ...patch }; artifacts.push(a); return a; },
    update(id, patch) { const a = artifacts.find((x) => x.id === id); Object.assign(a, patch); return a; },
  };
}
// 复刻 upsertStageArtifact 的"目标定位"核心（L735-765），用 fakeDb + workflowRefs
function upsertReplica(db, workflowRefs, notebookId, options) {
  const refKey = String(options.refKey || '').trim();
  const patch = {
    type: options.type, stage: options.stage, title: options.title,
    content: options.content, confirmed: !!options.confirmed,
    metadata: { ...(options.metadata || {}) },
  };
  const lessonNo = Number(options.lessonNumber) || 0;
  let perLessonTargetId = null;
  if (lessonNo > 0) {
    patch.metadata = { ...(patch.metadata || {}), lessonNumber: lessonNo };
    const existing = db.listArtifacts({ notebookId, type: options.type, stage: options.stage })
      .filter((a) => a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === lessonNo)
      .sort((a, b) => Number(b.id) - Number(a.id))[0];
    perLessonTargetId = existing?.id || null;
  }
  const refId = lessonNo > 0 ? perLessonTargetId : (refKey ? workflowRefs[refKey] : null);
  let artifact = refId ? db.update(refId, patch) : null;
  if (!artifact) artifact = db.create(notebookId, patch);
  if (refKey) workflowRefs[refKey] = artifact.id;
  return artifact;
}

console.log('\n═══ 测试 2：批量 3 节 PPT 按节持久化不互相覆盖（簇6 adec2d2）═══');
{
  const db = makeFakeDb();
  const refs = {};
  const NB = 999;
  // 批量给 L6 / L2 / L16 各生成一次 PPT 大纲（confirm）
  const a6 = upsertReplica(db, refs, NB, { type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 6, confirmed: true, content: { tag: 'L6' }, title: 'L6' });
  const a2 = upsertReplica(db, refs, NB, { type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 2, confirmed: true, content: { tag: 'L2' }, title: 'L2' });
  const a16 = upsertReplica(db, refs, NB, { type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 16, confirmed: true, content: { tag: 'L16' }, title: 'L16' });

  const all = db.listArtifacts({ notebookId: NB, type: 'ppt_outline', stage: 'ppt' });
  assert('批量 3 节 → 库里有 3 个独立 ppt_outline（没被覆盖成 1 个）', all.length === 3, `实际 ${all.length} 个`);
  assert('3 个 artifact id 各不相同', new Set([a6.id, a2.id, a16.id]).size === 3);
  const lns = all.map((a) => a.metadata.lessonNumber).sort((x, y) => x - y);
  assert('节次齐全 [2,6,16] 各一份', JSON.stringify(lns) === JSON.stringify([2, 6, 16]), JSON.stringify(lns));

  // 再对 L6 重新生成一次 → 应【更新】L6 那份，不新增、不动 L2/L16
  const a6b = upsertReplica(db, refs, NB, { type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 6, confirmed: true, content: { tag: 'L6-v2' }, title: 'L6v2' });
  const all2 = db.listArtifacts({ notebookId: NB, type: 'ppt_outline', stage: 'ppt' });
  assert('重做 L6 → 仍是 3 个（更新非新增）', all2.length === 3, `实际 ${all2.length}`);
  assert('重做 L6 → 命中同一 id 更新', a6b.id === a6.id, `${a6b.id} vs ${a6.id}`);
  assert('重做 L6 → 内容更新为 L6-v2', a6b.content.tag === 'L6-v2');
  const l2still = all2.find((a) => a.metadata.lessonNumber === 2);
  assert('L2 内容未被 L6 重做污染', l2still && l2still.content.tag === 'L2');
}

// 对照：旧 BUG 行为（永远回退单一 refKey）→ 后做的覆盖先做的，只活一节
console.log('\n═══ 对照：旧 BUG（回退单一 refKey）会把 3 节覆盖成 1 节 ═══');
{
  const db = makeFakeDb();
  const refs = {};
  const NB = 888;
  function upsertOLD(opts) {
    const patch = { type: opts.type, stage: opts.stage, content: opts.content, metadata: { lessonNumber: opts.lessonNumber } };
    const refId = refs[opts.refKey] || null;             // 旧：永远用单一 refKey
    let art = refId ? db.update(refId, patch) : null;
    if (!art) art = db.create(NB, patch);
    refs[opts.refKey] = art.id;
    return art;
  }
  upsertOLD({ type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 6, content: { tag: 'L6' } });
  upsertOLD({ type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 2, content: { tag: 'L2' } });
  upsertOLD({ type: 'ppt_outline', stage: 'ppt', refKey: 'pptOutlineId', lessonNumber: 16, content: { tag: 'L16' } });
  const all = db.listArtifacts({ notebookId: NB, type: 'ppt_outline', stage: 'ppt' });
  assert('旧逻辑确实只剩 1 个（复现"批量只活最后一节"）', all.length === 1, `实际 ${all.length}`);
  assert('旧逻辑只剩 L16（最后一节覆盖前面）', all[0].metadata.lessonNumber === 16);
}

console.log(`\n════ 结果：${pass} 通过 / ${fail} 失败 ════`);
process.exit(fail === 0 ? 0 : 1);
