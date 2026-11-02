'use strict';
// Bounded actual-page sampling; page numbers and omissions are never hidden.
async function samplePdfPages(parser, total) {
  const count = Math.min(6, Math.max(1, Number(total) || 1));
  const pages = [...new Set(Array.from({ length: count }, (_, i) => count === 1 ? 1 : 1 + Math.round(i * (total - 1) / (count - 1))))];
  const rendered = await parser.getScreenshot({ partial: pages, desiredWidth: 960, imageBuffer: false, imageDataUrl: true });
  return { totalPages: total, sampledPages: pages, coverage: pages.length === total ? 'all' : 'sample', pages: rendered.pages.map(p => ({ pageNumber: p.pageNumber, dataUrl: p.dataUrl })) };
}
module.exports = { samplePdfPages };
