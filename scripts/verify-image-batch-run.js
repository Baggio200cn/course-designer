#!/usr/bin/env node
'use strict';
/**
 * verify-image-batch-run.js — 服务端托管化第三批门禁（2026-09-27）：配图批量 + 合成搬到服务端
 *
 *   ① 调度：两路逐页、可重试错误等 5/15/30 秒、每页最多 4 次、不可重试直接判败、已完成跳过、停止不开新页
 *   ② 与页面端同一条可重试判定正则（逐字比对 V2App 里桌面版循环那份）
 *   ③ 运行单本体：出图 → 写回该节课件（只改配图字段、同一份课件串行写回不丢页）→ 合成 → 断点 → 按节重新归档
 *   ④ 登记 / 续跑：按原页清单续（去掉已完成的）、同课一张在跑、没有任务台时 NO_SERVER_BATCH
 *   ⑤ 保存保护：服务器配图在跑时，页面整页保存缺图的页用库里的图
 *   ⑥ 合成模块：零 import 纯函数；V2App 不再自带合成；服务器端注入无头 Chrome 真渲染一张 1920×1080 PNG（本机无浏览器则跳过并提示）
 *   ⑦ 页面接线：Web 有任务台交给服务器、盯进度、只留停止、续跑横幅、关页面不拦
 * 零 AI：pglite 内存库 + 进程内假 handler。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
const ib = require(path.join(ROOT, 'src/main/ipc/v2/image-batch-run.handlers.js'));
const wb = require(path.join(ROOT, 'src/main/services/ppt-page-writeback.service.js'));
const sc = require(path.join(ROOT, 'src/main/services/slide-composite.service.js'));
const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));

let pass = 0; let fail = 0; let skip = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// 1×1 PNG
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function fakeDb(outlines) {
  const arts = outlines.map((o, i) => ({ id: 100 + i, type: 'ppt_outline', stage: 'ppt', status: 'confirmed', confirmed: true, metadata: { lessonNumber: o.ln }, content: { pptPages: o.pages, lessonContext: { lessonNumber: o.ln } } }));
  const updates = [];
  return {
    arts, updates,
    listArtifacts: async () => arts,
    getArtifactById: async (id) => arts.find((a) => a.id === id) || null,
    updateArtifact: async (id, patch) => { await new Promise((r) => setTimeout(r, 5)); const a = arts.find((x) => x.id === id); updates.push({ id, patch }); if (a && patch.content) a.content = patch.content; return a; },
    getNotebookById: async () => ({ id: 7, name: '漫剧课' }),
    getWorkflowState: async () => ({ pptExternalReferences: require('./deploy/fixtures/nightly-ppt-references.json') }),
  };
}

(async () => {
  console.log('\n═══ verify-image-batch-run · 配图批量与合成搬到服务端 ═══\n');
  await client.ensureSchema();

  // ── ① 调度 ────────────────────────────────────────────────────
  const waits = []; const calls = [];
  const st = await ib.scheduleImages([{ id: 'a', pageNumber: 1 }, { id: 'b', pageNumber: 2 }, { id: 'c', pageNumber: 3 }, { id: 'd', pageNumber: 4 }, { id: 'e', pageNumber: 5 }], {
    hooks: {
      isDone: (id) => id === 'a',
      sleepMs: async (ms) => { waits.push(ms); return true; },
      runPage: async (p, attempt) => {
        calls.push(p.id + attempt);
        if (p.id === 'b' && attempt < 3) return { ok: false, error: '429 rate limit' };
        if (p.id === 'c') return { ok: false, error: '内容安全拦截' };
        if (p.id === 'd') return { ok: false, error: '429 too many' };
        return { ok: true };
      },
    },
  });
  ok(st.done.sort().join() === 'b,e' && st.failed.map((f) => f.pageId).sort().join() === 'c,d', '① 已完成跳过；繁忙重试后成功；不可重试 / 重试用尽判败');
  ok(!calls.includes('c2') && calls.filter((c) => c.startsWith('d')).length === 4, '① 不可重试的不重试；可重试的每页最多 4 次');
  ok(waits.slice(0, 2).join() === '5000,15000' && waits.includes(30000), `① 等待 5 / 15 / 30 秒（实际 ${waits.join('/')}）`);
  let n = 0;
  const st2 = await ib.scheduleImages([1, 2, 3, 4].map((i) => ({ id: String(i) })), { lanes: 1, hooks: { shouldStop: () => n >= 2, runPage: async () => { n += 1; return { ok: true }; } } });
  ok(st2.aborted && st2.done.length === 2, '① 停止后不再开新页');
  let liveState; let liveActive = 0;
  await ib.scheduleImages([{id:'live'}], {hooks:{onState:s=>{liveState=s;},runPage:async()=>{liveActive=liveState.active.length;return {ok:false,error:'bad page'};}}});
  ok(liveActive === 1 && liveState.failed.length === 1, '① 调度开始即暴露活动状态，运行中可见 active / fail');

  // ── ② 规则一致 ───────────────────────────────────────────────
  const v2 = read('src/renderer/src/v2/V2App.jsx');
  const policy = require('../src/shared/image-order-policy');
  ok(v2.includes("import imageOrderPolicy from '../../../shared/image-order-policy'") && ib.RETRYABLE===policy.RETRYABLE, '② 运行单和页面端使用同一付费重试政策');
  for (const message of ['upstream request timeout','429 insufficient quota','ECONNRESET','503','券余额不足']) {
    const ids=[];
    const held=await ib.scheduleImages([{id:'first'},{id:'next'}],{lanes:1,hooks:{runPage:async p=>{ids.push(p.id);return {ok:false,error:message};}}});
    ok(ids.join()==='first' && held.pausedReason && held.failed.length===1, '② 有费用或受理不明时停止：'+message);
  }
  ok(ib.WAITS_S.join() === '5,15,30' && ib.MAX_ATTEMPTS === 4 && /const waitS = \[5, 15, 30\]\[attempt\]/.test(v2) && /for \(let attempt = 0; attempt < 4; attempt\+\+\)/.test(v2), '② 等待秒数与次数与页面端一致');

  // ── ③ 运行单本体 ──────────────────────────────────────────────
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-img-run-'));
  const imgA = path.join(tmp, 'a.png'); fs.writeFileSync(imgA, PNG1);
  const db = fakeDb([
    { ln: 1, pages: [{ id: 'p1', pageNumber: 1, title: '封面', _lessonNumber: 1, needImage: true }, { id: 'p2', pageNumber: 2, title: '导入', _lessonNumber: 1, needImage: true, imagePath: '' }] },
    { ln: 2, pages: [{ id: 'q1', pageNumber: 1, title: '实操', _lessonNumber: 2, needImage: true }] },
  ]);
  const regs = new Map();
  ib.register({ handle: (ch, fn) => { regs.set(ch, fn); HANDLERS.set(ch, fn); } }, () => ({ db, app: { getPath: () => tmp } }));
  const genCalls = []; const archived = [];
  HANDLERS.set('v2:generatePptPageCandidates', async (event, payload) => { genCalls.push({ lesson:payload.lessonNumber, id: payload.page.id, course: payload.courseName, style: payload.globalImageStyle, job: Boolean(event.__job) }); return { success: true, data: { page: { imagePath: imgA, imageUrl: '', imageProvider:'ark',imageEndpointId:'ep-batch-test' } } }; });
  HANDLERS.set('v2:archivePptLessons', async (event, payload) => { archived.push(payload.lessons.join(',')); return { success: true, data: { failed: [] } }; });
  const runEvs = []; global.__yukeJobs = { enabled: true, runEvent: async (e) => { runEvs.push(e); return true; } };
  let cp = { donePageIds: ['p0'] };   // 重领前已画完的一页
  const progress = [];
  const job = { id: 77, attempt: 1, checkpoint: cp, setProgress: async (p) => progress.push(p), setCheckpoint: async (o) => { cp = { ...cp, ...o }; }, isCancelled: () => false };
  const pages = [{ id: 'p0', pageNumber: 9, _lessonNumber: 1, needImage: true, imagePrompt: '早就画完' }, { id: 'p1', pageNumber: 1, _lessonNumber: 1, needImage: true, imagePrompt: '场记板特写' }, { id: 'p2', pageNumber: 2, _lessonNumber: 1, needImage: true, imagePrompt: '分镜工程表' }, { id: 'q1', pageNumber: 1, _lessonNumber: 2, needImage: true, imagePrompt: '数位板' }];
  const compositeThemes = [];
  const originalComposite = sc.compositeOnServer;
  sc.compositeOnServer = async args => { compositeThemes.push(args.template); return ''; };
  const r1 = await regs.get('v2:imageBatchRun')({ __job: job }, { notebookId: 7, pages, templateKey: 'magazine_editorial', template: { variant: 'magazine', background: '#2563EB', accentColor: '#2E86DE' }, courseName: '', globalImageStyle: '暖色扁平' });
  sc.compositeOnServer = originalComposite;
  ok(compositeThemes.length === 3 && compositeThemes.every(t => t?.courseTheme?.background === '#FFFFFF' && t?.courseTheme?.accentColor === '#465566'), '③ 批量合成忽略旧蓝色模板参数，三页均使用数据库已确认主题');
  ok(r1.success && r1.data.done === 4 && genCalls.length === 3 && !genCalls.some((c) => c.id === 'p0') && genCalls.every((c) => c.course === '漫剧课' && c.style === '暖色扁平' && c.job), '③ 逐页调现有出图 handler（重领前画完的跳过；课程名缺省用服务器上的真名、带配图风格）');
  ok(genCalls.every(c=>c.lesson===(c.id==='q1'?2:1)),'③ Worker逐页调用显式绑定课次');
  const wrongWorker=await regs.get(ib.RUN_CHANNEL)({}, {notebookId:7,pages:[pages[1]],scope:{lessonNumber:2}});
  ok(!wrongWorker.success && /课次不一致/.test(wrongWorker.error) && genCalls.length===3,'③ Worker拒绝其他课次的页，未调用生成');
  const l1 = db.arts[0].content.pptPages;
  ok(l1[0].imagePath === imgA && l1[1].imagePath === imgA && l1[1].imagePrompt === '分镜工程表' && l1[0].title === '封面' && db.arts[1].content.pptPages[0].imagePath === imgA, '③ 写回该节课件：只改配图字段，文字不动；同一节两页并发写回都在（不丢页）');
  ok(l1.every(p=>p.imageProvider==='ark' && p.imageEndpointId==='ep-batch-test'),'③ 批量逐页保存本次真实调用的服务商和接入点');
  ok(db.arts[0].confirmed === true && db.updates.every((u) => Object.keys(u.patch).join() === 'content'), '③ 写回不动确认状态');
  ok(cp.pageKeyVersion === 2 && cp.donePageIds.includes('1:p1') && cp.donePageIds.includes('2:q1') && cp.donePageIds.includes('1:p0'), '③ 每画完一页写含课次的断点（兼容旧断点、跨课次同页码不混淆）');
  ok(archived.join('|') === '1,2', '③ 跑完按节重新归档课程库（涉及第 1、2 节）');
  const lastP = progress[progress.length - 1];
  ok(lastP && lastP.kind === 'images' && lastP.total === 4 && lastP.doneCount === 4 && lastP.step === 4 && /配图已完成 4\/4/.test(lastP.text), '③ 进度形状：kind=images、step/total、文字人话');
  ok(['started', 'page.done', 'finished'].every((t) => runEvs.some((e) => e.type === t)), '③ 经过事件：开始 / 每页完成 / 结束');
  const noWin = await sc.compositeOnServer({ page: { id: 'x', needImage: true }, template: {}, imagePath: imgA, outDir: tmp });
  ok(noWin === '', '③ 纯 Node 环境拿不到浏览器 → 只跳过合成（配图照算成功，不误判失败）');

  // ── ④ 登记 / 续跑 ────────────────────────────────────────────
  delete global.__yukeJobs;
  ok((await regs.get('v2:imageBatchRunStart')({}, { notebookId: 7, pages })).code === 'NO_SERVER_BATCH', '④ 没有任务台 → NO_SERVER_BATCH（页面走页面端循环）');
  const T = 'TI';
  global.__yukeJobs = { enabled: true, enqueue: (o) => store.enqueue({ tenant: T, ...o }), latest: (o) => store.latest({ tenant: T, ...o }), cancel: (id) => store.cancel(id, T), get: (id) => store.get(id, T) };
  const originals=db.arts.flatMap(a=>a.content.pptPages.map(p=>({...p,_lessonNumber:a.metadata.lessonNumber})));
  const wrongStart=await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,pages:originals,scope:{lessonPreflight:true,lessonNumber:2}});
  ok(!wrongStart.success && /课次不一致/.test(wrongStart.error),'④ 单节入队前拒绝混入其他课次');
  const oldSample=await store.enqueue({tenant:T,channel:'v2:pptStoryboardPrompts',payload:{notebookId:7,lessonNumber:2,pageId:'p1',courseGalleryAction:'generate'},scope:{notebookId:7,lessonNumber:2}});
  await client.query("UPDATE jobs SET status='done', result=$2::jsonb WHERE id=$1",[oldSample.job.id,JSON.stringify({success:false,error:'HTTP 400 endpoint closed'})]);
  const sampleRows=await store.list({tenant:T,notebookId:7,samplePage:{lesson:2,pageId:'p1'},limit:1});
  ok(sampleRows[0]?.result?.success===false && sampleRows[0]?.result.error==='HTTP 400 endpoint closed','④ 单页历史按业务结果展示失败，保留供应商错误');
  ok(!(await store.list({tenant:T,notebookId:7,samplePage:{lesson:1,pageId:'p1'}})).length,'④ 同页号其他课次不可串入单页历史');
  const protectedOrder=await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,pages:originals,scope:{protectExisting:true,skipExisting:true}});
  ok(!protectedOrder.success && /没有要配图/.test(protectedOrder.error),'④ 普通整课配图从服务端实物状态保护已有图');
  const replacement=await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,pages:originals,scope:{protectExisting:true,skipExisting:false}});
  const replacementJob=await store.get(replacement.data.runId,T);
  ok(replacementJob.payload.pages.length===1 && replacementJob.payload.pages[0]._lessonNumber===2,'④ 明确整课重配也保留第1节，仅替换第2节');
  ok(replacementJob.scope.lessonNumber===2 && replacementJob.payload.scope.lessonNumber===2,"④ 单个实际课次同时写入运行单和工作任务范围");
  const firstClaim=await store.claim('worker-before-crash',{channels:[ib.RUN_CHANNEL]});
  await client.query("UPDATE jobs SET lease_until=now()-interval '1 minute' WHERE id=$1",[replacementJob.id]);
  const secondClaim=await store.claim('replacement-worker',{channels:[ib.RUN_CHANNEL]});
  ok(firstClaim.job.id===replacementJob.id && secondClaim.job.id===replacementJob.id && secondClaim.exhausted && secondClaim.job.status==='failed','④ Worker租约过期后，替补Worker判失败，不执行或重发付费订单');
  const s1 = await regs.get('v2:imageBatchRunStart')({}, { notebookId: 7, pages: [...pages, pages[0], { id: 'z', imageBase64: 'x'.repeat(100) }], templateKey: 'k', template: { variant: 'magazine' }, scope: { lessonNumber: 0, skipExisting: false } });
  const j1 = s1.success ? await store.get(s1.data.runId, T) : null;
  ok(j1 && j1.payload.pages.length === 5 && !('imageBase64' in j1.payload.pages[4]) && j1.maxAttempts === 1 && j1.scope.stage === 'images', '④ 登记配图运行单：页去重、剥掉 base64、中断不重下付费请求');
  ok((await regs.get('v2:imageBatchRunStart')({}, { notebookId: 7, pages })).data.reused === true, '④ 同课一张在跑 → 返回那张');
  await store.cancel(j1.id, T);
  await client.query("UPDATE jobs SET checkpoint = $2::jsonb WHERE id = $1", [j1.id, JSON.stringify({ donePageIds: ['p0', 'p1', 'p2'] })]);
  const s2 = await regs.get('v2:imageBatchRunStart')({}, { notebookId: 7, resumeRunId: j1.id });
  const j2 = s2.success ? await store.get(s2.data.runId, T) : null;
  ok(j2 && j2.payload.pages.map((p) => p.id).join() === 'q1,z' && j2.payload.resumedFrom === j1.id && j2.payload.template && j2.payload.template.variant === 'magazine', '④ 续跑：按上一张的原页清单去掉已完成的（范围、模板都保留——中断的"全部节重新配图"也续得回来）');
  const stat = await regs.get('v2:imageBatchRunStatus')({}, { notebookId: 7 });
  ok(stat.success && stat.data.runId === j2.id && stat.data.total === 2 && stat.data.remaining === 2, '④ 状态：总页数与剩余页数（续跑横幅用）');
  const can = await regs.get('v2:imageBatchRunCancel')({}, { notebookId: 7 });
  ok(can.success && can.data.cancelled && (await store.get(j2.id, T)).status === 'cancelled', '④ 停止只取消这一张配图运行单');
  const oldTheme = db.getWorkflowState;
  db.getWorkflowState = async () => ({pptExternalReferences:[]});
  const rejected = await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,pages});
  ok(!rejected.success && /课程视觉主题未确认/.test(rejected.error) && (await store.latest({tenant:T,notebookId:7,channel:ib.RUN_CHANNEL})).id === j2.id, '④ 缺主题整批前置拒绝，不排队、不调用模型');
  db.getWorkflowState = oldTheme;
  await client.query("UPDATE jobs SET status='done', progress=$2::jsonb WHERE id=$1", [j2.id,JSON.stringify({doneCount:0,failCount:2,total:2,failed:[{pageNumber:1,error:'课程视觉主题未确认'}]})]);
  const legacy = await regs.get('v2:imageBatchRunStatus')({}, {notebookId:7});
  ok(legacy.data.status === 'failed' && /视觉主题/.test(legacy.data.error), '④ 兼容历史单：任务 done 但全部页失败必须显示 failed 与原因');
  const ended = await regs.get('v2:imageBatchRunCancel')({}, {notebookId:7,runId:j2.id});
  ok(ended.success && ended.data.cancelled === false, '④ 停止已结束任务如实返回，不取消其他新任务');
  const oldRetry = await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,resumeRunId:j1.id});
  ok(!oldRetry.success && /最新结果/.test(oldRetry.error), '④ 旧标签页不能重提先前已续跑的单，防止重复计费');
  HANDLERS.set('v2:generatePptPageCandidates', async()=>({success:false,error:'供应商拒绝参数'}));
  let thrown;
  try { await regs.get(ib.RUN_CHANNEL)({__job:{...job,checkpoint:{donePageIds:[]}}},{notebookId:7,pages:[pages[1]]}); } catch(e){thrown=e;}
  ok(thrown?.retryable === false && /全部失败/.test(thrown.message), '③ 全部失败抛不可重试错误，Worker记失败且不重烧整批调用');
  const sameIds = [{id:'ppt-page-1',_lessonNumber:1,pageNumber:1},{id:'ppt-page-1',_lessonNumber:2,pageNumber:1}];
  const multi = await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,pages:sameIds});
  const mj = await store.get(multi.data.runId,T);
  ok(mj.payload.pages.length === 2, '④ 多课次批量：两个 P1 均入队，不误去重');
  await store.cancel(mj.id,T);
  await client.query('UPDATE jobs SET checkpoint=$2::jsonb WHERE id=$1',[mj.id,JSON.stringify({pageKeyVersion:2,donePageIds:['1:ppt-page-1']})]);
  const resumeMulti = await regs.get('v2:imageBatchRunStart')({}, {notebookId:7,resumeRunId:mj.id});
  const resumed = await store.get(resumeMulti.data.runId,T);
  ok(resumed.payload.pages.length === 1 && resumed.payload.pages[0]._lessonNumber === 2, '④ 一键补缺只续第2节P1，不重画第1节P1也不漏画');
  await store.cancel(resumed.id,T);

  // ── ⑤ 保存保护 ───────────────────────────────────────────────
  const db2 = fakeDb([{ ln: 1, pages: [{ id: 'p1', imagePath: '/srv/new.png', compositeImagePath: '/srv/c.png' }, { id: 'p2', imagePath: '/srv/b.png' }] }]);
  const incoming = [{ id: 'p1', imagePath: '', compositeImagePath: '' }, { id: 'p2', imagePath: '/teacher/replaced.png' }, { id: 'p3', imagePath: '' }];
  const kept = await wb.preserveServerImages(db2, 7, incoming);
  ok(kept === 1 && incoming[0].imagePath === '/srv/new.png' && incoming[0].compositeImagePath === '/srv/c.png' && incoming[1].imagePath === '/teacher/replaced.png', '⑤ 缺图的页用库里服务器刚写的图；老师自己换过图的页不动');
  const rt = read('src/main/v2/runtime.js');
  const saveFn = rt.slice(rt.indexOf('    savePptStage(payload = {}) {'), rt.indexOf('    savePptStage(payload = {}) {') + 4000);
  // 2026-10-01 口径改：运行单在页面打开期间跑完，页面那份照样没有新图 → 保护常开（同节 + 同 id + 同标题 + 同提示词才补），
  //   行为级断言见 verify-ppt-image-keep（真 boot 保存 / 确认 / 导出 + 显式清图 + 变异自证）
  ok(/keepServerImagesOnSave\(payload, normalized, 'savePptStage'\)/.test(saveFn) && /preserveServerImages\(db, Number\(payload\.notebookId\), normalized\.pptPages/.test(rt), '⑤ 保护接在 savePptStage 里且常开（2026-10-01 起不再只在运行单在跑时）');
  const wr = await wb.patchPptPage(db2, { notebookId: 7, lessonNumber: 9, pageId: 'p1', patch: {} });
  ok(wr.ok === false && /第 9 节还没有课件/.test(wr.reason), '⑤ 写回找不到那节课件时如实说明（不乱写别的节）');

  // ── ⑥ 合成模块 ───────────────────────────────────────────────
  const comp = read('src/renderer/src/v2/slide-compositor.js');
  ok(!/^\s*import\s/m.test(comp) && !/\brequire\(/.test(comp) && /export async function compositeFromDataUrl\(/.test(comp) && /export async function compositePageSlide\(/.test(comp), '⑥ 合成模块零 import，导出纯合成与页面端外壳');
  ok(!/function _renderMagazineSlide\(/.test(v2) && !/async function compositePageSlide\(/.test(v2) && /import \{ compositePageSlide \} from '\.\/slide-compositor'/.test(v2), '⑥ V2App 不再自带合成（只 import 一份）');
  ok(v2.split('\n').length <= 4965, `⑥ V2App 瘦身到 ${v2.split('\n').length} 行（原 5641；B3 收紧到 4965，只降不升）`);
  const script = sc.compositorScript();
  ok(!/^export /m.test(script) && /async function compositeFromDataUrl\(/.test(script), '⑥ 服务器端注入脚本：去掉 export 后可在浏览器直接执行');
  let bs = null; try { bs = require(path.join(ROOT, 'src/server/browser-shim.js')); } catch (_) { bs = null; }
  const chrome = bs && typeof bs.findChromium === 'function' ? bs.findChromium() : null;
  if (!chrome) { skip++; console.log('  ○ 跳过：本机没有 chrome / chromium——真渲染合成未验（服务器上必须补跑）'); }
  else {
    const out = await sc.compositeOnServer({ page: { id: 'real-1', pageNumber: 3, title: '分镜工程表的四个格子', subtitle: '把剧本拆成可拍的镜头', keyContent: ['景别', '机位', '时长'], pageType: '知识讲解', needImage: true, imageCaption: '分镜示意' }, template: require('../src/shared/reference-theme').templateFromRefs(require('./deploy/fixtures/nightly-ppt-references.json')), imagePath: imgA, outDir: tmp, BrowserWindow: bs.PwBrowserWindow });
    let size = null;
    if (out && fs.existsSync(out)) { try { const sharp = require('sharp'); const m = await sharp(out).metadata(); size = `${m.width}x${m.height}`; } catch (e) { size = 'sharp:' + e.message; } }
    ok(Boolean(out) && size === '1920x1080', `⑥ 服务器端无头 Chrome 真渲染一张合成图（${size || '没出图'}）`);
    try { await bs.shutdown(); } catch (_) { /* ignore */ }
  }

  // ── ⑦ 页面接线 ───────────────────────────────────────────────
  const ibm = read('src/renderer/src/v2/workbench/image-batch.js');
  ok(/export function normalizeBatchImagePage\(/.test(ibm) && /normalizeBatchImagePage\(page, \{ courseName: selectedNotebook\?\.name \|\| '课程'/.test(v2) && /pages: pagesToGenerate\.map\(\(p\) => normalizeBatchImagePage\(p,/.test(v2), '⑦ 页面端循环与服务器提交用同一份提示词归一');
  ok(/if \(isServerImageRun\(api\)\) \{/.test(v2) && /startServerImageRun\(api, \{/.test(v2) && /watchServerImageRun\(api, selectedNotebookId, \{/.test(v2), '⑦ Web 有任务台 → 交给服务器，并盯进度（任何设备打开都能接着看）');
  ok(/batchImageControl=\{batchProgress\.server \? \{\s*\n\s*paused: false, pause: null, resume: null,/.test(v2) && /stopServerImageRun\(api, selectedNotebookId, imageRun\?\.runId\)/.test(v2) && /if \(!batchProgress\.running \|\| batchProgress\.server\) \{ window\.onbeforeunload = null;/.test(v2), '⑦ 服务器在配图：只留停止（取消这一张运行单）；关页面不拦');
  const ps = read('src/renderer/src/v2/PptStage.jsx');
  ok(/data-testid="image-run-resume"/.test(ps) && /handleBatchGenerateImages\(\{ resumeRunId: imageRunResume\.runId \}\)/.test(ps) && /\{!batchImageControl\.pause \? null :/.test(ps), '⑦ 续跑横幅按原页清单续；不支持暂停时不显示暂停按钮');
  const { CHANNEL_MAX_MIN } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
  ok(CHANNEL_MAX_MIN['v2:imageBatchRun'] === 360 && /v2ImageBatchRunHandlers\.register\(ipcMain, getDeps\)/.test(read('src/main/ipc/_registry.js')) && ['imageBatchRunStartV2', 'imageBatchRunStatusV2', 'imageBatchRunCancelV2'].every((k) => read('src/preload/index.js').includes(k + ':')), '⑦ 接线：Worker 360 分钟 / 注册表 / preload');
  ok(/'v2:imageBatchRun', 'v2:imageBatchRunStart', 'v2:imageBatchRunStatus', 'v2:imageBatchRunCancel'/.test(read('scripts/gen-job-channels.js')) && /'v2:imageBatchRun': '配图运行单'/.test(read('src/renderer/src/v2/workbench/lesson-matrix.js')), '⑦ 不走 HTTP 自动投单；任务台中文名');
  ok(/verify-image-batch-run\.js/.test(read('package.json').split('"verify:gate"')[1] || ''), '本门禁已串进 verify:gate');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过${skip ? `（跳过 ${skip}）` : ''} ═══`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  try { await client.closeAll(); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
