#!/usr/bin/env node
/**
 * verify-ppt-image-keep.js — 保存 / 导出以服务器为准补配图字段（2026-10-01 老师拍板：导出时浏览器旧数据覆盖服务器配图）
 *
 * 场景：服务器配图运行单（image-batch-run → ppt-page-writeback.patchPptPage）在页面开着时跑完，写回了 imagePath / imageUrl /
 *   compositeImagePath；页面内存里那份还没有图 → 老师点导出 = 先 savePptStage 存回旧页（抹掉服务器的图）再用旧页导出（无图）。
 *
 *   ① 纯规则 mergeStoredImageFields：同节 + 同 id + 同标题 + 同提示词才补；成组补；老师换过的图不动；节次不明时只认全课唯一
 *   ② 真 boot（pglite 内存库 + 真 handler）：v2:savePptStage 存一节 → 服务器写回配图 → 用不带配图的旧页再保存 → 库里配图仍在
 *      （包括 normalize 白名单本来不保留的 compositeImagePath）；别节同 id 的页不被串补；v2:confirmPptStage 同样保护
 *   ③ 显式清图仍能清掉：「清空重做」（保存空页面）→ 库里该节无页无图；重新规划后同 id 新页（标题 / 提示词变了）不补旧图；
 *      只改配图提示词想重画 → 不补
 *   ④ 真导出 ppt:exportCourse（只把最后写 .pptx 的 exportCoursePpt 换成记录器）：用旧页 payload 导出 → 交给导出器的页带 imagePath / 合成图
 *   ⑤ 接线（源码）：savePptStage / confirmPptStage / ppt:exportCourse 三处都调 preserveServerImages；保护不再只在运行单在跑时生效
 *   ⑥ 变异自证：把 preserveServerImages 换成空操作（= 改动前运行单跑完后的行为）→ ②④ 的同一场景必须复现老师的现象（库里图被抹、导出无图）
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const DATA = tmp('yuke-imgkeep-data-');
process.env.YUKE_DATA_ROOT = DATA;
process.env.YUKE_VECTOR_RETRIEVAL = '0';
process.env.YUKE_PG_URL = 'pglite://memory';
delete process.env.YUKE_DEV_ACCOUNTING; delete process.env.YUKE_CREDIT_METER;

const quiet = { log: console.log, warn: console.warn, info: console.info, error: console.error };
function mute() { console.log = () => {}; console.warn = () => {}; console.info = () => {}; console.error = () => {}; }
function unmute() { Object.assign(console, quiet); }

// ④ 导出器换成记录器：只记交给它的页（写 .pptx 本身不在本断言范围）——必须在 boot 注册 handler 之前换
const exportMod = require(path.join(ROOT, 'src/main/export/ppt.js'));
const exported = [];
exportMod.exportCoursePpt = async (args) => { exported.push(args.pptPages); fs.writeFileSync(args.outputPath, 'stub'); return args.outputPath; };

const wb = require(path.join(ROOT, 'src/main/services/ppt-page-writeback.service.js'));
const boot = require(path.join(ROOT, 'src/server/boot.js'));
const shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
const ctx = require(path.join(ROOT, 'src/server/context.js'));
mute();
boot.install({ adminCodes: new Set(['YK-IMGKEEP-ADMIN']) });
unmute();

const T = 'YK-IMGKEEP-T';
const call = (ch, payload) => ctx.runAs({ userId: T }, async () => {
  const h = shim.handlers.get(ch);
  if (!h) return { success: false, error: `通道不存在 ${ch}` };
  mute();
  try { return await h({ sender: {} }, payload); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; } finally { unmute(); }
});
const dbq = (fn) => ctx.runAs({ userId: T }, () => fn(shim.dbFor(T)));

function partRules() {
  console.log('\n① 纯规则 mergeStoredImageFields');
  const stored = new Map([
    [1, [
      { id: 'ppt-page-1', title: '封面', imagePrompt: '晨光教室', imagePath: '/srv/a.png', imageUrl: 'u-a', compositeImagePath: '/srv/ca.png' },
      { id: 'ppt-page-2', title: '导入', imagePrompt: '车间', imagePath: '/srv/b.png', compositeImagePath: '/srv/cb.png' },
    ]],
    [2, [{ id: 'ppt-page-1', title: '封面二', imagePrompt: '另一节', imagePath: '/srv/x.png' }]],
  ]);
  const pages = [
    { id: 'ppt-page-1', title: '封面', imagePrompt: '晨光教室', imagePath: '', imageUrl: '', _lessonNumber: 1 },
    { id: 'ppt-page-2', title: '导入', imagePrompt: '车间', imagePath: '/teacher/new.png', _lessonNumber: 1 },
  ];
  const n = wb.mergeStoredImageFields(pages, stored, (p) => p._lessonNumber);
  ok(n === 1 && pages[0].imagePath === '/srv/a.png' && pages[0].imageUrl === 'u-a' && pages[0].compositeImagePath === '/srv/ca.png', '同节同页缺图 → imagePath / imageUrl / compositeImagePath 成组补回');
  ok(pages[1].imagePath === '/teacher/new.png' && !pages[1].compositeImagePath, '老师自己换过图的页一个字段都不动（不把旧图的合成图补到新图上）');
  const same = [{ id: 'ppt-page-2', title: '导入', imagePrompt: '车间', imagePath: '/srv/b.png', _lessonNumber: 1 }];
  ok(wb.mergeStoredImageFields(same, stored, (p) => p._lessonNumber) === 1 && same[0].compositeImagePath === '/srv/cb.png', '图相同只缺合成图 → 只补合成图');
  const titleChanged = [{ id: 'ppt-page-1', title: '新封面', imagePrompt: '晨光教室', _lessonNumber: 1 }];
  const promptChanged = [{ id: 'ppt-page-1', title: '封面', imagePrompt: '夕阳操场', _lessonNumber: 1 }];
  ok(wb.mergeStoredImageFields(titleChanged, stored, (p) => p._lessonNumber) === 0 && !titleChanged[0].imagePath, '标题变了（重新规划 / 单页重生）→ 不是同一页，不补');
  ok(wb.mergeStoredImageFields(promptChanged, stored, (p) => p._lessonNumber) === 0 && !promptChanged[0].imagePath, '配图提示词变了（老师想重画）→ 不补');
  const otherLesson = [{ id: 'ppt-page-1', title: '封面', imagePrompt: '晨光教室', _lessonNumber: 2 }];
  ok(wb.mergeStoredImageFields(otherLesson, stored, (p) => p._lessonNumber) === 0, '页 id 每节都叫 ppt-page-N：第 2 节的页不会拿到第 1 节同 id 的图');
  const noLn = [{ id: 'ppt-page-2', title: '导入', imagePrompt: '车间' }];
  ok(wb.mergeStoredImageFields(noLn, stored, () => 0) === 1 && noLn[0].imagePath === '/srv/b.png', '节次不明 + 全课唯一匹配 → 补');
  const amb = new Map([[1, [{ id: 'p', title: 't', imagePrompt: 'q', imagePath: '/1.png' }]], [2, [{ id: 'p', title: 't', imagePrompt: 'q', imagePath: '/2.png' }]]]);
  const ambPages = [{ id: 'p', title: 't', imagePrompt: 'q' }];
  ok(wb.mergeStoredImageFields(ambPages, amb, () => 0) === 0 && !ambPages[0].imagePath, '节次不明 + 两节都有同一页 → 拿不准不补');
}

const PAGES = () => [
  { id: 'ppt-page-1', pageNumber: 1, pageType: '封面', title: '第1节 光路搭建', subtitle: '光学基础', keyContent: ['认识光路元件与用途', '完成一次光路对准'], imagePrompt: '明亮实训室里摆放着光学平台', _lessonNumber: 1 },
  { id: 'ppt-page-2', pageNumber: 2, pageType: '知识讲解', title: '透镜成像规律', subtitle: '物距与像距', keyContent: ['凸透镜成像遵循物距像距关系', '焦距决定成像大小'], imagePrompt: '工作台上的凸透镜与光源', _lessonNumber: 1 },
];
const PAGES2 = () => [
  { id: 'ppt-page-1', pageNumber: 1, pageType: '封面', title: '第2节 相机标定', subtitle: '标定入门', keyContent: ['理解内参与外参', '完成棋盘格标定'], imagePrompt: '桌面上的工业相机与棋盘格', _lessonNumber: 2 },
];
const LC1 = { lessonNumber: 1, topic: '光路搭建', totalHours: 2 };
const LC2 = { lessonNumber: 2, topic: '相机标定', totalHours: 2 };

async function storedPages(nb, ln) {
  return dbq(async (db) => {
    const a = await wb.outlineFor(db, nb, ln);
    const c = a && a.content; return (c && (c.pptPages || c.pages)) || [];
  });
}

async function partServer() {
  console.log('\n② 真 boot：保存 / 确认以服务器为准');
  const nb = Number((await dbq((db) => db.createNotebook({ name: '机器视觉基础', school: '某职业技术学院', totalHours: 4, minutesPerHour: 45 }))).id);
  let r = await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: LC1, templateKey: 'pro_minimalist' });
  const r2 = await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES2(), lessonContext: LC2, templateKey: 'pro_minimalist' });
  ok(r.success && r2.success, `两节课件落库（第 1 节 2 页、第 2 节 1 页，页 id 都从 ppt-page-1 起）${r.success ? '' : r.error}`);
  // 服务器配图运行单写回（真 patchPptPage）
  const w1 = await dbq((db) => wb.patchPptPage(db, { notebookId: nb, lessonNumber: 1, pageId: 'ppt-page-1', patch: { imagePath: '/srv/img/p1.png', imageUrl: '/files/p1.png', compositeImagePath: '/srv/comp/p1.png', imagePrompt: PAGES()[0].imagePrompt } }));
  const w2 = await dbq((db) => wb.patchPptPage(db, { notebookId: nb, lessonNumber: 1, pageId: 'ppt-page-2', patch: { imagePath: '/srv/img/p2.png', imageUrl: '/files/p2.png', compositeImagePath: '/srv/comp/p2.png', imagePrompt: PAGES()[1].imagePrompt } }));
  ok(w1.ok && w2.ok, '服务器写回第 1 节两页的配图（imagePath / imageUrl / compositeImagePath）');
  // 页面内存里的旧页（没有任何配图字段），且此时没有运行单在跑
  // 2026-10-01 改口：原来改的是副标题；老师拍板「改了标题 / 副标题 / 要点 / 版式 → 合成图作废」后，副标题改动会（正确地）清掉合成图，
  //   本段要验的是「只补配图、不回滚老师改的文字」，改用不烤进合成图的讲者备注（作废规则见 verify-ppt-save-fields ⑧）
  const stale = PAGES().map((p) => ({ ...p, speakerNotes: '讲者备注（老师刚改）' }));
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: stale, lessonContext: LC1, templateKey: 'pro_minimalist' });
  let s1 = await storedPages(nb, 1);
  ok(r.success && s1.length === 2 && s1[0].imagePath === '/srv/img/p1.png' && s1[1].imagePath === '/srv/img/p2.png' && s1[0].imageUrl === '/files/p1.png', `用不带配图的旧页保存（运行单已跑完）→ 库里 imagePath / imageUrl 仍在${r.success ? '' : '：' + r.error}`);
  ok(s1[0].compositeImagePath === '/srv/comp/p1.png' && s1[1].compositeImagePath === '/srv/comp/p2.png', '合成图 compositeImagePath 也保住（保存白名单本来不留它）');
  ok(/（老师刚改）/.test(s1[0].speakerNotes), '老师在旧页上改的文字照常落库（只补配图字段，不回滚文字）');
  const s2 = await storedPages(nb, 2);
  ok(s2.length === 1 && !s2[0].imagePath, '第 2 节同 id（ppt-page-1）的页没被串补第 1 节的图');
  // 确认同样保护
  r = await call('v2:confirmPptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: LC1, templateKey: 'pro_minimalist' });
  s1 = await storedPages(nb, 1);
  ok(s1.length && s1[0].imagePath === '/srv/img/p1.png', `v2:confirmPptStage 带旧页 → 库里配图仍在（确认${r.success ? '成功' : '被质检拦：' + String(r.error).slice(0, 60) + '，未落库，库里图照旧'}）`);

  console.log('\n④ 真导出 ppt:exportCourse：用旧页 payload 导出');
  exported.length = 0;
  const ex = await call('ppt:exportCourse', { notebookId: nb, templateKey: 'pro_minimalist', pptPages: PAGES(), exportLessonNumber: 1 });
  const got = exported[0] || [];
  ok(exported.length === 1, `导出走到了写文件这一步${exported.length ? '' : '（实际：' + JSON.stringify(ex).slice(0, 200) + '）'}`);
  ok(got.length === 2 && got[0].imagePath === '/srv/img/p1.png' && got[1].imagePath === '/srv/img/p2.png', '交给导出器的页带服务器写回的 imagePath（前端那份是空的）');
  ok(got.length === 2 && got[0].compositeImagePath === '/srv/comp/p1.png', '交给导出器的页带合成图 compositeImagePath（导出优先用合成图）');
  exported.length = 0;
  await call('ppt:exportCourse', { notebookId: nb, templateKey: 'pro_minimalist', pptPages: PAGES().map((p, i) => (i === 1 ? { ...p, imagePath: '/teacher/own.png' } : p)), exportLessonNumber: 1 });
  ok((exported[0] || [])[1] && exported[0][1].imagePath === '/teacher/own.png' && !exported[0][1].compositeImagePath, '导出：老师自己换过的图照用老师的，不补旧合成图');

  console.log('\n③ 显式清图仍能清掉');
  // 只改配图提示词想重画
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES().map((p, i) => (i === 0 ? { ...p, imagePrompt: '换成夕阳下的操场' } : p)), lessonContext: LC1, templateKey: 'pro_minimalist' });
  s1 = await storedPages(nb, 1);
  ok(r.success && !s1[0].imagePath && s1[1].imagePath === '/srv/img/p2.png', '改了配图提示词的那页不补旧图（其余页照补）');
  // 重新规划本节：同 id 新内容
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: [{ ...PAGES()[1], title: '透镜成像（重写版）', imagePrompt: '新的提示词' }], lessonContext: LC1, templateKey: 'pro_minimalist' });
  s1 = await storedPages(nb, 1);
  ok(r.success && s1.length === 1 && !s1[0].imagePath, '重新规划后同 id 新页（标题 / 提示词都变了）不补旧图');
  // 清空重做
  await dbq((db) => wb.patchPptPage(db, { notebookId: nb, lessonNumber: 1, pageId: 'ppt-page-2', patch: { imagePath: '/srv/img/again.png' } }));
  r = await call('v2:savePptStage', { notebookId: nb, pptOutline: { pages: [] }, lessonContext: LC1 });
  s1 = await storedPages(nb, 1);
  ok(r.success && s1.length === 0, `「清空重做」（保存空页面）→ 库里该节无页、无图${r.success ? '' : '：' + r.error}`);
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: LC1, templateKey: 'pro_minimalist' });
  s1 = await storedPages(nb, 1);
  ok(r.success && s1.every((p) => !p.imagePath), '清空后再保存同样的页 → 没有可补的旧图（清掉就是清掉）');
}

async function partConfirmation() {
  console.log('\n⑦ 单节 / 聚合保存：知识内容变化不能沿用旧确认');
  const nb = Number((await dbq((db) => db.createNotebook({ name: '确认回归课', school: '某职业技术学院', totalHours: 4, minutesPerHour: 45 }))).id);
  const art = (ln) => dbq((db) => wb.outlineFor(db, nb, ln));
  const mark = (ln, dirty = false) => dbq(async (db) => {
    const a = await wb.outlineFor(db, nb, ln);
    return db.updateArtifact(a.id, { confirmed: true, dirty, status: 'confirmed' });
  });
  await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: LC1 });
  await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES2(), lessonContext: LC2 });
  const old = await art(1);
  await dbq(db => db.updateArtifact(old.id, { metadata: { ...old.metadata, designId: null, lessonContext: { ...LC1, designId: 'legacy-design' } } }));
  await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: { ...LC1, designId: 'new-unverified-design' } });
  const legacy = await art(1);
  ok(legacy.metadata.designId === 'legacy-design' && legacy.metadata.lessonContext.designId === 'legacy-design', '单节保存保留旧版 nested designId，不借新载荷重绑来源');
  await mark(1); await mark(2);
  const grouped = async () => [...(await storedPages(nb, 1)).map(p => ({ ...p, _lessonNumber: 1 })), ...(await storedPages(nb, 2)).map(p => ({ ...p, _lessonNumber: 2 }))];
  let r = await call('v2:savePptStage', { notebookId: nb, pptPages: await grouped() });
  ok(r.success && (await art(1)).confirmed && (await art(2)).confirmed, '聚合无内容变化的保存保留两节确认');
  const changed = await grouped(); changed[0].dataPoint = '每次成功成本=总成本/成功任务数';
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: changed });
  ok(r.success && !(await art(1)).confirmed && (await art(2)).confirmed, '聚合仅改第一节公式：只取消第一节确认，第二节保留');
  await mark(1);
  const single = await storedPages(nb, 1); single[0].caseExample = '这里是教学假设，不是实测';
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: single, lessonContext: LC1 });
  ok(r.success && !(await art(1)).confirmed, '单节仅改案例仍取消旧确认');
  await mark(1, true);
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: await storedPages(nb, 1), lessonContext: LC1 });
  ok(r.success && !(await art(1)).confirmed, '单节已因上游变化 dirty 的产物，即使内容相同也不能恢复确认');
  await mark(2, true);
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: await grouped() });
  ok(r.success && !(await art(2)).confirmed, '聚合已因上游变化 dirty 的产物不能恢复确认');
}

function partWiring() {
  console.log('\n⑤ 接线（源码）');
  const rt = read('src/main/v2/runtime.js');
  const save = rt.slice(rt.indexOf('    savePptStage(payload = {}) {'), rt.indexOf('    savePptStage(payload = {}) {') + 3000);
  const conf = rt.slice(rt.indexOf('    confirmPptStage(payload = {}'), rt.indexOf('    confirmPptStage(payload = {}') + 3000);
  ok(/keepServerImagesOnSave\(payload, normalized, 'savePptStage'\)/.test(save) && !/channel: 'v2:imageBatchRun', live: true/.test(save), 'savePptStage 常开保护（不再只在运行单在跑时）');
  ok(/keepServerImagesOnSave\(payload, normalized, 'confirmPptStage'\)/.test(conf), 'confirmPptStage 同一保护');
  const keepBody = rt.split('async function keepServerImagesOnSave')[1]?.split(/^  }/m)[0] || '';
  ok((keepBody.match(/require\('\.\.\/services\/ppt-page-writeback\.service'\)\.preserveServerImages\(db/g) || []).length === 1, '保护只经 ppt-page-writeback.preserveServerImages（唯一实现）');
  const ex = read('src/main/ipc/export.handlers.js');
  const start=ex.indexOf("ipcMain.handle('ppt:exportCourse'");
  const end=ex.indexOf('ipcMain.handle(',start+1);
  const exp=ex.slice(start,end===-1?undefined:end);
  ok(start>=0 && exp.includes('exportCoursePpt('), '课件导出 handler 含写入入口');
  ok(/preserveServerImages\(db, notebookId, publication\.pptPages/.test(exp) && exp.indexOf('preserveServerImages') < exp.indexOf('exportCoursePpt('), 'ppt:exportCourse 写文件前用库里配图补齐');
  const dup = ['src/main/v2/runtime.js', 'src/main/ipc/export.handlers.js', 'src/main/ipc/v2/image-batch-run.handlers.js'].filter((f) => /function\s+samePageForImage|function\s+mergeStoredImageFields/.test(read(f)));
  ok(dup.length === 0, '「同一页」判定没有第二份实现');
}

async function partMutation() {
  console.log('\n⑥ 变异自证：去掉保护 → 必须复现老师的现象');
  const real = wb.preserveServerImages;
  wb.preserveServerImages = async () => 0;
  try {
    const nb = Number((await dbq((db) => db.createNotebook({ name: '变异课', school: '某职业技术学院', totalHours: 2, minutesPerHour: 45 }))).id);
    await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: LC1, templateKey: 'pro_minimalist' });
    await dbq((db) => wb.patchPptPage(db, { notebookId: nb, lessonNumber: 1, pageId: 'ppt-page-1', patch: { imagePath: '/srv/m.png', compositeImagePath: '/srv/mc.png' } }));
    exported.length = 0;
    await call('ppt:exportCourse', { notebookId: nb, templateKey: 'pro_minimalist', pptPages: PAGES(), exportLessonNumber: 1 });
    ok((exported[0] || [])[0] && !exported[0][0].imagePath, '去掉保护：旧页导出 → 交给导出器的页无图（老师现象）');
    await call('v2:savePptStage', { notebookId: nb, pptPages: PAGES(), lessonContext: LC1, templateKey: 'pro_minimalist' });
    const s1 = await storedPages(nb, 1);
    ok(s1.length && !s1[0].imagePath && !s1[0].compositeImagePath, '去掉保护：旧页保存 → 库里服务器写回的图被抹掉（老师现象）');
  } finally { wb.preserveServerImages = real; }
}

(async () => {
  console.log('═══ verify-ppt-image-keep · 保存 / 导出以服务器配图为准 ═══');
  partRules();
  await partServer();
  partWiring();
  await partMutation();
  await partConfirmation();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { unmute(); console.error(e); process.exit(1); });
