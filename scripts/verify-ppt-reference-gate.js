#!/usr/bin/env node
'use strict';
/**
 * verify-ppt-reference-gate.js — 课件参考闸门 + 大文件参考上传 门禁（2026-09-29 老师实测两个缺陷，已修反馈转断言）
 *
 * 缺陷 1「课件参考没确认完，课件就开工了」：非广纺织课程默认成了广纺织模式（前后端十几处 `|| 'gnfz'`），
 *   三类齐检查只在浏览器，服务器端批量单 / 批量运行单 / 目标直达都不查，目标直达还把参考写死成空数组。
 * 缺陷 2「大 PPT 参考上传一直不成功」：整文件 reduce(String.fromCharCode) 转 base64 塞进 /api/ipc（50MB 上限）。
 *
 *   ① 判定：广纺织 → 默认 gnfz；FDE（中国移动人工智能研究室）→ 默认 reference；老师显式选择优先；存量无标记 gnfz 按判定
 *   ② 纯规则：三类缺项、未确认不算、无 purpose 视为内容素材
 *   ③ 服务器闸门（真 v2:generatePptPlan + 假库 + 计数 AI 客户端）：缺一类 → 报错且 AI 客户端 0 次、管线 0 次；三类齐放行；
 *      gnfz 不查参考；参考以库为准；广纺织请求与改动前一致
 *   ④ 批量运行单 / 一节一张单：登记前拦、Worker 开跑前拦（写事件）、整节单 noRetry
 *   ⑤ 目标直达：参考不齐 → 课件阶段失败写明缺项、讲稿不开工；源码无空数组字面量；三类齐时参考 / 模板读库
 *   ⑥ 接线与防回归：无 `|| 'gnfz'` 兜底；前端不再自写三类规则；preload；闸门在建 AI 客户端之前
 *   ⑦ 上传：PptStage 不再整文件拼串；>20MB 走 /api/upload（mock fetch 行为）；全渲染端只 file-ingest 一处整文件转码（图片白名单）
 *   ⑧ 参考改用途（2026-09-30 老师线上反馈）：风格参考 ⇄ 内容素材只改 purpose、确认状态不变；落库后服务器计数 / 结论随之变；
 *      已选用按 (用途, 文件名)；内容页签列未标用途候选；待确认横幅取 filename
 * 不调真 AI、不碰真库。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const code = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => l.replace(/\s\/\/.*$/, '')).join('\n');

const GZ = { id: 7, name: '服装产品传播', school: '广州市纺织服装职业学校', minutesPerHour: 40 };
const FDE = { id: 9, name: '中国移动 AI 研究室 FDE 培训课', school: '中国移动人工智能研究室', minutesPerHour: 60 };
const REF = (purpose, confirmed = true, extra = {}) => ({ _rid: 'r-' + purpose, kind: 'file', purpose, filename: purpose + '.pptx', sourceUrl: '', digest: purpose + ' 解读', content: purpose + ' 正文', imageStyleDirective: '', imageFilePath: '', templateSuggestion: null, confirmed, status: confirmed ? 'confirmed' : 'analyzed', ...extra });
const ALL3 = () => [REF('style'), REF('content'), REF('imageStyle')];

async function importEsm(rel) {
  // 渲染端是 ESM（无 import 依赖）：拷成 .mjs 再动态 import，不引入打包器
  const tmp = path.join(os.tmpdir(), `yk-gate-${process.pid}-${path.basename(rel).replace(/\.js$/, '')}.mjs`);
  fs.writeFileSync(tmp, read(rel));
  return import(pathToFileURL(tmp).href);
}

(async () => {
  console.log('\n═══ verify-ppt-reference-gate · 课件参考闸门 + 大文件参考上传 ═══\n');
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const gate = require(path.join(ROOT, 'src/main/services/ppt-reference-gate.service.js'));

  // ── ① 判定 ─────────────────────────────────────────────────────
  console.log('① 默认版式模式判定（shared/teaching-mode 单一判定）');
  ok(tm.defaultPptStyleMode(GZ) === 'gnfz' && tm.defaultPptStyleMode({ school: '广州纺校', name: '开学安全教育' }) === 'gnfz', '① 广纺织（含存量写法「广州纺校」）→ 默认 gnfz');
  ok(tm.defaultPptStyleMode(FDE) === 'reference', '① FDE（school=中国移动人工智能研究室）→ 默认 reference');
  ok(tm.defaultPptStyleMode({}) === 'reference' && tm.defaultPptStyleMode(null) === 'reference', '① 取不到课程上下文 → reference（不把广纺织模式强加给别的学校）');
  ok(tm.resolvePptStyleMode({ pptStyleMode: 'gnfz', pptStyleModeExplicit: true }, FDE) === 'gnfz', '① 老师显式选择优先：FDE 课显式选广纺织标准版式 → gnfz');
  ok(tm.resolvePptStyleMode({ pptStyleMode: 'reference', pptStyleModeExplicit: true }, GZ) === 'reference', '① 老师显式选择优先：广纺织课显式选其他学校参考 → reference');
  ok(tm.resolvePptStyleMode({ pptStyleMode: 'gnfz' }, FDE) === 'reference', '① 存量：FDE 课库里无标记的 gnfz（F61 起随保存写入的默认值）→ 视为默认写入，按判定 reference');
  ok(tm.resolvePptStyleMode({ pptStyleMode: 'gnfz' }, GZ) === 'gnfz' && tm.resolvePptStyleMode(null, GZ) === 'gnfz' && tm.resolvePptStyleMode({ pptStyleMode: 'reference' }, GZ) === 'reference',
    '① 广纺织回归：库里 gnfz / 无记录 → gnfz；库里 reference → reference（与改动前 index.js 回读规则逐条一致）');
  ok(tm.resolvePptStyleMode({ pptStyleMode: 'reference' }, FDE) === 'reference' && tm.resolvePptStyleMode(null, FDE) === 'reference', '① FDE 无记录 / 库里 reference → reference');
  {
    const p1 = tm.pptStyleModePatch({ styleMode: 'gnfz', styleModeExplicit: true }, null);
    const p2 = tm.pptStyleModePatch({ styleMode: 'reference' }, { pptStyleMode: 'gnfz', pptStyleModeExplicit: true });
    const p3 = tm.pptStyleModePatch({ styleMode: 'gnfz' }, null);
    const p4 = tm.pptStyleModePatch({ styleMode: 'weird' }, null);
    ok(p1.pptStyleMode === 'gnfz' && p1.pptStyleModeExplicit === true, '① 写入：老师点切换 → 模式 + explicit 标记');
    ok(Object.keys(p2).length === 0, '① 写入：随整页保存带来的非显式值不覆盖老师的显式选择');
    ok(p3.pptStyleMode === 'gnfz' && p3.pptStyleModeExplicit === undefined && Object.keys(p4).length === 0, '① 写入：无显式记录时照旧写当前值（不带 explicit，仍按判定解读）；非法值不写');
  }

  // ── ② 纯规则 ───────────────────────────────────────────────────
  console.log('\n② 三类齐规则（服务器端唯一一份）');
  {
    const g0 = gate.evaluatePptReferenceGate({ mode: 'gnfz', refs: [] });
    const g1 = gate.evaluatePptReferenceGate({ mode: 'reference', refs: [] });
    const g2 = gate.evaluatePptReferenceGate({ mode: 'reference', refs: [REF('style'), REF('content'), REF('imageStyle', false)] });
    const g3 = gate.evaluatePptReferenceGate({ mode: 'reference', refs: [REF('style'), { ...REF('x'), purpose: '' }, REF('imageStyle')] });
    ok(g0.ok === true, '② gnfz：不查参考');
    ok(g1.ok === false && g1.code === 'PPT_REFS_MISSING' && g1.missing.join(',') === 'style,content,imageStyle' && /缺 风格参考、内容素材、配图风格/.test(g1.error) && /其他学校参考/.test(g1.error), '② reference 一类都没有：三类全列、原话可读');
    ok(g2.ok === false && g2.missing.join(',') === 'imageStyle' && /（缺 配图风格）/.test(g2.error), '② 未点「确认为正式参考」的不算');
    ok(g3.ok === true, '② 没写 purpose 的参考视为内容素材（与原前端规则一致）');
  }

  // ── ③ 服务器闸门：真 v2:generatePptPlan ─────────────────────────
  console.log('\n③ 服务器闸门（v2:generatePptPlan · 假库 + 计数 AI 客户端）');
  process.env.YUKE_VISUAL_WORLD = '0';
  const pc = require(path.join(ROOT, 'src/main/api/provider-config.js'));
  let aiCount = 0;
  pc.resolveProviderConfig = async () => ({ provider: 'mock' });
  pc.createAiClientByConfig = () => { aiCount += 1; return { mock: true }; };
  const pipe = require(path.join(ROOT, 'src/main/script/ppt-pipeline-v2.js'));
  const pipeCalls = [];
  pipe.generatePptPlanV2 = async (args) => { pipeCalls.push(args); return { pages: [{ pageNumber: 1, title: '封面' }], rawPlan: {}, pageCount: 1, failedCount: 0 }; };
  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  const design = { id: 42, type: 'design_doc', stage: 'design', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1, topic: '部署实操', theoryHours: 1, practiceHours: 1 }, content: { lessonMeta: { lessonNumber: 1, topic: '部署实操', theoryHours: 1, practiceHours: 1 } } };
  const makeDb = (notebook, wf, extraArts = []) => {
    const st = { wf: wf ? { ...wf } : null, writes: [] };
    return {
      st,
      getNotebookById: async () => notebook,
      getModulesByNotebook: async () => [],
      listArtifacts: async (q = {}) => [design, ...extraArts].filter((a) => (!q.type || a.type === q.type) && (!q.stage || a.stage === q.stage)),
      getSessionContext: async () => ({}), updateSessionContext: async () => {},
      getLatestArtifact: async () => null,
      getWorkflowState: async () => st.wf,
      upsertWorkflowState: async (id, patch) => { st.writes.push(patch); st.wf = { ...(st.wf || {}), ...patch }; },
      getArtifactById: async (id) => [design, ...extraArts].find((a) => Number(a.id) === Number(id)) || null,
      updateArtifact: async () => {},
    };
  };
  let DB = null;
  const normalizePptStagePayload = (p) => ({ externalReferences: Array.isArray(p.externalReferences) ? p.externalReferences.map((r) => ({ ...r, confirmed: r.confirmed === true })) : null });
  require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db: DB, v2Runtime: {}, normalizePptStagePayload }));
  const plan = (payload) => HANDLERS.get('v2:generatePptPlan')({}, { notebookId: DB ? (DB.__nbId || 9) : 9, designId: 42, courseName: 'C', ...payload });
  const reset = () => { aiCount = 0; pipeCalls.length = 0; };

  DB = makeDb(FDE, null); reset();
  let r = await plan({ externalReferences: ALL3() });
  ok(r.success === false && r.code === 'PPT_REFS_MISSING' && r.noRetry === true && /缺 风格参考、内容素材、配图风格/.test(r.error), '③ FDE · 库里无参考 → 报错写明三类缺项（页面 payload 带了参考也不算：以库为准）');
  ok(aiCount === 0 && pipeCalls.length === 0, `③ 拦截时 AI 客户端 0 次、课件管线 0 次（实际 ${aiCount} / ${pipeCalls.length}）——不调 AI、不扣费`);
  DB = makeDb(FDE, { pptExternalReferences: [REF('style'), REF('content'), REF('imageStyle', false)] }); reset();
  r = await plan({});
  ok(r.success === false && /（缺 配图风格）/.test(r.error) && aiCount === 0, '③ FDE · 缺一类（配图风格未确认）→ 报错且 AI 0 次');
  DB = makeDb(FDE, { pptStyleMode: 'gnfz', pptExternalReferences: [] }); reset();
  r = await plan({});
  ok(r.success === false && aiCount === 0, '③ FDE 存量（库里无标记 gnfz）→ 按判定仍是 reference，照拦');
  DB = makeDb(FDE, { pptExternalReferences: ALL3() }); reset();
  r = await plan({ externalReferences: [REF('content', true, { digest: '页面里的旧副本' })] });
  ok(r.success === true && aiCount === 1 && pipeCalls.length === 1, '③ FDE · 三类齐 → 放行（AI 客户端 1 次、管线 1 次）');
  ok(JSON.stringify(pipeCalls[0].externalReferences) === JSON.stringify(ALL3()), '③ 注入管线的参考以库为准（页面传来的旧副本不用），reference 模式风格参考照注入');
  DB = makeDb(FDE, { pptStyleMode: 'gnfz', pptStyleModeExplicit: true, pptExternalReferences: [REF('style'), REF('content')] }); reset();
  r = await plan({});
  ok(r.success === true && aiCount === 1 && pipeCalls[0].externalReferences.map((x) => x.purpose).join(',') === 'content', '③ FDE 老师显式选广纺织标准版式 → 不查参考，风格参考不注入');
  // 广纺织回归：页面与库同步时，送进管线的参考与改动前（直接用页面 payload，页面已滤掉风格参考）逐字一致
  {
    const pageRefs = [REF('style'), REF('content'), REF('imageStyle')];
    const oldPayloadRefs = pageRefs.filter((x) => x.purpose !== 'style');   // 改动前 V2App 单节 / 批量路径在 gnfz 下的过滤
    DB = makeDb(GZ, { pptStyleMode: 'gnfz', pptExternalReferences: pageRefs }); DB.__nbId = 7; reset();
    r = await plan({ externalReferences: oldPayloadRefs });
    ok(r.success === true && aiCount === 1 && JSON.stringify(pipeCalls[0].externalReferences) === JSON.stringify(oldPayloadRefs), '③ 广纺织回归：不查参考；送进管线的参考与改动前逐字一致');
    const argsNow = { ...pipeCalls[0] }; delete argsNow.aiClient; delete argsNow.onProgress;
    DB = makeDb(GZ, null); DB.__nbId = 7; reset();
    r = await plan({ externalReferences: oldPayloadRefs });
    const argsCompat = { ...pipeCalls[0] }; delete argsCompat.aiClient; delete argsCompat.onProgress;
    ok(r.success === true && JSON.stringify(argsCompat) === JSON.stringify(argsNow), '③ 广纺织回归：库里从未存过参考 → 用页面 payload（兼容），整份管线入参与库为准时逐字相同');
    DB = makeDb(GZ, null); DB.__nbId = 7; reset();
    r = await plan({ externalReferences: [REF('style'), REF('content')] });
    ok(r.success === true && pipeCalls[0].externalReferences.map((x) => x.purpose).join(',') === 'content', '③ 广纺织：兼容路径同样不注入风格参考（标准版式规则不变）');
  }
  {
    const legacy = { getNotebookById: async () => FDE, getModulesByNotebook: async () => [], listArtifacts: async () => [design], getLatestArtifact: async () => null };
    DB = legacy; reset();
    r = await plan({ externalReferences: [] });
    ok(r.success === true && aiCount === 1, '③ 没有 workflowState 存储的假库（旧门禁夹具）→ 闸门不适用（applicable=false），行为同改动前');
  }
  {
    DB = makeDb(FDE, { pptExternalReferences: [REF('style')] });
    const g = await HANDLERS.get('v2:pptReferenceGate')({}, { notebookId: 9 });
    ok(g.success && g.data.ok === false && g.data.mode === 'reference' && g.data.defaultMode === 'reference' && g.data.missing.join(',') === 'content,imageStyle', '③ v2:pptReferenceGate（前端批量预检用）与生成入口同一结论');
    const sv = await HANDLERS.get('v2:savePptReferences')({}, { notebookId: 9, styleMode: 'gnfz', styleModeExplicit: true });
    ok(sv.success && DB.st.wf.pptStyleMode === 'gnfz' && DB.st.wf.pptStyleModeExplicit === true && Array.isArray(DB.st.wf.pptExternalReferences) && sv.data.gate.ok === true && sv.data.gate.explicit === true,
      '③ v2:savePptReferences 可只落版式模式（老师点切换即落库、带 explicit），不动参考清单，返回新闸门结论');
    const bad = await HANDLERS.get('v2:savePptReferences')({}, { notebookId: 9 });
    ok(bad.success === false && /externalReferences 必须是数组/.test(bad.error), '③ 既无参考清单又无模式 → 仍按原规则拒绝');
  }

  // ── ④ 批量运行单 / 一节一张单 ───────────────────────────────────
  console.log('\n④ 批量运行单 / 一节一张单 经同一闸门');
  {
    let enq = 0; const events = [];
    global.__yukeJobs = { enabled: true, latest: async () => null, enqueue: async () => { enq += 1; return { job: { id: 885 }, reused: false }; }, runEvent: async (e) => { events.push(e); } };
    DB = makeDb(FDE, { pptExternalReferences: [REF('style'), REF('content')] });
    let stepCalls = 0;
    const br = require(path.join(ROOT, 'src/main/ipc/v2/batch-run.handlers.js'));
    br.register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db: DB }));
    HANDLERS.set('v2:pptLessonBatchStep', async () => { stepCalls += 1; return { success: true, data: { ok: true } }; });
    const s1 = await HANDLERS.get('v2:batchRunStart')({}, { notebookId: 9, stage: 'ppt', items: [{ lessonNumber: 1 }, { lessonNumber: 2 }] });
    ok(s1.success === false && s1.code === 'PPT_REFS_MISSING' && /缺 配图风格/.test(s1.error) && enq === 0, '④ 批量运行单：参考不齐 → 不登记运行单（#885 这类单不再产生），原话带缺项');
    const s2 = await HANDLERS.get('v2:batchRunStart')({}, { notebookId: 9, stage: 'quiz', items: [{ lessonNumber: 1 }] });
    ok(s2.success === true && enq === 1, '④ 其它环节的批量不受课件参考闸门影响');
    const run = await HANDLERS.get('v2:batchRun')({}, { notebookId: 9, stage: 'ppt', items: [{ lessonNumber: 1 }], concurrency: 1 });
    ok(run.success === false && run.code === 'PPT_REFS_MISSING' && stepCalls === 0 && events.some((e) => e.type === 'finished' && e.payload && e.payload.status === 'blocked' && /缺 配图风格/.test(e.payload.error)),
      '④ 批量运行单 Worker 开跑前再过一次（登记后老师删了参考 / 改了模式）：一节都不开工，事件写明缺项');
    DB.st.wf.pptExternalReferences = ALL3(); events.length = 0;
    const run2 = await HANDLERS.get('v2:batchRun')({}, { notebookId: 9, stage: 'ppt', items: [{ lessonNumber: 1 }], concurrency: 1 });
    ok(run2.success === true && stepCalls === 1, '④ 三类齐 → 批量运行单正常逐节跑');
    global.__yukeJobs = undefined;
    const bs = read('src/main/ipc/v2/batch-step.handlers.js');
    ok(/plan\.code === GATE_CODE\) return \{ success: true, data: \{ ok: false, noRetry: true/.test(bs) && !/payload\.styleMode === 'reference' \? 'reference' : 'gnfz'/.test(bs),
      '④ 一节一张单：经 v2:generatePptPlan 同一闸门，拦截 = noRetry；不再自己按页面传的模式判定（行为断言见 verify-batch-step）');
  }

  // ── ⑤ 目标直达 ─────────────────────────────────────────────────
  console.log('\n⑤ 目标直达（v2:autoPathRun）课件阶段');
  {
    const ap = read('src/main/ipc/v2/autopath.handlers.js');
    ok(!/externalReferences:\s*\[\]/.test(code(ap)), '⑤ 源码不再出现 externalReferences 空数组字面量');
    const schedule = { id: 5, type: 'schedule_table', stage: 'schedule', status: 'confirmed', confirmed: true, content: { schedule: [{ session: 1, week: 1, hours: 2, content: '部署实操' }] }, updatedAt: '2026-09-29' };
    const oldPpt = { id: 3, type: 'ppt_outline', stage: 'ppt', status: 'deleted', confirmed: false, metadata: { lessonNumber: 9 }, content: { templateKey: 'tech_dark' } };
    const calls = [];
    const stub = (ch, fn) => HANDLERS.set(ch, async (event, payload) => { calls.push({ ch, payload }); return fn(payload); });
    stub('v2:generatePptPlan', () => ({ success: true, data: { pages: [{ pageNumber: 1, title: '封面', imagePrompt: 'x' }] } }));
    stub('v2:confirmPptStage', () => ({ success: true }));
    stub('v2:lessonGenerateDraft', () => ({ success: true, data: { draftScript: '草'.repeat(300) } }));
    delete require.cache[require.resolve(path.join(ROOT, 'src/main/ipc/v2/autopath.handlers.js'))];
    const apMod = require(path.join(ROOT, 'src/main/ipc/v2/autopath.handlers.js'));
    const deps = { db: null };
    apMod.register({ handle: (ch, fn) => { if (!['v2:generatePptPlan', 'v2:confirmPptStage'].includes(ch)) HANDLERS.set(ch, fn); } }, () => deps);
    deps.db = makeDb(FDE, { pptExternalReferences: [REF('content')] }, [schedule, oldPpt]);
    const pl = await HANDLERS.get('v2:autoPathPlan')({}, { notebookId: 9, target: 'quiz' });
    ok(pl.success && pl.data.blockers.length === 0 && pl.data.warnings.some((w) => /铺到课件时会停下/.test(w) && /缺 风格参考、配图风格/.test(w)), '⑤ 铺路预检：弹窗先说清「铺到课件时会停下」和缺哪类');
    const res = await HANDLERS.get('v2:autoPathRun')({}, { notebookId: 9, target: 'quiz' });
    const snap = res.data || {};
    const pptStep = (snap.steps || []).find((s) => s.stage === 'ppt' && s.ok === false);
    ok(res.success === false && snap.status === 'failed' && /课件阶段停下/.test(snap.error || '') && /缺 风格参考、配图风格/.test(snap.error || ''), '⑤ 参考不齐 → 目标直达停在课件阶段，任务台错误写明缺哪类');
    ok(pptStep && pptStep.code === 'PPT_REFS_MISSING' && pptStep.missing.join(',') === 'style,imageStyle', '⑤ 运行事件 / 步骤里带缺项（不静默跳过）');
    ok(!calls.some((c) => c.ch === 'v2:generatePptPlan') && !calls.some((c) => c.ch === 'v2:lessonGenerateDraft'), '⑤ 没有一节课件开工，也没有继续铺讲稿');
    calls.length = 0;
    deps.db = makeDb(FDE, { pptExternalReferences: ALL3(), pptImageStylePreset: 'watercolor' }, [schedule, { ...oldPpt, status: 'confirmed' }]);
    await HANDLERS.get('v2:autoPathRun')({}, { notebookId: 9, target: 'lecture' });
    const gp = calls.find((c) => c.ch === 'v2:generatePptPlan');
    ok(gp && JSON.stringify(gp.payload.externalReferences) === JSON.stringify(ALL3()) && gp.payload.imageStylePreset === 'watercolor' && gp.payload.templateKey === 'tech_dark',
      '⑤ 三类齐 → 课件阶段用库里已确认的参考、持久化的配图风格与模板（不再写死空参考 / 从没人写过的模板键）');
  }

  // ── ⑥ 接线与防回归 ─────────────────────────────────────────────
  console.log('\n⑥ 接线与防回归');
  {
    const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); } else if (/\.(js|jsx)$/.test(e.name)) out.push(p); } return out; };
    const files = [...walk(path.join(ROOT, 'src/main')), ...walk(path.join(ROOT, 'src/renderer/src')), ...walk(path.join(ROOT, 'src/server'))];
    const hits = files.filter((f) => /\|\|\s*'gnfz'/.test(code(fs.readFileSync(f, 'utf8')))).map((f) => path.relative(ROOT, f));
    ok(hits.length === 0, `⑥ 代码里不再有 \`|| 'gnfz'\` 兜底（默认模式只认 teaching-mode 判定）${hits.length ? '：' + hits.join('、') : ''}`);
    const ruleHits = ['src/renderer/src/v2/V2App.jsx', 'src/renderer/src/v2/PptStage.jsx', 'src/renderer/src/v2/workbench/batch-step.js']
      .filter((f) => /\['imageStyle', '配图风格'\]/.test(read(f)));
    ok(ruleHits.length === 0 && /label: '配图风格'/.test(read('src/main/services/ppt-reference-gate.service.js')), '⑥ 三类齐规则只在服务器 ppt-reference-gate 一份（前端三处自写规则已删，改问 v2:pptReferenceGate）');
    const ph = read('src/main/ipc/v2/ppt.handlers.js');
    const seg = ph.slice(ph.indexOf("ipcMain.handle('v2:generatePptPlan'"));
    ok(seg.indexOf('checkPptReferenceGate(') > 0 && seg.indexOf('checkPptReferenceGate(') < seg.indexOf('createAiClient(payload)') && /externalReferences: refGate\.refs/.test(seg), '⑥ v2:generatePptPlan：闸门在建 AI 客户端之前；管线参考用闸门给的库为准版本');
    ok(/pptReferenceGateV2: \(payload\) => ipcRenderer\.invoke\('v2:pptReferenceGate'/.test(read('src/preload/index.js')), '⑥ preload 暴露 v2:pptReferenceGate（Web 版经 api-bridge 同源）');
    const idx = read('src/main/index.js');
    ok(/pptData\.styleModeDefault = _tmPpt\.defaultPptStyleMode\(/.test(idx) && /pptData\.styleModeExplicit = wf\?\.pptStyleModeExplicit === true/.test(idx), '⑥ 课件 bundle 带回 styleModeDefault / styleModeExplicit（渲染端不 import src/shared）');
    ok((read('src/main/v2/runtime.js').match(/pptStyleModePatch\(payload/g) || []).length === 2, '⑥ savePptStage / confirmPptStage 写模式走同一规则（不覆盖老师显式选择）');
    const pst = read('src/renderer/src/v2/PptStage.jsx');
    ok(/const pptMode = pptStyleModeOf\(pptState\)/.test(pst) && /savePptReferencesV2\(\{ notebookId: nb, styleMode: m, styleModeExplicit: true \}\)/.test(pst) && /const gv = await askRefGate\(\);/.test(pst), '⑥ PptStage：模式读后端结论；点切换即显式落库；单节生成前问服务器闸门');
    const bsm = await importEsm('src/renderer/src/v2/workbench/batch-step.js');
    ok(bsm.pptStyleModeOf({ styleMode: 'gnfz' }) === 'gnfz' && bsm.pptStyleModeOf({ styleModeDefault: 'reference' }) === 'reference' && bsm.pptStyleModeOf({}) === 'reference', '⑥ 前端 pptStyleModeOf：显式 / 库存值 → 后端判定 → 未拿到时按「需参考」');
    ok(bsm.pptBatchStepPayload({ notebookId: 7, lessonNumber: 1, pptState: { styleMode: 'gnfz', externalReferences: [] } }).styleMode === 'gnfz', '⑥ 广纺织回归：批量请求体的 styleMode 仍是 gnfz');
    const pf = await bsm.pptBatchPreflight({ notebookId: 9, confirmedDesigns: [{ lessonNumber: 1 }] }, [{ lessonNumber: 1 }], { pptReferenceGateV2: async () => ({ success: true, data: { ok: false, error: '「其他学校参考」模式需先确认：风格参考、内容素材、配图风格（缺 内容素材）。' } }) });
    const pf2 = await bsm.pptBatchPreflight({ notebookId: 7, confirmedDesigns: [{ lessonNumber: 1 }] }, [{ lessonNumber: 1 }], { pptReferenceGateV2: async () => ({ success: true, data: { ok: true } }) });
    ok(pf.ok === false && /缺 内容素材/.test(pf.error) && pf2.ok === true, '⑥ 前端批量预检用服务器结论（不再自算）');
  }

  // ── ⑦ 大文件参考上传 ───────────────────────────────────────────
  console.log('\n⑦ 参考文件上传（不再整文件拼串；>20MB 走 /api/upload）');
  {
    const pst = read('src/renderer/src/v2/PptStage.jsx');
    const seg = pst.slice(pst.indexOf('const onUploadRef = async'), pst.indexOf('const onUploadImageRef = async'));
    ok(seg.length > 0 && /readFileToText\(file, api, \{ maxChars: 60000 \}\)/.test(seg) && /content\.slice\(0, 8000\)/.test(seg) && /_scanText: fullText/.test(seg) && /_refUploading/.test(seg), '⑦ onUploadRef 走 readFileToText；正文仍截 8000 字、链接扫描用全文；上传中有进度提示');
    ok(!/String\.fromCharCode\((b|byte)\)/.test(code(pst)) && !/\bbtoa\(/.test(code(pst)) && !/\.arrayBuffer\(\)/.test(code(pst)), '⑦ PptStage 源码不再含整文件 base64 拼串（含页级参考图那一处，改用 FileReader 一次转码）');
    ok(/data-testid="ppt-ref-uploading"/.test(pst), '⑦ 文档类参考上传中显示进度（沿用 _refUploading 风格）');
    // 全渲染端：整文件转码只许 file-ingest 一处；图片路径白名单（已压缩或小图）
    const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (/\.(js|jsx)$/.test(e.name)) out.push(p); } return out; };
    const WHITELIST = { 'src/renderer/src/v2/file-ingest.js': 1, 'src/renderer/src/v2/PptStage.jsx': 1, 'src/renderer/src/v2/ReportStage.jsx': 1, 'src/renderer/src/v2/V2App.jsx': 1 };
    // PptStage：fileToBase64（参考图压缩 shrinkImageForRef 的兜底）；ReportStage：实证图片；V2App：≤3MB 封面图——都是图片
    const bad = [];
    for (const f of walk(path.join(ROOT, 'src/renderer/src'))) {
      const rel = path.relative(ROOT, f).split(path.sep).join('/');
      const c = code(fs.readFileSync(f, 'utf8'));
      if (/String\.fromCharCode\((b|byte)\)|\bbtoa\(|\.arrayBuffer\(\)|readAsBinaryString|readAsArrayBuffer/.test(c)) bad.push(rel + '（逐字节拼串 / arrayBuffer）');
      const n = (c.match(/readAsDataURL\(/g) || []).length;
      if (n > (WHITELIST[rel] || 0)) bad.push(`${rel}（readAsDataURL ×${n}）`);
    }
    ok(bad.length === 0, `⑦ 全 src/renderer 只允许 file-ingest 一处做整文件转码（图片白名单 3 处）${bad.length ? '：' + bad.join('、') : ''}`);
    const ir = read('src/renderer/src/v2/shell/ImportReplace.jsx');
    ok(/import \{ fileToParserPayload \} from '\.\.\/file-ingest'/.test(ir) && !/readAsDataURL|fetch\(/.test(code(ir)), '⑦ 课件导入替代：取料收口到 file-ingest.fileToParserPayload（不再自写一份）');
    ['src/renderer/src/v2/DesignStage.jsx', 'src/renderer/src/v2/LectureChatPanel.jsx', 'src/renderer/src/v2/LectureStage.jsx', 'src/renderer/src/v2/V2App.jsx'].forEach((f) => {
      ok(/import \{ readFileToText \} from '\.\/file-ingest'/.test(read(f)) && /readFileToText\(file, api, \{ maxChars: \d+ \}\)/.test(read(f)), `⑦ ${path.basename(f)} 的 docx/pptx/pdf 上传改走 readFileToText`);
    });
    // 行为：mock fetch / FileReader 跑 file-ingest
    const fi = await importEsm('src/renderer/src/v2/file-ingest.js');
    const fetchCalls = []; const parserCalls = [];
    global.window = { __YUKE_WEB__: { base: '/yuke' } };
    global.fetch = async (url, opts) => { fetchCalls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ path: '/opt/yuke/data/uploads/big.pptx' }) }; };
    global.FileReader = class { readAsDataURL() { this.result = 'data:application/octet-stream;base64,UFBUWA=='; setTimeout(() => this.onload && this.onload(), 0); } };
    const api = { readPptxContent: async (p) => { parserCalls.push(p); return { success: true, data: { text: 'P1 标题\nhttps://example.com 正文' } }; } };
    const bigFile = { name: 'big.pptx', size: 45 * 1024 * 1024, path: '' };
    const r1 = await fi.readFileToText(bigFile, api, { maxChars: 60000 });
    ok(r1.ok && fetchCalls.length === 1 && fetchCalls[0].url === '/yuke/api/upload?name=big.pptx' && fetchCalls[0].opts.method === 'POST' && fetchCalls[0].opts.body === bigFile,
      '⑦ 45MB pptx（Web）→ 原文件流式 POST /api/upload（不经 base64、不走 /api/ipc）');
    ok(parserCalls.length === 1 && parserCalls[0].filePath === '/opt/yuke/data/uploads/big.pptx' && parserCalls[0].base64 === undefined && parserCalls[0].maxChars === 60000, '⑦ 服务器按上传后的路径解析（filePath，maxChars 透传）');
    parserCalls.length = 0; fetchCalls.length = 0;
    const r2 = await fi.readFileToText({ name: 'small.pptx', size: 3 * 1024 * 1024, path: '' }, api, { maxChars: 60000 });
    ok(r2.ok && fetchCalls.length === 0 && parserCalls[0].base64 === 'UFBUWA==' && !parserCalls[0].filePath, '⑦ ≤20MB → FileReader 一次转 base64（不走上传通道）');
    global.fetch = async () => ({ ok: false, status: 413, json: async () => ({ error: '超过 200MB' }) });
    const r3 = await fi.readFileToText(bigFile, api, {});
    ok(r3.ok === false && /「big\.pptx」大文件上传失败：超过 200MB/.test(r3.error), '⑦ 上传失败 → 老师可读的原因（带文件名与服务器原话）');
    const r4 = await fi.readFileToText({ name: 'huge.pptx', size: 250 * 1024 * 1024 }, api, {});
    ok(r4.ok === false && /超过 200MB/.test(r4.error), '⑦ >200MB 前端直接拦（不白传）');
    delete global.window; delete global.fetch; delete global.FileReader;
  }

  // ── ⑧ 参考改用途 / 已选用按用途 / 未标用途候选（2026-09-30 老师线上反馈） ──
  //   9 份课程 md 想当内容素材，素材池里标了「学样式」→ 全进了风格参考（已确认 1、8 份待确认），内容素材 0，
  //   且参考列表没有改用途入口、内容页签全显示「✓ 已选用」无法再选、待确认横幅全是「未命名」。
  console.log('\n⑧ 参考改用途（风格参考 ⇄ 内容素材）· 已选用按用途 · 未标用途候选');
  {
    const rp = await importEsm('src/renderer/src/v2/workbench/ref-purpose.js');
    const P = (fn, purpose, confirmed, extra = {}) => ({ _rid: 'p-' + fn + '-' + purpose, kind: 'pool', purpose, filename: fn, sourceUrl: '', digest: fn + ' 解读', content: fn + ' 正文', imageStyleDirective: '', imageFilePath: '', templateSuggestion: null, confirmed, status: confirmed ? 'confirmed' : 'analyzed', ...extra });
    // 纯规则：改用途只动 purpose
    const base = [P('01-how-we-claude-code.md', 'style', true), P('02-agent-decomposition.md', 'style', false), REF('imageStyle')];
    const c1 = rp.changeRefPurpose(base, (r) => r.filename === '01-how-we-claude-code.md', 'content');
    const moved = c1.refs.find((r) => r.filename === '01-how-we-claude-code.md');
    ok(c1.ok && moved.purpose === 'content' && moved.confirmed === true && moved.status === 'confirmed' && moved.digest === base[0].digest && moved.content === base[0].content && /仍是已确认/.test(c1.note),
      '⑧ 已确认的风格参考改为内容素材：只改 purpose，内容 / 解读 / 已确认状态不变，提示「仍是已确认」');
    ok(JSON.stringify(c1.refs.filter((r) => r.filename !== '01-how-we-claude-code.md')) === JSON.stringify(base.filter((r) => r.filename !== '01-how-we-claude-code.md')), '⑧ 其它参考一字不动');
    const c2 = rp.changeRefPurpose(base, (r) => r.filename === '02-agent-decomposition.md', 'content');
    ok(c2.ok && c2.refs[1].purpose === 'content' && c2.refs[1].confirmed === false && /仍待确认/.test(c2.note), '⑧ 草稿（待确认）也能改用途，改后仍待确认');
    const c3 = rp.changeRefPurpose(base, (r) => r.purpose === 'imageStyle', 'content');
    ok(!c3.ok && c3.refs === base && /配图风格是图片/.test(c3.note), '⑧ 配图风格（图片）不参与文本互转');
    const c4 = rp.changeRefPurpose([P('a.md', 'style', false, { status: 'analyzing' })], () => true, 'content');
    ok(!c4.ok && /解读中/.test(c4.note), '⑧ 解读中不许改（解读结果按原用途回写）');
    const twin = [P('a.md', 'style', true), P('a.md', 'content', false)];
    const c5 = rp.changeRefPurpose(twin, (r, i) => i === 0, 'content');
    ok(!c5.ok && /已经有一条内容素材/.test(c5.note), '⑧ 目标用途里已有同一份素材 → 不再造第二条，提示删掉这一条即可');
    const c6 = rp.changeRefPurpose([P('old-style.pptx', 'style', true), P('b.md', 'content', true)], (r, i) => i === 1, 'style');
    ok(c6.ok && c6.refs[1].purpose === 'style' && c6.refs[1].confirmed === true && c6.refs[0].confirmed === false && c6.refs[0].status === 'analyzed' && c6.demoted.join() === 'old-style.pptx' && /风格参考只保留一份/.test(c6.note),
      '⑧ 已确认的内容素材改为风格参考：沿用「风格参考只保留一份」——旧的已确认风格参考退回待确认，状态行点名');
    // 已选用按 (用途, 文件名)
    const used = rp.usedPoolKeys([P('01-how-we-claude-code.md', 'style', true), { ...P('x.md', 'style', true), kind: 'file' }]);
    ok(used.has(rp.usedKey('01-how-we-claude-code.md', 'style')) && !used.has(rp.usedKey('01-how-we-claude-code.md', 'content')) && !used.has(rp.usedKey('x.md', 'style')),
      '⑧ 「✓ 已选用」按 (用途, 文件名) 判：风格页签选过的素材，内容页签仍可再选；只认池内选用的条目');
    // 池内候选
    const pool = [
      { fileName: '样式范例.md', tags: ['style'] },
      { fileName: '01-how-we-claude-code.md', tags: [] },
      { fileName: '网页素材', tags: ['网页链接'] },
      { fileName: '行业案例.md', tags: ['example'] },
      { fileName: '双用途.md', tags: ['style', 'content'] },
      { fileName: '课标.docx', tags: ['boundary'] },
    ];
    const cs = rp.poolCandidates(pool, 'style');
    const cc = rp.poolCandidates(pool, 'content');
    ok(cs.map((x) => x.m.fileName).join('|') === '样式范例.md|双用途.md' && cs.every((x) => !x.untagged), '⑧ 风格页签候选仍只列「学样式」');
    ok(cc.map((x) => x.m.fileName).join('|') === '行业案例.md|双用途.md|01-how-we-claude-code.md|网页素材' && cc.slice(2).every((x) => x.untagged) && cc.slice(0, 2).every((x) => !x.untagged),
      '⑧ 内容页签候选：先「举例子 / 讲内容」，后未标用途（非用途标签如「网页链接」按未标用途算）；定边界 / 纯学样式不列');
    ok(cc[1].tagLabels.join('/') === '学样式/讲内容' && rp.poolCandidates(pool, 'imageStyle').length === 0, '⑧ 候选行带当前用途标签；配图风格页签不列文本素材');
    // 服务器闸门：改用途落库后三类计数 / 结论随之变
    DB = makeDb(FDE, { pptExternalReferences: [P('01-how-we-claude-code.md', 'style', true), P('02-agent-decomposition.md', 'style', false), REF('content'), REF('imageStyle')] });
    const gBefore = await HANDLERS.get('v2:pptReferenceGate')({}, { notebookId: 9 });
    ok(gBefore.success && gBefore.data.ok === true && gBefore.data.counts.style === 1 && gBefore.data.counts.content === 1 && gBefore.data.counts.imageStyle === 1, '⑧ 改前：闸门放行，已确认计数 风格 1 / 内容 1 / 配图 1');
    const ch = rp.changeRefPurpose(DB.st.wf.pptExternalReferences, (r) => r.filename === '01-how-we-claude-code.md', 'content');
    const sv = await HANDLERS.get('v2:savePptReferences')({}, { notebookId: 9, externalReferences: ch.refs });
    const gAfter = await HANDLERS.get('v2:pptReferenceGate')({}, { notebookId: 9 });
    ok(sv.success && sv.data.counts.style === 0 && sv.data.counts.content === 2 && gAfter.data.counts.style === 0 && gAfter.data.counts.content === 2 && gAfter.data.counts.imageStyle === 1,
      '⑧ style→content 落库后：服务器计数 风格 -1、内容 +1（已确认改用途仍计已确认）');
    ok(gAfter.data.ok === false && gAfter.data.missing.join(',') === 'style' && /缺 风格参考/.test(gAfter.data.error), '⑧ 闸门结论随之更新：风格参考没了 → 生成被拦、写明缺风格参考');
    // ⑤ 把 v2:generatePptPlan 换成了桩——这里重新登记真 handler（同一假库 / 计数 AI 客户端）
    require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (c, fn) => HANDLERS.set(c, fn) }, () => ({ db: DB, v2Runtime: {}, normalizePptStagePayload }));
    reset();
    const blocked = await plan({});
    ok(blocked.success === false && blocked.code === 'PPT_REFS_MISSING' && aiCount === 0, '⑧ 真生成入口 v2:generatePptPlan 读库得同一结论（AI 0 次）');
    const back = rp.changeRefPurpose(DB.st.wf.pptExternalReferences, (r) => r.filename === '01-how-we-claude-code.md', 'style');
    await HANDLERS.get('v2:savePptReferences')({}, { notebookId: 9, externalReferences: back.refs });
    const gBack = await HANDLERS.get('v2:pptReferenceGate')({}, { notebookId: 9 });
    ok(back.ok && gBack.data.ok === true && gBack.data.counts.style === 1 && gBack.data.counts.content === 1, '⑧ 再改回风格参考：计数与放行结论复原');
    // 真清洗白名单保留 purpose / confirmed（门禁用的是桩，这里钉住 index.js 那份）
    const idx = read('src/main/index.js');
    const i0 = idx.indexOf('const externalReferences = Array.isArray(payload.externalReferences)');
    const norm = idx.slice(i0, idx.indexOf('return {', i0));
    ok(i0 > 0 && /purpose: String\(r\.purpose \|\| 'content'\)/.test(norm) && /confirmed: r\.confirmed === true/.test(norm), '⑧ 真实落库清洗（normalizePptStagePayload）保留 purpose 与 confirmed——改用途能原样入库');
    // 接线：PptStage 只调 ref-purpose；旧的「按文件名判已选用」与自写标签过滤已删；横幅取 filename
    const pst = read('src/renderer/src/v2/PptStage.jsx');
    ok(/import \{[^}]*changeRefPurpose[^}]*\} from '\.\/workbench\/ref-purpose'/.test(pst) && /const pool = poolCandidates\(poolMaterials, refTab\)/.test(pst) && /const used = usedPoolKeys\(refs\)/.test(pst) && /used\.has\(usedKey\(m\.fileName, refTab\)\)/.test(pst),
      '⑧ PptStage：候选 / 已选用都走 ref-purpose（同一套规则）');
    ok(!/usedNames/.test(code(pst)) && !/m\.tags\.some\(\(t\) => wantTags\.includes\(t\)\)/.test(code(pst)), '⑧ 旧「按文件名判已选用」与页面自写标签过滤已删');
    ok(/changeRefPurpose\(prev\.externalReferences \|\| \[\], \(_, i\) => i === idx, to\)/.test(pst) && /if \(res\.ok\) refsDirtyRef\.current \+= 1/.test(pst) && /data-testid=\{`ppt-ref-purpose-to-\$\{to\}`\}/.test(pst) && /data-testid="ppt-ref-purpose-note"/.test(pst),
      '⑧ 参考卡片「改为：…」按钮 → 改用途并经参考清单同一条保存路径落库；状态行提示');
    ok(/pending\.map\(\(r\) => r\.filename \|\| /.test(pst) && !/pending\.map\(\(r\) => r\.fileName \|\| r\.name \|\| '未命名'\)/.test(pst), '⑧ 待确认横幅取参考的 filename（此前读 fileName，池内选用 / 上传的全显示「未命名」）');
  }

  console.log(`\n═══ verify-ppt-reference-gate：${pass} 通过 / ${fail} 失败 ═══\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
