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
const { references: disasterReferences } = require('./preparation-disaster-text-references');
const TEXT_REFERENCE_PAGES = [
  ...disasterReferences,
  {publisher:'铜陵市应急管理局（公开国家减灾委员会等四部门文件）',title:'全国综合减灾示范社区创建管理办法',
    url:'https://yjglj.tl.gov.cn/tlsyjglj/c00052/pc/content/content_1684040153017544704.html',
    aliases:['防灾地图','风险地图','疏散路线'],section:['制作社区灾害风险地图'],
    useNote:'用于核对社区风险地图应展示的要素。学校练习采用示意材料，社区管理责任由相应单位承担。'},
  { publisher: '永春县人民政府消防大队互动知识库', title: '如何正确拨打119火警电话？',
    url: 'https://www.fjyc.gov.cn/hdjl/hdzsk/xfdd/202309/t20230927_2944498.htm',
    aliases: ['应急报告', '报告火情', '火警', '报警'], section: ['起火部位', '起火原因', '被困', '街道名称'] },
  { publisher: '绩溪县人民政府', title: '绩溪县东山中学消防应急预案',
    url: 'https://www.cnjx.gov.cn/OpennessContent/show/2920729.html',
    aliases: ['应急报告', '学校报告', '校园报警'], section: ['报警时要讲明', '立即向学校领导'] },
  { publisher: '上海市应急管理局', title: '上海市综合防灾安全韧性分区分级建设指南',
    url: 'https://yjglj.sh.gov.cn/xxgk/zfxxgk/zcwj/yjczyzh/20230920/aacce4f9ebd14a0e8e47ea8674ddcee8.html',
    aliases: ['防灾地图', '风险地图', '疏散路线'], section: ['风险地图应标示', '制作标识清晰'] },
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

const segmenter = new Intl.Segmenter('zh-CN', {granularity:'word'});
const teachingLabels = new Set('小学 初中 高中 学生 学校 教师 学习 教学 课堂 小组 能够 正确 进行 识别 理解 判断 知道 掌握 说明 基本 基础 要求 简单 常见 技巧 步骤 演练 模拟 操作 动作 知识点 相关 范例 示例 能力 具体 方法 应急 灾害 措施 内容 选择 材料 阶段 本课 事项 原则 处理 重点 情境 场景'.split(' '));
function searchWords(topic) {
  return [...new Set([...segmenter.segment(topic)].filter(item => item.isWordLike && item.segment.length >= 2 && !teachingLabels.has(item.segment))
    .map(item => item.segment))];
}

// The government index accepts category 'zhengce'. Search snippets only identify pages to open.
async function governmentResults(query, load) {
  const url = new URL('https://sousuo.www.gov.cn/search-gov/data');
  url.search = new URLSearchParams({t:'zhengce', q:query, p:'1', n:'5', sort:'score', searchfield:'title:content:summary'});
  const response = await load(String(url), {allowJson:true,timeoutMs:6500});
  const json = JSON.parse(response.html);
  if (json.code === 1001) return [];
  if (json.code !== 200 || !json.searchVO?.catMap) throw Error('官方搜索本轮未返回可解析结果');
  return Object.values(json.searchVO.catMap).flatMap(group => (group.listVO || []).flatMap(row => {
    let target;
    try {target=new URL(row.url);} catch {return [];}
    const title=plain(String(row.title || ''));
    if (!title || target.protocol !== 'https:' || !target.hostname.endsWith('.gov.cn') || nonTextUrl(target.href)) return [];
    return [{url:target.href, title, publisher:target.hostname, score:30+searchWords(query).filter(term=>title.includes(term)).length*10}];
  }));
}

// A section only supports its own aspect of a multi-topic source.
const sectionRules = {
  'school-plan': [[/避险|地震|震后/, ['待主震结束后']], [/报告|上报|续报/, ['起草事件报告']], [/演练方案|疏散演练/, ['演练应制定详细的演练方案']]],
  'community-report': [[/报告|报送|首报|续报/, ['首报要快']], [/风险点|风险辨识|社区避险/, ['主要风险点位']]],
  'school-drill': [[/演练|疏散|课堂模拟|躲[、，]?护/, ['让师生明确演练','合理划定学校']], [/复盘|演练评估/, ['填写评价表']]],
  rain: [[/暴雨|内涝|涉水|灾害避险/, ['尽快进入室内避雨','不要贸然涉水']]],
};
function sectionsFor(reference,topic) {
  return sectionRules[reference.id]?.filter(([rule]) => rule.test(topic)).flatMap(([,section]) => section) ?? reference.section;
}

const retiredGuidance = 'https://www.beijing.gov.cn/zhengce/gfxwj/sj/202205/t20220531_2725044.html';
function courseContextMatches(courseTitle, source) {
  if (!/灾害|避险|防灾|防汛|地震|雷电|雷雨/.test(courseTitle || '')) return true;
  if (TEXT_REFERENCE_PAGES.some(ref=>ref.url===source.url)) return true;
  const disaster=/避险|避难|疏散|防灾|减灾|救灾|灾情|灾害|险情|应急救援|突发事件|应急预案|应急演练|防汛|地震|防震|雷电|雷雨|暴雨|洪水|内涝|火灾/u;
  return disaster.test(source.title || '') && disaster.test(source.excerpt || '');
}
function relevantExcerpt(topic, source, courseTitle) {
  if (!courseContextMatches(courseTitle,source)) return false;
  if(source?.url === retiredGuidance) return false;
  if (!source?.excerpt) return false;
  const focus = String(topic).split(/——|—/u).filter(Boolean).at(-1) || String(topic);
  const body = source.excerpt.replace(/\s+/g, '');
  const known = TEXT_REFERENCE_PAGES.filter(hit=>hit.url === source.url);
  if (known.some(ref=>ref.aliases?.some(alias=>topic.includes(alias)) && sectionsFor(ref,topic)?.some(term=>body.includes(term)))) return true;
  if (known.some(ref=>sectionRules[ref.id]) && !known.some(ref=>sectionsFor(ref,topic)?.some(term=>body.includes(term)))) return false;
  const words=searchWords(focus);
  if (!words.length || !words.some(term=>body.includes(term))) return false;
  const anchors = words.filter(term => !['报告','安全','避险','程序','规范','流程','环节','记录','分类'].includes(term));
  if (anchors.length && !anchors.some(term=>body.includes(term))) return false;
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
    if (!matches.some(term => !['应急', '灾害', ...teachingLabels].includes(term))) return [];
    const score = matches.length * 10 + (/(校园|学校|地震|暴雨|洪水|防灾|疏散|预警)/.test(name) ? 3 : 0);
    return [{ title: name, url: url.toString(), publisher, score }];
  });
}

function sharedIndexLoader() {
  const indexUrls = new Set(INDEXES.map(([,url]) => url));
  const pages = new Map();
  return (url, options) => {
    if (!indexUrls.has(url)) return fetchPublicHtml(url,options);
    if (!pages.has(url)) {
      const pending = fetchPublicHtml(url, options).catch(error => {
        pages.delete(url);
        throw error;
      });
      pages.set(url, pending);
    }
    return pages.get(url);
  };
}

async function search(title, { load = fetchPublicHtml, focused = false, existing = [], observe, objective = '', courseTitle = '' } = {}) {
  const terms = queryTerms(title.slice(0, 100));
  if (!terms.length) return [];
  const teachingText = title + ' ' + objective;
  const emergency = /灾害|避险|防灾/.test(courseTitle);
  const compare = emergency && /比较|对比|灾害类型|灾害种类|灾种|不同.{0,5}(?:情境|灾害|避险)|多种灾害|分情境|按.{0,6}(?:灾害|险情)|(?:灾害|险情).{0,8}(?:选择|匹配|对应)/.test(teachingText);
  const plan = emergency && /方案|预案|疏散计划/.test(teachingText);
  const facets = compare ? ['暴雨','地震避险','雷电','疏散演练'] : plan ? ['演练方案','校园避险','风险辨识'] : [];
  const discoveryText = [teachingText,...facets].join(' ');
  const references = TEXT_REFERENCE_PAGES.filter(hit => (hit.aliases?.some(keyword => discoveryText.includes(keyword)) ||
    (!focused && hit.topics?.some(topic => terms.includes(topic)))) && (!sectionRules[hit.id] || sectionsFor(hit,discoveryText).length))
    .map(hit => ({...hit,section:sectionsFor(hit,discoveryText)}));
  const indexes = await Promise.allSettled(INDEXES.map(async ([publisher, url]) =>
    candidates(await load(url, { timeoutMs: 9000, maxBytes: 5 * 1024 * 1024 }), publisher, terms)));
  const indexHits = indexes.flatMap(row => row.status === 'fulfilled' ? row.value : []);
  // Only transmit terms independently visible in public titles/subject headings.
  const publicHeadings = [...TEXT_REFERENCE_PAGES.flatMap(ref=>[ref.title,...(ref.aliases||[]),...(ref.topics||[])]),...indexHits.map(hit=>hit.title)].join(' ');
  let words=[...new Set([...facets,...searchWords(discoveryText)])].filter(term => publicHeadings.includes(term));
  if (!words.length) words = searchWords(courseTitle).filter(term=>publicHeadings.includes(term));
  const queries=[...new Set([words.slice(0,2).join(' '),...words.slice(0,2)])].filter(Boolean).slice(0,3);
  const discovery = await Promise.allSettled(queries.map(q=>governmentResults(q,load)));
  const ranked = new Map();
  for (const hit of references) {
    const prior=ranked.get(hit.url);
    ranked.set(hit.url,{...hit, score:100, section:prior ? [...new Set([...(prior.section||[]),...(hit.section||[])])] : hit.section});
  }
  for (const source of [...indexes,...discovery]) for (const hit of source.status === 'fulfilled' ? source.value : []) {
    if (focused && hit.score < 20) continue;

    const key = hit.url;
    if (!ranked.has(key) || ranked.get(key).score < hit.score) ranked.set(key, hit);
  }
  const previous = new Map();
  for (const source of existing) {
    const url=source.url || source.sourceUrl, text=source.excerpt || source.text;
    if (url && text) previous.set(url, (previous.get(url) || '') + '\n' + text.replace(/\s+/g,''));
  }
  const shortlist = [...ranked.values()].sort((a,b) => Number(b.score >= 100) - Number(a.score >= 100) ||
    Number(previous.has(a.url)) - Number(previous.has(b.url)) || b.score - a.score).slice(0, 14);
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
    const illustrative = facets.some(facet => hit.aliases?.includes(facet)) && !hit.aliases?.some(alias=>teachingText.includes(alias));
    const suitable = line => !emergency ||
      ((!/老年人|老人|婴幼儿/.test(line) || /老年人|老人|婴幼儿/.test(teachingText)) &&
       (!/党中央|有关省级人民政府|国家防灾减灾救灾委员会|堤防决口|水库垮坝|火山现场应急工作队伍/.test(line) ||
        /中央|省级|堤防|水库|火山/.test(teachingText)));
    const scoped = source => relevantExcerpt(title, source, courseTitle) ||
      (illustrative && hit.section?.some(term=>source.excerpt.includes(term)));
    const matching = paragraphs.filter(line => contentTerms.some(term => line.includes(term)) &&
      scoped({url:page.url,title:hit.title,excerpt:line}));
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
    const excerpt = [...new Set(matching)].filter(suitable).filter(line=>!known.includes(line.slice(0,350).replace(/\s+/g,''))).slice(0, 3).join('\n').slice(0, 700);
    if (!excerpt) return null;
    return { id: sha256(page.url + '\n' + excerpt).slice(0, 18), title: hit.title, url: page.url, publisher: hit.publisher,
      excerpt, ...(illustrative || compare ? {supportRole:'example', useNote:(compare ? '分情境参考：本段只说明一种情境，可与其他灾种原文并列比较。' : '作为本知识点可选的教学示例，请核对情境、学段与责任人。')+(hit.useNote || '')} :
        hit.useNote ? {useNote:hit.useNote} : {}), readAt: new Date().toISOString() };
  }));
  const hits = checked.flatMap(item => item.status === 'fulfilled' && item.value && (item.value.supportRole==='example' || relevantExcerpt(title,item.value,courseTitle)) ? [item.value] : []);
  const distinct = [], secondary = [], passages = new Set(), publishers = new Set();
  for (const hit of hits) {
    const quote = hit.excerpt.replace(/\s/g,'');
    if (passages.has(quote)) continue;
    passages.add(quote);
    const host = new URL(hit.url).hostname.replace(/^www\./,'');
    (publishers.has(host) ? secondary : distinct).push(hit);
    publishers.add(host);
  }
  const sources = [...distinct,...secondary].slice(0,8);
  if (observe) observe({ indexes: indexes.length, accessibleIndexes:indexes.filter(x=>x.status==='fulfilled').length,
    officialQueries:queries.length, completedQueries:discovery.filter(x=>x.status==='fulfilled').length,
    discovered:discovery.flatMap(x=>x.status==='fulfilled'?x.value:[]).length, pages:checked.length,
    accessible:checked.filter(x=>x.status==='fulfilled').length, newExcerpts:sources.length });
  if ((checked.length && checked.every(item => item.status === 'rejected')) ||
      (!shortlist.length && indexes.length && indexes.every(item => item.status === 'rejected'))) {
    throw Object.assign(new Error('文字检索来源暂时无法读取，可重试本项。'), { code: 'PREPARATION_SEARCH_UNAVAILABLE' });
  }
  return sources;
}

module.exports = { search, relevantExcerpt, sharedIndexLoader };
