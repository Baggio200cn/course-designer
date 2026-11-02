'use strict';

// Bound each request while retaining the whole lesson overview and completed motifs.
// A failed request is never retried here. Missing pages stay missing for teacher review.
async function runStoryboardBatches({ pages, generate, onProgress = async () => {} }) {
  const board = new Map(), groups = [];
  let failure = null;
  for (let offset = 0; offset < pages.length; offset += 4) {
    const batch = pages.slice(offset, offset + 4);
    const row = { pages: batch.map(p => Number(p.pageNumber)), status: 'running' };
    groups.push(row);
    await onProgress({ group: groups.length, totalGroups: Math.ceil(pages.length / 4), completed: board.size, total: pages.length });
    try {
      const result = await generate(batch, board);
      if (!(result instanceof Map) || !result.size) throw new Error('本组未返回有效画面方案');
      const allowed = new Set(row.pages);
      for (const [n, entry] of result) if (allowed.has(Number(n))) board.set(Number(n), entry);
      row.returned = row.pages.filter(n => board.has(n));
      if (!row.returned.length) throw new Error('本组未返回请求页的画面方案');
      row.status = row.returned.length === row.pages.length ? 'completed' : 'partial';
    } catch (error) {
      if (error.code === 'GENERATION_CANCELLED') throw error;
      row.status = 'failed';
      failure = { message: String(error.message || error), pages: row.pages };
      break;
    }
  }
  return { board, groups, failure, missingPages: pages.map(p => Number(p.pageNumber)).filter(n => !board.has(n)) };
}
module.exports = { runStoryboardBatches };
