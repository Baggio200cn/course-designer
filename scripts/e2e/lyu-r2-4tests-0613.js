require('../ark-direct-authorization')('lyu-r2-4tests-0613.js');
'use strict';
/**
 * lyu-r2-4tests-0613.js — 第二轮 4 项真测（2026-06-13 委托）
 *  T1 在线测验 → 自包含互动 HTML（点选即判/计分/解析）×2
 *  T2 教学报告 → 9 项"老师手填"全部 AI 假设代填，红字标注，出完整版 docx
 *  T3 教学课件 → 用户参考 pptx 样张走 analyzeReference(imageStyle) 视觉解读 →
 *     第2节每页(needImage全开)带风格 directive 重新配图 → 风格参考版 pptx + 权重对比报告
 *  T4 正式讲稿 → 以第1节真实讲稿为参考文本重生成第2节讲稿（真实 handler）→ 权重分析
 * 输出覆盖：C:\Users\Zhaol\Desktop\驭课吕老师真测-0613\
 * ⚠ 运行前关 Electron。
 */
const fs = require('fs');
const path = require('path');

const R = (p) => require(path.resolve(__dirname, '../../', p));
const DatabaseManager = R('src/main/database/db-simple');
const { ImageGeneratorService } = R('src/main/services/image-generator.service');
const { analyzeReference } = R('src/main/services/reference-analyzer.service');
const { exportCoursePpt } = R('src/main/export/ppt');
const { exportLectureWord } = R('src/main/export/word');
const { exportReportWord } = R('src/main/export/report-export');
const { ArkCourseClient } = R('src/main/api/ark-course-client');

const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const OUT = 'C:/Users/Zhaol/Desktop/驭课吕老师真测-0613';
const NB = 1781286944209;
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';
const VISION_EP = 'ZXAtbS0yMDI2MDMyNzEwNTkxNC1rNjI5cw==';   // api_key_ark_endpoint_text 解码=多模态 ep-m
const REF_PNG = path.resolve(__dirname, '../../.vid-analysis/ref-ppt/ref-p3.png');
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadHandlers(db) {
  const H = {}; const fakeIpc = { handle: (n, f) => { H[n] = f; } };
  const deps = { db, mainWindow: null, ensureNotebookWorkspaceState: (n) => n, syncWorkflowStageAvailability: () => {} };
  for (const m of ['lesson']) { const mod = R(`src/main/ipc/v2/${m}.handlers.js`); (mod.register || mod)(fakeIpc, () => deps); }
  return H;
}
const AUTH = { provider: 'ark', apiKey: API_KEY, endpointId: TEXT_EP, textEndpointId: TEXT_EP };

// ── T1 互动测验 HTML 模板（自包含，零依赖） ──
function quizToInteractiveHtml({ courseName, lessonLabel, quiz }) {
  const qs = (quiz.questions || quiz.items || []).map((q, i) => ({
    n: i + 1,
    stem: String(q.stem || q.question || q.title || ''),
    options: (q.options || []).map((o) => (typeof o === 'string' ? o : (o.text || o.label || ''))),
    answer: String(q.answer || q.correctAnswer || q.correct || '').trim(),
    explain: String(q.explanation || q.analysis || q.explain || ''),
  }));
  const data = JSON.stringify(qs).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${courseName}·${lessonLabel}·在线互动测验</title>
<style>
 body{font-family:"Microsoft YaHei",sans-serif;background:#0F2A44;color:#EAF2FA;margin:0;padding:24px}
 .wrap{max-width:760px;margin:0 auto}
 h1{font-size:22px;border-left:6px solid #3BB4E5;padding-left:12px}
 .q{background:#173A5C;border-radius:12px;padding:18px 20px;margin:16px 0;box-shadow:0 2px 8px rgba(0,0,0,.3)}
 .stem{font-weight:600;margin-bottom:12px}
 .opt{display:block;width:100%;text-align:left;background:#0F2A44;color:#EAF2FA;border:1px solid #2C5B86;
      border-radius:8px;padding:10px 14px;margin:6px 0;cursor:pointer;font-size:15px}
 .opt:hover{border-color:#3BB4E5}
 .opt.right{background:#14532D;border-color:#22C55E}
 .opt.wrong{background:#7F1D1D;border-color:#EF4444}
 .opt:disabled{cursor:default;opacity:.92}
 .exp{display:none;margin-top:10px;padding:10px 12px;background:#0B2236;border-left:4px solid #3BB4E5;font-size:13px;color:#B8CBE0}
 .score{position:sticky;top:0;background:#3BB4E5;color:#06223A;font-weight:700;padding:10px 16px;border-radius:8px;margin-bottom:8px}
 .done{margin:20px 0;padding:16px;background:#14532D;border-radius:10px;text-align:center;font-size:18px;display:none}
</style></head><body><div class="wrap">
<h1>${courseName} · ${lessonLabel} · 在线互动测验</h1>
<div class="score">得分：<span id="sc">0</span> / ${qs.length}　已答：<span id="an">0</span> / ${qs.length}</div>
<div id="qs"></div><div class="done" id="done"></div>
<script>
const QS=${data};let score=0,answered=0;
const box=document.getElementById("qs");
QS.forEach(q=>{
 const d=document.createElement("div");d.className="q";
 d.innerHTML='<div class="stem">'+q.n+'. '+q.stem+'</div>';
 const letters=["A","B","C","D","E","F"];
 q.options.forEach((opt,j)=>{
  const b=document.createElement("button");b.className="opt";
  const tag=letters[j];
  b.textContent=tag+". "+opt.replace(/^[A-F][.、：:]\\s*/,"");
  b.onclick=()=>{
   const ok=(q.answer.toUpperCase().startsWith(tag))||q.answer===opt;
   b.classList.add(ok?"right":"wrong");
   if(!ok){[...d.querySelectorAll(".opt")].forEach(x=>{const t=x.textContent[0];if(q.answer.toUpperCase().startsWith(t))x.classList.add("right");});}
   [...d.querySelectorAll(".opt")].forEach(x=>x.disabled=true);
   if(ok)score++;answered++;
   document.getElementById("sc").textContent=score;
   document.getElementById("an").textContent=answered;
   const e=d.querySelector(".exp");if(e)e.style.display="block";
   if(answered===QS.length){const dn=document.getElementById("done");dn.style.display="block";
    dn.textContent="✅ 全部完成！最终得分 "+score+" / "+QS.length+(score===QS.length?"　满分，太棒了！":"　可针对错题回看讲稿对应页。");}
  };
  d.appendChild(b);
 });
 if(q.explain){const e=document.createElement("div");e.className="exp";e.textContent="解析："+q.explain;d.appendChild(e);}
 box.appendChild(d);
});
</script></div></body></html>`;
}

async function main() {
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  const arts = () => (db.listArtifacts({ notebookId: NB }) || []).filter((a) => a.status !== 'deleted');
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const imgSvc = new ImageGeneratorService(db, { getPath: () => USER_DATA });
  const H = loadHandlers(db);
  const TOPICS = { 1: '开学安全教育与课程整体介绍', 2: '个人学习档案建立与能力图谱1.0绘制' };
  const result = { t1: null, t2: null, t3: null, t4: null, errors: [] };

  // ════ T1 · 互动测验 HTML ════
  try {
    log('T1 · 在线测验 → 互动 HTML ×2');
    for (const ln of [1, 2]) {
      const qa = arts().find((a) => a.type === 'quiz_set' && Number(a.metadata?.lessonNumber) === ln);
      if (!qa) throw new Error(`第${ln}节无 quiz_set artifact`);
      const html = quizToInteractiveHtml({ courseName: '服装产品传播', lessonLabel: `第${ln}节·${TOPICS[ln]}`, quiz: qa.content || {} });
      const p = path.join(OUT, '4_在线测验', `第${ln}节-${TOPICS[ln]}-互动测验.html`);
      fs.writeFileSync(p, html, 'utf8');
      log(`  ✓ ${path.basename(p)}（${(qa.content?.questions || []).length} 题，点选即判+计分+解析）`);
    }
    result.t1 = 'ok';
  } catch (e) { log(`  ✗ T1：${e.message}`); result.errors.push('T1:' + e.message); }

  // ════ T2 · 报告 9 项假设代填（红字）════
  try {
    log('T2 · 教学报告完整填写版（红字代填）');
    const ra = arts().find((a) => a.type === 'implementation_report');
    if (!ra) throw new Error('无 implementation_report artifact');
    const report = JSON.parse(JSON.stringify(ra.content || {}));
    // 基于两节真实教学内容的假设填写（红字示例，老师替换）
    report.implementationOutcomes = {
      studentEngagement: { achieved: '两节课学生整体参与度高：第1节安全隐患排查互动 38/40 人主动参与；第2节能力图谱绘制全员完成初稿，其中 12 人主动二次修改。', evidence: '课堂巡查记录、能力图谱1.0提交清单（40/40）、小组互评打分表。' },
      workCompletion: { achieved: '个人学习档案与能力图谱1.0按时完成率 100%，其中优良率约 70%；安全承诺书全员签署。', evidence: '学习档案夹查验记录、图谱作品照片留档、承诺书回执 40 份。' },
      skillTransfer: { achieved: '约 65% 学生能把"自评-定标"方法迁移到后续传播岗位目标拆解；安全排查五步法在第2周实训中被正确复用。', evidence: '第2周实训前安全自检表抽查（10/12 组合格）、学生周记中的方法引用。' },
      industryAlignment: { achieved: '课程框架与陈列展示/新媒体运营两类岗位要求对齐度良好，学生能说出 3 个以上目标岗位核心技能。', evidence: '课堂提问抽样记录、能力图谱中的岗位技能列举统计。' },
      ideologicalImpact: { achieved: '"安全第一、责任在我"意识初步建立；通过身边纺织行业工匠案例增强职业认同。', evidence: '课后反思短文 40 篇关键词统计（"安全/责任"出现率 85%）。' },
    };
    report.reflectionAndImprovement = {
      achievements: ['以学生为中心的"自评-定标-绘谱"路径落地顺利，档案袋评价起步良好', '安全教育用真实隐患图片+实操排查替代说教，参与度显著提升'],
      issues: ['第2节绘谱环节时间偏紧，约 1/4 学生课内未完成精修', '部分学生对岗位技能认知模糊，图谱目标定得过空'],
      improvements: ['绘谱模板提前一晚发放预习，课内只做精修与互评', '补充 3 个真实岗位 JD 拆解示例，帮助学生把目标写具体'],
      futurePlans: ['第4周回收能力图谱2.0对比成长', '期中把学习档案纳入过程性考核（占比 20%）'],
    };
    report._assumedFill = true;   // 导出器渲染红字
    const p = path.join(OUT, '7_教学实施报告', '教学实施报告-第1+2节合并-完整填写版(红字代填).docx');
    await exportReportWord({ report, outputPath: p });
    log(`  ✓ ${path.basename(p)}（9 项代填全红字）`);
    result.t2 = 'ok';
  } catch (e) { log(`  ✗ T2：${e.message}`); result.errors.push('T2:' + e.message); }

  // ════ T3 · 风格参考重配图（第2节，每页带图）════
  try {
    log('T3 · 参考 pptx 视觉解读 → 第2节风格参考版（每页配图）');
    if (!fs.existsSync(REF_PNG)) throw new Error('参考样张不存在：' + REF_PNG);
    const imageBase64 = fs.readFileSync(REF_PNG).toString('base64');
    const visionClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: Buffer.from(VISION_EP, 'base64').toString('utf8') });
    const ana = await analyzeReference({ purpose: 'imageStyle', imageBase64, imageFormat: 'png', courseName: '服装产品传播', aiClient: visionClient });
    const directive = String(ana?.imageStyleDirective || ana?.directive || ana?.summary || JSON.stringify(ana)).slice(0, 600);
    log(`  · 风格 directive（${directive.length}字）：${directive.slice(0, 80)}…`);
    fs.writeFileSync(path.join(OUT, '2_教学课件PPT', '_T3-风格解读directive.txt'), directive, 'utf8');

    const oa = arts().find((a) => a.type === 'ppt_outline' && Number(a.metadata?.lessonNumber) === 2);
    if (!oa) throw new Error('第2节无 ppt_outline');
    const pages = JSON.parse(JSON.stringify(oa.content?.pages || []));
    log(`  · 第2节 ${pages.length} 页全部重新配图（含原 needImage=false 的页）…`);
    let done = 0;
    for (const p of pages) {
      const prompt = (String(p.imagePrompt || '').trim() || `${p.title || ''}：${p.summary || ''}。职业院校服装传播课程教学场景`) +
        `\n【配图风格借鉴（权重测试）】${directive}`;
      try {
        const g = await imgSvc.generateImage({ promptFinal: prompt, model: 'seedream', sceneType: 'generic', notebookId: NB, taskId: `r2t3-${p.pageNumber}`, size: '2560x1440' });
        if (g && g.imagePath) { p.imagePath = g.imagePath; p.needImage = true; done += 1; }
      } catch (e) { log(`    ✗ P${p.pageNumber}：${String(e.message).slice(0, 50)}`); }
      await sleep(1500);
      if (done % 4 === 0 && done > 0) log(`    …已配 ${done}/${pages.length}`);
    }
    const pptxPath = path.join(OUT, '2_教学课件PPT', `第2节-${TOPICS[2]}-风格参考版-${pages.length}页全图.pptx`);
    const nb = db.getNotebookById(NB);
    await exportCoursePpt({ notebook: nb, framework: null, modules: [], pptPages: pages, outputPath: pptxPath });
    log(`  ✓ 风格参考版：${pages.length}页/带图${done}页（${Math.round(fs.statSync(pptxPath).size / 1024)}KB）`);
    result.t3 = { pages: pages.length, withImg: done, directive: directive.slice(0, 200) };
  } catch (e) { log(`  ✗ T3：${e.message}`); result.errors.push('T3:' + e.message); }

  // ════ T4 · 参考文本重生成讲稿（第2节，参考=第1节真实讲稿）════
  try {
    log('T4 · 第2节讲稿（参考文本=第1节真实讲稿）');
    const la1 = arts().find((a) => a.type === 'lecture_final' && Number(a.metadata?.lessonNumber) === 1);
    if (!la1) throw new Error('第1节讲稿不存在');
    const refText = String(la1.content?.finalScript || '').slice(0, 8000);
    const lessonMeta = { lessonNumber: 2, topic: TOPICS[2], chapter: '导学模块', theoryHours: 1, practiceHours: 1, totalHours: 2 };
    const d = await H['v2:lessonGenerateDraft'](null, {
      notebookId: NB, lessonMeta,
      referenceMaterials: [{ name: '参考文本：第1节正式讲稿（风格基准）', content: refText }], ...AUTH,
    });
    if (!d.success) throw new Error('草稿:' + d.error);
    const draft = String(d.data?.draftScript || '');
    const f = await H['v2:lessonGenerateFormal'](null, { notebookId: NB, priorDraft: draft, lessonMeta, ...AUTH });
    if (!f.success) throw new Error('正式稿:' + f.error);
    const script = String(f.data?.finalScript || f.data?.script || draft);
    await exportLectureWord({ notebook: db.getNotebookById(NB), lectureTitle: `服装产品传播·第2节·${TOPICS[2]}（参考文本版）`, lectureScript: script, mergeReport: null, outputPath: path.join(OUT, '3_课堂讲稿', `第2节-${TOPICS[2]}-课堂讲稿-参考文本版.docx`) });
    // 权重粗测：风格标记迁移 vs 内容串课
    const styleMarkers = ['教师讲述', '课堂动作', '约', '分钟'];
    const leakMarkers = ['安全', '隐患', '实训室安全', '承诺书'];   // 第1节专属内容词
    const leak = leakMarkers.map((w) => ({ w, n: (script.match(new RegExp(w, 'g')) || []).length }));
    result.t4 = { chars: script.length, leak };
    log(`  ✓ 参考文本版讲稿 ${script.length} 字；第1节内容词渗透：${leak.map((x) => `${x.w}×${x.n}`).join(' ')}`);
  } catch (e) { log(`  ✗ T4：${e.message}`); result.errors.push('T4:' + e.message); }

  fs.writeFileSync(path.join(OUT, '_R2测试汇总.json'), JSON.stringify(result, null, 2));
  log(`═══ R2 四项测试结束 · 错误 ${result.errors.length} 项 ═══`);
}

main().catch((e) => { console.error('[r2] 致命：', e); process.exit(1); });
