'use strict';
/**
 * ppt-closing-consistency.js — 课件页间一致性的两条确定性收口（2026-10-02 老师「现在就开始系统来修」；零 AI，唯一实现）
 *
 * 老师核查 FDE 第 1 节成品：
 *   ① S12 总结页写「下节主题：选对模型：用评测做质量-成本-时延权衡」（对），S13 致谢页写「下节课我们将学习 Claude Code 核心命令的实操应用」（AI 编的）——
 *      生成端只给「总结收束」页喂了进度表里的下节标题，致谢页没拿到，只能编。
 *   ② 六页副标题各写「25 分钟」，加起来 150 分钟 > 2 学时 120 分钟——同一个教学环节拆成几页，每页都抄了一遍环节时长。
 *
 * 规则：
 *   alignNextLessonPreview：收尾页（谢谢 / 总结收束 / 总结 / 封底）里提到「下节 / 下一节 / 下次课 / 下一讲」的要点、副标题、备注句，
 *     说的若不是进度表里的下一节（关键词后面一小段与真标题的双字重合不到 15%）→ 换成真标题。没有真标题（最后一节 / 取不到）→ 不动。
 *   dedupeSectionDurations：同一个教学环节（sourceDesignSection 相同）拆成多页时，只有第一页的副标题保留「N 分钟」，后面几页删掉时长。
 * 生成端只对非五段法课程调用（广纺织产物与改动前逐字一致，铁律 6）；导出端 check* 只报不改。
 */

const NEXT_RE = /下一?节课?|下次课|下一讲|下讲/;
const CLOSING_RE = /谢谢|感谢|总结收束|^总结$|封底/;
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
const bigrams = (s) => {
  const t = norm(s).replace(/[^一-龥A-Za-z0-9]/g, '');
  const out = [];
  for (let i = 0; i + 1 < t.length; i += 1) out.push(t.slice(i, i + 2));
  return out;
};

/**
 * 这句话里「下节」后面说的是不是 topic：直接包含真标题；或关键词后（到逗号 / 句号为止、最多 20 字）与真标题双字重合 ≥ 15%。
 * 2026-10-04 广纺织第 4 节：本节「服装历史传播」→ 下节「服装文学传播」，致谢页写「下节课我们会学习服装传播核心要素」——
 *   靠「服装」「传播」两个全课通用词蒙过了 15%。给了本节主题 currentTopic 时，只认下节标题里本节标题没有的双字（「文学」…），命中一个就算说对；
 *   「作业与下节预告」这类只剩「预告 / 内容 / 学习」等虚词、没说主题的 → 不算错（原来会被当成错的整段换掉）。
 */
const FILLER_RE = /预告|预习|内容|相关|学习|我们|大家|可以|提前|做好|准备|继续|进入|课程|模块|任务|要求|安排|之前|以前|再见|见面|将|会|要|讲|的|见|前|哦|吧|呀/g;   // 2026-10-05 补「任务 / 要求 / 安排…」：「记录下节课的预习任务」没说主题，不算说错
function mentionsTopic(text, topic, currentTopic = '') {
  const s = norm(text); const t = norm(topic);
  if (!t) return true;
  if (s.includes(t) || s.includes(t.slice(0, 6))) return true;
  const m = s.match(NEXT_RE);
  const tail = (m ? s.slice(m.index + m[0].length) : s).split(/[，,；;。！？!?]/)[0].slice(0, 20);
  const tb = bigrams(tail.replace(FILLER_RE, '')); if (!tb.length) return true;   // 只写了「下节课见 / 下节预告」之类，没说主题 → 不算错
  const own = new Set(bigrams(currentTopic));
  const distinct = bigrams(t).filter((b) => !own.has(b));
  if (own.size && distinct.length) return tb.some((b) => distinct.includes(b));
  const want = new Set(bigrams(t));
  return tb.filter((b) => want.has(b)).length / tb.length >= 0.15;
}

function isClosingPage(p) { return CLOSING_RE.test(String((p && p.pageType) || '')); }

function wrongPreviewSpots(page, topic, cur = '') {
  const spots = [];
  const items = Array.isArray(page.keyContent) ? page.keyContent : [];
  items.forEach((it, i) => { const s = String(it == null ? '' : it); if (NEXT_RE.test(s) && !mentionsTopic(s, topic, cur)) spots.push({ field: 'keyContent', index: i, text: s }); });
  if (NEXT_RE.test(String(page.subtitle || '')) && !mentionsTopic(page.subtitle, topic, cur)) spots.push({ field: 'subtitle', text: String(page.subtitle) });
  String(page.speakerNotes || '').split(/(?<=[。！？!?])/).forEach((sen) => { if (NEXT_RE.test(sen) && !mentionsTopic(sen, topic, cur)) spots.push({ field: 'speakerNotes', text: sen }); });
  return spots;
}

/** 就地修正收尾页的下节预告；返回改动清单 [{ pageNumber, field, from, to }] */
function alignNextLessonPreview(pages, { nextLessonTopic = '', currentTopic = '' } = {}) {
  const topic = String(nextLessonTopic || '').trim();
  const changes = [];
  if (!topic || !Array.isArray(pages)) return changes;
  for (const p of pages) {
    if (!p || !isClosingPage(p)) continue;
    for (const spot of wrongPreviewSpots(p, topic, currentTopic)) {
      if (spot.field === 'keyContent') {
        const to = `下节预告：${topic}`;
        p.keyContent[spot.index] = to; changes.push({ pageNumber: p.pageNumber, field: 'keyContent', from: spot.text, to });
      } else if (spot.field === 'subtitle') {
        const segs = String(p.subtitle).split(/\s*[·｜|]\s*/).map((seg) => (NEXT_RE.test(seg) && !mentionsTopic(seg, topic, currentTopic) ? `下节：${topic}` : seg));
        const to = segs.join(' · '); changes.push({ pageNumber: p.pageNumber, field: 'subtitle', from: p.subtitle, to }); p.subtitle = to;
      } else {
        // 2026-10-03 FDE 第 1 节 S15 备注被整句换掉只剩 29 字：只换说错下节的那一小句（逗号 / 分号分隔），句里其余的话保留
        const to = spot.text.split(/(?<=[，,；;])/).map((cl) => (NEXT_RE.test(cl) && !mentionsTopic(cl, topic, currentTopic)
          ? cl.replace(/(下一?节课?|下次课|下一?讲)[^，,；;。！？!?]*/, `下节课我们学习「${topic}」`)
          : cl)).join('');
        p.speakerNotes = String(p.speakerNotes).replace(spot.text, to); changes.push({ pageNumber: p.pageNumber, field: 'speakerNotes', from: spot.text, to });
      }
    }
  }
  return changes;
}

/** 导出端只报不改：[{ pageNumber, field, text }] */
function checkNextLessonPreview(pages, { nextLessonTopic = '', currentTopic = '' } = {}) {
  const topic = String(nextLessonTopic || '').trim();
  if (!topic || !Array.isArray(pages)) return [];
  return pages.filter((p) => p && isClosingPage(p)).flatMap((p) => wrongPreviewSpots(p, topic, currentTopic).map((s) => ({ pageNumber: p.pageNumber, field: s.field, text: s.text })));
}

const DUR_RE = /(?:约|共|计)?\s*\d+(?:\.\d+)?\s*(?:分钟|min)(?:讲解|教学|实操|演示|练习)?/gi;
function stripDuration(subtitle) {
  const segs = String(subtitle || '').split(/\s*[·｜|]\s*/)
    .map((seg) => seg.replace(DUR_RE, '').replace(/^[，,、：:\s]+|[，,、：:\s]+$/g, '').replace(/[，,]{2,}/g, '，'))
    .filter((seg) => seg.length > 2 && !/^环节\s*\d+$/.test(seg));
  return segs.join(' · ');
}

/** 就地：同一环节多页只留第一页的时长；返回改动清单 [{ pageNumber, from, to }] */
function dedupeSectionDurations(pages) {
  const changes = [];
  if (!Array.isArray(pages)) return changes;
  const seen = new Set();
  for (const p of pages) {
    const key = String((p && (p.sourceDesignSection || p.sourceSection)) || '').trim();
    if (!key) continue;
    if (!seen.has(key)) { seen.add(key); continue; }
    DUR_RE.lastIndex = 0;
    if (!DUR_RE.test(String(p.subtitle || ''))) continue;
    const to = stripDuration(p.subtitle);
    if (to && to !== p.subtitle) { changes.push({ pageNumber: p.pageNumber, from: p.subtitle, to }); p.subtitle = to; }
  }
  return changes;
}

module.exports = { alignNextLessonPreview, checkNextLessonPreview, dedupeSectionDurations, stripDuration, mentionsTopic, NEXT_RE };
