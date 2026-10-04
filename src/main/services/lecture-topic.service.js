'use strict';
/**
 * lecture-topic.service.js — 课堂讲稿「专题讲义」生成端（2026-10-04 老师拍板；格式规则唯一实现在 shared/lecture-format）
 *
 * 老师：「讲稿不是针对课件每一页做解释，应该是围绕一节课核心内容的展开报告，只不过是口播形式；
 *        每个来源标注在文案最后作为备注，不要出现在讲稿过程中；是老师和学生课后可以流畅阅读的素材。」
 *   参考范本：极客时间专栏文稿；适用全部课程（含广纺织，老师明确同意，铁律 6 对讲稿格式的例外）。
 *
 * 输入权重：教学设计（重难点 / 目标 / 作业 = 骨架）> 素材（事实唯一来源）> 课程级事实 > 课件提纲（只核对覆盖，不按页写）。
 * 逐页讲稿形式已取消（老师 2026-10-04「现在就删」）：旧逐页生成链路、按页证据包、来源返工、并行分组、9 维审改与应急开关一并删除。
 */
const fs = require('fs');
const path = require('path');
const lf = require('../../shared/lecture-format');

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : (v.text || v.name || v.content || JSON.stringify(v)));

/** 字数口径：每学时 3000 字（2500–4000）；2 学时 ≈ 6000，与样板（正文约 6500 汉字）同档 */
function charBudget(hours) {
  const h = Math.max(1, Number(hours) || 1);
  return { target: h * 3000, min: h * 2500, max: h * 4000 };
}

function systemPromptOf({ title, hours, adultLearners }) {
  const b = charBudget(hours);
  const tpl = fs.readFileSync(path.join(__dirname, '../../../prompts/lecture-topic.md'), 'utf8');
  const address = adultLearners
    ? '读者是成年在职人员：称呼用"你""我们""各位"，不用"同学们""同学"。'
    : '读者是学生：称呼用"你""我们""同学们"都可以，但不要每段都喊"同学们"。';
  return tpl.replace(/\{\{TITLE\}\}/g, title).replace(/\{\{ADDRESS_RULE\}\}/g, address)
    .replace(/\{\{TARGET_CHARS\}\}/g, String(b.target)).replace(/\{\{MIN_CHARS\}\}/g, String(b.min))
    .replace(/\{\{MAX_CHARS\}\}/g, String(b.max)).replace(/\{\{HOURS\}\}/g, String(Number(hours) || 1));
}

/** 讲稿标题：保留「第 N 节 · 主题 · 课堂讲稿」（迁移 007 / 讲稿导入按它认节次与主题） */
function titleOf({ courseName, lessonNumber, topic }) {
  return `${courseName || '课程'} · 第 ${Number(lessonNumber) || 1} 节 · ${topic || '本节'} · 课堂讲稿`;
}

/** 教学设计 → 讲稿骨架（目标 / 重点 / 难点 / 环节要点 / 作业） */
function designBackboneText(design) {
  const d = design && typeof design === 'object' ? design : {};
  const o = d.teachingObjectives || {};
  const lines = ['## 【本节教学设计】（讲稿骨架：核心板块必须覆盖全部重点和难点）'];
  const dims = [['知识目标', o.knowledge], ['技能目标', o.skill], ['素养目标', o.emotion || o.quality]];
  dims.forEach(([k, v]) => { const xs = arr(v).map(str).filter(Boolean); if (xs.length) lines.push(`- ${k}：${xs.join('；')}`); });
  const kp = arr(d.keyPoints).map(str).filter(Boolean);
  const df = arr(d.difficulties).map(str).filter(Boolean);
  if (kp.length) lines.push('- 教学重点：', ...kp.map((x, i) => `  ${i + 1}. ${x}`));
  if (df.length) lines.push('- 教学难点：', ...df.map((x, i) => `  ${i + 1}. ${x}`));
  const phases = arr(d.inClass && d.inClass.phases);
  if (phases.length) {
    lines.push('- 课堂环节要点（只取内容，不写课堂指令和时长）：');
    phases.forEach((p) => {
      const content = [p.content, p.teacherActivity, p.keyContent].map(str).filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 260);
      lines.push(`  · ${str(p.name || p.phase || '环节')}：${content}`);
    });
  }
  const hw = arr(d.postClass && d.postClass.homework).map(str).filter(Boolean);
  if (hw.length) lines.push(`- 课后作业（思考题可呼应，但不要照抄成课堂布置）：${hw.join('；')}`);
  return lines.join('\n');
}

/** 课件提纲（只用来核对覆盖，不按页写） */
function pptDigestText(pages) {
  const list = arr(pages).filter((p) => p && !/封面|谢谢|感谢|封底/.test(String(p.pageType || '')));
  if (!list.length) return '';
  return ['## 【本节课件提纲】（只用来核对"该讲的点有没有漏"，**不要按页写、不要提页码**）',
    ...list.map((p) => `- ${str(p.title)}：${arr(p.keyContent).map(str).filter(Boolean).slice(0, 3).join('；').slice(0, 120)}`)].join('\n');
}

/**
 * 下一讲预告素材（2026-08-20 九节审计靶3「下节预告 9 节全缺 / 编造」沿用到专题讲义）：
 *   同库 design_doc 序列按节次取下一节主题；取不到 = 本节是已排课的最后一节 → 明示收官，不许编。
 */
function nextLessonText(artifacts, lessonNumber) {
  try {
    const next = arr(artifacts)
      .filter((a) => a && a.type === 'design_doc' && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === Number(lessonNumber) + 1)
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
    const topic = String((next && next.metadata && next.metadata.topic) || '').trim();
    return topic
      ? `## 【下一讲】\n下一讲主题：「${topic}」——「小结」末尾用一两句自然预告，不展开内容。`
      : '## 【下一讲】\n本节是当前已排课的最后一讲（或下一讲的教学设计还没生成）——「小结」按阶段收官写，不要编造下一讲主题。';
  } catch (_) { return ''; }
}

/** AI 原稿 → 读者版 + 体检回执 */
function finalize(raw, { adultLearners = false } = {}) {
  const script = lf.toReaderVersion(String(raw || '').replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/, ''));
  const audit = lf.auditTopicLecture(script, { adultLearners });
  return { script, audit };
}

/** 确认前的审核元数据：确定性体检就是这类讲稿的审核（没有硬伤 = 审过；有硬伤 = 老师知情后再确认） */
function qualityMetaOf(audit) {
  const hard = arr(audit && audit.issues);
  return {
    reviewKind: 'topic-audit',
    reviewSkipped: hard.length > 0,
    reviewSkipReason: hard.length ? `自动核查发现：${hard.join('；')}` : '',
    topicAudit: audit || null,
  };
}

module.exports = { charBudget, systemPromptOf, titleOf, designBackboneText, pptDigestText, nextLessonText, finalize, qualityMetaOf };
