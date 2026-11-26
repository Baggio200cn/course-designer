'use strict';

const { evidenceKind } = require('../../shared/blueprint-evidence');
const { search:publicSearch, relevantExcerpt, sharedIndexLoader } = require('./preparation-public-search.service');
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

// Resolve a teacher's reference to learning points against this notebook's latest blueprint.
function blueprintSearchScope(artifacts, courseTitle, teacher, currentScreenshot) {
  const shortage = /缺(?:少|乏)?(?:.{0,5})?(?:素材|材料|资料|依据|正文)|(?:素材|材料|资料|依据|正文).{0,5}(?:不足|不够|缺失|待补)|缺口|待补/u.test(teacher);
  const blueprintFeedback = /蓝图|教学进度表/u.test(teacher) && shortage;
  if (!blueprintFeedback && !/知识点/u.test(teacher)) return null;
  const count = teacher.match(/([0-9]+|[一二两三四五六七八九十])\s*(?:个|项|条)?\s*知识点/u)?.[1];
  const expected = Number(count) || ({一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10})[count] || null;
  if (!expected && !blueprintFeedback && !/蓝图|缺口|待补/u.test(teacher)) return null;
  const latest = artifacts.flatMap(item => {
    const schedule = item.type === 'schedule_table' ? item.content :
      item.type === 'teacher_conversation_turn' && item.content?.phase === 'blueprint' &&
      item.content.status === 'ready' ? item.content.result?.schedule : null;
    if (!schedule?.teachingPlan?.points?.length || schedule.header?.courseName !== courseTitle) return [];
    return [{ schedule, id: item.id, time: new Date(item.updatedAt || item.createdAt || 0).getTime() }];
  }).sort((a,b) => b.time - a.time || b.id - a.id)[0];
  const points = (latest?.schedule.teachingPlan?.points || []).filter(point =>
    point.title?.trim() && !['deferred','excluded'].includes(point.disposition));
  const gaps = points.filter(point => evidenceKind(point.source) !== 'excerpt');
  const names = points.map(point => point.title.trim());
  const visible = currentScreenshot ? screenshotTopics(currentScreenshot) : [];
  const matched = names.filter(name => visible.some(row => row.includes(name)));
  let identified = names;
  if (expected && matched.length === expected) identified = matched;
  else if (expected && names.length > expected) identified = gaps.length === expected ? gaps.map(p => p.title.trim()) : matched;
  else if (!expected && shortage && gaps.length) identified = gaps.map(p => p.title.trim());
  // Attached text may still be too thin to teach the point. Respect the teacher's request for additional evidence.
  const reviewingText = !expected && shortage && !gaps.length && names.length > 0;
  const titles = [...new Set(identified)];
  const pointIds = Object.fromEntries(titles.map(title => [title, points.filter(p => p.title.trim() === title).map(p => p.id).filter(Boolean)]));
  const objectives = Object.fromEntries(titles.map(title => [title, points.filter(p=>p.title.trim()===title).map(p=>p.objective||'').join(' ').slice(0,600)]));
  return { titles, pointIds, objectives, expected, reviewingText, missing: Math.max(0,(expected || 0) - titles.length), artifactId: latest?.id || null };
}

async function searchRequest(search, { courseTitle, teacher, screenshot, currentScreenshot = false, previous, adopted = [], blueprintScope, findCourseReferences = search === publicSearch ? publicSearch : null }) {
  const useScreenshot = Boolean(screenshot && (currentScreenshot || /截图|图片|图中/u.test(teacher)));
  const requested = blueprintScope ? blueprintScope.titles : useScreenshot ? screenshotTopics(screenshot) : [];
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
  const topics = blueprintScope ? requested : requested.length ? requested : retry ? [...previousTopics.keys()] : named.length ? [...new Set(named)] :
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
  const traces = new Map();
  const load = sharedIndexLoader();
  const rows = await Promise.allSettled(pending.map(topic => search(topic, { focused: topic !== courseTitle, existing, load, courseTitle, objective:blueprintScope?.objectives?.[topic] || '',
    observe: trace => traces.set(topic,trace) })));
  const outcomes = new Map(pending.map((title, index) => [title, rows[index]]));
  const sourceById = new Map();
  const results = topics.map(title => {
    const saved = retained.get(title);
    if (saved) {
      for (const id of saved.sourceIds) if (!sourceById.has(id)) sourceById.set(id, previousSources.get(id));
      return { ...saved, historicalSourceIds: saved.sourceIds, newSourceIds: [] };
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
      .filter(source => evidenceKind(source) === 'excerpt' && source.url && source.id && (source.supportRole === 'example' || relevantExcerpt(title,source,courseTitle)) &&
        !existing.some(old=>(old.url || old.sourceUrl)===source.url &&
          (old.excerpt || old.text || '').replace(/\s+/g,'').includes(source.excerpt.replace(/\s+/g,'')))).slice(0, 6)
      .map(source => { if (!sourceById.has(source.id)) sourceById.set(source.id, source); return source.id; }))];
    const priorTopic = previous?.topics?.find(row => row.title === title && blueprintScope?.artifactId &&
      row.blueprintArtifactId === blueprintScope.artifactId && row.pointIds?.some(id => blueprintScope.pointIds[title]?.includes(id)));
    const historicalSourceIds = blueprintScope ? [...previousSources.values()].filter(source =>
      (priorTopic?.sourceIds?.includes(source.id) || relevantExcerpt(title, source,courseTitle)) && !sourceIds.includes(source.id))
      .map(source => source.id) : [];
    return { title, ...(traces.has(title) ? { retrieval: traces.get(title) } : {}), sourceIds: [...sourceIds, ...historicalSourceIds], newSourceIds: sourceIds, historicalSourceIds,
      exampleSourceIds: [...sourceIds.filter(id => candidates.some(source=>source.id===id && source.supportRole==='example')),
        ...historicalSourceIds.filter(id => priorTopic?.exampleSourceIds?.includes(id))],
      status: sourceIds.length || historicalSourceIds.length ? 'ready' : result.status === 'rejected' ? 'failed' : 'empty',
      ...(excludedKinds.length ? { excludedKinds } : {}) };
  });
  // Course-level readings can help a teacher refine a missing topic. They are not selectable as direct evidence for it.
  const missingRows = results.filter(row => row.status === 'empty');
  if (blueprintScope && missingRows.length && findCourseReferences) {
    let contextReadings;
    try {
      contextReadings = await findCourseReferences(courseTitle,{focused:false,courseTitle,load});
    } catch { contextReadings = []; }
    const related = contextReadings.filter(source => source.url && evidenceKind(source)==='excerpt')
      .slice(0,3).map(({title,url,excerpt,publisher,useNote}) => ({title,url,excerpt,publisher,useNote}));
    for (const row of missingRows) row.relatedReadings = related;
  }
  const remaining = results.filter(row => row.status === 'pending').length;
  const status = !results.length ? 'empty' : blueprintScope?.missing ? (sourceById.size ? 'partial' : 'empty') : results.every(row => row.status === 'ready') ? 'ready' : remaining || results.some(row=>row.status==='ready') ? 'partial' : 'empty';
  const notes=[];
  if (blueprintScope) {
    const ready = results.filter(row => row.status === 'ready').length;
    const withNew = results.filter(row=>row.newSourceIds?.length).length;
    notes.push('已按本课蓝图核对 ' + topics.length + ' 项知识点，' + withNew + ' 项有新正文，共 ' + ready + ' 项有可审阅文字依据。');
    if (blueprintScope.reviewingText) notes.push('现有片段仍需核对教学深度，已按你的反馈逐项寻找补充正文。');
    if (blueprintScope.missing) notes.push('老师提到 ' + blueprintScope.expected + ' 项，另有 ' + blueprintScope.missing + ' 项尚无法对应名称，待补。可贴出对应蓝图页或补充名称。');
    else if (!topics.length) notes.push('尚未定位需补料的具体知识点，可补充名称。');
  } else if (fallback) notes.push('截图中未读到明确条目，本轮按「'+topics.join('、')+'」查找文字资料。');
  if (remaining) notes.push('本轮已处理一批，还有 ' + remaining + ' 项待搜索，可发送「继续搜索」接着查。');
  else if (results.length && !sourceById.size && results.every(r=>r.status==='empty')) notes.push('在本轮可访问来源中未找到新增的可核验正文。已采用资料保留，可改用更具体的主题再查。');
  const mappedTopics = blueprintScope ? results.map(row => ({ ...row, blueprintArtifactId: blueprintScope.artifactId,
    pointIds: blueprintScope.pointIds[row.title] || [] })) : results;
  return { status, topics: mappedTopics, sources: [...sourceById.values()], ...(notes.length ? {note:notes.join('')} : {}) };
}

module.exports = { wantsSearch, screenshotTopics, blueprintSearchScope, searchRequest };
