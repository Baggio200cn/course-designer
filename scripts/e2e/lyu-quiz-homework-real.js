require('../ark-direct-authorization')('lyu-quiz-homework-real.js');
/**
 * lyu-quiz-homework-real.js — 用吕老师真实正式稿素材，真实调用豆包 API
 *   并行测试「在线测验」+「课后作业」生成，验证 2026-05-31 两轮老师反馈是否解决：
 *     ① 测验题量：3-5 题（不再每页×页数膨胀到 30）
 *     ② 出题以正式讲稿核心内容为依据（精而不是多）
 *     ③ 课后作业能正常生成
 *
 * 素材：C:\Users\Zhaol\Desktop\吕老师_第7节_测试交付\04_课堂讲稿\_讲稿正文.txt（正式稿）
 *       C:\Users\Zhaol\Desktop\吕老师_第7节_测试交付\03_教学课件\门店陈列传播核心逻辑.pptx
 *
 * ⚠ 真实 API 调用（豆包 doubao_text）。Ark Key 用内置默认（交付测试用）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { ArkCourseClient } = require(path.resolve(__dirname, '../../src/main/api/ark-course-client'));
const { parsePptxBuffer } = require(path.resolve(__dirname, '../../src/main/services/pptx-parser.service'));
const { generateQuizFromPpt, resolveQuizCount } = require(path.resolve(__dirname, '../../src/main/services/quiz.service'));
const { generateHomeworkFromLecture } = require(path.resolve(__dirname, '../../src/main/services/homework.service'));

const BASE = 'C:/Users/Zhaol/Desktop/吕老师_第7节_测试交付';
const SCRIPT_TXT = `${BASE}/04_课堂讲稿/_讲稿正文.txt`;
const PPTX = `${BASE}/03_教学课件/门店陈列传播核心逻辑.pptx`;

// 内置默认 Ark 配置（db-simple._defaultArkSettings · 交付测试用）
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const ENDPOINT = 'ep-m-20260327105914-k629s';

// 判断题干/解析是否真的来自本节讲稿核心内容（出现这些关键词即视为"贴合讲稿"）
const SCRIPT_KEYWORDS = ['陈列', '门店', '动线', '传播', '逻辑', '货品', '视觉', '主题', '促销'];

function checkGroundedInScript(text) {
  const hit = SCRIPT_KEYWORDS.filter((k) => String(text || '').includes(k));
  return hit;
}

(async () => {
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  吕老师正式稿 · 真实 API 并行测试（在线测验 + 课后作业）');
  console.log('═══════════════════════════════════════════════════════════\n');

  const lectureScript = fs.readFileSync(SCRIPT_TXT, 'utf8');
  const buf = fs.readFileSync(PPTX);
  const parsed = await parsePptxBuffer(buf);
  const pptPages = parsed.slides.map((s, i) => ({
    pageNumber: i + 1,
    title: (String(s).split(' · ')[0] || `第${i + 1}页`).slice(0, 40),
    keyContent: [String(s).slice(0, 300)],
    speakerNotes: '',
  })).filter((p) => p.keyContent[0]);

  console.log(`📄 正式讲稿：${lectureScript.length} 字`);
  console.log(`📊 PPT 解析：${pptPages.length} 页（总 ${parsed.totalChars} 字）`);
  console.log(`   —— 注意：讲稿标题是"第1节"，但这是进度表第7节（吕老师"编号不一致"场景）\n`);

  // 吕老师本节：4 学时（理论0/实践0）
  const lessonMeta = { lessonNumber: 1, topic: '门店陈列传播核心逻辑', chapter: '', theoryHours: 0, practiceHours: 0 };
  const pred = resolveQuizCount(lessonMeta, {});
  console.log(`🧮 resolveQuizCount（学时${(lessonMeta.theoryHours + lessonMeta.practiceHours) || '缺→兜底2课时'}）→ 期望 ${pred.totalQuestions} 题（必须 3-5，旧版会到 ${pptPages.length}页×2+3=${pptPages.length * 2 + 3} 题）\n`);

  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: ENDPOINT });

  console.log('⏳ 并行调用豆包：generateQuizFromPpt + generateHomeworkFromLecture …\n');
  const t0 = Date.now();
  const [quizRes, hwRes] = await Promise.all([
    generateQuizFromPpt({ aiClient, lessonMeta, pptPages, lectureScript }).catch((e) => ({ success: false, error: e.message })),
    generateHomeworkFromLecture({ aiClient, lessonMeta, pptPages, lectureScript }).catch((e) => ({ success: false, error: e.message })),
  ]);
  console.log(`   （耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）\n`);

  // ── 测验结果 ──
  console.log('───────────── ① 在线测验 ─────────────');
  if (!quizRes.success) {
    console.log(`❌ 测验生成失败：${quizRes.error}`);
  } else {
    const qs = (quizRes.quizSet || quizRes.data?.product || {}).questions || [];
    const typeCount = {};
    let grounded = 0;
    qs.forEach((q) => { typeCount[q.type] = (typeCount[q.type] || 0) + 1; if (checkGroundedInScript(q.stem + q.explanation).length) grounded++; });
    const countOK = qs.length >= 3 && qs.length <= 5;
    console.log(`题量：${qs.length} 题  ${countOK ? '✅ 在 3-5 题内（修复生效）' : '❌ 超出 3-5（仍膨胀！）'}`);
    console.log(`题型分布：${Object.entries(typeCount).map(([t, n]) => `${t}×${n}`).join(' · ')}`);
    console.log(`贴合讲稿：${grounded}/${qs.length} 道题干/解析含本节核心词 ${grounded === qs.length ? '✅' : (grounded >= Math.ceil(qs.length * 0.8) ? '✅(≥80%)' : '⚠')}`);
    qs.forEach((q, i) => {
      console.log(`\n  [${i + 1}] (${q.type} · 难度${q.difficulty} · 来源P${q.sourcePageNumber}) ${q.stem}`);
      if (q.options && q.options.length) console.log(`      选项：${q.options.map((o) => o.key + '.' + o.text).join('  ')}`);
      console.log(`      答案：${q.correctAnswer}　解析：${String(q.explanation).slice(0, 60)}…`);
    });
  }

  // ── 作业结果 ──
  console.log('\n───────────── ② 课后作业 ─────────────');
  if (!hwRes.success) {
    console.log(`❌ 作业生成失败：${hwRes.error}`);
  } else {
    const tasks = (hwRes.homeworkSet || hwRes.data?.product || {}).tasks || [];
    let grounded = 0;
    tasks.forEach((t) => { if (checkGroundedInScript(t.title + t.description).length) grounded++; });
    console.log(`作业项数：${tasks.length} 项 ${tasks.length > 0 ? '✅ 生成成功' : '❌ 0 项'}`);
    console.log(`贴合讲稿：${grounded}/${tasks.length} 项标题/说明含本节核心词`);
    tasks.forEach((t, i) => {
      console.log(`\n  [${i + 1}] (${t.type} · ${t.estimatedMinutes}分钟) ${t.title}`);
      console.log(`      交付物：${t.deliverables}`);
      console.log(`      评分要点：${(t.evaluationCriteria || []).join(' / ') || '（无）'}`);
    });
  }

  // ── 落盘 JSON 备查 ──
  const outDir = path.resolve(__dirname, '.lyu-real-out');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'quiz.json'), JSON.stringify(quizRes, null, 2));
  fs.writeFileSync(path.join(outDir, 'homework.json'), JSON.stringify(hwRes, null, 2));
  console.log(`\n📁 原始结果已存：${outDir}`);
  console.log('\n═══════════════════════════════════════════════════════════');
})();
