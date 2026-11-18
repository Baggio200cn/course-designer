require('../ark-direct-authorization')('v2-lecture-l2-with-urls.js');
// L2 讲稿 v2: 接入 web-extractor 抓 URL + 增加字数到 8800+
'use strict';
const fs = require('fs');
const path = require('path');
const { extractFromUrl } = require('../../src/main/services/web-extractor.service');
const { ArkCourseClient } = require('../../src/main/api/ark-course-client');
const { exportLectureWord } = require('../../src/main/export/word');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20';
const DOCX_OUT = path.join(OUT_DIR, '04-课堂讲稿-L2-v2.docx');
const URLS_LOG = path.join(OUT_DIR, '_L2-lecture-urls-extracted.txt');

// 我（老师）选的 3 个素材网址 — 关于服装传播 / 时尚营销 / 广告发展史
const TEACHER_PICKED_URLS = [
  'https://zh.wikipedia.org/zh-cn/%E6%9C%8D%E8%A3%85',           // 服装词条（含历史演进）
  'https://zh.wikipedia.org/zh-cn/%E5%B9%BF%E5%91%8A',           // 广告词条（含历史发展）
  'https://zh.wikipedia.org/zh-cn/%E7%A4%BE%E4%BA%A4%E5%AA%92%E4%BD%93', // 社交媒体词条
];

function getAiClient() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const s = db.settings || {};
  const apiKey = Buffer.from(s.api_key_ark, 'base64').toString('utf8');
  const endpointId = Buffer.from(s.api_key_ark_endpoint_lecture_formal || s.api_key_ark_endpoint_text, 'base64').toString('utf8');
  return new ArkCourseClient({ apiKey, endpointId });
}

(async () => {
  console.log('▶ STEP 1: web-extractor 抓取 3 个 URL...\n');
  const extractedRefs = [];
  for (const url of TEACHER_PICKED_URLS) {
    const t0 = Date.now();
    try {
      const r = await extractFromUrl(url, { preferMarkdown: true });
      const ms = Date.now() - t0;
      if (r.success && r.content) {
        const txt = String(r.content || '').slice(0, 3000);
        extractedRefs.push({ url, title: r.title || url, content: txt, fullLen: r.content.length });
        console.log(`  ✓ (${ms}ms) ${url.slice(0, 60)}... → ${r.content.length} 字 · 命中层: ${r.layer || '?'}`);
      } else {
        console.log(`  ✗ (${ms}ms) ${url} → ${r.error || 'no content'}`);
      }
    } catch (e) {
      console.log(`  ✗ ${url} → ${e.message.slice(0, 80)}`);
    }
  }
  fs.writeFileSync(URLS_LOG, extractedRefs.map(r => `=== ${r.url} ===\n标题: ${r.title}\n原文长度: ${r.fullLen}\n${r.content}\n\n`).join('\n'));
  console.log(`\n  抽取材料保存：${URLS_LOG}（${extractedRefs.length}/${TEACHER_PICKED_URLS.length} 成功）`);

  console.log('\n▶ STEP 2: 加载 L2 上游产物（design + ppt + 已有讲稿）...');
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const nb = db.notebooks.filter(n => n.name.includes('端到端 4 节并行测试')).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const designArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'design_doc' && a.metadata?.lessonNumber === 2);
  const pptArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'ppt_outline' && a.metadata?.lessonNumber === 2);
  const oldLectureArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'lecture_final' && a.metadata?.lessonNumber === 2);
  const pages = pptArt.content.pages;
  const totalHours = 4, minutesPerHour = 45, totalMinutes = totalHours * minutesPerHour;
  const targetChars = 2200 * totalHours;
  console.log(`  目标字数：${targetChars}+ 字（${totalHours} 学时 × 2200 字/学时）`);
  console.log(`  PPT 页数：${pages.length}（每页约 ${(totalMinutes/pages.length).toFixed(1)} 分钟）`);

  console.log('\n▶ STEP 3: AI 生成扩展讲稿（含 URL 素材融合）...');
  const aiClient = getAiClient();

  const refsBlock = extractedRefs.map((r, i) =>
    `【参考资料 ${i+1}】${r.title}\n来源：${r.url}\n摘录：${r.content.slice(0, 1500)}\n`
  ).join('\n');

  const pptSkeleton = pages.map((p, i) => {
    const kc = Array.isArray(p.keyContent) ? p.keyContent.join(' / ') : (p.keyContent || '');
    return `P${p.pageNumber || i+1} 【${p.pageType || '内容'}】《${p.title || '未命名'}》要点：${String(kc).slice(0, 200)}`;
  }).join('\n');

  const systemPrompt = [
    '你是职业教育课堂讲稿专家。',
    '【硬约束】',
    '1. 每页 PPT 对应 1 段完整教师口播。',
    `2. 本节 ${pages.length} 页 PPT · ${totalHours} 学时 · ${minutesPerHour} 分钟/学时 · 每页约 ${(totalMinutes/pages.length).toFixed(1)} 分钟。`,
    `3. 全文字数必须达到 ${targetChars}+ 字（按 2200 字/学时计算）。`,
    '4. 必须自然融合"参考资料"中的史料事实，明确标注引用来源（用脚注如「— Wiki·服装词条」）。',
    '5. 禁止从 PPT 要点照搬照抄；要展开成有逻辑的讲述、含案例、含课堂互动设计。',
    '',
    '【每段格式】',
    '## 第 N 页·《页面标题》（约 X 分钟）',
    '**教师讲述：**（讲述正文 400-600 字，必须有案例、数据或史实支撑）',
    '**课堂动作附栏：**',
    '- 教师：[具体动作，如"播放 1990 年代百货商场服装专柜照片"]',
    '- 学生：[具体动作，如"小组 3 人讨论 2 分钟"]',
    '- 引用：[本段参考资料编号]',
    '---',
    '',
    '禁止编造未在参考资料/PPT/讲义出现的事实、数据、案例。',
  ].join('\n');

  const userPrompt = [
    `课程：${nb.name}`,
    `第 ${2} 节：服装产品传播的起源与发展历程（${totalHours} 学时）`,
    '',
    '## 参考资料（来自老师选定的 URL，由 web-extractor 抓取）',
    refsBlock,
    '',
    '## PPT 骨架',
    pptSkeleton,
    '',
    `请按每页一段教师讲稿展开，全文 ${targetChars}+ 字，逐页对应。`,
  ].join('\n');

  const t0 = Date.now();
  const text = await aiClient.chatJson({
    systemPrompt,
    userPrompt,
    temperature: 0.5,
    maxTokens: 16000,
    responseFormat: false,
  });
  const ms = Date.now() - t0;
  const finalScript = String(text || '').trim();
  const charCount = finalScript.length;
  console.log(`  AI 生成完成 (${ms}ms): ${charCount} 字 · 目标 ${targetChars}+ · ${charCount >= targetChars ? '✓ 达标' : '⚠ 未达标'}`);

  console.log('\n▶ STEP 4: 更新 DB + 导出 docx...');
  // 更新讲稿 artifact（在原基础上覆盖 finalScript）
  oldLectureArt.content.finalScript = finalScript;
  oldLectureArt.content.draftScript = finalScript;
  oldLectureArt.content.sourceUrls = extractedRefs.map(r => ({ url: r.url, title: r.title }));
  oldLectureArt.updatedAt = new Date().toISOString();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');

  await exportLectureWord({
    notebook: nb,
    lectureTitle: `第 2 节·${oldLectureArt.metadata?.topic || '服装产品传播的起源与发展历程'}`,
    lectureScript: finalScript,
    mergeReport: null,
    outputPath: DOCX_OUT,
  });
  console.log(`✓ docx → ${DOCX_OUT}  (${(fs.statSync(DOCX_OUT).size/1024).toFixed(1)} KB)`);
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
