#!/usr/bin/env node
/**
 * verify-ui-flow-v1.js — 课程会话三屏 + 入口的网页真点门禁（2026-09-29 课程会话重构 B3 · H16）
 *
 * 做法沿 verify-ui-seeded-v49：pglite 起服务（进程内 Worker），只用**不调 AI 的保存 / 确认接口**种数据，
 * v2:courseFlowOpen 的 bootstrap 把 4 门课落到 4 个等待态（开课信息 / 蓝图待确认 / 样章待审 / 验收），
 * 再用 Playwright 真鼠标键盘点，关键按钮用 document.elementFromPoint 命中测试（不是 input.value 赋值）。
 * 覆盖方案 §5 B3 判据：
 *   开课：缺项时「开始排课」禁用、真键入学时 / 分钟后可点；首页卡片「用课程会话继续」进会话
 *   蓝图：卡片数 = 进度表节数；真键入改一节目标、保存草稿并显式确认后库里更新；「去补课件参考」可点直达参考区；确认后进 sample_running；
 *         样章段被参考闸门拦下 → fix_refs 等待态文案 + 「去补课件参考」可点（真 Worker 真闸门，零 AI）
 *   样章：6 页签可切、有内容；「样章通过」弹窗挂 body 且 .v2-modal-mask；刷新后停同一屏；SteerBox 真键入提交后 activity=rework
 *   验收：「只看红黄」行数 = red + yellow；红项无可点「通过」；黄项「我看过了，全部确认」生效（库里 reviewed）
 *   高级模式来回切两边都渲染（横幅「回到会话」）；中栏无横向溢出；静态：V2App 行数 < 5071、flow/ 零 __yukeCancelLiveJobs、
 *   弹窗都走 FlowModal（createPortal + .v2-modal-mask）、等待态文案覆盖后端会写出的每一种 required_action.kind
 *   D2（2026-09-30）：样章改动课 G：改一件（作业）→ 真点「刷新」→ 列表恰好 1 行 → 真键入理由 → 真点样章通过 → 偏好面板出现 proposed → 真点「采纳」；
 *     SteerBox 一句话 + 原因 → 这一节这一件的生效偏好 →「升为全课」；验收里对一件点「重做…」→ 真键入 → activity=rework → 弹窗里「升为全课」
 * 前置：npm run build:web；缺 dist / 浏览器 → skipped 并 exit 0（不算过）。截图：--out <目录>（默认临时目录）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? path.resolve(process.argv[i + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-flow-v1-')); })();
const PORT = 9700 + Math.floor(Math.random() * 280);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-flow-v1-data-'));
const BASE = '/yuke';
const ORIGIN = `http://127.0.0.1:${PORT}`;
const CODE = 'YK-UI-FLOW';
const NONPILOT = 'YK-ORDINARY-TEACHER';
const V2APP_BEFORE = 5071;   // B3 开工时 V2App.jsx 行数（F101：只降不升）

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function req(method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: BASE + p, method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let buf = ''; res.on('data', (d) => { buf += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(buf.replace(/^\s+/, '')); } catch (_) { /* 非 JSON */ } resolve({ status: res.statusCode, headers: res.headers, json, text: buf }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');
async function ipcRaw(channel, arg, cookie) {
  const r = await req('POST', `/api/ipc/${encodeURIComponent(channel)}`, { body: { args: [arg] }, cookie });
  const res = r.json && r.json.__result;
  if (!res) throw new Error(`${channel} 无 __result（HTTP ${r.status}）：${String(r.text).slice(0, 200)}`);
  return res;
}
async function ipc(channel, arg, cookie) {
  const res = await ipcRaw(channel, arg, cookie);
  if (!res.success) throw new Error(`${channel} 失败：${res.error}`);
  return res.data;
}

// ── 静态断言（不需要浏览器）──────────────────────────────────────────────────
function staticChecks() {
  console.log('\n— 静态 —');
  const app = read('src/renderer/src/v2/V2App.jsx');
  const lines = app.split('\n').length;
  ok(lines < V2APP_BEFORE, `V2App.jsx ${lines} 行 < B3 开工时 ${V2APP_BEFORE} 行（F101 只降不升；建课弹窗搬到 shell/CreateCourseModal.jsx）`);
  ok((app.match(/flowEntry\.view === 'flow'/g) || []).length === 1 && /<CourseFlowShell /.test(app) && /useFlowEntry\(/.test(app) && !/courseFlow[A-Z]\w*V2\(/.test(app), 'V2App 只加一个分支（flowEntry.view === "flow" → CourseFlowShell），判断逻辑与会话通道调用都在 flow/');
  ok(!/createPortal/.test(app.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/.*$/gm, '')) && /createPortal\(/.test(read('src/renderer/src/v2/shell/CreateCourseModal.jsx')), '建课弹窗整体搬出：V2App 不再 createPortal，CreateCourseModal 里 createPortal + .v2-modal-mask');
  const dir = 'src/renderer/src/v2/flow';
  const files = fs.readdirSync(path.join(ROOT, dir)).filter((f) => /\.(jsx?|css)$/.test(f));
  const all = files.map((f) => read(`${dir}/${f}`)).join('\n');
  ok(files.length >= 13 && !/__yukeCancelLiveJobs/.test(all), `flow/ ${files.length} 个新文件，零 __yukeCancelLiveJobs（停止只经 Act pause，后端只取消本会话段单）`);
  const modalUsers = files.filter((f) => /\.jsx$/.test(f) && f !== 'FlowModal.jsx' && /v2-modal\b|v2-modal-mask/.test(read(`${dir}/${f}`)));
  ok(/createPortal\([\s\S]*document\.body\)/.test(read(`${dir}/FlowModal.jsx`)) && /className="v2-modal-mask/.test(read(`${dir}/FlowModal.jsx`)) && modalUsers.length === 0, 'flow/ 的弹窗全走 FlowModal（createPortal 到 body + .v2-modal-mask），没有内联弹窗');
  ok(!/YUKE_FLOW_PILOT|YK-UI|sp_ui|'\*'/.test(all.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), '前端不硬编码试点白名单（入口按 v2:courseFlowGet 回的 pilot 显示）');
  // 等待态文案 ⊇ 后端会写出的每一种 required_action.kind
  const labels = read(`${dir}/flow-labels.js`);
  const block = labels.slice(labels.indexOf('REQUIRED_ACTION_TEXT'), labels.indexOf('};', labels.indexOf('REQUIRED_ACTION_TEXT')));
  const have = new Set((block.match(/^\s+([a-z_]+):/gm) || []).map((x) => x.trim().replace(':', '')));
  const machine = require(path.join(ROOT, 'src/main/v2/course-flow-machine.js'));
  // D2：handler 里 `kind: 'steer' / 'sample_edit'` 是偏好来源（teacher-prefs SOURCE_KINDS），不是 required_action，一并排除
  const NOT_RA = new Set([...machine.SEGMENT_KINDS, ...require(path.join(ROOT, 'src/main/services/teacher-prefs.service.js')).SOURCE_KINDS, 'flow', 'markReviewed', 'snapshotSample', 'computeOutcome', 'proposePrefs', 'recordPreference', 'unlockReport', 'cancelSegments', 'enqueueSegment']);
  const src = ['src/main/v2/course-flow-machine.js', 'src/main/v2/course-flow-segments.js', 'src/main/ipc/v2/course-flow.handlers.js'].map(read).join('\n');
  const kinds = [...new Set((src.match(/kind: '([a-z_]+)'/g) || []).map((m) => m.slice(7, -1)))].filter((k) => !NOT_RA.has(k));
  const inlineMessage = /ra\.kind === 'review_blueprint' \? '([^']+)'/.exec(read(dir + '/CourseFlowShell.jsx'));
  if (inlineMessage && inlineMessage[1].includes('已保存')) have.add('review_blueprint');
  const lack = kinds.filter((k) => !have.has(k));
  ok(kinds.length >= 8 && lack.length === 0, `等待态文案覆盖后端写出的 ${kinds.length} 种 required_action.kind（${kinds.join(' / ')}；缺：${lack.join(',') || '无'}）`);
  // D2（2026-09-30）
  const steerSrc = read(`${dir}/SteerBox.jsx`); const sideSrc = read(`${dir}/FlowSidePanel.jsx`);
  ok(/onSubmit\(\{ item: cur, note: text\.trim\(\), reasons \}\)/.test(steerSrc) && /teacherPrefsSaveV2\(\{ notebookId, op: 'update', id: made\.id, lessonScope: null \}\)/.test(steerSrc) && !/flow-scope-course|name="flow-steer-scope"/.test(steerSrc),
    'D2 SteerBox：只交 {item, note, reasons}（原因规范句合成在后端）；「升为全课」= teacherPrefsSave update lessonScope=null；「仅这节 / 全课」单选去掉');
  ok(/sampleEdits/.test(sideSrc) && /edits: withReason\.map/.test(sideSrc) && /flow-edits-refresh/.test(sideSrc) && !/diff|hash/i.test(sideSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'D2 FlowSidePanel：「你改过的件」来自后端 sampleEdits（前端不比哈希）；样章通过把逐件理由随 edits 交给后端');
  const pkg = JSON.parse(read('package.json'));
  ok(/verify-ui-flow-v1\.js/.test(pkg.scripts['verify:gate'] || '') && /verify-ui-flow-v1\.js/.test(pkg.scripts['verify:ui-flow'] || ''), '进 verify:gate，另设 npm run verify:ui-flow');
}

// ── 种数据（全部不调 AI）─────────────────────────────────────────────────────
const LONG = (s, n) => Array.from({ length: n }, (_, i) => `${s}（第 ${i + 1} 段）`).join('。') + '。';
const TOPICS = ['光电检测导论与岗位认知', '光敏电阻与光电二极管'];
function designOf(ln) {
  const topic = TOPICS[ln - 1];
  return {
    lessonMeta: { lessonNumber: ln, topic, chapter: '第一章 光电检测基础', theoryHours: 1, practiceHours: 1, weekRange: `第 ${ln} 周` },
    teachingObjectives: { knowledge: [`理解${topic}的基本原理`], skill: ['能完成一次检测电路搭建'], emotion: ['养成规范操作的职业习惯'] },
    keyPoints: [`${topic}的核心概念`], difficulties: ['把原理对应到实际检测场景'],
    teachingMethods: [{ name: '讲授法', desc: '讲清原理', applicable: '理论' }, { name: '任务驱动', desc: '分组完成检测任务', applicable: '实训' }],
    inClass: { phases: [
      { phase: '情境导入', duration: '10 分钟', teacherActions: LONG('展示一条产线上的光电检测工位', 2), studentActions: LONG('观察并说出检测对象', 2), designIntent: '建立场景' },
      { phase: '原理讲解', duration: '35 分钟', teacherActions: LONG(`讲解${topic}`, 2), studentActions: LONG('记笔记并回答提问', 2), designIntent: '知识目标' },
      { phase: '分组实操', duration: '35 分钟', teacherActions: LONG('巡回指导分组搭建电路', 2), studentActions: LONG('搭建并记录数据', 2), designIntent: '技能目标' },
      { phase: '总结评价', duration: '10 分钟', teacherActions: LONG('点评并布置作业', 2), studentActions: LONG('互评', 2), designIntent: '收束' },
    ] },
    assessment: { weights: { process: 50, result: 30, attitude: 20 } },
  };
}
const ROWS = [1, 2].map((n) => ({ week: n, session: n, content: TOPICS[n - 1], hours: 2, homework: 1, chapter: '1', chapterTitle: '第一章 光电检测基础' }));

async function mkCourse(cookie, name, { hours = true, preset = true, school = '真点测试校' } = {}) {
  const nb = await ipc('notebook:create', { name, school, className: '光电 25 级', teacher: '真点老师', ...(preset ? { schoolPresetId: 'sp_ui_flow' } : {}), ...(hours ? { totalHours: 4, hoursPerSession: 2, minutesPerHour: 45 } : {}) }, cookie);
  return Number(nb.id);
}
async function seedSchedule(cookie, nb, withPlan=false) {
  const point={id:'review',title:'核对检测方案',objective:'说明选择检测方法的依据',difficulty:2,estimateMinutes:30,disposition:'required',sourceKind:'teacher-design',sourceNote:'教师设计的方案核对活动'};
  const teachingPlan = withPlan ? {sourceFingerprint:require('../src/main/services/course-material-write.service').fingerprint([]),
    totalMinutes:180,points:[point],lessons:ROWS.map(r=>({session:r.session,minutes:90,activities:[{kind:'explain',minutes:60,pointIds:['review']},{kind:'review',minutes:30,pointIds:['review'],evidence:'填写核对单'}]}))} : undefined;
  const sch = await ipc('v2:saveSchedule', { notebookId: nb, schedule: { header: { totalHours: 4, hoursPerSession: 2,minutesPerHour:45 },schedule:ROWS.map(r=>({...r,durationMinutes:90})),teachingPlan } }, cookie);
  const id = Number((sch && (sch.artifactId || (sch.artifact && sch.artifact.id))) || 0);
  await ipc('v2:confirmSchedule', { notebookId: nb, artifactId: id }, cookie);
}
async function seedDesign(cookie, nb, ln) {
  const d = await ipc('v2:saveDesign', { notebookId: nb, design: designOf(ln) }, cookie);
  const id = Number((d && (d.artifactId || (d.artifact && d.artifact.id))) || 0);
  await ipc('v2:confirmDesign', { notebookId: nb, artifactId: id }, cookie);
  return id;
}
async function seedPpt(cookie, nb, ln) {
  const titles = ['封面', '学习目标', '情境导入', '原理一', '原理二', '实操任务', '小结'];
  const pptPages = titles.map((t, i) => ({ pageNumber: i + 1, pageType: i === 0 ? '封面页' : (i === titles.length - 1 ? '总结页' : '内容页'), title: `${TOPICS[ln - 1]} · ${t}`, keyContent: [`要点一（${i + 1}）`, `要点二（${i + 1}）`, `要点三（${i + 1}）`], summary: `${t}说明`, imagePrompt: `${t} 教学插画`, needImage: false, _lessonNumber: ln }));
  // 与 verify-ui-seeded-v49 同一种子方式（测试夹具种数据，不是课程会话代码路径）
  await ipc('v2:confirmPptStage', { notebookId: nb, pptPages, templateKey: 'magazine_editorial', lessonContext: { lessonNumber: ln, topic: TOPICS[ln - 1], totalHours: 2 }, userForceAccept: true }, cookie);
}
async function seedLecture(cookie, nb, ln) {
  const lessonMeta = designOf(ln).lessonMeta;
  const finalScript = LONG(`教师讲述：同学们，今天我们学习${TOPICS[ln - 1]}。先看一条产线上的检测工位，再动手搭电路`, 12);
  const sv = await ipc('v2:lessonSave', { notebookId: nb, lessonMeta, content: { draftScript: finalScript, finalScript, drafts: { a: finalScript, b: '', c: '' }, selectedDraft: 'a', referenceMaterials: [], qualityMeta: { reviewSkipped: false, reviewScore: 8 } } }, cookie);
  await ipc('v2:lessonConfirm', { notebookId: nb, lessonId: Number(sv.lessonId) }, cookie);
}
const Q = (i) => ({ id: 'q' + i, type: 'single', stem: `关于光敏电阻的说法正确的是（${i}）`, options: [{ key: 'A', text: '阻值随光照增大而减小' }, { key: 'B', text: '阻值与光照无关' }], correctAnswer: 'A', explanation: '光照越强载流子越多，阻值越小' });
async function seedQuiz(cookie, nb, ln, questions, extraMeta = {}) {
  const r = await ipc('v2:quizSave', { notebookId: nb, metadata: { lessonNumber: ln, topic: TOPICS[ln - 1], ...extraMeta }, content: { questions } }, cookie);
  await ipc('v2:quizConfirm', { notebookId: nb, quizId: Number(r.quizId) }, cookie);
}
async function seedHomework(cookie, nb, ln) {
  const tasks = [{ id: 'h1', type: 'practice', title: '搭建光敏电阻检测电路', description: '按课堂电路图搭建并记录三种光照下的阻值', deliverables: '电路照片 + 数据表', estimatedMinutes: 90, knowledgePoints: ['光敏电阻'], evaluationCriteria: ['电路正确', '数据完整', '结论合理'] }];
  const r = await ipc('v2:homeworkSave', { notebookId: nb, metadata: { lessonNumber: ln, topic: TOPICS[ln - 1], theoryHours: 1, practiceHours: 1 }, content: { tasks } }, cookie);
  await ipc('v2:homeworkConfirm', { notebookId: nb, homeworkId: Number(r.homeworkId) }, cookie);
}
const videoOf = (ln, tag = '') => ({
  videoTopic: `${TOPICS[ln - 1]} 微课${tag}`, lessonMeta: { lessonNumber: ln, topic: TOPICS[ln - 1] }, lessonNumber: ln,
  storyboard: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ shotNumber: i, duration: 13, scene: `镜头 ${i}：检测工位特写`, narration: `第 ${i} 镜旁白` })),
  jimengPrompts: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ shotNumber: i, prompt: `产线光电检测工位，第 ${i} 镜，写实风格` })),
  narrationScript: { body: [{ narration: `今天我们认识${TOPICS[ln - 1]}，先看一条真实产线。` }] },
});
async function seedVideo(cookie, nb, ln, { confirm = true, tag = '' } = {}) {
  // saveMicroVideo 不收 metadata（没有节次标签）→ 真复核只报 warn「方案未挂节次」→ 黄
  const r = await ipc('v2:saveMicroVideo', { notebookId: nb, microVideo: videoOf(ln, tag) }, cookie);
  if (confirm) await ipc('v2:confirmMicroVideo', { notebookId: nb, artifactId: Number(r.artifactId) }, cookie);
  return Number(r.artifactId);
}

async function seed(cookie) {
  const S = {};
  // A 开课信息：有学校预设，缺学时三项、素材没确认
  S.A = await mkCourse(cookie, '会话·开课课', { hours: false });
  // B 蓝图待确认：进度表 2 节 + 两节设计已确认（非广纺织、课件参考没传 → 样章课件会被参考闸门拦）
  S.B = await mkCourse(cookie, '会话·蓝图课');
  await seedSchedule(cookie, S.B,true); for (const n of [1, 2]) await seedDesign(cookie, S.B, n);
  // C 样章待审：第 1 节 6 件齐，第 2 节只有设计
  S.C = await mkCourse(cookie, '会话·样章课');
  await seedSchedule(cookie, S.C); for (const n of [1, 2]) await seedDesign(cookie, S.C, n);
  await seedPpt(cookie, S.C, 1); await seedLecture(cookie, S.C, 1); await seedQuiz(cookie, S.C, 1, [Q(1), Q(2), Q(3)]); await seedHomework(cookie, S.C, 1); await seedVideo(cookie, S.C, 1);
  // D 验收：两节 6 件齐（按环节顺序确认，避免下游被标脏）；第 1 节测验只有 1 道题（复核 warn → 黄），第 2 节测验空（复核 block → 红）；
  //   第 1 节微课另有一份更新的草稿（复核 warn、没确认 → 黄且待确认，「全部确认」要经 v2:confirmMicroVideo 确认它）
  S.D = await mkCourse(cookie, '会话·验收课');
  await seedSchedule(cookie, S.D);
  for (const n of [1, 2]) await seedDesign(cookie, S.D, n);
  for (const n of [1, 2]) await seedPpt(cookie, S.D, n);
  for (const n of [1, 2]) await seedLecture(cookie, S.D, n);
  await seedQuiz(cookie, S.D, 1, [Q(1)]);
  await seedQuiz(cookie, S.D, 2, []);
  for (const n of [1, 2]) await seedHomework(cookie, S.D, n);
  for (const n of [1, 2]) await seedVideo(cookie, S.D, n);
  S.Dvideo = await seedVideo(cookie, S.D, 1, { confirm: false, tag: '（重做稿）' });   // 第 1 节微课更新的一份草稿：复核 warn 未确认 → 黄且待确认
  // E 首页卡片入口：还没有会话
  S.E = await mkCourse(cookie, '会话·卡片入口课');
  S.H = await mkCourse(cookie, '教师入口·已确认蓝图');
  await seedSchedule(cookie, S.H, true);
  // F 开课选包（C3）：没选学校预设 / 规范包，学时已填（每学时 45，选 cmri-fde 后必须保持 45）
  //   D 前拍板②：规范包按可见性列——F 的学校是中国移动人工智能研究室，才看得到 cmri-fde（看不到广纺织包）
  S.F = await mkCourse(cookie, '会话·选包课', { preset: false, school: '中国移动人工智能研究室' });
  // G 样章改动（D2）：与 C 同样种法（第 1 节 6 件齐）→ bootstrap 到样章待审（当场记快照）；门禁里改一件 → 列表 → 写理由 → 样章通过 → 偏好面板
  S.G = await mkCourse(cookie, '会话·样章改动课');
  await seedSchedule(cookie, S.G); for (const n of [1, 2]) await seedDesign(cookie, S.G, n);
  await seedPpt(cookie, S.G, 1); await seedLecture(cookie, S.G, 1); await seedQuiz(cookie, S.G, 1, [Q(1), Q(2), Q(3)]); await seedHomework(cookie, S.G, 1); await seedVideo(cookie, S.G, 1);
  for (const k of ['A', 'B', 'C', 'D', 'F', 'G']) {
    const o = await ipc('v2:courseFlowOpen', { notebookId: S[k] }, cookie);
    S[k + 'flow'] = o.flow;
  }
  return S;
}

async function verifyNonPilotHandoff(browser) {
  const login=await req('POST','/api/login',{body:{code:NONPILOT}});
  const cookie=cookieOf(login);
  const pilot=await ipc('v2:courseFlowGet',{pilot:true},cookie);
  if(pilot.pilot.allowed) throw Error('非试点回归必须使用未在试点名单的老师账号');
  const name='非试点教师首次交接';
  const notebookId=await mkCourse(cookie,name);
  await seedSchedule(cookie,notebookId,true);
  await seedDesign(cookie,notebookId,2);
  if((await ipc('v2:courseFlowGet',{notebookId},cookie)).flow) throw Error('测试课应在首点之前没有课程会话');
  const context=await browser.newContext();
  try {
    await context.request.post(ORIGIN+BASE+'/api/login',{data:{code:NONPILOT}});
    const page=await context.newPage();
    await page.goto(ORIGIN+BASE+'/');
    await page.locator('.yk-back').waitFor();
    const navigation=page.getByRole('button',{name:'课程蓝图',exact:true}).or(page.getByTestId('wb-tab-blueprint')).first();
    await navigation.click();
    const go=page.getByRole('button',{name:'进入教学设计',exact:true});
    let oldReply, releaseOld, finishOld, dispatchedOld=false;
    const mayDeliver=new Promise(resolve=>{releaseOld=resolve;});
    const oldFinished=new Promise(resolve=>{finishOld=resolve;});
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    await page.route('**/*courseFlowOpen*',async route=>{
      const response=await route.fetch();
      oldReply=await ipcRaw('v2:courseFlowGet',{notebookId,withEstimate:true},cookie);
      if(oldReply?.data?.flow?.rev!==0 || oldReply.data.flow.plan?.blueprintApproval) throw Error('首点测试未获取到未经核准的初始服务端版本');
      await route.fulfill({response});
    });
    await page.route('**/*courseFlowGet*',async route=>{
      if(oldReply && !dispatchedOld && route.request().postDataJSON()?.args?.[0]?.notebookId==notebookId){
        dispatchedOld=true;
        await Promise.race([mayDeliver,delay(5000)]);
        await route.fulfill({json:{__result:oldReply}});
        finishOld(true);
      }else await route.continue();
    });
    const approval=page.waitForResponse(r=>r.url().includes('courseFlowAct') && r.request().method()==='POST');
    await go.click(); await approval;
    await delay(100);
    releaseOld();
    if(!await Promise.race([oldFinished,delay(4000).then(()=>false)])) throw Error('测试未取得服务器真实的旧版本回读，不能验证乱序恢复');
    await page.getByTestId('flow-design').waitFor({timeout:6500});
    await page.getByRole('checkbox',{name:'选择第 2 节',exact:true}).waitFor();
    const flow=(await ipc('v2:courseFlowGet',{notebookId},cookie)).flow;
    ok(Boolean(flow.plan.blueprintApproval?.version),'非试点老师首次点击进入教学设计时，服务器核准和浏览器分栏同步，无需刷新或等轮询');
  } finally {await context.close();}
}

async function main() {
  console.log('═══ verify-ui-flow-v1 · 课程会话三屏真点门禁 ═══');
  staticChecks();
  if (!fs.existsSync(path.join(ROOT, 'dist/web/index.html'))) { console.log('  ⚠ skipped：dist/web 不存在（先 npm run build:web）。本门禁没有真跑，不算通过。'); process.exit(fail ? 1 : 0); }
  let chromium, exe;
  try { exe = require(path.join(ROOT, 'src/server/browser-shim.js')).findChromium(); chromium = require('playwright-core').chromium; } catch (e) { exe = null; }
  if (!exe || !chromium) { console.log('  ⚠ skipped：本机没有 chrome/edge 或 playwright-core。本门禁没有真跑，不算通过。'); process.exit(fail ? 1 : 0); }
  console.log(`\n— 真点 — data=${DATA} port=${PORT} out=${OUT}`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({ [NONPILOT]:{name:'普通教师',quotaCNY:0,disabled:false}, [CODE]: { name: '会话真点', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }, null, 2));
  // Seed an explicit membership in the isolated database used by the browser test.
  const bootstrap = `(async () => {
    const schools = require('./src/main/services/school-assets.service');
    const { accountIdOf } = require('./src/server/context');
    await schools.provisionOrganization('fixture-admin', { id: 'fixture-cmri', name: '中国移动人工智能研究室' });
    await schools.provisionMember('fixture-admin', {
      organizationId: 'fixture-cmri', tenant: accountIdOf(${JSON.stringify(CODE)}),
      role: 'teacher', active: true, expectedRevision: 0,
    });
    require('./src/server/server');
  })().catch(error => { console.error(error); process.exit(1); });`;
  const child = spawn(process.execPath, ['-e', bootstrap], { cwd: ROOT, env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PG_URL: 'pglite://memory', YUKE_PORT: String(PORT), YUKE_FLOW_PILOT: require('../src/server/context').accountIdOf(CODE,{}), YUKE_WORKER_POLL_MS: '500' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  const deadline = Date.now() + 60000; let up = false;
  while (Date.now() < deadline) { try { const r = await req('GET', '/healthz'); if (r.status === 200) { up = true; break; } } catch (_) { /* wait */ } await new Promise((r) => setTimeout(r, 400)); }
  ok(up, '服务器起来了（pglite + 进程内 Worker，指定兼容账号在试点名单，普通教师未开试点）');
  if (!up) { console.log(logs.slice(-1500)); child.kill(); process.exit(1); }

  let browser;
  try {
    const login = await req('POST', '/api/login', { body: { code: CODE } });
    const cookie = cookieOf(login);
    ok(login.status === 200 && cookie, '合成老师登录');
    let S = null;
    try { S = await seed(cookie); ok(true, `种课完成（不调 AI）：A 开课 #${S.A} / B 蓝图 #${S.B} / C 样章 #${S.C} / D 验收 #${S.D} / E 卡片入口 #${S.E}`); }
    catch (e) { ok(false, '种课失败：' + e.message); }
    if (!S) throw new Error('种课失败，后面不跑');
    ok(S.Aflow.status === 'intake' && S.Aflow.requiredAction.kind === 'intake_missing' && S.Bflow.status === 'blueprint_pending' && S.Cflow.status === 'sample_review' && S.Cflow.sampleLesson === 1 && S.Dflow.status === 'acceptance' && S.Dflow.outcome,
      `bootstrap 落到 4 个等待态：${S.Aflow.status} / ${S.Bflow.status} / ${S.Cflow.status} / ${S.Dflow.status}（验收带 outcome）`);
    const flowOf = async (nb) => (await ipc('v2:courseFlowGet', { notebookId: nb }, cookie)).flow;

    browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
    await verifyNonPilotHandoff(browser);
    await require('./test-pref-rewrite-continuity')(browser);
    ok(true,'后台结束批量时保留偏好弹窗和草稿，保存归本课，切换课程关闭编辑器');
    const bctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    const page = await bctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    const shot = (name) => page.screenshot({ path: path.join(OUT, name), fullPage: false });
    const hit = async (sel) => {
      // 后台轮询可在滚动等待期间替换节点；只对该瞬时失效重新定位，命中/遮挡断言保持。
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try { await page.locator(sel).first().scrollIntoViewIfNeeded(); break; }
        catch (e) {
          if (attempt === 2 || !/Element is not attached to the DOM/.test(String(e && e.message || e))) throw e;
          await page.waitForTimeout(120);
        }
      }
      return page.evaluate((s) => {
        const el = document.querySelector(s); if (!el) return 'missing';
        const r = el.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return h && (h === el || el.contains(h)) ? 'ok' : `被 ${h ? (h.className || h.tagName) : 'null'} 盖住`;
      }, sel);
    };
    const noHScroll = async (label) => {
      const r = await page.evaluate(() => { const b = document.querySelector('.flow-body'); return { b: b ? [b.scrollWidth, b.clientWidth] : null, doc: [document.documentElement.scrollWidth, window.innerWidth] }; });
      ok(r.b && r.b[0] <= r.b[1] + 2 && r.doc[0] <= r.doc[1] + 2, `${label}：中栏无横向溢出（flow-body ${r.b && r.b.join('/')}，页面 ${r.doc.join('/')}）`);
    };
    const actResp = () => page.waitForResponse((r) => /courseFlowAct/.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 }).then((r) => r.json()).then((j) => (j && (j.__result || j)) || null);
    const home = async () => {
      if (await page.locator('.yk-back').count()) await page.click('.yk-back');
      await page.waitForSelector('.yk-wall', { timeout: 20000 });
    };
    const openCard = async (name) => {
      await home();
      await page.locator('.yk-card:not(.yk-card-new)', { hasText: name }).first().locator('strong').click();
      await page.waitForSelector('[data-testid="flow-root"], [data-testid="wb-root"]', { timeout: 30000 });
    };

    await page.goto(`${ORIGIN}${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
    await page.fill('#code', CODE); await page.click('#go');
    await page.waitForURL((u) => !/login\.html/.test(String(u)), { timeout: 15000 }).catch(() => {});
    await page.goto(`${ORIGIN}${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.yk-home-hero, [data-testid="wb-root"], [data-testid="flow-root"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    await home();

    // Modern browsers enter preparation from the course card itself. Exercise
    // the compatibility workflow below with the pre-conversation bridge.
    if (await page.evaluate(() => typeof window.electronAPI?.getTeacherConversationV2 === 'function')) {
      const card = page.locator('button.yk-card').filter({hasText:'会话·卡片入口课'});
      await card.click();
      await page.getByRole('log', { name:'对话' }).waitFor();
      ok(true, '当前课程卡片打开备课助手');
      await home();
      await page.locator('button.yk-card').filter({hasText:'教师入口·已确认蓝图'}).click();
      const nav=page.getByRole('navigation',{name:'课程准备'}).getByRole('button',{name:'课程蓝图',exact:true});
      await nav.or(page.getByTestId('wb-tab-blueprint')).first().click();
      await page.getByRole('button',{name:'进入教学设计',exact:true}).click();
      await page.getByTestId('flow-design').waitFor();
      const normalApproval=(await flowOf(S.H)).plan.blueprintApproval;
      await page.reload({waitUntil:'domcontentloaded'});
      await page.getByTestId('flow-design').waitFor();
      await page.getByRole('checkbox',{name:'选择第 2 节',exact:true}).waitFor();
      ok(Boolean(normalApproval?.version), '默认教师课程卡进入蓝图，真实会话确认版本后刷新保持教学设计、可选第二节');
      await home();
      await page.locator('button.yk-card').filter({hasText:'会话·卡片入口课'}).click();
      await page.getByRole('log',{name:'对话'}).waitFor();
      await page.route('**/api-bridge.js*', async route => {
        const response = await route.fetch();
        const original = await response.text();
        const legacy = original.replace(/^\s*getTeacherConversationV2:\s*[^\n]+,\s*$/m, '');
        if (original === legacy) throw Error('预期的教师对话接口未找到');
        await route.fulfill({ response, body:legacy });
      });
      await page.goto(ORIGIN + BASE + '/', {waitUntil:'domcontentloaded'});
      await page.getByTestId('wb-root').waitFor({timeout:20000});
      await home();
    }
    // ── 首页卡片入口：没有会话的课 →「用课程会话继续」→ 进会话（开课信息）──
    await page.waitForSelector(`[data-testid="flow-card-${S.E}"]`, { timeout: 15000 });
    ok(/用课程会话继续/.test(await page.textContent(`[data-testid="flow-card-${S.E}"]`)) && /课程会话 →/.test(await page.textContent(`[data-testid="flow-card-${S.A}"]`)), '试点账号首页卡片：没会话的课「用课程会话继续」、已有会话的课「课程会话 →」（白名单结论来自服务器）');
    ok(await hit(`[data-testid="flow-card-${S.E}"]`) === 'ok', '卡片入口 elementFromPoint 命中');
    await page.click(`[data-testid="flow-card-${S.E}"]`);
    await page.waitForSelector('[data-testid="flow-root"][data-screen="intake"]', { timeout: 20000 });
    ok(/第 1\/5 步/.test(await page.textContent('[data-testid="flow-step"]')) && (await flowOf(S.E)).status === 'intake', '点「用课程会话继续」→ v2:courseFlowOpen → 顶栏「课程会话 · 第 1/5 步」开课信息');

    // ── 开课：缺项禁用 → 勾无素材 → 真键入学时三项 → 可点 ──
    await openCard('会话·开课课');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="intake"] [data-testid="flow-intake-list"]', { timeout: 20000 });
    ok(await page.locator('[data-testid="flow-start"]').isDisabled(), '开课信息缺项时「开始排课」禁用');
    ok(/开课信息还缺/.test(await page.textContent('[data-testid="flow-ra-text"]')), '等待态文案对齐 required_action.kind=intake_missing');
    await page.getByTestId('flow-special').fill('保留这段尚未提交的教师说明');
    await page.getByTestId('flow-intake-toggle-pptRefs').click();
    await page.getByTestId('flow-go-refs-intake').click();
    await page.getByTestId('course-reference-editor').getByTestId('ppt-refs-only').waitFor();
    await page.getByTestId('course-reference-editor-close').click();
    ok(await page.getByTestId('flow-special').inputValue() === '保留这段尚未提交的教师说明', '开课时打开课程参考并返回，保留未提交的开课要求');
    await page.click('[data-testid="flow-intake-toggle-materials"]');
    await page.waitForSelector('[data-testid="flow-nomat"]', { timeout: 10000 });
    await page.click('[data-testid="flow-nomat"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="flow-intake-materials"]')?.getAttribute('data-state') === 'ok', null, { timeout: 15000 });
    ok(await page.locator('[data-testid="flow-start"]').isDisabled(), '勾「无素材」后素材项齐，但学时三项还缺 → 仍禁用');
    if ((await page.getAttribute('[data-testid="flow-intake-toggle-hours"]', 'aria-expanded')) !== 'true') await page.click('[data-testid="flow-intake-toggle-hours"]');
    for (const [label, v] of [['总学时', '4'], ['每次课学时', '2'], ['每学时分钟数', '45']]) {
      const inp = page.locator(`[data-testid="flow-intake-hours"] input[title="${label}"]`);
      await inp.click();
      await page.keyboard.type(v, { delay: 30 });
      await page.keyboard.press('Tab');
      await page.waitForTimeout(400);
    }
    await page.waitForFunction(() => !document.querySelector('[data-testid="flow-start"]')?.disabled, null, { timeout: 20000 }).catch(() => {});
    ok(!(await page.locator('[data-testid="flow-start"]').isDisabled()), '真键入总学时 / 每次课学时 / 每学时分钟数（失焦即存）→「开始排课」可点');
    ok(await hit('[data-testid="flow-start"]') === 'ok', '「开始排课」elementFromPoint 命中（没被别的层盖住）');
    const nbA = await ipc('notebook:getById', S.A, cookie);
    ok(Number(nbA.totalHours) === 4 && Number(nbA.hoursPerSession) === 2 && Number(nbA.minutesPerHour) === 45, '学时三项真落库（4 / 2 / 45）');
    await noHScroll('开课信息');
    await shot('flow-1-intake.png');

    // ── 开课选包（C3）：「学校规范包」一项缺 → 真点 NormPackPicker「选用」cmri-fde → 该项变绿；库里写引用 + 快照，老师填的 45 分钟不动 ──
    await openCard('会话·选包课');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="intake"] [data-testid="flow-intake-normPack"]', { timeout: 20000 });
    ok(await page.getAttribute('[data-testid="flow-intake-normPack"]', 'data-state') === 'missing', '选包课：清单「学校规范包 / 学校预设」一项为缺');
    if ((await page.getAttribute('[data-testid="flow-intake-toggle-normPack"]', 'aria-expanded')) !== 'true') await page.click('[data-testid="flow-intake-toggle-normPack"]');
    await page.waitForSelector('[data-testid="normpack-apply-cmri-fde"]', { timeout: 15000 });
    const npItems = await page.locator('[data-testid="normpack-picker"] .np-item').count();
    const npText = await page.textContent('[data-testid="normpack-picker"]').catch(() => '');
    ok(npItems === 2 && await page.locator('[data-testid="normpack-item-gztextile"]').count() === 0 && await page.locator('[data-testid="normpack-item-generic-flexible"]').count() === 1 && !/广州市纺织服装职业学校/.test(npText),
      `选包列表来自 v2:normPackList{notebookId}，只列本课看得到的（${npItems} 个：通用 / cmri-fde）——中国移动的课看不到广纺织包名（D 前拍板②）`);
    ok(await hit('[data-testid="normpack-apply-cmri-fde"]') === 'ok', '「选用」cmri-fde 按钮 elementFromPoint 命中');
    await page.click('[data-testid="normpack-apply-cmri-fde"]');
    await page.getByTestId('normpack-review').waitFor();
    ok(!(await ipc('notebook:getById', S.F, cookie)).normPackRef, '规则预览不写入课程');
    await page.getByTestId('normpack-confirm').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="flow-intake-normPack"]')?.getAttribute('data-state') === 'ok', null, { timeout: 20000 }).catch(() => {});
    ok(await page.getAttribute('[data-testid="flow-intake-normPack"]', 'data-state') === 'ok', '真点选包后清单「学校规范包」一项变绿（v2:courseFlowIntakeCheck 认 normPackRef）');
    ok(/已选用/.test(await page.textContent('[data-testid="normpack-tip"]').catch(() => '')) && /已选用/.test(await page.textContent('[data-testid="normpack-apply-cmri-fde"]')), '选包提示「已选用…」，按钮变「已选用」');
    const nbF = await ipc('notebook:getById', S.F, cookie);
    ok(nbF.normPackRef && nbF.normPackRef.id === 'cmri-fde' && nbF.normPack && nbF.normPack.teachingMode === 'flexible' && nbF.normPack.extraRules.length === 2 && Number(nbF.minutesPerHour) === 45,
      '库里：normPackRef=cmri-fde@1 + 快照（2 条追加规范已落成文字）；老师填的每学时 45 分钟没被包的 60 覆盖');
    await noHScroll('开课选包');
    await shot('flow-1b-normpack.png');

    // ── 蓝图：卡片数 = 节数；真键入改目标失焦落库；去补课件参考；确认 → sample_running → fix_refs ──
    await openCard('会话·蓝图课');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="blueprint"] [data-testid="flow-bp-card-1"]', { timeout: 20000 });
    const cards = await page.locator('[data-testid="flow-bp-cards"] .flow-card').count();
    ok(cards === ROWS.length, `蓝图卡片数 ${cards} = 进度表节数 ${ROWS.length}`);
    ok(/第 2\/5 步/.test(await page.getByTestId('flow-step').innerText()), '蓝图是整门课程规划的第 2 步');
    ok(await page.getByRole('checkbox',{name:/选择第/}).count() === 0 && await page.getByRole('button',{name:/生成所选|制作第 .* 节的配套材料/}).count() === 0, '蓝图仅供整课核对，无选课或生产入口');
    await noHScroll('课程蓝图');
    await shot('flow-2-blueprint.png');
    const designIds = async () => (await ipc('artifact:list',{notebookId:S.B},cookie)).filter(a=>a.type==='design_doc').map(a=>a.id).sort();
    const designsBefore = await designIds(), approveRequest = actResp();
    await page.getByRole('button',{name:'确认整门课蓝图，进入教学设计',exact:true}).click();
    const approval = await approveRequest;
    ok(approval?.success && approval.data.flow.plan.blueprintApproval.version && !approval.data.job, '确认整门课蓝图，服务器冻结版本并返回独立教学设计阶段');
    await page.getByTestId('flow-design').waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForSelector('[data-testid="flow-root"][data-screen="design"]');
    ok(JSON.stringify(await designIds()) === JSON.stringify(designsBefore) && (await flowOf(S.B)).plan.blueprintApproval.version === approval.data.flow.plan.blueprintApproval.version, '刷新仍在教学设计，确认动作未生成设计或更换确认版本');
    ok(/第 3\/5 步/.test(await page.getByTestId('flow-step').innerText()) && await page.getByRole('checkbox',{name:'选择第 1 节',exact:true}).isVisible(),'独立教学设计页可以选择课次');
    const NEW_OBJ = '能说出三种光电检测方法的适用场景';
    const objSel = '[data-testid="flow-bp-obj-knowledge-1"]';
    await page.click(objSel);
    await page.keyboard.press('Control+A');
    await page.keyboard.type(NEW_OBJ, { delay: 15 });
    await page.getByRole('button',{name:'保存草稿',exact:true}).click();
    await page.getByRole('button',{name:'确认本节教学设计',exact:true}).waitFor();
    const draftDesign = (await ipc('artifact:list',{notebookId:S.B},cookie)).find(a=>a.type==='design_doc' && Number(a.metadata.lessonNumber)===1 && a.status==='draft');
    ok(draftDesign && !draftDesign.confirmed, '手动保存教学设计不代替教师确认');
    await page.getByRole('button',{name:'确认本节教学设计',exact:true}).click();
    await page.getByRole('button',{name:'进入第 1 节配套材料',exact:true}).waitFor();
    const arts = await ipc('artifact:list', { notebookId: S.B }, cookie);
    const d1 = arts.filter((a) => a.type === 'design_doc' && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === 1).sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
    ok(d1 && d1.content.teachingObjectives.knowledge[0] === NEW_OBJ && d1.confirmed === true && d1.status === 'confirmed', `真键入改第 1 节知识目标，保存草稿并显式确认后库里更新（v2:saveDesign → v2:confirmDesign，仍已确认）：${d1 && d1.content.teachingObjectives.knowledge[0]}`);
    await noHScroll('教学设计');
    await shot('flow-3-design.png');
    await page.waitForSelector('[data-testid="flow-go-refs-bp"]', { timeout: 10000 });
    ok(!(await page.locator('[data-testid="flow-go-refs-bp"]').isDisabled()) && await hit('[data-testid="flow-go-refs-bp"]') === 'ok', '蓝图「开样章前要补」：缺课件参考 →「去补课件参考」可点（命中）');
    await page.click('[data-testid="flow-go-refs-bp"]');
    await page.waitForSelector('[data-testid="ppt-refs-only"]', { timeout: 20000 });
    ok(await page.getByRole('dialog', {name: '课程参考与视觉世界'}).isVisible() && await page.locator('[data-testid="flow-root"]').count() === 1, '从蓝图打开课程参考编辑器，保留当前会话');
    await page.click('[data-testid="course-reference-editor-close"]');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="design"]', { timeout: 15000 });
    const pAct = actResp();
    await page.getByRole('button',{name:'进入第 1 节配套材料',exact:true}).click();
    const confirmRes = await pAct;
    ok(confirmRes?.success && confirmRes.data.flow.status==='sample_review' && !confirmRes.data.job, '进入已确认课次的配套材料页，无自动制作任务');
    await page.getByRole('button',{name:'批量制作',exact:true}).click();
    const matrix=page.getByRole('region',{name:'批量制作课次材料'});
    await matrix.getByRole('checkbox',{name:'全选可制作项'}).waitFor();
    ok(await matrix.getByRole('button',{name:'生成所选 0 项'}).isDisabled(), '批量制作需先选课次及产物，教师仅打开清单不会启动制作');
    await matrix.getByRole('button',{name:'返回材料工作台'}).click();

    // ── 样章：6 页签可切有内容；弹窗挂 body；刷新停同一屏；高级模式来回切；SteerBox → rework ──
    await openCard('会话·样章课');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="sample"] [data-testid="wb-root"]', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-root"]')?.getAttribute('data-lesson') === '1', null, { timeout: 15000 }).catch(() => {});
    ok(await page.locator('[data-testid="flow-sample-wb"] .wb-lesson').count() === 1 && /第 1 节/.test(await page.textContent('[data-testid="wb-title"]')), '样章左栏锁在第 1 节（只列这一节）');
    const tabs = ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];
    const seen = [];
    for (const t of tabs) {
      await page.click(`[data-testid="wb-product-${t}"]`);
      await page.waitForFunction((k) => document.querySelector(`[data-testid="wb-product-${k}"]`)?.getAttribute('aria-selected') === 'true', t, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(500);
      const txt = String(await page.textContent('[data-testid="wb-host"]').catch(() => '') || '').replace(/\s+/g, '');
      const sel = await page.getAttribute(`[data-testid="wb-product-${t}"]`, 'aria-selected');
      seen.push(`${t}:${sel === 'true' ? txt.length : 'x'}`);
    }
    ok(seen.every((s) => /:\d+$/.test(s) && Number(s.split(':')[1]) > 20), `样章 6 页签真点可切、各有内容（${seen.join(' ')}）`);
    await page.click('[data-testid="wb-product-design"]');
    await page.waitForTimeout(500);
    await noHScroll('样章');
    await shot('flow-3-sample.png');
    // 样章通过弹窗
    ok(/预计 \d+ Credit/.test(await page.textContent('[data-testid="flow-approve"]')), '右栏「样章通过 → 开始批量（预计 X Credit）」（预估来自 v2:courseFlowGet estimate）');
    await page.click('[data-testid="flow-approve"]');
    await page.waitForSelector('[data-testid="flow-approve-modal"]', { timeout: 10000 });
    const modal = await page.evaluate(() => { const m = document.querySelector('[data-testid="flow-approve-modal-mask"]'); return m ? { parentIsBody: m.parentElement === document.body, mask: m.classList.contains('v2-modal-mask'), z: getComputedStyle(m).zIndex } : null; });
    ok(modal && modal.parentIsBody && modal.mask && Number(modal.z) >= 100000, `「样章通过」弹窗 createPortal 挂在 body 下、mask 是 .v2-modal-mask（z-index ${modal && modal.z}）`);
    ok(await hit('[data-testid="flow-approve-go"]') === 'ok' && await hit('[data-testid="flow-approve-reason"]') === 'ok', '弹窗里的输入框 / 按钮 elementFromPoint 命中');
    await page.click('[data-testid="flow-approve-modal-close"]');
    await page.waitForSelector('[data-testid="flow-approve-modal"]', { state: 'detached', timeout: 5000 });
    // 高级模式来回切
    await page.click('[data-testid="flow-advanced"]');
    await page.waitForSelector('[data-testid="flow-adv-banner"]', { timeout: 10000 });
    const advOk = await page.locator('[data-testid="wb-root"], [data-testid="v48-rail"]').count() > 0 && await page.locator('[data-testid="flow-root"]').count() === 0;
    const ls = await page.evaluate((id) => { try { return window.localStorage.getItem(`yk:flow:${id}`); } catch (_) { return 'ERR'; } }, S.C);
    ok(advOk && ls === 'advanced' && /第 4 步/.test(await page.textContent('[data-testid="flow-adv-banner"]')), `高级模式 = 视图切换：原工作台渲染 + 横幅「课程会话托管中：第 4 步」，localStorage yk:flow:${S.C}=${ls}`);
    await page.click('[data-testid="flow-back-to-flow"]');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="sample"]', { timeout: 15000 });
    ok(await page.locator('[data-testid="flow-adv-banner"]').count() === 0, '「回到会话」→ 三屏回来，横幅消失');
    // 刷新停同一屏
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    await page.waitForSelector('[data-testid="flow-root"]', { timeout: 30000 });
    ok(await page.getAttribute('[data-testid="flow-root"]', 'data-screen') === 'sample', '刷新页面后停在同一屏（样章；状态在服务器、选中课程在 localStorage）');
    // SteerBox（D2 改口：一句话 = 这一节这一件的生效偏好 + 重做；范围单选去掉，改成提交后「升为全课」）：真键入 + 点选原因 → 提交 → activity=rework
    await page.waitForSelector('[data-testid="flow-steer-text"]', { timeout: 15000 });
    await page.selectOption('[data-testid="flow-steer-item"]', 'L1:design');
    await page.click('[data-testid="flow-steer-text"]');
    await page.keyboard.type('案例换成本地企业产线的真实检测工位', { delay: 15 });
    await page.click('[data-testid="flow-reason-case-too-generic"]');
    ok(await hit('[data-testid="flow-steer-submit"]') === 'ok', 'SteerBox「按这句话重做」elementFromPoint 命中');
    const mapLine = fs.readFileSync(path.join(ROOT, 'prompts/teacher-prefs/reject-reasons.md'), 'utf8').split(/\r?\n/).find((l) => /^- case-too-generic：/.test(l.trim()));
    const mapped = mapLine ? mapLine.trim().replace(/^- case-too-generic：/, '').trim() : '';
    const pSteer = actResp();
    await page.click('[data-testid="flow-steer-submit"]');
    const steerRes = await pSteer;
    const lastPref = steerRes && steerRes.data && steerRes.data.flow.segments.prefsLog.slice(-1)[0];
    const sp = steerRes && steerRes.data && steerRes.data.steerPref;
    ok(steerRes && steerRes.success && steerRes.data.flow.activity && steerRes.data.flow.activity.kind === 'rework' && steerRes.data.flow.activity.args.item === 'L1:design' && /本地企业产线/.test(lastPref.text) && lastPref.reasons.includes('case-too-generic'),
      'SteerBox 真键入提交 → activity=rework（L1:design）；原话与点选原因记进 prefsLog');
    ok(sp && sp.status === 'active' && JSON.stringify(sp.lessonScope) === '[1]' && sp.stages.join() === 'design' && sp.text === `案例换成本地企业产线的真实检测工位；${mapped}`,
      `D2：这句话 + 点选原因（按映射表转规范句）合成一条「这一节这一件」的生效偏好（lessonScope=[1]、stages=[design]）${sp ? '' : ' ← ' + JSON.stringify(steerRes && steerRes.data && Object.keys(steerRes.data))}`);
    await page.waitForSelector('[data-testid="flow-steer-promote"]', { timeout: 10000 }).catch(() => {});
    ok(await hit('[data-testid="flow-steer-promote"]') === 'ok', 'D2：提交后出现「升为全课」按钮（elementFromPoint 命中）');
    await page.click('[data-testid="flow-steer-promote"]');
    await page.waitForSelector('[data-testid="flow-steer-course"]', { timeout: 10000 }).catch(() => {});
    const plC = await ipcRaw('v2:teacherPrefsList', { notebookId: S.C }, cookie);
    const spNow = plC && plC.success && sp && plC.data.prefs.items.find((x) => x.id === sp.id);
    ok(spNow && spNow.lessonScope === null && spNow.status === 'active' && plC.data.prefs.items.every((x) => x.source.kind !== 'sample_reject'), '真点「升为全课」→ 库里这条偏好 lessonScope=null（仍生效）；D2 起 steer 不再产出 sample_reject 提议');
    if (sp) {
      await page.waitForSelector(`[data-testid="pref-${sp.id}"][data-status="active"]`, { timeout: 15000 }).catch(() => {});
      ok(await page.locator(`[data-testid="pref-${sp.id}"][data-status="active"]`).count() === 1, '偏好面板里这条显示为「生效」');
    }

    // ── 样章改动（D2）：改一件 → 列表出现 → 写理由 → 样章通过 → 偏好面板出现 proposed → 真点「采纳」──
    await openCard('会话·样章改动课');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="sample"] [data-testid="flow-edits"]', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="flow-edits"]')?.getAttribute('data-count') === '0', null, { timeout: 15000 }).catch(() => {});
    ok(await page.getAttribute('[data-testid="flow-edits"]', 'data-count') === '0' && S.Gflow.sampleSnapshot && S.Gflow.sampleSnapshot.items.homework, '样章改动课：bootstrap 落样章待审时记了快照；右栏「你改过的 0 件」');
    // 老师在高级模式里改了作业（用页面同一套保存 / 确认接口改；UI 的编辑本身不在本门禁范围）
    {
      const tasks = [{ id: 'h1', type: 'practice', title: '搭建光敏电阻检测电路（老师改：加一张评分表）', description: '按课堂电路图搭建并记录三种光照下的阻值，对照评分表自评', deliverables: '电路照片 + 数据表 + 自评表', estimatedMinutes: 90, knowledgePoints: ['光敏电阻'], evaluationCriteria: ['电路正确', '数据完整', '结论合理'] }];
      const r = await ipc('v2:homeworkSave', { notebookId: S.G, metadata: { lessonNumber: 1, topic: TOPICS[0], theoryHours: 1, practiceHours: 1 }, content: { tasks } }, cookie);
      await ipc('v2:homeworkConfirm', { notebookId: S.G, homeworkId: Number(r.homeworkId) }, cookie);
    }
    ok(await hit('[data-testid="flow-edits-refresh"]') === 'ok', '「你改过的件」刷新按钮 elementFromPoint 命中');
    await page.click('[data-testid="flow-edits-refresh"]');
    await page.waitForSelector('[data-testid="flow-edit-L1:homework"]', { timeout: 15000 }).catch(() => {});
    const editRows = await page.locator('[data-testid="flow-edits"] li').count();
    ok(editRows === 1 && await page.getAttribute('[data-testid="flow-edits"]', 'data-count') === '1' && /第 1 节 作业/.test(await page.textContent('[data-testid="flow-edit-L1:homework"]').catch(() => '')), `改一件（作业）→ 真点「刷新」→ 列表恰好 1 行「第 1 节 作业 · 你改过」（${editRows} 行）`);
    const whySel = '[data-testid="flow-edit-reason-L1:homework"]';
    ok(await hit(whySel) === 'ok', '理由输入框 elementFromPoint 命中');
    await page.click(whySel);
    await page.keyboard.type('作业都要附一张评分表让学生自评', { delay: 15 });
    await page.click('[data-testid="flow-approve"]');
    await page.waitForSelector('[data-testid="flow-approve-modal"]', { timeout: 10000 });
    ok(/改过 1 件，写了理由的 1 条/.test(await page.textContent('[data-testid="flow-approve-edits"]')), '样章通过弹窗写明「你改过 1 件，写了理由的 1 条会记成偏好提议」');
    await page.click('[data-testid="flow-approve-reason"]');
    await page.keyboard.type('样章整体节奏很好', { delay: 15 });
    const pAp = actResp();
    await page.click('[data-testid="flow-approve-go"]');
    const apRes = await pAp;
    const pp = apRes && apRes.data && apRes.data.prefsProposed;
    ok(apRes && apRes.success && pp && pp.added === 2 && pp.edits === 1 && pp.fromEdits.length === 1 && pp.fromEdits[0].item === 'L1:homework', `真点「开始批量」→ 样章通过：改动 1 件、理由 1 条 → 1 条逐件提议 + 1 条「满意在哪」提议${apRes && apRes.success ? '' : ' ← ' + (apRes && apRes.error)}`);
    const plG = await ipcRaw('v2:teacherPrefsList', { notebookId: S.G }, cookie);
    const itemsG = (plG && plG.success && plG.data.prefs.items) || [];
    const pe = itemsG.find((x) => x.text === '作业都要附一张评分表让学生自评');
    const pg = itemsG.find((x) => x.text === '样章整体节奏很好');
    ok(pe && pe.status === 'proposed' && pe.source.kind === 'sample_edit' && pe.stages.join() === 'homework' && pe.lessonScope === null && pg && pg.status === 'proposed' && pg.stages.join() === '*',
      '库里：逐件理由 → proposed（sample_edit、stages=[homework]、不限节）；满意在哪 → proposed（全部环节）');
    if (pe && pg) {
      await page.waitForSelector(`[data-testid="pref-${pe.id}"][data-status="proposed"]`, { timeout: 30000 }).catch(() => {});
      ok(await page.locator(`[data-testid="pref-${pe.id}"][data-status="proposed"]`).count() === 1, `样章通过后（${await page.getAttribute('[data-testid="flow-root"]', 'data-screen').catch(() => '?')} 屏）偏好面板出现这条 proposed`);
      ok(await hit(`[data-testid="pref-adopt-${pe.id}"]`) === 'ok' && await hit(`[data-testid="pref-rewrite-${pe.id}"]`) === 'ok' && await hit(`[data-testid="pref-discard-${pe.id}"]`) === 'ok', '偏好面板里这条提议的「采纳 / 改写 / 丢弃」elementFromPoint 命中');
      await page.click(`[data-testid="pref-adopt-${pe.id}"]`);
      await page.waitForSelector(`[data-testid="pref-${pe.id}"][data-status="active"]`, { timeout: 15000 }).catch(() => {});
      const pl1 = await ipcRaw('v2:teacherPrefsList', { notebookId: S.G }, cookie);
      const now = pl1 && pl1.success && pl1.data.prefs.items.find((x) => x.id === pe.id);
      ok(now && now.status === 'active' && pl1.data.limits.activeCount === 1 && /老师偏好/.test(pl1.data.preview) && pl1.data.preview.includes('作业都要附一张评分表') && await page.locator(`[data-testid="pref-${pe.id}"][data-status="active"]`).count() === 1,
        '真点「采纳」→ 面板里变「生效」、库里 status=active、注入预览含这条（生效 1/10）');
      await page.click(`[data-testid="pref-rewrite-${pg.id}"]`);
      await page.waitForSelector('[data-testid="prefs-rewrite-modal"]', { timeout: 5000 });
      const pm2 = await page.evaluate(() => { const m = document.querySelector('[data-testid="prefs-rewrite-modal-mask"]'); return m ? { body: m.parentElement === document.body, mask: m.classList.contains('v2-modal-mask') } : null; });
      ok(pm2 && pm2.body && pm2.mask && await hit('[data-testid="prefs-rewrite-save"]') === 'ok', '「改写」弹窗 createPortal 挂 body、mask 是 .v2-modal-mask，「保存」命中');
      await page.click('[data-testid="prefs-rewrite-modal-close"]');
      await page.waitForSelector('[data-testid="prefs-rewrite-modal"]', { state: 'detached', timeout: 5000 });
    }

    // ── 验收：只看红黄行数 = red + yellow；红项无通过；黄项一键确认生效 ──
    await openCard('会话·验收课');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="acceptance"] [data-testid="flow-acc-summary"]', { timeout: 20000 });
    let fD = await flowOf(S.D);
    const oc = fD.outcome;
    const rowsN = await page.locator('[data-testid="flow-acc-row"]').count();
    ok(rowsN === oc.red.length + oc.yellow.length && oc.red.includes('L2:quiz') && oc.yellow.includes('L1:quiz'), `「只看红黄」行数 ${rowsN} = red ${oc.red.length} + yellow ${oc.yellow.length}（第 2 节空测验红、第 1 节单题测验黄）`);
    const redPass = await page.locator('[data-testid="flow-acc-row"][data-color="red"] [data-testid="flow-acc-pass"]').count();
    ok(oc.red.length > 0 && redPass === 0, `红项 ${oc.red.length} 行，没有一个「通过」按钮`);
    ok(/整课已生成/.test(await page.textContent('[data-testid="flow-ra-text"]')), '等待态文案对齐 accept');
    await noHScroll('验收');
    await shot('flow-4-acceptance.png');
    ok(oc.cells['L1:video'].color === 'yellow' && oc.cells['L1:video'].pendingConfirm && oc.unreviewed.includes('L1:video') && await page.getAttribute('[data-testid="flow-acc-row"][data-key="L1:video"]', 'data-reviewed') === 'false', '黄项（第 1 节微课新草稿）确认前：待确认、未复核');
    ok(await hit('[data-testid="flow-acc-yellow-all"]') === 'ok', '「我看过了，全部确认」elementFromPoint 命中');
    const pAcc = actResp();
    await page.click('[data-testid="flow-acc-yellow-all"]');
    const accRes = await pAcc;
    await page.waitForFunction(() => document.querySelector('[data-testid="flow-acc-row"][data-key="L1:video"]')?.getAttribute('data-reviewed') === 'true', null, { timeout: 15000 }).catch(() => {});
    fD = await flowOf(S.D);
    const vids = (await ipc('artifact:list', { notebookId: S.D }, cookie)).filter((a) => a.type === 'video_prompt' && a.status !== 'deleted');
    const draftNow = vids.find((a) => Number(a.id) === S.Dvideo);
    ok(accRes && accRes.success && !accRes.data.acceptFailures && accRes.data.executedEffects.includes('confirmDraft') && draftNow && draftNow.confirmed === true && fD.outcome.yellow.every((k) => fD.outcome.cells[k].reviewed && !fD.outcome.cells[k].pendingConfirm) && !fD.outcome.unreviewed.includes('L1:video') && await page.getAttribute('[data-testid="flow-acc-row"][data-key="L1:video"]', 'data-reviewed') === 'true',
      '黄项一键确认生效：第 1 节微课新草稿经 v2:confirmMicroVideo 确认（库里 confirmed）、outcome 黄项全部已复核、行上显示「已看过」');
    const fin = await page.locator('[data-testid="flow-acc-finish"]').isDisabled();
    ok(fin, '还有红项 →「结束验收」禁用（H11：无红 + 全已复核才可结束）');
    await page.click('[data-testid="flow-acc-all"]');
    await page.waitForSelector('[data-testid="flow-acc-matrix"]', { timeout: 5000 });
    ok(await page.locator('[data-testid="flow-acc-matrix"] tbody tr').count() === ROWS.length && await page.locator('[data-testid="flow-acc-matrix"] .flow-cell').count() === ROWS.length * 6, '「看全部」= 节 × 产物矩阵（2 × 6 格）');
    await page.click(`[data-testid="flow-cell-L2:quiz"]`);
    await page.waitForSelector('[data-testid="flow-steer-modal"]', { timeout: 5000 });
    ok(await page.evaluate(() => document.querySelector('[data-testid="flow-steer-modal-mask"]')?.parentElement === document.body), '点红格子 → 处理弹窗（挂 body）：去高级模式看 / 直接重做 / 一句话改');
    await page.click('[data-testid="flow-steer-modal-drill"]');
    await page.waitForSelector('[data-testid="flow-adv-banner"]', { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-quiz"]')?.getAttribute('aria-selected') === 'true', null, { timeout: 15000 }).catch(() => {});
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-root"]')?.getAttribute('data-lesson') === '2', null, { timeout: 15000 }).catch(() => {});
    ok(await page.getAttribute('[data-testid="wb-product-quiz"]', 'aria-selected') === 'true' && await page.getAttribute('[data-testid="wb-root"]', 'data-lesson') === '2', '下钻到高级模式第 2 节测验');
    await page.click('[data-testid="flow-back-to-flow"]');
    await page.waitForSelector('[data-testid="flow-root"][data-screen="acceptance"]', { timeout: 15000 });

    // D2：验收里对一件点「重做…」→ 弹窗里真键入一句话 → activity=rework；写成该节该件的生效偏好；弹窗里「升为全课」
    await page.waitForSelector('[data-testid="flow-acc-row"][data-key="L2:quiz"] [data-testid="flow-acc-steer"]', { timeout: 15000 });
    await page.click('[data-testid="flow-acc-row"][data-key="L2:quiz"] [data-testid="flow-acc-steer"]');
    await page.waitForSelector('[data-testid="flow-steer-modal"] [data-testid="flow-steer-text"]', { timeout: 5000 });
    await page.click('[data-testid="flow-steer-modal"] [data-testid="flow-steer-text"]');
    await page.keyboard.type('题目全部改成情境题', { delay: 15 });
    ok(await hit('[data-testid="flow-steer-modal"] [data-testid="flow-steer-submit"]') === 'ok', '验收「重做…」弹窗里的「按这句话重做」elementFromPoint 命中');
    const pAccSteer = actResp();
    // Force the polling order which previously unmounted the open correction.
    // The preference write, subsequent promotion, and database read stay real.
    const failureRead = '**/api/ipc/*courseFlowGet';
    let stoppedFrame = false;
    const deliverStopped = async route => {
      const response = await route.fetch();
      const body = await response.json();
      const flow = body.__result?.data?.flow;
      if (Number(flow?.notebookId) === Number(S.D)) {
        flow.status = 'failed';
        flow.outcome = null;
        flow.activity = null;
        stoppedFrame = true;
      }
      await route.fulfill({response, json:body});
    };
    await page.route(failureRead, deliverStopped);
    await page.click('[data-testid="flow-steer-modal"] [data-testid="flow-steer-submit"]');
    const accSteer = await pAccSteer;
    const asp = accSteer && accSteer.data && accSteer.data.steerPref;
    ok(accSteer && accSteer.success && accSteer.data.flow.activity && accSteer.data.flow.activity.kind === 'rework' && accSteer.data.flow.activity.args.item === 'L2:quiz' && asp && asp.text === '题目全部改成情境题' && JSON.stringify(asp.lessonScope) === '[2]' && asp.stages.join() === 'quiz' && asp.status === 'active',
      `验收里对第 2 节测验点 steer → 真键入 → activity=rework；这句话写成第 2 节测验的生效偏好${accSteer && accSteer.success ? '' : ' ← ' + (accSteer && accSteer.error)}`);
    await page.waitForSelector('[data-testid="flow-steer-modal"] [data-testid="flow-steer-promote"]', { timeout: 10000 }).catch(() => {});
    ok(await page.locator('[data-testid="flow-steer-modal"]').count() === 1 && await hit('[data-testid="flow-steer-modal"] [data-testid="flow-steer-promote"]') === 'ok', '写成偏好后弹窗不关，给「升为全课」（命中）');
    await page.click('[data-testid="flow-steer-modal"] [data-testid="flow-steer-promote"]');
    await page.waitForSelector('[data-testid="flow-steer-modal"] [data-testid="flow-steer-course"]', { timeout: 10000 }).catch(() => {});
    ok(stoppedFrame && await page.getByTestId('flow-root').getAttribute('data-screen') === 'stopped', '后台先返回失败且没有验收快照，原意见仍可升为全课');
    await page.unroute(failureRead, deliverStopped);
    const plD = await ipcRaw('v2:teacherPrefsList', { notebookId: S.D }, cookie);
    const dNow = plD && plD.success && asp && plD.data.prefs.items.find((x) => x.id === asp.id);
    ok(dNow && dNow.lessonScope === null && dNow.stages.join() === 'quiz', '真点「升为全课」→ 库里 lessonScope=null（之后各节测验都带上；不重做其它节）');
    await page.click('[data-testid="flow-steer-modal-close"]');
    await openCard('会话·卡片入口课');
    const otherPrefs = await ipcRaw('v2:teacherPrefsList', {notebookId:S.E}, cookie);
    ok(await page.getByTestId('flow-steer-modal').count() === 0 &&
      otherPrefs.success && !otherPrefs.data.prefs.items.some(item => item.id === asp.id),
      '切换到另一门课后，之前的修改弹窗和已保存偏好不会串课');

    ok(errors.length === 0, `全程无未捕获 JS 错误${errors.length ? '（' + errors.slice(0, 3).join(' | ') + '）' : ''}`);
    await bctx.close();
  } catch (e) {
    fail++;
    console.log('  ✗ 门禁自身异常：' + (e && e.message || e));
    console.log(logs.slice(-2000));
  } finally {
    if (browser) await browser.close().catch(() => {});
    child.kill();
  }
  console.log(`\n[verify-ui-flow-v1] ${pass} 过 / ${fail} 败 · 截图：${OUT}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
