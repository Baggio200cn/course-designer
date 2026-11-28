'use strict';

// Only reserved, standalone headings and source-index rows are structural markers.
// An existing author heading, a reference citation or a sentence mentioning it is valid.
function markers(text) {
  const found = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const title = line.trim().replace(/^[#>\s]+/, '').replace(/\*\*|__/g, '')
      .replace(/^(?:附录\s*[A-Z一二三四五六七八九十\d]*\s*[：:、.-]\s*|[一二三四五六七八九十\d]+[、.．]\s*)/, '')
      .replace(/[（(][^（）()]*[）)]\s*$/, '').replace(/[：:]+$/, '').trim();
    const reserved = /^(?:讲授时间与字数测算|讲稿框架与逐页来源|唯一来源段落字典|当前课次衔接记录|本节上下文边界|来源文件性质|老师确认的本节知识点、出处与验收活动)$/;
    const indexRow = /^\[E\d+\]\s*【[^】]*[｜|][^】]*第\s*\d+\s*段】/;
    if (reserved.test(title) || indexRow.test(title)) found.set(title, (found.get(title) || 0) + 1);
  }
  return found;
}

function leakedSections(previous, candidate) {
  const existing = markers(previous);
  return [...markers(candidate)].filter(([key, count]) => count > (existing.get(key) || 0))
    .map(([key]) => key);
}

module.exports = { leakedSections };

