/**
 * verify-mooc-ref-regression.js — MOOC 老师定稿正样本零误伤回归（rubric-ppt v0.3 · 2026-07-28）
 *
 * 目的：36 份智慧职教《服装产品传播》老师定稿（fixtures/mooc-ref/ 冻结样本，H15）
 * 必须 100% 通过门禁的内容类检查（空页/回声空心/页数量纲）。
 * 老师认可的格式被门禁拦下 = 门禁误伤 = 本脚本红。
 *
 * 用法：node scripts/e2e/verify-mooc-ref-regression.js
 * 依赖：仅 fixtures 冻结文本（不读共享输出目录，H15；纯静态不调 AI，H3）。
 *
 * 学时假设（fixtures/mooc-ref/facts.json 实证）：
 *   16-18 页 = 课堂 4 学时版（01-07 号）；10 页 = MOOC 精讲版（约 2 学时/主题）。
 */
const path = require('path');
const gate = require(path.join(__dirname, '..', 'verify-delivery-gate.js'));
const data = require(path.join(__dirname, 'fixtures', 'mooc-ref', 'ppt-text-all.json'));

let issues = [];
let pagesScanned = 0;

for (const deck of data) {
  const hours = deck.pageCount >= 16 ? 4 : 2;
  const pages = deck.pages.map((p) => ({
    pageNumber: p.n,
    pageType: p.n === 1 ? 'cover' : '',
    title: p.paras[0] || '',
    keyContent: p.paras.slice(1),
  }));
  pagesScanned += pages.length;
  issues.push(
    ...gate.checkEmptyContentPages(pages, deck.idx),
    ...gate.checkEchoPages(pages, deck.idx),
    ...gate.checkPageCountSanity(pages, deck.idx, hours),
  );
}

console.log(`═══ verify-mooc-ref-regression · 老师定稿正样本零误伤 ═══`);
console.log(`  样本：${data.length} 份 / ${pagesScanned} 页（fixtures/mooc-ref 冻结）`);
if (issues.length === 0) {
  console.log(`  ✓ 内容类门禁（空页/回声空心/页数量纲）0 误伤`);
  console.log(`═══ 结果：1/1 通过 ═══`);
} else {
  issues.forEach((i) => console.log(`  ✗ [${i.code}] ${i.where} ${String(i.detail).slice(0, 100)}`));
  console.log(`═══ 结果：0/1 通过（${issues.length} 处误伤）═══`);
  process.exit(1);
}
