'use strict';

const { fetchPublicHtml } = require('./lecture-public-source.service');
const { decodeXml, attributes, sha256 } = require('./office-extraction-evidence');
const { evidenceKind, videoUrl } = require('../../shared/blueprint-evidence');
const INDEXES = [
  ['国家应急广播', 'https://www.cneb.gov.cn/kepu/'],
  ['国家应急广播', 'https://www.cneb.gov.cn/kepuku/'],
  ['应急管理部', 'https://www.mem.gov.cn/kp/'],
  ['教育部', 'https://www.moe.gov.cn/'],
];
const plain = html => decodeXml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function queryTerms(title) {
  const words = title.match(/[\u4e00-\u9fff]{2,}|[a-z0-9]{3,}/gi) || [];
  return [...new Set(words.flatMap(word => word.length <= 3 ? [word] :
    Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))))].slice(0, 24);
}

function candidates(page, publisher, terms) {
  const site = new URL(page.url).hostname;
  return [...page.html.matchAll(/<a(\s[^>]+)>([\s\S]*?)<\/a>/gi)].flatMap(match => {
    const name = plain(match[2]);
    if (!name || name.length > 150) return [];
    let url;
    try { url = new URL(attributes(match[1]).href, page.url); } catch { return []; }
    if (!/^https?:$/.test(url.protocol) || url.hostname !== site || url.pathname === '/' || !/\.s?html?$/.test(url.pathname)) return [];
    if (videoUrl(url.href)) return [];
    url.hash = '';
    const matches = terms.filter(term => name.includes(term));
    if (!matches.length) return [];
    const score = matches.length * 10 + (/(校园|学校|地震|暴雨|洪水|防灾|疏散|预警)/.test(name) ? 3 : 0);
    return [{ title: name, url: url.toString(), publisher, score }];
  });
}

async function search(title, { load = fetchPublicHtml } = {}) {
  const terms = queryTerms(title.slice(0, 100));
  if (!terms.length) return [];
  const indexes = await Promise.allSettled(INDEXES.map(async ([publisher, url]) =>
    candidates(await load(url, { timeoutMs: 9000, maxBytes: 5 * 1024 * 1024 }), publisher, terms)));
  const ranked = new Map();
  for (const source of indexes) for (const hit of source.status === 'fulfilled' ? source.value : []) {
    const key = new URL(hit.url).pathname.split('/').at(-1);
    if (!ranked.has(key) || ranked.get(key).score < hit.score) ranked.set(key, hit);
  }
  const shortlist = [...ranked.values()].sort((a,b) => b.score - a.score).slice(0, 10);
  const checked = await Promise.allSettled(shortlist.map(async hit => {
    const page = await load(hit.url, { timeoutMs: 8000 });
    if (videoUrl(page.url) || new URL(page.url).hostname !== new URL(hit.url).hostname) return null;
    const article = await require('./web-extractor.service')._internal.defuddleExtract(page.html, page.url);
    const body = String(article?.text || article?.markdown || '').trim();
    if (evidenceKind({ excerpt: body, url: page.url }) === 'video-page') return null;
    const paragraphs = body.split(/\n+/).map(line => line.trim()).filter(line =>
      line.length >= 25 && /[。！？；]/u.test(line) &&
      !/版权所有|授权联系电话|ICP备|公网安备|许可证号|责编[:：]|浏览量/u.test(line));
    const excerpt = paragraphs.find(line => terms.some(term => line.includes(term))) ||
      paragraphs.find(line => line.includes(hit.title.slice(0, 8)));
    if (!excerpt) return null;
    return { id: sha256(page.url).slice(0, 18), title: hit.title, url: page.url, publisher: hit.publisher,
      excerpt: excerpt.slice(0, 350), readAt: new Date().toISOString() };
  }));
  return checked.flatMap(item => item.status === 'fulfilled' && item.value ? [item.value] : []).slice(0, 4);
}

module.exports = { search };
