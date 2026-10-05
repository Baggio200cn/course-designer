'use strict';
/**
 * ppt-lesson-coherence.js — 课件「前后说法」体检（2026-10-04 广纺织第 4 节核查；零 AI，只报不改，唯一实现）
 *
 * 老师选「只加检查和确定性修正」（广纺织生成 prompt 一字不动），第 4 节课件查出：
 *   ① P7 备注「上节课我们梳理了服装历史传播的核心载体」——服装历史传播就是本节；
 *   ② P7 备注「对照之前做的纹样解析作业」——第 3 节的课后作业里没有这项；
 *   ③ P5 标题「解析表意规律」，三条要点却是思政 / 素养目标（文化自信、团队协作、工匠精神）。
 * 规则：
 *   selfAsPrevious：一句话里出现「上节课 / 上一讲 / 上次课」，同一小句里又写着本节主题 → 把本节说成了上节课。
 *   phantomHomework：「之前 / 上节课做的 X 作业」，上一节教学设计的课后作业与 X 双字重合 < 30% → 提到了不存在的作业（拿不到上一节设计就不判）。
 *   titleContentMismatch：要点里 ≥ 2 条是思政 / 素养用语，而标题和页型都不是思政 / 素养 / 总结 / 目标类 → 标题和内容对不上。
 * 批量复核（batch-review.reviewPptLesson）对所有课程调用。
 */

const arr = (v) => (Array.isArray(v) ? v : []);
const text = (p) => (p && typeof p === 'object' ? [p.text, p.main, p.title, p.desc].filter(Boolean).join('') : String(p == null ? '' : p));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
const bigrams = (s) => { const t = norm(s).replace(/[^一-龥A-Za-z0-9]/g, ''); const o = []; for (let i = 0; i + 1 < t.length; i += 1) o.push(t.slice(i, i + 2)); return o; };

const PREV_RE = /上一?节课?|上次课|上一讲|上讲/;
const PRIOR_HW_RE = /(?:之前|上一?节课?|上次课?|上一讲)(?:做|写|完成|交|布置)?(?:过)?的([一-龥A-Za-z0-9]{2,12}?)作业/g;
const IDEO_RE = /文化自信|工匠精神|团队协作|协作意识|家国情怀|爱国|职业精神|职业素养|社会责任|思政|责任意识|劳动精神/;
const IDEO_TITLE_RE = /思政|素养|升华|自信|精神|价值|育人|情怀|总结|目标|收束|谢谢|感谢/;

function sentencesOfPage(p) {
  return [p.subtitle, ...arr(p.keyContent).map(text), ...String(p.speakerNotes || '').split(/(?<=[。！？!?])/)]
    .map((s) => String(s || '').trim()).filter(Boolean);
}

/**
 * @param {Array} pages 课件页
 * @param {{ topic?:string, prevHomework?:string[]|null }} opts  prevHomework=null 表示拿不到上一节设计（不判 phantomHomework）
 * @returns {Array<{ pageNumber:number, code:string, detail:string }>}
 */
function lessonCoherenceIssues(pages, { topic = '', prevHomework = null } = {}) {
  const out = [];
  const t = norm(topic);
  for (const p of arr(pages)) {
    if (!p) continue;
    const pn = p.pageNumber;
    for (const s of sentencesOfPage(p)) {
      if (t && t.length >= 2 && PREV_RE.test(s)) {
        const clause = s.split(/[，,；;]/).find((c) => PREV_RE.test(c)) || s;
        if (norm(clause).includes(t)) out.push({ pageNumber: pn, code: 'selfAsPrevious', detail: `把本节「${topic}」说成了上节课：「${s.slice(0, 40)}」` });
      }
      if (Array.isArray(prevHomework)) {
        for (const m of s.matchAll(PRIOR_HW_RE)) {
          const x = m[1];
          const want = new Set(bigrams(x));
          const hit = prevHomework.some((h) => { const hb = bigrams(h); return want.size && [...want].filter((b) => hb.includes(b)).length / want.size >= 0.3; });
          if (!hit) out.push({ pageNumber: pn, code: 'phantomHomework', detail: `提到之前的「${x}作业」，上一节教学设计的课后作业里没有：「${s.slice(0, 40)}」` });
        }
      }
    }
    const items = arr(p.keyContent).map(text);
    const ideo = items.filter((x) => IDEO_RE.test(x));
    if (ideo.length >= 2 && !IDEO_TITLE_RE.test(`${p.title || ''}${p.pageType || ''}`)) {
      const words = [...new Set(ideo.map((x) => (x.match(IDEO_RE) || [''])[0]))].join('、');
      out.push({ pageNumber: pn, code: 'titleContentMismatch', detail: `标题是「${p.title || ''}」，要点却是思政 / 素养内容（${words}）——标题和内容对不上` });
    }
  }
  return out;
}

module.exports = { lessonCoherenceIssues, PREV_RE, IDEO_RE };
