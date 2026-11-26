'use strict';

const { fetchPublicHtml } = require('./lecture-public-source.service');
const { decodeXml, attributes, sha256 } = require('./office-extraction-evidence');
const { evidenceKind, nonTextUrl } = require('../../shared/blueprint-evidence');
const INDEXES = [
  ['国家应急广播', 'https://www.cneb.gov.cn/kepu/'],
  ['国家应急广播', 'https://www.cneb.gov.cn/kepuku/kpzsk/'],
  ['应急管理部', 'https://www.mem.gov.cn/kp/'],
  ['应急管理部', 'https://www.mem.gov.cn/kp/zrzh/'],
  ['教育部', 'https://www.moe.gov.cn/'],
];
const TEXT_REFERENCE_PAGES = [
  { publisher: '永春县人民政府消防大队互动知识库', title: '如何正确拨打119火警电话？',
    url: 'https://www.fjyc.gov.cn/hdjl/hdzsk/xfdd/202309/t20230927_2944498.htm',
    aliases: ['应急报告', '报告火情', '火警', '报警'], section: ['起火部位', '起火原因', '被困', '街道名称'] },
  { publisher: '绩溪县人民政府', title: '绩溪县东山中学消防应急预案',
    url: 'https://www.cnjx.gov.cn/OpennessContent/show/2920729.html',
    aliases: ['应急报告', '学校报告', '校园报警'], section: ['报警时要讲明', '立即向学校领导'] },
  { publisher: '上海市应急管理局', title: '上海市综合防灾安全韧性分区分级建设指南',
    url: 'https://yjglj.sh.gov.cn/xxgk/zfxxgk/zcwj/yjczyzh/20230920/aacce4f9ebd14a0e8e47ea8674ddcee8.html',
    aliases: ['防灾地图', '风险地图', '疏散路线'], section: ['风险地图应标示', '制作标识清晰'] },
  { publisher: '北京市人民政府', title: '关于加强本市城乡社区综合防灾减灾工作的指导意见',
    url: 'https://www.beijing.gov.cn/zhengce/gfxwj/sj/202205/t20220531_2725044.html',
    aliases: ['防灾地图', '风险地图', '疏散路线'], section: ['应急疏散路线的绘制', '社区防灾减灾电子地图包括'] },
  { publisher: '应急管理部', title: '全国基础版家庭应急物资储备建议清单',
    url: 'https://www.mem.gov.cn/kp/shaq/202011/t20201129_372149.shtml',
    aliases: ['应急食品', '家庭防灾', '应急物资'], section: ['方便食品', '饮用水'], tableRows: true },
  { publisher: '广州市应急管理局', title: '广州市“家庭医疗应急包”建议清单',
    url: 'https://yjglj.gz.gov.cn/zwgk/tzgg/content/post_10259005.html',
    aliases: ['应急食品', '家庭应急包'], section: ['方便食品'], tableRows: true },
  { publisher: '福州市人民政府', title: '家庭应急包需要准备些什么？',
    url: 'https://www.fuzhou.gov.cn/zgfzhd/znhd/syjj/aqsc/202609/t20260930_5378110.htm',
    aliases: ['应急食品', '家庭防灾', '应急物资'], section: ['至少需要准备食物和水'] },
  { publisher: '吉林省应急管理厅', title: '吉林省家庭应急物资储备建议清单',
    url: 'https://yjt.jl.gov.cn/kpg/shaq/202208/t20220801_8528563.html',
    aliases: ['应急食品', '家庭防灾', '应急物资'], section: ['老年人特殊食品', '压缩饼干', '饮用水'] },
  { publisher: '国家应急广播', title: '地震（国家应急广播科普知识库）',
    url: 'https://www.cneb.gov.cn/kepuku/ziranzaihai/dizhizaihai/dizhen/',
    aliases: ['老年人地震', '老年人避险', '居家地震', '地震避险'], section: ['老年人由于反应速度较慢', '老年人如何', '老年人'] },
  { publisher: '应急管理部', title: '地震避险自救互救常识',
    url: 'https://www.mem.gov.cn/kp/zrzh/201902/t20190226_366163.shtml', topics: ['地震', '灾害', '避险', '防灾'] },
  { publisher: '国家应急广播', title: '雷雨天气注意事项 13项安全知识',
    url: 'https://www.cneb.gov.cn/2015/07/22/ARTI1437556480965577_2.shtml', topics: ['雷电', '雷雨', '灾害', '避险', '防灾'], aliases: ['雷电', '雷雨'], section: ['雷电', '雷击'] },
  { publisher: '济宁市人民政府', title: '济宁市观音阁小学应急预案（学生报告对象）',
    url: 'https://www.jining.gov.cn/art/2026/4/28/art_82722_2803479.html',
    aliases: ['应急报告', '险情报告', '学生报告'], section: ['第一发现人', '向班主任报告'] },
  { publisher: '金寨县人民政府', title: '汤家汇实验学校预警机制（信息报告要素）',
    url: 'https://www.ahjinzhai.gov.cn/public/6624689/38871872.html',
    aliases: ['应急报告', '险情报告', '报告要素'], section: ['发生事件的时间、地点', '需要有关部门和单位协助'] },
];
const plain = html => decodeXml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const boilerplate = /版权所有|授权联系电话|ICP备|公网安备|许可证号|责编[:：]|浏览量/u;

function matchingTableRows(html, terms) {
  // Read only vetted references' rows with at least two populated cells.
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(row => {
    const cells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(cell => plain(cell[1])).filter(Boolean);
    const text = cells.join(' | ');
    return cells.length >= 2 && text.length >= 25 && text.length <= 350 &&
      !boilerplate.test(text) && cells.some(cell => terms.some(term => cell === term)) ? [text] : [];
  });
}

function queryTerms(title) {
  const words = title.match(/[\u4e00-\u9fff]{2,}|[a-z0-9]{3,}/gi) || [];
  return [...new Set(words.flatMap(word => word.length <= 3 ? [word] :
    Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))))].slice(0, 24);
}

function relevantExcerpt(topic, source) {
  if (!source?.excerpt) return false;
  const focus = String(topic).split(/——|—/u).filter(Boolean).at(-1) || String(topic);
  const body = source.excerpt.replace(/\s+/g, '');
  const reference = TEXT_REFERENCE_PAGES.find(hit=>hit.url === source.url);
  if (reference?.aliases?.some(alias=>topic.includes(alias)) && reference.section?.some(term=>body.includes(term))) return true;
  if (reference?.topics?.some(term=>topic.includes(term) && body.includes(term))) return true;
  const generic = new Set(['制作','如何','进行','有关','关于','相关','内容','资料','素材','课程','教育','学习','学生','学校','工作','发展','要求','信息','应急','措施','方法','知识','需要','了解','加强']);
  const terms = queryTerms(focus).filter(term=>!generic.has(term));
  if (!terms.length) return false;
  return terms.some(term=>term.length>=3 && body.includes(term)) ||
    terms.filter(term=>body.includes(term)).length >= Math.min(2,terms.length);
}

function candidates(page, publisher, terms) {
  const site = new URL(page.url).hostname;
  return [...page.html.matchAll(/<a(\s[^>]+)>([\s\S]*?)<\/a>/gi)].flatMap(match => {
    const name = plain(match[2]);
    if (!name || name.length > 150) return [];
    let url;
    try { url = new URL(attributes(match[1]).href, page.url); } catch { return []; }
    if (!/^https?:$/.test(url.protocol) || url.hostname !== site || url.pathname === '/' || !/\.s?html?$/.test(url.pathname)) return [];
    if (nonTextUrl(url.href)) return [];
    url.hash = '';
    const matches = terms.filter(term => name.includes(term));
    if (!matches.some(term => !['应急', '灾害'].includes(term))) return [];
    const score = matches.length * 10 + (/(校园|学校|地震|暴雨|洪水|防灾|疏散|预警)/.test(name) ? 3 : 0);
    return [{ title: name, url: url.toString(), publisher, score }];
  });
}

async function search(title, { load = fetchPublicHtml, focused = false, existing = [] } = {}) {
  const terms = queryTerms(title.slice(0, 100));
  if (!terms.length) return [];
  const references = TEXT_REFERENCE_PAGES.filter(hit => hit.aliases?.some(keyword => title.includes(keyword)) ||
    (!focused && hit.topics?.some(topic => terms.includes(topic))));
  const indexes = focused && references.length ? [] : await Promise.allSettled(INDEXES.map(async ([publisher, url]) =>
    candidates(await load(url, { timeoutMs: 9000, maxBytes: 5 * 1024 * 1024 }), publisher, terms)));
  const ranked = new Map(references.map(hit => [hit.url, { ...hit, score: 100 }]));
  for (const source of indexes) for (const hit of source.status === 'fulfilled' ? source.value : []) {
    if (focused && (references.length || hit.score < 20)) continue;
    const key = hit.url;
    if (!ranked.has(key) || ranked.get(key).score < hit.score) ranked.set(key, hit);
  }
  const previous = new Map();
  for (const source of existing) {
    const url=source.url || source.sourceUrl, text=source.excerpt || source.text;
    if (url && text) previous.set(url, (previous.get(url) || '') + '\n' + text.replace(/\s+/g,''));
  }
  const shortlist = [...ranked.values()].sort((a,b) => Number(previous.has(a.url)) - Number(previous.has(b.url)) || b.score - a.score).slice(0, 10);
  const checked = await Promise.allSettled(shortlist.map(async hit => {
    const page = await load(hit.url, { timeoutMs: 8000 });
    if (nonTextUrl(page.url) || new URL(page.url).hostname !== new URL(hit.url).hostname) return null;
    const article = await require('./web-extractor.service')._internal.defuddleExtract(page.html, page.url, { fullText: true });
    const body = String(article?.markdown || article?.text || '').trim();
    if (evidenceKind({ excerpt: body, url: page.url }) !== 'excerpt') return null;
    const lines = body.split(/\n+/).map(line => line.trim()).filter(Boolean);
    const paragraphs = lines.filter(line => line.length >= 25 && (/[。！？；]/u.test(line) || /^\|.+\|$/u.test(line)) &&
      !boilerplate.test(line));
    const contentTerms = hit.section || [...terms, ...(hit.topics || [])];
    const matching = paragraphs.filter(line => contentTerms.some(term => line.includes(term)));
    if (hit.section) {
      for (const [index, line] of lines.entries()) {
        if (line.length < 25 || !/[:：]$/u.test(line) || boilerplate.test(line) ||
            !hit.section.some(term => line.includes(term))) continue;
        const details = lines.slice(index + 1, index + 3).filter(part => /^[①②③④⑤⑥⑦⑧⑨⑩]/u.test(part) && !boilerplate.test(part));
        if (details.length) matching.push([line, ...details].join('\n'));
      }
    }
    if (hit.tableRows) matching.unshift(...matchingTableRows(page.html, contentTerms));
    const known=previous.get(page.url) || previous.get(hit.url) || '';
    if (!matching.length && !focused) matching.push(...paragraphs.filter(line=>line.includes(hit.title.slice(0,8))));
    const excerpt = [...new Set(matching)].filter(line=>!known.includes(line.slice(0,350).replace(/\s+/g,''))).slice(0, 3).join('\n').slice(0, 700);
    if (!excerpt) return null;
    return { id: sha256(page.url + '\n' + excerpt).slice(0, 18), title: hit.title, url: page.url, publisher: hit.publisher,
      excerpt, readAt: new Date().toISOString() };
  }));
  if ((checked.length && checked.every(item => item.status === 'rejected')) ||
      (!shortlist.length && indexes.length && indexes.every(item => item.status === 'rejected'))) {
    throw Object.assign(new Error('文字检索来源暂时无法读取，可重试本项。'), { code: 'PREPARATION_SEARCH_UNAVAILABLE' });
  }
  return checked.flatMap(item => item.status === 'fulfilled' && item.value && relevantExcerpt(title,item.value) ? [item.value] : []).slice(0, 4);
}

module.exports = { search, relevantExcerpt };
