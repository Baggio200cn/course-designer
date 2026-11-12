#!/usr/bin/env node
'use strict';
/**
 * gen-job-channels.js — 扫出"会调 AI / 出图 / 出视频 / 编排多步"的 IPC 通道，生成任务台通道清单（批 3 · 2026-09-07）
 *
 * 铁律 5：描述代码现状的清单只许脚本生成。哪些通道该进任务台不是拍脑袋列的：
 *   handler 正文里出现 AI 客户端 / 出图服务 / 视频服务 / 管线 / 进程内编排（invokeHandler）任一标记 → 长通道。
 * 产物：src/main/jobs/job-channels.json（server.js 读它决定哪些通道"登记即回单号"）。
 *
 * 用法：node scripts/gen-job-channels.js          # 写文件
 *       node scripts/gen-job-channels.js --check  # 只比对，漂移退出码 1（进 verify:gate）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'src/main/jobs/job-channels.json');

// 标记：出现即认定为长通道（AI / 出图 / 视频 / 管线 / 编排）
const MARKERS = [
  /\bgenerateSlideGif\b/,
  /\bcreateAiClient\b/, /\bpickAiClient\b/, /\bresolveProviderConfig\b/, /\bcreateAiClientByConfig\b/, /\baiClient\b/,
  /\bimageGeneratorService\b/, /\bvideoGeneratorService\b/, /\binfographicCardService\b/, /\bgenerateImage\w*\(/,
  /ppt-pipeline|runPptPipeline|pptPipeline/, /\bformal-generator\b|generateFormal\(/, /\bwithQualityRetry\b/,
  /\bcreateEmbeddingClient\b|material-index\.service/, /\binvokeHandler\(/, /\bfilterByRelevance\b/, /v2Runtime\.generate\w*\(/, /\bextractWebText\b|web-extractor/, /\breviewLecture\w*\(|batch-review\.service/,
];
// 明确排除：读状态 / 取消 / 保存 / 纯确定性的，即使正文里碰到标记也不进（例如只是 typeof 判断）
const EXCLUDE = new Set(['v2:autoPathStatus', 'v2:autoPathCancel', 'v2:autoPathPlan', 'v2:autoPathStart', 'v2:autoPathRun', 'system:getAiHealth',
  'v2:batchRun', 'v2:batchRunStart', 'v2:batchRunStatus', 'v2:batchRunCancel',
  'v2:imageBatchRun', 'v2:imageBatchRunStart', 'v2:imageBatchRunStatus', 'v2:imageBatchRunCancel',   // 2026-09-27 配图运行单同上   // 2026-09-27 批量运行单：由 batchRunStart 登记（同目标直达），不走 HTTP 自动投单
  'v2:courseFlowGet', 'v2:courseFlowOpen', 'v2:courseFlowIntakeCheck', 'v2:courseFlowAct', 'v2:courseFlowTimeline', 'v2:courseFlowStep', 'v2:normPackList', 'v2:normPackApply', 'v2:normPackUpgrade', 'v2:teacherPrefsList', 'v2:teacherPrefsSave',   // 2026-09-30 D1 老师偏好：秒级读写、零 AI；2026-09-30 C3 学校规范包：秒级读写、零 AI；2026-09-29 课程会话：秒级读写（Act 会进程内调确认类 handler，扫描器会误判为长通道）；段单 Step 由 Act / 自愈登记，不经 HTTP 自动投单
  'v2:openSearchForGap', 'infocard:getTemplate', 'infocard:saveTemplate', 'workspace:getNotebookRoot']);   // 误报：只是提到名字或是打开外链/读模板
// 明确包含：目标直达本身是多步编排，必须作为一张单跑在 Worker 里
const INCLUDE = new Set(['v2:quizLessonBatchStep', 'v2:homeworkLessonBatchStep']);   // 2026-09-08 批量整节：由 setStepImpl 工厂生成，handle 体里看不到 invokeHandler 标记，显式包含   // 目标直达：v2:autoPathStart 在 API 进程里自己登记 v2:autoPathRun 这张单（handler 内做前置检查），不经 HTTP 层

function walk(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p); } return out; }

function scan() {
  const files = walk(path.join(ROOT, 'src/main/ipc')).filter((f) => !/[\\/]_/.test(path.basename(f)));
  const found = new Map(); // channel → { file, markers }
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const re = /ipcMain\.handle\(\s*(['"`])([^'"`]+)\1/g;
    const spans = [];
    let m;
    while ((m = re.exec(src))) spans.push({ channel: m[2], start: m.index });
    for (let i = 0; i < spans.length; i++) {
      const body = src.slice(spans[i].start, i + 1 < spans.length ? spans[i + 1].start : src.length);
      const hits = MARKERS.filter((r) => r.test(body)).map((r) => r.source.slice(0, 24));
      const ch = spans[i].channel;
      if ((hits.length && !EXCLUDE.has(ch)) || INCLUDE.has(ch)) found.set(ch, { file: path.relative(ROOT, f).replace(/\\/g, '/'), markers: hits.slice(0, 3) });
    }
  }
  const channels = [...found.keys()].sort();
  return { generatedBy: 'scripts/gen-job-channels.js', note: '任务台通道：登记即回单号，由 Worker 领单执行。由脚本从 handler 正文扫出，勿手改；改标记规则请改脚本。', count: channels.length, channels, detail: Object.fromEntries(channels.map((c) => [c, found.get(c)])) };
}

const out = scan();
const text = JSON.stringify(out, null, 2) + '\n';
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== text) { console.log(`✗ ${path.relative(ROOT, OUT)} 已漂移（请重跑 gen-job-channels.js）`); process.exit(1); }
  console.log(`✓ ${path.relative(ROOT, OUT)} 无漂移（${out.count} 个通道）`);
} else {
  fs.writeFileSync(OUT, text, 'utf8');
  console.log(`✓ 写入 ${path.relative(ROOT, OUT)}：${out.count} 个通道`);
  for (const c of out.channels) console.log('  · ' + c + '  ← ' + out.detail[c].file + '  [' + out.detail[c].markers.join(', ') + ']');
}
