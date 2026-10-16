'use strict';
/**
 * context.js — 一份评测结果 → 判据要用的上下文（运行器当场判、成绩单重判、评判模型取材，三处共用这一个）
 *
 *   成绩单每次都按**当前判据**对存下来的产物重判（report.js），不采信运行时写进文件的旧判定——
 *   判据修了 bug 不用重新生成（只有产物和它当时用的上游输入是事实，判定是可以重算的）。
 *   所以结果文件里必须存齐上游输入（inputs：当时用的设计 / 课件锚、上一节作业、下一节主题、学时）。
 */
const { courseFixture } = require('./cases');

function gradeCtxOf(result) {
  const c = result.case;
  const fx = courseFixture(c.course);
  const row = fx.schedule.find((r) => Number(r.session) === c.lesson) || null;
  const nextRow = fx.schedule.find((r) => Number(r.session) === c.lesson + 1) || null;
  const inp = result.inputs || {};
  const art = result.artifact || null;
  const notebook = { ...fx.notebook, courseMaterials: fx.materials };
  const pagesOf = (content) => (content && (content.pptPages || content.pages)) || [];
  return {
    notebook,
    lessonNumber: c.lesson,
    scheduleRow: row,
    nextTopic: nextRow ? nextRow.content : '',
    hours: Number(row && row.hours) || 0,
    design: c.product === 'design' ? (art && art.content) || null : (inp.design || null),
    pages: c.product === 'ppt' ? pagesOf(art && art.content) : (inp.pages || []),
    lecture: c.product === 'lecture' && art ? { finalScript: String((art.content && art.content.finalScript) || ''), citedScript: String((art.content && art.content.citedScript) || '') } : null,
    prevHomework: Array.isArray(inp.prevHomework) ? inp.prevHomework : null,
  };
}

/**
 * 原稿修复数：系统替 AI 改了几处（越少越好；交付合格率看不出差别时，换模型 / 改提示词后最敏感的读数）。
 *   讲稿 = AI 定点改写处理的可疑处 + 原稿（只做读者版整理、不做确定性收口）按同一套判据的硬伤数；
 *   课件 = 页上记录的自动对齐（_designFix）+ 数字条数自动改；教学设计目前没有自动修复环节，恒为 0。
 */
function repairsOf(product, artifact, gctx) {
  const path = require('path');
  const R = (p) => require(path.join(__dirname, '../..', p));
  const graders = require('./graders');
  try {
    if (product === 'lecture') {
      const rc = (artifact.metadata && artifact.metadata.sourceReceipt) || {};
      const raw = String((artifact.content && artifact.content.citedScript) || '');
      const rawReader = raw ? R('src/shared/lecture-format.js').toReaderVersion(raw) : '';
      const rawGrade = rawReader ? graders.grade('lecture', { ...gctx, lecture: { finalScript: rawReader } }) : null;
      const found = Number(rc.repair && rc.repair.found) || 0;
      return { aiRewriteFound: found, aiRewriteLeft: Number(rc.repair && rc.repair.left) || 0, rawHardFails: rawGrade ? rawGrade.hardFails : [], count: found + (rawGrade ? rawGrade.hardFails.length : 0) };
    }
    if (product === 'ppt') {
      const pages = (artifact.content && (artifact.content.pptPages || artifact.content.pages)) || [];
      const fixes = pages.flatMap((p) => (Array.isArray(p._designFix) ? p._designFix : []).map((x) => `P${p.pageNumber} ${x}`));
      const review = pages.flatMap((p) => (Array.isArray(p._designReview) ? p._designReview : []).map((x) => `P${p.pageNumber} ${x}`));
      let countFix = 0;
      try { countFix = R('src/shared/ppt-count-consistency.js').describeAutoFixes(pages, '').length; } catch (_) { countFix = 0; }
      return { designFix: fixes, countAutoFixed: countFix, aiDesignReview: review, count: fixes.length + countFix };
    }
  } catch (e) { return { error: e.message, count: 0 }; }
  return { count: 0 };
}

module.exports = { gradeCtxOf, repairsOf };
