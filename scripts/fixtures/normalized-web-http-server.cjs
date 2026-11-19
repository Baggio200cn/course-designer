'use strict';
const fs = require('node:fs');
const path = require('node:path');
const safe = require('../../src/main/services/lecture-public-source.service');
safe.extract = async (url, options = {}) => {
  fs.appendFileSync(path.join(process.env.YUKE_DATA_ROOT, 'web-extraction-calls.jsonl'), JSON.stringify({ url, fullText: options.fullText }) + '\n');
  if (url.includes('/unreachable')) return { success: false, error: '合成公开网页读取超时，请粘贴正文继续。' };
  const paragraphs = Array.from({ length: 100 }, (_, index) => `<p>段${index}：这是一份行业背景文章的合成材料，统计仍然需要对照原始口径核实。${'保留提取全文，不把模型上下文预算误用成源文档长度。'.repeat(9)}</p>`).join('');
  const html = '<!doctype html><html><head><title>合成行业文章长文</title></head><body><article><h1>合成行业文章长文</h1>' + paragraphs + '<p>全文唯一末尾标记-END-NORMALIZED</p></article></body></html>';
  const body = await require('../../src/main/services/web-extractor.service')._internal.defuddleExtract(html, url, options);
  return { success: true, data: { ...body, url, method: 'synthetic-public-http+defuddle' } };
};
require('../../src/server/server');
