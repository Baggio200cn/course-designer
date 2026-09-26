#!/usr/bin/env node
'use strict';
/**
 * verify-visual-world.js — 配图取材「本课视觉世界」门禁（2026-09-08 老师拍板：① 自动判 ② 抽象页只许本课世界内类比 ③ 锚点库老师可编辑）
 *   ① 锚点库规范化 / 档位自动判（≥12 → 本课优先）/ 零 AI 种子（课程信息 + 语境档案 + 设计 + 参考图主体）
 *   ② 页型三类；注入块按档位（course 不再给隐喻库、抽象页只许本课类比）；审计按锚点词命中；定点重排只发不达标页并合并
 *   ③ 接线：叙事板生成器带 visualWorld / strict；规划与「AI 重排」走 generateStoryboardAudited；handlers / preload / 面板；参考图解读多 subjects
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('\n═══ verify-visual-world · 配图取材按本课视觉世界 ═══\n');
  const vw = require(path.join(ROOT, 'src/main/services/visual-world.service.js'));

  // ① 规范化 / 档位 / 种子
  const w = vw.normalizeWorld({ anchors: [{ term: '分镜工程表', kind: '实物' }, { term: ' 分镜工程表 ' }, { term: '场记板', kind: '工具', enabled: false }, 'x'.repeat(30), { term: '摄影棚绿幕', kind: '场景' }], mode: 'wild' });
  ok(w.anchors.length === 3 && w.anchors[0].kind === '实物' && w.anchors[1].enabled === false && w.mode === 'auto', '① 规范化：去重、超长丢弃、非法档位回 auto、enabled 默认 true');
  ok(vw.effectiveMode(w) === 'balanced' && vw.effectiveMode({ anchors: Array.from({ length: 12 }, (_, i) => ({ term: '锚点' + i })), mode: 'auto' }) === 'course' && vw.effectiveMode({ anchors: [], mode: 'analogy' }) === 'analogy', '① 自动判：可用锚点 <12 → 均衡，≥12 → 本课优先；显式档位照用');
  const seed = vw.seedAnchors({ notebook: { industryScenarios: '漫剧制作现场、配音棚', softwareTools: '数位板' }, courseContext: { chapters: [{ practiceItems: ['4 大时空场次', '标准分镜工程表'] }], industryScenarios: ['剪辑室'] }, designs: [{ content: { keyPoints: ['角色三视图'], difficulties: ['首尾帧插值'] } }], refs: [{ structured: { subjects: ['场记板', '分镜稿'] } }] });
  const terms = seed.map((a) => a.term);
  ok(terms.includes('漫剧制作现场') && terms.includes('配音棚') && !terms.includes('数位板') && terms.includes('剪辑室') && terms.includes('标准分镜工程表') && !terms.includes('角色三视图') && !terms.includes('首尾帧插值') && terms.includes('场记板') && seed.find((a) => a.term === '场记板').from === '参考图', `① 零 AI 种子：课程信息 / 语境档案 / 参考图主体进；设计要点与软件名不进（${seed.length} 个）`);
  ok(!vw.looksDrawable('情绪参数规范') && !vw.looksDrawable('声画节奏的精准匹配与融合') && !vw.looksDrawable('deepseek') && !vw.looksDrawable('豆包') && vw.looksDrawable('分镜工程表打印件') && vw.looksDrawable('沙冰店玻璃柜台') && vw.looksDrawable('标准分镜工程表') && !vw.looksDrawable('4 大时空场次') && !vw.looksDrawable('风格基准资产') && !vw.looksDrawable('机位构图矩阵'), '① 抽象词 / 软件名过滤（老师第一版锚点里的四类脏词）');
  const two = vw.normalizeWorld({ anchors: [{ term: '前世灵堂', kind: '场景', realm: 'story' }, { term: '闹事醉汉', kind: '人物' }, { term: '数位板', kind: '工具', realm: 'x' }] });
  ok(two.anchors[0].realm === 'story' && two.anchors[1].kind === '人物' && two.anchors[1].realm === 'craft' && two.anchors[2].realm === 'craft', '① 两界字段：story / craft，默认 craft；人物类型');

  // ② 页型 / 注入块 / 审计 / 重排
  ok(vw.classifyPage({ pageType: '知识讲解', title: '机位语法' }) === 'direct' && vw.classifyPage({ pageType: '内容页', title: '本节考评标准' }) === 'abstract' && vw.classifyPage({ pageType: '封面页', title: 'x' }) === 'structure' && vw.classifyPage({ pageType: '', title: '学习目标' }) === 'abstract', '② 页型三类：直接 / 抽象（目标 / 考评 / 小结）/ 结构（封面 / 目录）');
  const world = { anchors: ['分镜工程表', '场记板', '摄影棚绿幕', '数位板', '角色三视图', '配音棚', '剪辑时间线', '机位示意图', '手绘分镜稿', '灯光架', '监视器', '录音话筒'].map((t, i) => ({ term: t, kind: i % 2 ? '实物' : '场景' })), mode: 'auto' };
  const blockC = vw.renderAnchorBlock(world, 'course');
  const blockTwo = vw.renderAnchorBlock({ anchors: world.anchors.concat([{ term: '前世灵堂', kind: '场景', realm: 'story' }]) }, 'course');
  ok(/### 制作世界（首选/.test(blockTwo) && /### 案例故事世界（只用于案例页 \/ 情境导入页，整节 ≤ 1\/3 页/.test(blockTwo) && blockTwo.indexOf('制作世界') < blockTwo.indexOf('案例故事世界') && /前世灵堂/.test(blockTwo), '② 注入块按两界分组：制作世界在前为首选，案例故事限案例页 ≤1/3');
  ok(/取材档：本课优先/.test(blockC) && /抽象页（目标 \/ 考评 \/ 小结 \/ 作业）：允许类比或相关性联想，但源域\*\*只能在本课世界里找\*\*/.test(blockC) && /不许\*\*退到与本课无关的生活物件/.test(blockC) && /同一锚点整节最多用 2 次/.test(blockC) && /"anchors"/.test(blockC), '② 本课优先注入块：抽象页只许本课世界内类比（拍板②）、锚点 ≤2 次、要求 anchors 字段');
  ok(/取材档：均衡/.test(vw.renderAnchorBlock(world, 'balanced')) && vw.renderAnchorBlock(world, 'analogy') === '' && vw.renderAnchorBlock({ anchors: [] }, 'course') === '', '② 均衡块有、类比档 / 无锚点不注入');
  const pages = [{ pageNumber: 1, pageType: '封面页', title: '漫剧创作实训' }, { pageNumber: 2, pageType: '知识讲解', title: '剧本拆解' }, { pageNumber: 3, pageType: '内容页', title: '考评标准' }, { pageNumber: 4, pageType: '知识讲解', title: '机位语法' }];
  const board = new Map([[1, { visual: '摄影棚绿幕前的一排灯光架，逆光剪影' }], [2, { visual: '一整串糖葫芦被对半分开，摆在白瓷盘上' }], [3, { visual: '退潮后沙滩上的潮水印记' }], [4, { visual: '桌面上的机位示意图，一只手用红笔圈出 180 度轴线' }]]);
  const a = vw.auditStoryboard({ board, pages, vw: world });
  ok(a.mode === 'course' && a.courseCount === 2 && a.analogyCount === 2 && a.missing.join(',') === '2,3' && a.perPage.find((p) => p.page === 4).anchors.join() === '机位示意图' && /本课取材 2 页 · 类比 2 页 · 无锚点 2 页（2、3）/.test(a.summary), `② 审计：糖葫芦 / 潮水印记两页无锚点 → 不达标（${a.summary}）`);
  const ab = vw.auditStoryboard({ board, pages, vw: { ...world, mode: 'balanced' } });
  ok(ab.mode === 'balanced' && ab.missing.length === 0 && ab.analogyCount === 2, '② 均衡档：无锚点只计数不判不达标');
  let strictSeen = null; let sentPages = null;
  const generate = async ({ pages: sub, strict }) => { strictSeen = strict; sentPages = sub.map((p) => p.pageNumber); return new Map([[2, { visual: '手绘分镜稿被剪成一格一格摊在桌上，一只手正把它们按时空重新排列' }], [3, { visual: '还是潮水' }]]); };
  const r = await vw.reworkStoryboard({ board, pages, vw: world, generate, log: () => {} });
  ok(strictSeen === true && sentPages.join(',') === '2,3' && r.receipt.reworked.join(',') === '2' && r.receipt.missing.join(',') === '3' && /定点重排 2 页/.test(r.receipt.summary) && /手绘分镜稿/.test(r.board.get(2).visual) && /潮水印记/.test(r.board.get(3).visual), `② 定点重排：只发 2、3 页；拿回含锚点的 2 页替换，3 页仍无锚点保留原稿并留在账单（${r.receipt.summary}）`);
  process.env.YUKE_VISUAL_WORLD = '0'; ok(!vw.enabled(), '② 安全阀 YUKE_VISUAL_WORLD=0'); delete process.env.YUKE_VISUAL_WORLD; ok(vw.enabled(), '② 默认开');

  // ③ 接线
  const pp = read('src/main/script/ppt-pipeline-v2.js');
  ok(/async function generateVisualStoryboard\(\{ aiClient, pages, courseName, lessonTopic, courseContext = \{\}, visualWorld = null, strict = false \}\)/.test(pp) && /const libBlock = vwMode === 'course' \? '' : pickMetaphorLibrary\(/.test(pp) && /anchors: Array\.isArray\(b\.anchors\)/.test(pp), '③ 叙事板生成器：带 visualWorld / strict；本课优先不再注入生活隐喻库；解析 anchors');
  ok(/async function generateStoryboardAudited\(/.test(pp) && /vwSvc\.reworkStoryboard\(\{ board, pages, vw: visualWorld, generate, log \}\)/.test(pp) && /const \{ board: storyboard, receipt: visualReceipt \} = await generateStoryboardAudited\(/.test(pp) && /visualReceipt: \(typeof visualReceipt/.test(pp) && /visualWorld = null,\s+\/\/ 2026-09-08 本课视觉世界/.test(pp), '③ 规划管线：叙事板走审计 + 定点重排，账单随 rawPlan.visualReceipt');
  const ph = read('src/main/ipc/v2/ppt.handlers.js');
  ok(/async function ensureVisualWorld\(db, notebookId, wf/.test(ph) && /visualWorld = await ensureVisualWorld\(db, notebookId, wf0/.test(ph) && /const \{ generateStoryboardAudited, withConcurrency \} = require/.test(ph) && /ipcMain\.handle\('v2:saveVisualWorld'/.test(ph) && /ipcMain\.handle\('v2:buildVisualWorld'/.test(ph) && /refSubjects/.test(ph), '③ handler：规划 / 「AI 重排」都读锚点库（没有就零 AI 种子落库）；保存 / AI 抽取两个通道；参考图主体进抽取');
  // 运行时：handler 打桩——保存非法档位回 auto、抽取无 AI 退回种子并落库
  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  HANDLERS.clear();
  const writes = [];
  const wfDoc = { notebookId: 7, pptExternalReferences: [{ confirmed: true, purpose: 'imageStyle', structured: { subjects: ['场记板'] } }] };
  const db = {
    getWorkflowState: async () => wfDoc, upsertWorkflowState: async (id, patch) => { writes.push(patch); Object.assign(wfDoc, patch); return wfDoc; },
    getNotebookById: async () => ({ id: 7, name: '漫剧课', industryScenarios: '配音棚、剪辑室', courseMaterials: [{ name: 'a', text: '分镜工程表' }] }),
    listArtifacts: async () => [{ type: 'course_context', content: { chapters: [{ practiceItems: ['角色三视图'] }] }, updatedAt: '2026' }, { type: 'design_doc', confirmed: true, content: { keyPoints: ['机位示意图'] } }],
  };
  require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db, v2Runtime: {}, normalizePptStagePayload: (x) => x }));
  const b1 = await HANDLERS.get('v2:buildVisualWorld')({}, { notebookId: 7 });
  ok(b1.success && b1.data.aiCount === 0 && b1.data.seedCount >= 4 && writes.length === 1 && writes[0].visualWorld.anchors.some((x) => x.term === '场记板' && x.from === '参考图'), `③ v2:buildVisualWorld：无 AI 时退回零 AI 种子（${b1.data && b1.data.seedCount} 个）并落库，参考图主体在内`);
  const s1 = await HANDLERS.get('v2:saveVisualWorld')({}, { notebookId: 7, anchors: [{ term: '手在数位板上勾线', kind: '动作' }], mode: 'course' });
  const b2 = await HANDLERS.get('v2:buildVisualWorld')({}, { notebookId: 7, replace: true });
  ok(b2.success && !b2.data.visualWorld.anchors.some((x) => x.term === '手在数位板上勾线') && b2.data.visualWorld.mode === 'course', '③ 重新抽取默认整个替换（老师点过保存的旧锚点不再被当成手加的保留），档位保留');
  const b3 = await HANDLERS.get('v2:saveVisualWorld')({}, { notebookId: 7, anchors: [{ term: '手在数位板上勾线', kind: '动作' }], mode: 'course' });
  const b4 = await HANDLERS.get('v2:buildVisualWorld')({}, { notebookId: 7, replace: false });
  ok(b3.success && b4.success && b4.data.visualWorld.anchors.some((x) => x.term === '手在数位板上勾线'), '③ replace:false 才保留手加的');
  await HANDLERS.get('v2:saveVisualWorld')({}, { notebookId: 7, anchors: [{ term: '手在数位板上勾线', kind: '动作' }], mode: 'course' });
  ok(s1.success && s1.data.visualWorld.anchors.length === 1 && s1.data.visualWorld.anchors[0].kind === '动作' && s1.data.effectiveMode === 'course' && wfDoc.visualWorld.source === 'teacher', '③ v2:saveVisualWorld：老师改的落库，显式档位生效');
  ok(/saveVisualWorldV2: \(payload\) => ipcRenderer\.invoke\('v2:saveVisualWorld'/.test(read('src/preload/index.js')) && /buildVisualWorldV2/.test(read('src/preload/index.js')), '③ preload 暴露两个通道');
  const panel = read('src/renderer/src/v2/workbench/VisualWorldPanel.jsx');
  ok(/REALM_IN\[realm\] \|\| 'craft'/.test(panel) && /｜案例/.test(panel) && /制作 \{parsed\.filter/.test(panel), '③ 面板：第三段「案例」标两界，计数分开显示');
  ok(/data-testid="visual-world-text"/.test(panel) && /data-testid="visual-world-mode"/.test(panel) && /api\.saveVisualWorldV2\(\{ notebookId, anchors: parsed, mode: vw\.mode \}\)/.test(panel) && /api\.buildVisualWorldV2\(\{ notebookId, replace: true \}\)/.test(panel) && /window\.confirm\(/.test(panel) && /<VisualWorldPanel api=\{api\} notebookId=/.test(read('src/renderer/src/v2/PptStage.jsx')), '③ 面板：一行一锚点可编辑、档位下拉、AI 抽取；挂在课件参考视图（拍板③）');
  ok(/data-testid="ppt-regen-all-images"/.test(read('src/renderer/src/v2/PptStage.jsx')) && /handleBatchGenerateImages\(\{\}\); \}\}/.test(read('src/renderer/src/v2/PptStage.jsx')), '③ 课件区有「全部节重新配图」（锚点库改后跨节重出，走预检弹窗 + AI 重排）');
  ok(/"subjects": \[/.test(read('prompts/ppt-reference-image-style.md')) && /只用于建本课取材锚点库/.test(read('prompts/ppt-reference-image-style.md')), '③ 参考图解读多 subjects（主体进锚点库，directive 仍不含具体物体）');
  const sb = read('prompts/ppt-visual-storyboard.md');
  ok(/距离适中（仅在没有「取材档」说明时适用）/.test(sb) && /"anchors": \["visual 里逐字用到的本课锚点词/.test(sb) && /限制的是"泛全景"/.test(sb), '③ 叙事板 system prompt：距离适中 / 行业场景 ≤2 页让位给取材档');
  ok(/"v2:buildVisualWorld": "extract"/.test(read('src/main/api/ai-routing.json')) && /"v2:buildVisualWorld"/.test(read('src/main/jobs/job-channels.json')), '③ 新通道进任务通道表与路由表（抽取类）');

  // 2026-09-26 台账 B2：Worker 注册的每个通道都必须在 lesson-matrix CHANNEL_LABEL 里有中文名（任务台曾显示英文 buildVisualWorld）
  {
    const chans = require(path.join(ROOT, 'src/main/jobs/job-channels.json')).channels.concat(['v2:autoPathRun']);
    const lmSrc = read('src/renderer/src/v2/workbench/lesson-matrix.js');
    const block = lmSrc.split('export const CHANNEL_LABEL = {')[1].split('};')[0];
    const labels = {}; for (const m of block.matchAll(/'([^']+)': '([^']+)'/g)) labels[m[1]] = m[2];
    const missing = chans.filter((c) => !labels[c] || !/[一-鿿]/.test(labels[c]));
    ok(missing.length === 0, `④ 任务台：job-channels.json 的 ${chans.length} 个通道都有中文名（缺：${missing.join(', ') || '无'}）`);
  }
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
