require('../ark-direct-authorization')('v450-ch2-finish-quiz-hw.js');
'use strict';
/**
 * v450-ch2-finish-quiz-hw.js — 补齐 quiz_set/homework_set 落库（解锁 report 的最后两块）
 * 教训（写进日志 D7）：v2:quizGenerate/v2:homeworkGenerate 只生成不落库，落库靠 v2:*Save——
 *   批量脚本漏了 Save，导致 UI 阶段卡不解锁。此脚本：
 *   测验=从已导出 HTML 的 QUESTIONS 无损回收 → quizSave → quizConfirm（文件不变，DB=文件）
 *   作业=重新 homeworkGenerate → homeworkSave → homeworkConfirm → 重导出 Word 替换旧文件（DB=文件）
 * ⚠ 运行前必须关闭 Electron。
 */
const fs = require('fs');
const path = require('path');
const R = (p) => require(path.resolve(__dirname, '../../', p));
const DatabaseManager = R('src/main/database/db-simple');
const { computeUnlockedStages } = R('src/main/v2/contracts');
const { exportHomeworkWord } = R('src/main/export/homework-word');

const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const QUIZ_DIR = 'C:/Users/Zhaol/Desktop/v4.5.0版本测试集/合格素材/5_在线测验';
const HW_DIR = 'C:/Users/Zhaol/Desktop/v4.5.0版本测试集/合格素材/6_课后作业';
const API_KEY = require('../dev-api-key').devApiKey();
const TEXT_EP = 'ep-20260429110329-cgh4p';
const COURSE = '机器视觉技术（第2章·光学与成像基础）';
const TOPICS = {
  1: '针孔成像与透镜成像·工业光源四大金刚', 2: '明暗场与光源颜色·镜头焦距选型与三角平衡',
  3: '工业相机与传感器·实训三相机参数实操', 4: '实训一·四种光源打光对比实验', 5: '实训二·镜头选型计算器',
};
const AUTH = { provider: 'ark', apiKey: API_KEY, endpointId: TEXT_EP, textEndpointId: TEXT_EP };
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadHandlers(db) {
  const H = {};
  const fakeIpc = { handle: (name, fn) => { H[name] = fn; } };
  const deps = { db, mainWindow: null, ensureNotebookWorkspaceState: (n) => n, syncWorkflowStageAvailability: () => {} };
  for (const mod of ['quiz', 'homework']) { const m = R(`src/main/ipc/v2/${mod}.handlers.js`); (m.register || m)(fakeIpc, () => deps); }
  return H;
}

async function main() {
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  const raw = JSON.parse(fs.readFileSync(db.dbPath, 'utf8'));
  const nb = (raw.notebooks || []).filter((n) => String(n.name || '').startsWith('机器视觉技术')).sort((a, b) => b.id - a.id)[0];
  const NB = Number(nb.id);
  const H = loadHandlers(db);
  log(`✓ NB=${NB}`);

  // ── 测验：HTML 回收 → save → confirm ──
  for (let ln = 1; ln <= 5; ln++) {
    const f = fs.readdirSync(QUIZ_DIR).find((x) => x.startsWith(`第${ln}节`) && x.endsWith('.html'));
    const t = fs.readFileSync(path.join(QUIZ_DIR, f), 'utf8');
    const m = t.match(/var QUESTIONS = (\[[\s\S]*?\]);\n/);
    if (!m) throw new Error(`L${ln} HTML 未匹配 QUESTIONS`);
    const qs = JSON.parse(m[1]).map(({ n, ...q }) => q);
    const s = await H['v2:quizSave'](null, { notebookId: NB, metadata: { lessonNumber: ln, topic: TOPICS[ln] }, content: { questions: qs } });
    if (!s.success) throw new Error(`L${ln} quizSave: ${s.error}`);
    const c = await H['v2:quizConfirm'](null, { notebookId: NB, quizId: s.data.quizId });
    log(`  ✓ 测验 L${ln}：回收 ${qs.length} 题 → 落库+确认（${c.success ? 'ok' : c.error}）`);
  }

  // ── 作业：重生成 → save → confirm → 重导出替换 ──
  for (let ln = 1; ln <= 5; ln++) {
    let g = null;
    for (let att = 1; att <= 3 && !(g && g.success); att++) {
      g = await H['v2:homeworkGenerate'](null, { notebookId: NB, lessonNumber: ln, ...AUTH }).catch((e) => ({ success: false, error: e.message }));
      if (!g.success) { log(`  ⏳ 作业 L${ln} 第${att}次: ${String(g.error).slice(0, 50)}`); await sleep(30000); }
    }
    if (!g.success) throw new Error(`L${ln} homeworkGenerate 耗尽: ${g.error}`);
    const hwSet = g.data?.homeworkSet || g.data?.homework || g.data;
    const s = await H['v2:homeworkSave'](null, { notebookId: NB, metadata: { lessonNumber: ln, topic: TOPICS[ln] }, content: hwSet });
    if (!s.success) throw new Error(`L${ln} homeworkSave: ${s.error}`);
    const c = await H['v2:homeworkConfirm'](null, { notebookId: NB, homeworkId: s.data.homeworkId });
    const meta = { courseName: COURSE, lessonNumber: ln, topic: TOPICS[ln] };
    await exportHomeworkWord({ homeworkSet: hwSet, meta, version: 'student', outputPath: path.join(HW_DIR, `第${ln}节-作业-学生版.docx`) });
    await exportHomeworkWord({ homeworkSet: hwSet, meta, version: 'teacher', outputPath: path.join(HW_DIR, `第${ln}节-作业-教师版.docx`) });
    log(`  ✓ 作业 L${ln}：${(hwSet?.tasks || []).length} 道 → 落库+确认（${c.success ? 'ok' : c.error}）+ Word 重导出`);
    await sleep(3000);
  }

  // ── 最终解锁重算 ──
  const unlocked = computeUnlockedStages(db.listArtifacts({ notebookId: NB }));
  db.upsertWorkflowState(NB, { currentStage: unlocked[unlocked.length - 1] || 'schedule', unlockedStages: unlocked });
  db.updateNotebook(NB, { currentStage: unlocked[unlocked.length - 1] || 'schedule' });
  log(`═══ 完成 · unlocked: ${JSON.stringify(unlocked)} ═══`);
}
main().catch((e) => { console.error('收尾失败：', e.message); process.exit(1); });
