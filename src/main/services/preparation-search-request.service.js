'use strict';

const { evidenceKind } = require('../../shared/blueprint-evidence');
const { relevantExcerpt } = require('./preparation-public-search.service');
const searchWord = /web|联网|搜集|搜索|重搜|查找|检索|找出来/iu;
const wantsSearch = message => searchWord.test(message) && !/(?:不要|不用|无需|停止|取消)(?:再|继续)?(?:搜索|搜集|检索|查找)/u.test(message) &&
  (/资料|素材|截图|网页|正文|链接|文字/u.test(message) || /(?:重新|再次|再|继续)(?:搜索|检索|搜集)|重搜/u.test(message));

function screenshotTopics(text) {
  const topics = [];
  const raw = String(text || '');
  const right = raw.match(/(?:^|\n)\s*(?:#{1,6}\s*)?(?:右半区|右边栏|右侧|右栏)(?=[（(【：:\s]|结果|内容|面板|区域)[^\n]{0,65}(?:\n|$)/u);
  const region = right ? raw.slice(right.index + right[0].length) : raw;
  const hasReadingRows = /[·・]\s*(?:可读内容已处理|已读内容|待读内容)/u.test(region);
  for (const line of region.split(/\r?\n/u)) {
    let row = line.trim().replace(/^(?:[-*]\s*)?(?:\d{1,2}[.、)）]\s*)?/u,'').trim();
    if (/^(?:[^：:]{0,15}(?:文本|说明|提示|按钮|卡片|颜色|布局|文字)[:：]|paragraph\s*:\s*\d)/iu.test(row)) continue;
    const marked = /[▼▶▽▷▾▸]|[·・]\s*(?:可读|已读|待读)|(?:材料|素材|资料|子?条目)(?:名称|标题)?[:：]/u.test(row);
    if (right && hasReadingRows && !/[·・]\s*(?:可读|已读|待读)/u.test(row)) continue;
    if (!marked && (right || !/^\s*(?:[-*]\s*)?\d{1,2}[.、)）]/u.test(line))) continue;
    row = row.replace(/^[^▼▶▽▷▾▸]{0,45}[:：]\s*(?=[▼▶▽▷▾▸])/u,'')
      .replace(/^(?:[^：:]{0,14}(?:子?条目|材料|资料|素材)(?:名称|标题)?[:：]\s*)?/u,'')
      .replace(/^[▼▶▽▷▾▸]\s*/u,'').split(/\s*[·・]\s*(?:可读|已读|完成|待读)/u)[0].replace(/^\*\*(.+)\*\*$/u,'$1').trim();
    if (/版权|备案|许可|paragraph:|展开状态|折叠状态|原件|目录行|课程清单|目录作为|截图|已选课程|已记录|已确认|课程名称|课程定位|待核对|待确认|请|我要求|[.](?:docx?|pptx?|xlsx?|pdf)\b/iu.test(row)) continue;
    if (row.length >= 4 && row.length <= 85 && !topics.includes(row)) topics.push(row);
  }
  return topics;
}

async function searchRequest(search, { courseTitle, teacher, screenshot, currentScreenshot = false, previous, adopted = [] }) {
  const useScreenshot = Boolean(screenshot && (currentScreenshot || /截图|图片|图中/u.test(teacher)));
  const requested = useScreenshot ? screenshotTopics(screenshot) : [];
  const retry = /重试|继续搜/u.test(teacher) && previous?.topics?.some(topic=>topic.status!=='ready');
  const previousTopics = retry ? new Map(previous.topics.map(topic => [topic.title, topic])) : new Map();
  const fallback = (currentScreenshot || useScreenshot) && !requested.length;
  const named = [...teacher.matchAll(/[《「“]([^》」”]{2,80})[》」”]/gu)].map(m=>m[1]).filter(s=>!/[.](?:docx?|pdf|pptx?)$/i.test(s));
  if (!named.length && !useScreenshot) {
    const subject=teacher.match(/(?:搜索|查找|检索|搜集)(?:一下)?(?:关于)?([^，。；;！？]{2,45}?)(?:相关的?|的)?(?:文字|文本)?(?:素材|资料|正文|链接)/u)?.[1]?.trim();
    const filler=/^(?:的|来|去|帮我|帮忙|能力|功能|工具|查找?|找|搜集|搜索|出|下|相关|更多|一些|新的|需要的|公开|权威|补充|这些|全部|文字|文本)+$/u;
    if (subject && !filler.test(subject)) named.push(subject);
  }
  const previousTitles=previous?.topics?.map(t=>t.title) || [];
  const topics = requested.length ? requested : retry ? [...previousTopics.keys()] : named.length ? [...new Set(named)] :
    (fallback || /继续搜|重搜|重新搜/.test(teacher)) && previousTitles.length ? previousTitles : [courseTitle];
  const previousSources = new Map((previous?.sources || []).filter(source => evidenceKind(source) === 'excerpt')
    .map(source => [source.id, source]));
  const retained = new Map(topics.flatMap(title => {
    const topic = previousTopics.get(title);
    return topic?.status === 'ready' && topic.sourceIds?.length &&
      topic.sourceIds.every(id => previousSources.has(id)) ? [[title, topic]] : [];
  }));
  const outstanding = topics.filter(title => !retained.has(title));
  const unseen = outstanding.filter(title => !previousTopics.has(title) || previousTopics.get(title).status === 'pending');
  const pending = (/继续搜/u.test(teacher) && unseen.length ? unseen : outstanding).slice(0, 8);
  const existing=[...(previous?.sources || []),...adopted];
  const rows = await Promise.allSettled(pending.map(topic => search(topic, { focused: topic !== courseTitle, existing })));
  const outcomes = new Map(pending.map((title, index) => [title, rows[index]]));
  const sourceById = new Map();
  const results = topics.map(title => {
    const saved = retained.get(title);
    if (saved) {
      for (const id of saved.sourceIds) if (!sourceById.has(id)) sourceById.set(id, previousSources.get(id));
      return saved;
    }
    const result = outcomes.get(title);
    if (!result) {
      const previousTopic = previousTopics.get(title);
      if (previousTopic?.status === 'failed' || previousTopic?.status === 'empty') return previousTopic;
      return { title, sourceIds: [], status: 'pending' };
    }
    const candidates = result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : [];
    const excludedKinds = [...new Set(candidates.map(evidenceKind).filter(kind => kind !== 'excerpt'))];
    const sourceIds = [...new Set(candidates
      .filter(source => evidenceKind(source) === 'excerpt' && source.url && source.id && relevantExcerpt(title,source) &&
        !existing.some(old=>(old.url || old.sourceUrl)===source.url &&
          (old.excerpt || old.text || '').replace(/\s+/g,'').includes(source.excerpt.replace(/\s+/g,'')))).slice(0, requested.length ? 2 : 4)
      .map(source => { if (!sourceById.has(source.id)) sourceById.set(source.id, source); return source.id; }))];
    return { title, sourceIds, status: sourceIds.length ? 'ready' : result.status === 'rejected' ? 'failed' : 'empty',
      ...(excludedKinds.length ? { excludedKinds } : {}) };
  });
  const remaining = results.filter(row => row.status === 'pending').length;
  const status = results.every(row => row.status === 'ready') ? 'ready' : remaining || sourceById.size ? 'partial' : 'empty';
  const notes=[];
  if (fallback) notes.push('截图中未读到明确条目，本轮按「'+topics.join('、')+'」查找文字资料。');
  if (remaining) notes.push('本轮已处理一批，还有 ' + remaining + ' 项待搜索，可发送「继续搜索」接着查。');
  else if (!sourceById.size && results.every(r=>r.status==='empty')) notes.push('已重新查找，本轮没有新增的可核验正文。已采用资料保留，可改用更具体的主题再查。');
  return { status, topics: results, sources: [...sourceById.values()], ...(notes.length ? {note:notes.join('')} : {}) };
}

module.exports = { wantsSearch, screenshotTopics, searchRequest };
