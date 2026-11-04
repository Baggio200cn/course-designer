'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { fields } = require('./artifact-revision.service');
const SKILLS = { facts: '教学依据与假设核对', opening: '开场策划与受众', narration: '教师口播', storyboard: '分镜与课件复用', visual: '职业教育画面提示词', handoff: '完整包与 JOJO 交接' };
const SECTIONS = { concept: '开场构思', narration: '教师口播', storyboard: '分镜草稿', prompts: '镜头提示词', handoff: '制作交接' };
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const def = (name, description, properties = {}, required = []) => ({ type: 'function', function: { name, description,
  parameters: { type: 'object', properties, required, additionalProperties: false } } });
const tools = [
  def('redirect_to_lesson', '整条请求与本节微课策划无关时，提醒老师本助手的职责。不生成或修改任何草稿；教学类比、制作问题、闲聊问候不能误判', {}),
  def('list_sources', '查询本课本节三份来源的真实状态及长度，不跨课'),
  def('read_source', '按来源ID读已确认正文；老师指定课件页时传page，只读该页；可按关键词或offset续读', { id: str('list_sources返回的ID'), page: {type:'integer', minimum:1}, query: str('可选关键词'), offset: { type: 'integer', minimum: 0 } }, ['id']),
  def('load_skill', '按需加载微课策划技能', { name: str('技能名', { enum: Object.keys(SKILLS) }) }, ['name']),
  def('remember_preference', '记住老师明确说过的要求；quote必须逐字来自老师消息，不可自编', { key: str('要求名称，最多40字'), quote: str('老师原话，最多1000字') }, ['key', 'quote']),
  def('write_section', '保存或更新一段局部作品，其他段保留；完整包会退回局部草稿待重新整理', { section: str('段名', { enum: Object.keys(SECTIONS) }), text: str('整段最新文字，最多12000字') }, ['section', 'text']),
  def('patch_section', '精确替换局部草稿的一处文字，其余逐字保留。改第一句时只传第一句原文', { section: str('段名', { enum: Object.keys(SECTIONS) }), oldText: str('仅待修改原文，必须唯一'), text: str('替换为') }, ['section','oldText','text']),
  def('set_plan', '基于已读来源保存完整候选包；并非确认。shots时长合计等于所选时长，每个sourceId须有原文证据', {
    plan: { type: 'object', properties: { title: str('标题'), goal: str('教学用途'), teacherTasks: { type: 'array', items: { type: 'string' } },
      shots: { type: 'array', minItems: 2, maxItems: 15, items: { type: 'object', properties: { seconds: { type: 'integer' }, method: str('制作方式', { enum: ['teacher', 'slide', 'ai', 'jojo'] }), visual: str('画面'), narration: str('口播'), prompt: str('AI或JOJO需提示词，其余空串'), sources: { type: 'array', items: { type: 'string' } }, review: str('专业核对事项') }, required: ['seconds', 'method', 'visual', 'narration', 'sources', 'review'], additionalProperties: false } } }, required: ['title', 'goal', 'shots'], additionalProperties: false },
    evidence: { type: 'array', items: { type: 'object', properties: { sourceId: str('来源ID'), quote: str('从read_source读到的连续原文，至少8字') }, required: ['sourceId', 'quote'], additionalProperties: false } }
  }, ['plan', 'evidence']),
  def('patch_plan', '仅修改当前完整包的一个字段，保留其他镜头；oldText必须匹配现有内容', {
    shotId: { type: 'integer', description: '镜头编号；标题/教学用途时不填' }, field: str('字段', { enum: ['title', 'goal', 'narration', 'visual', 'prompt', 'review'] }), oldText: str('待替换字段原文'), text: str('字段最新文字')
  }, ['field', 'oldText', 'text']),
  def('check_draft', '检查当前草稿的完整性、变更和来源状态；结构通过不代表教学质量通过'),
];
function body(source) { return fields(source.content).map(f => `${f.label}: ${f.text}`).join('\n'); }
function checked(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error(`${label}必须为非空文字，最多${max}字`);
  return value.trim();
}
function planSections(plan) { return { concept: `${plan.title}\n${plan.goal}`, narration: plan.shots.map(s => `镜头${s.id}：${s.narration}`).join('\n\n'),
  storyboard: plan.shots.map(s => `镜头${s.id} · ${s.seconds}秒 · ${s.method}\n${s.visual}\n核对：${s.review}`).join('\n\n'),
  prompts: plan.shots.filter(s => s.prompt).map(s => `镜头${s.id}：${s.prompt}`).join('\n\n'), handoff: plan.teacherTasks.join('\n') }; }
function createTools({ state, durationSec, draft, preferences, teacherMessages, validatePlan, mode }) {
  const {turnPolicy, allowed} = require('./micro-turn-policy');
  const readIds = new Set(), readExcerpts = new Map(), events = [], changes = [], loaded = new Set();
  const message=teacherMessages.at(-1), turn=turnPolicy(message,draft,mode), scope=turn.scope;
  const canUse=name=>allowed(turn,name,message);
  // Bind identity and the original field value on the server. The model supplies only the replacement,
  // and cannot select a different shot or have to reproduce a long field from memory.
  const bound = scope ? Object.fromEntries(Object.entries(scope).filter(([key]) => key !== 'tool')) : {};
  if (scope?.tool === 'patch_plan') bound.oldText = draft.plan.shots.find(s=>s.id===scope.shotId)[scope.field];
  const availableTools = () => tools.filter(t=>canUse(t.function.name)).map(t=>{
    if (t.function.name !== scope?.tool) return t;
    return def(scope.tool, '写入老师本轮指定的位置。仅提供新的文字，位置和原文已由系统绑定。', {text:str('老师要求的新文字')}, ['text']);
  });
  const diff = [];
  let edited = false, writeHandled = false;
  const source = id => state.sources.find(s => String(s.id) === String(id) && s.usable);
  const check = () => ({ complete: Boolean(draft.plan), sourceVersion: state.sourceVersion,
    sections: Object.keys(draft.sections || {}), changes: [...changes], teacherReviewRequired: true,
    missing: draft.plan ? [] : ['完整分镜制作包尚未整理或局部修改后需重新整合'], evidence: draft.evidence || [] });
  const noteChange = (label, before, after) => { edited = true; changes.push(label); if (before != null && after != null) diff.push({ label, before, after }); };
  async function execute(name, a) {
    const spec = tools.find(t => t.function.name === name)?.function.parameters;
    if (!spec || !a || Array.isArray(a) || typeof a !== 'object' || Object.keys(a).some(k => !Object.hasOwn(spec.properties, k))) throw Error('未知工具或参数');
    if (!canUse(name)) throw Error('本轮只允许执行已授权的操作，不能写入其他内容');
    if (name === scope?.tool) {
      if (writeHandled) throw Error('指定位置已处理，请结束本轮并向老师说明');
      if (Object.entries(bound).some(([k,v])=>Object.hasOwn(a,k) && a[k]!==v)) throw Error('本轮只允许修改老师点名的内容');
      a = { ...bound, ...a };
    }
    if (spec.required.some(k => !Object.hasOwn(a, k))) throw Error('工具参数缺少必填项');
    if (scope && ['write_section','set_plan','patch_plan','patch_section'].includes(name) &&
      (name !== scope.tool || Object.entries(scope).some(([k,v]) => k !== 'tool' && a[k] !== v))) throw Error('本轮只允许修改老师点名的内容：' + JSON.stringify(scope));
    switch (name) {
      case 'list_sources': return state.sources.map(({ content, ...s }) => ({ ...s, chars: content ? body({ content }).length : 0 }));
      case 'read_source': {
        const s = source(a.id); if (!s) throw Error('来源不属于本节已确认资料，不能读取');
        let content = s.content;
        if (a.page != null) {
          if (s.type !== 'ppt_outline' || !Number.isSafeInteger(a.page) || a.page < 1) throw Error('页码只适用于本节课件');
          const pages = Array.isArray(content.pptPages) ? content.pptPages : [];
          content = pages.find((entry,i)=>Number(entry?.pageNumber ?? i+1) === a.page);
          if (!content) return { id:s.id, page:a.page, found:false };
        }
        const all = body({content}); let offset = a.offset == null ? 0 : a.offset;
        if (!Number.isInteger(offset) || offset < 0 || offset > all.length) throw Error('读取位置无效');
        if (a.query) { const q = checked(a.query, 200, '关键词'); const at = all.toLowerCase().indexOf(q.toLowerCase(), offset); if (at < 0) return { id: s.id, found: false, totalChars: all.length }; offset = Math.max(0, at - 300); }
        const excerpt = all.slice(offset, offset + 12000); readIds.add(String(s.id));
        readExcerpts.set(String(s.id), [...(readExcerpts.get(String(s.id)) || []), excerpt]);
        return { id: s.id, label: s.label, page:a.page, version: s.version, offset, nextOffset: offset + excerpt.length, totalChars: all.length, truncated: offset + excerpt.length < all.length, excerpt };
      }
      case 'load_skill': {
        if (!Object.hasOwn(SKILLS, a.name)) throw Error('未知技能');
        loaded.add(a.name);
        return { name: a.name, version: ['narration','visual'].includes(a.name) ? 2 : 1, instructions: fs.readFileSync(path.join(__dirname, '../../../prompts/micro-skills', a.name, 'SKILL.md'), 'utf8') };
      }
      case 'remember_preference': {
        const key = checked(a.key, 40, '要求名'), quote = checked(a.quote, 1000, '老师原话');
        if (['__proto__', 'prototype', 'constructor'].includes(key) || !teacherMessages.some(t => t.includes(quote))) throw Error('只能记住老师实际说过的原话');
        if (!Object.hasOwn(preferences, key) && Object.keys(preferences).length >= 24) throw Error('记忆已满，请合并已有要求');
        preferences[key] = quote; return { saved: true, key, quote };
      }
      case 'patch_section':
      case 'write_section': {
        if (!Object.hasOwn(SECTIONS, a.section)) throw Error('未知作品段');
        const prev = draft.sections[a.section] || '', replacement = checked(a.text, 12000, '草稿');
        let value = replacement;
        if (name === 'patch_section') {
          if (!a.oldText || typeof a.oldText !== 'string' || prev.split(a.oldText).length !== 2) throw Error('待替换原文缺失或不唯一');
          value = checked(prev.replace(a.oldText, () => replacement), 12000, '修订后的段落');
        }
        if (prev !== value) { draft.sections[a.section] = value; draft.plan = null; draft.evidence = []; noteChange(SECTIONS[a.section], name === 'patch_section' ? a.oldText : prev, replacement); }
        writeHandled = true;
        return check();
      }
      case 'set_plan': {
        for (const type of ['ppt_outline', 'lecture_final']) {
          const s = state.sources.find(s => s.type === type && s.usable);
          if (!s || !readIds.has(String(s.id))) throw Error('完整包必须先读取本节已确认课件和讲稿');
        }
        const plan = validatePlan(a.plan, state, durationSec);
        if (!Array.isArray(a.evidence) || a.evidence.length > 15) throw Error('缺少原文证据');
        const evidence = a.evidence.map(e => {
          const s = source(e.sourceId), quote = checked(e.quote, 1000, '证据');
          if (!s || quote.length < 8 || !(readExcerpts.get(String(s.id)) || []).some(t => t.includes(quote))) throw Error('证据必须逐字出现在本轮实际读到的来源摘录里');
          return { sourceId: String(s.id), label: s.label, quote, version: s.version };
        });
        if (plan.shots.some(s => s.sources.some(id => !evidence.some(e => e.sourceId === id)))) throw Error('每个引用来源都需要原文证据');
        draft.plan = plan; draft.sections = planSections(plan); draft.evidence = evidence; noteChange('完整制作包'); return check();
      }
      case 'patch_plan': {
        if (!draft.plan) throw Error('尚无完整包，请使用write_section编辑局部草稿');
        const copy = structuredClone(draft.plan), top = ['title', 'goal'].includes(a.field);
        if (!['title', 'goal', 'narration', 'visual', 'prompt', 'review'].includes(a.field)) throw Error('不可修改此字段');
        const target = top ? copy : copy.shots.find(s => s.id === a.shotId);
        if (!target || target[a.field] !== a.oldText) throw Error('待修改原文不匹配，请核对当前草稿后再改');
        const value = checked(a.text, 3000, '修订');
        if (a.field === 'prompt' && !['jojo','ai'].includes(target.method)) throw Error('此镜头不使用生成提示词');
        if (value === target[a.field]) { writeHandled = true; return check(); }
        target[a.field] = value; draft.plan = validatePlan(copy, state, durationSec);
        draft.sections = planSections(draft.plan); noteChange(top ? a.field : `镜头${a.shotId} · ${a.field}`, a.oldText, value); writeHandled = true; return check();
      }
      case 'check_draft': return check();
      default: throw Error('工具未授权');
    }
  }
  return { execute, check, turn, canUse, availableTools, draft, preferences, events, changes, loaded, scope, get edited() { return edited; }, get writeHandled() { return writeHandled; }, finalize() {
    if (edited) Object.assign(draft, { id: crypto.randomUUID(), revision: (draft.revision || 0) + 1, sourceVersion: state.sourceVersion, targetVersion: state.targetVersion, changes: [...changes], diff, updatedAt: new Date().toISOString() });
    return draft;
  } };
}
module.exports = { tools, createTools, SKILLS, SECTIONS, planSections };
