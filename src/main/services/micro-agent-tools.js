'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { fields } = require('./artifact-revision.service');
const SKILLS = { facts: '教学依据与假设核对', opening: '开场策划与受众', narration: '教师口播', storyboard: '分镜与课件复用', visual: '职业教育画面提示词', handoff: '完整包与 JOJO 交接' };
const SECTIONS = { concept: '开场构思', narration: '教师口播', storyboard: '分镜草稿', prompts: '镜头提示词', handoff: '制作交接' };
// Move spare seconds within a new package. Adopted wording and total duration stay intact.
function fitNarration(shots) {
  const floors=shots.map(s=>Math.max(1,Math.ceil((s.narration.match(/\p{Script=Han}|[A-Za-z0-9]+|[\p{L}\p{N}]/gu)||[]).length/4)));
  const spare=shots.map((s,i)=>Math.max(0,s.seconds-floors[i]));
  for(let i=0;i<shots.length;i++){
    let missing=floors[i]-shots[i].seconds;
    if(missing<=0)continue;
    if((shots[i].method==='ai' && floors[i]>10) || spare.reduce((a,b)=>a+b,0)<missing) throw Error('第'+shots[i].id+'镜口播过密，请精简未采用的台词或拆镜，再校时提交。');
    for(let j=shots.length-1;missing && j>=0;j--){
      const take=Math.min(missing,spare[j]);shots[j].seconds-=take;shots[i].seconds+=take;spare[j]-=take;missing-=take;
    }
  }
}
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const def = (name, description, properties = {}, required = []) => ({ type: 'function', function: { name, description,
  parameters: { type: 'object', properties, required, additionalProperties: false } } });
const tools = [
  def('present_directions','把本轮备选放在右栏供比较，不修改原稿。写明各自怎样开场和教学用途。',{options:{type:'array',minItems:2,maxItems:3,items:{type:'object',properties:{title:str('简短名称'),opening:str('开场内容'),why:str('本节教学用途')},required:['title','opening','why'],additionalProperties:false}}},['options']),
  def('revise_direction','只修订选定开场的第一句，剩余原文由程序保留。',{number:{type:'integer'},text:str('一句可直接朗读的新口播')},['number','text']),
  def('write_shot','起草本节的一个镜头字段',{shotId:{type:'integer'},field:str('字段'),text:str('新文字')},['shotId','field','text']),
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
    evidence: { type: 'array', items: { type: 'object', properties: { sourceId: str('来源ID'), evidenceId: str('从本来源 read_source 返回的 evidenceOptions 原样选择一个编号，服务端据此写入对应原文') }, required: ['sourceId', 'evidenceId'], additionalProperties: false } }
  }, ['plan', 'evidence']),
  def('patch_narrations','逐镜填写老师指定范围内的新口播。每镜一条，保留时长和画面。',{revisions:{type:'array',items:{type:'object',properties:{shotId:{type:'integer'},text:str('本镜完整口播')},required:['shotId','text'],additionalProperties:false}}},['revisions']),
  def('patch_plan', '仅修改当前完整包的一个字段，保留其他镜头；oldText必须匹配现有内容', {
    shotId: { type: 'integer', description: '镜头编号；标题/教学用途时不填' }, field: str('字段', { enum: ['title', 'goal', 'narration', 'visual', 'prompt', 'review'] }), oldText: str('待替换字段原文'), text: str('字段最新文字')
  }, ['field', 'oldText', 'text']),
  def('check_draft', '检查当前草稿的完整性、变更和来源状态；结构通过不代表教学质量通过'),
];
// Split on sentence ends, keeping punctuation and all untouched text, including spaces.
const sentences = text => String(text).match(/[^。！？!?]+(?:[。！？!?]+[”」’"]*|$)/gu)?.filter(s=>s.trim()) || [];
function body(source) { return fields(source.content).map(f => `${f.label}: ${f.text}`).join('\n'); }
// Slice only content values visible inside this specific read, excluding generated field labels.
function quoteOptions(content, offset, length, query) {
  const options = [];
  let cursor = 0;
  for (const field of fields(content)) {
    const start = cursor + field.label.length + 2;
    cursor = start + field.text.length + 1;
    const from = Math.max(start, offset), to = Math.min(cursor - 1, offset + length);
    if (to <= from) continue;
    const visible = field.text.slice(from - start, to - start);
    for (const match of visible.matchAll(/[^。！？\n]{1,150}[。！？]?/gu)) {
      const quote = match[0].trim();
      if ([...quote].length >= 8 && !options.includes(quote)) options.push(quote);
    }
  }
  if (query) options.sort((a,b) => Number(b.includes(query)) - Number(a.includes(query)));
  return options.slice(0, 12);
}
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
  const readPages=new Set();
  const evidenceById = new Map();
  function selectEvidence(s, quote) {
    const sourceId = String(s.id);
    // Located in the current request's table only. Include short digest so it can be copied reliably.
    const evidenceId = 'E' + crypto.createHash('sha256').update(JSON.stringify([sourceId,s.version,quote])).digest('hex').slice(0,12);
    evidenceById.set(evidenceId,{sourceId,version:s.version,quote});
    return {evidenceId,quote};
  }
  function invalidEvidence(id) {
    const options = [...evidenceById].filter(([,e]) => e.sourceId === String(id)).slice(-12)
      .map(([evidenceId,e]) => ({evidenceId,quote:e.quote}));
    const error = Error('来源 '+String(id).slice(0,60)+' 的证据必须逐字出现在本轮实际读到的来源摘录里。请按教学内容选择该来源返回的证据编号。');
    error.recovery = {sourceId:String(id).slice(0,60),evidenceOptions:options,
      next:options.length ? '从以上选项选择能支持镜头的证据，或按关键词续读再选。' : '请先 read_source 读取该来源的具体教学内容。'};
    return error;
  }
  const stored=state.session?.content?.directions;
  const choices=stored && stored.sourceVersion===state.sourceVersion && stored.targetVersion===state.targetVersion ? stored : null;
  const message=teacherMessages.at(-1), turn=turnPolicy(message,draft,mode,choices), scope=turn.scope;
  const canUse=name=>allowed(turn,name,message);
  // Bind identity and the original field value on the server. The model supplies only the replacement,
  // and cannot select a different shot or have to reproduce a long field from memory.
  const bound = scope ? Object.fromEntries(Object.entries(scope).filter(([key]) => key !== 'tool')) : {};
  if (scope?.tool === 'patch_plan') bound.oldText = draft.plan.shots.find(s=>s.id===scope.shotId)[scope.field];
  const availableTools = () => tools.filter(t=>canUse(t.function.name)).map(t=>{
    if (t.function.name !== scope?.tool || scope.tool === 'patch_narrations') return t;
    return def(scope.tool, '写入老师本轮指定的位置。仅提供新的文字，位置和原文已由系统绑定。', {text:str('老师要求的新文字')}, ['text']);
  });
  const diff = [];
  let edited = false, writeHandled = false, directions = null;
  const source = id => state.sources.find(s => String(s.id) === String(id) && s.usable);
  function checkDemoNumbers(text) {
    const excerpts=[...readExcerpts.values()].flat().join('\n').replace(/\s+/g,'');
    if(!/演示|示例|样例/.test(excerpts)) return;
    // A displayed fraction/percentage alone does not establish the measured population or metric.
    for(const m of String(text).replace(/\s+/g,'').matchAll(/(\d+(?:\.\d+)?)(%|％)?(个专业|个岗位|家企业|人达标|达标率|合格率|通过率|覆盖率)/g)){
      const n=m[1].replace('.','\\.');
      if(new RegExp('(?:^|[^0-9.])'+n+'(?:[/／]|[%％])').test(excerpts) &&
        !excerpts.replace(/％/g,'%').includes(m[0].replace(/％/g,'%'))) throw Error('所读原文未说明“'+m[0]+'”的指标含义。请保留原始演示数字或省略，不能自行命名。');
    }
  }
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
      case 'present_directions': {
        if (!Array.isArray(a.options) || a.options.length<2 || a.options.length>3) throw Error('请提供两个或三个可比较的开场');
        if (/(?:两|二|2)(?:种|个|条|版)/.test(message) && a.options.length!==2) throw Error('本轮要求两个开场方向');
        const options=a.options.map((opt,i)=>({number:i+1,title:checked(opt.title,80,'标题'),opening:checked(opt.opening,600,'开场'),why:checked(opt.why,300,'教学用途')}));
        if (/各(?:两|二|2)句|每(?:个|种|版)(?:各)?(?:两|二|2)句/u.test(message) &&
            options.some(o=>sentences(o.opening).length!==2)) throw Error('每个开场需要恰好两句可直接朗读的话。');
        options.forEach(o=>checkDemoNumbers(o.title+o.opening+o.why));
        const page=Number(message.match(/第\s*(\d+)\s*页/)?.[1]);
        directions={options,page:readPages.has(page)?page:null,sourceVersion:state.sourceVersion,targetVersion:state.targetVersion};
        return {displayed:options.length};
      }
      case 'revise_direction': {
        const opt=choices?.options.find(o=>o.number===a.number);
        if (!opt) throw Error('当前没有这个版本的开场');
        const first=sentences(opt.opening)[0], replacement=checked(a.text,600,'新的第一句');
        if (!first || sentences(replacement).length!==1 || !/[。！？!?][”」’"]*$/u.test(replacement)) throw Error('只提交修订后的第一句话，包含句末标点');
        if (/提问|问句/.test(message) && !/[？?][”」’"]*$/u.test(replacement)) throw Error('老师要求向学生提问，请写一个问句。');
        checkDemoNumbers(replacement);
        const opening=replacement+opt.opening.slice(first.length);
        const firstShot=draft.plan?.shots?.[0];
        if (firstShot) {
          const copy=structuredClone(draft.plan); copy.shots[0].narration=opening;
          const revised=validatePlan(copy,state,copy.durationSec);
          if (draft.adoptedShots?.[firstShot.id]?.adopted) draft.adoptedShots[firstShot.id].adopted.narration=opening;
          draft.plan=revised; draft.sections=planSections(revised);
          noteChange('第一镜 · 口播',firstShot.narration,opening);
        } else {
          const shot=(draft.shotDrafts ||= {})[1] ||= {id:1};
          noteChange('第一镜 · 口播',shot.narration || '',opening);
          shot.narration=opening; (shot.adopted ||= {}).narration=opening; delete draft.pendingShot;
        }
        directions={...choices,revision:{number:a.number,before:first,after:replacement},
          options:choices.options.map(o=>o.number===a.number?{...o,opening}:o)};
        writeHandled=true; return {number:a.number,opening};
      }
      case 'write_shot': {
        const text=checked(a.text,2000,'本镜内容');
        checkDemoNumbers(text);
        const shots=draft.shotDrafts ||= {};
        const shot=shots[a.shotId] ||= {id:a.shotId};
        noteChange('镜头'+a.shotId+' · '+({narration:'口播',visual:'画面',prompt:'提示词'})[a.field],shot[a.field]||'',text);
        shot[a.field]=text;
        if(shot.adopted) delete shot.adopted[a.field];
        draft.pendingShot={shotId:a.shotId,field:a.field,text};
        writeHandled=true;
        return check();
      }
      case 'list_sources': return state.sources.map(({ content, ...s }) => ({ ...s, chars: content ? body({ content }).length : 0 }));
      case 'read_source': {
        const s = source(a.id); if (!s) throw Error('来源不属于本节已确认资料，不能读取');
        let content = s.content;
        if (a.page != null) {
          if (s.type !== 'ppt_outline' || !Number.isSafeInteger(a.page) || a.page < 1) throw Error('页码只适用于本节课件');
          const pages = Array.isArray(content.pptPages) ? content.pptPages : (Array.isArray(content.pages) ? content.pages : []);
          content = pages.find((entry,i)=>Number(entry?.pageNumber ?? i+1) === a.page);
          if (!content) return { id:s.id, page:a.page, found:false };
        }
        const all = body({content}); let offset = a.offset == null ? 0 : a.offset;
        if (!Number.isInteger(offset) || offset < 0 || offset > all.length) throw Error('读取位置无效');
        if (a.query) { const q = checked(a.query, 200, '关键词'); const at = all.toLowerCase().indexOf(q.toLowerCase(), offset); if (at < 0) return { id: s.id, found: false, totalChars: all.length }; offset = Math.max(0, at - 300); }
        const excerpt = all.slice(offset, offset + 12000); readIds.add(String(s.id));
        if (a.page && excerpt) readPages.add(a.page);
        readExcerpts.set(String(s.id), [...(readExcerpts.get(String(s.id)) || []), excerpt]);
        const evidenceOptions = quoteOptions(content,offset,excerpt.length,a.query).map(quote => selectEvidence(s,quote));
        return { id: s.id, label: s.label, page:a.page, evidenceOptions, version: s.version, offset, nextOffset: offset + excerpt.length, totalChars: all.length, truncated: offset + excerpt.length < all.length, excerpt };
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
        for (const prior of Object.values({...draft.adoptedShots,...draft.shotDrafts})) {
          for (const [field, adopted] of Object.entries(prior.adopted || {})) {
            const shot=plan.shots.find(s=>s.id===prior.id);
            if (!shot || (field==='prompt' && !['jojo','ai'].includes(shot.method))) throw Error('完整包需要保留已采用的第'+prior.id+'镜');
            shot[field]=adopted;
          }
        }
        if (!Array.isArray(a.evidence) || a.evidence.length > 15) throw Error('缺少原文证据');
        const evidence = a.evidence.map(e => {
          const s = source(e?.sourceId);
          if (!s) throw invalidEvidence(e?.sourceId);
          const selected = evidenceById.get(e.evidenceId);
          if (e.evidenceId != null && (!selected || selected.sourceId !== String(s.id) || selected.version !== s.version ||
              (e.quote != null && e.quote !== selected.quote))) throw invalidEvidence(s.id);
          // Older clients can submit a literal quote. It must still be verbatim in this source's read window.
          const quote = selected?.quote || (typeof e.quote === 'string' ? e.quote.trim() : '');
          if ([...quote].length < 8 || quote.length > 1000 || !(readExcerpts.get(String(s.id)) || []).some(t => t.includes(quote))) throw invalidEvidence(s.id);
          return { sourceId: String(s.id), label: s.label, quote, version: s.version };
        });
        if (plan.shots.some(s => s.sources.some(id => !evidence.some(e => e.sourceId === id)))) throw Error('每个引用来源都需要原文证据');
        plan.shots.forEach(shot=>checkDemoNumbers(shot.narration+' '+shot.visual));
        fitNarration(plan.shots);
        if (draft.shotDrafts) draft.adoptedShots=Object.fromEntries(Object.entries(draft.shotDrafts).filter(([,s])=>Object.keys(s.adopted||{}).length));
        draft.plan = plan; draft.sections = planSections(plan); draft.evidence = evidence; delete draft.pendingShot; delete draft.shotDrafts; noteChange('完整制作包'); return check();
      }
      case 'patch_narrations': {
        const ids=scope.shotIds, rows=a.revisions;
        if (!Array.isArray(rows) || rows.length!==ids.length || new Set(rows.map(r=>r?.shotId)).size!==ids.length ||
            rows.some(r=>!ids.includes(r?.shotId) || Object.keys(r).some(k=>!['shotId','text'].includes(k)))) throw Error('请按指定镜头各提供一条口播：'+ids.join('、'));
        const copy=structuredClone(draft.plan), changed=[];
        for (const row of rows) {
          const shot=copy.shots.find(s=>s.id===row.shotId);
          const text=checked(row.text,3000,'口播');
          checkDemoNumbers(text);
          if (text!==shot.narration) changed.push({id:shot.id,before:shot.narration,after:text});
          shot.narration=text;
        }
        const valid=validatePlan(copy,state,copy.durationSec);
        if (changed.length) {
          draft.plan=valid; draft.sections=planSections(valid);
          for (const c of changed) {
            if(draft.adoptedShots?.[c.id]?.adopted) delete draft.adoptedShots[c.id].adopted.narration;
            noteChange('第'+c.id+'镜口播',c.before,c.after);
          }
        }
        writeHandled=true; return check();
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
        if (draft.adoptedShots?.[a.shotId]?.adopted) delete draft.adoptedShots[a.shotId].adopted[a.field];
        draft.sections = planSections(draft.plan); noteChange(top ? a.field : `镜头${a.shotId} · ${a.field}`, a.oldText, value); writeHandled = true; return check();
      }
      case 'check_draft': return check();
      default: throw Error('工具未授权');
    }
  }
  return { execute, check, turn, canUse, availableTools, draft, preferences, events, changes, loaded, scope, get directions() {return directions;}, get edited() { return edited; }, get writeHandled() { return writeHandled; }, finalize() {
    if (edited) Object.assign(draft, { id: crypto.randomUUID(), revision: (draft.revision || 0) + 1, sourceVersion: state.sourceVersion, targetVersion: state.targetVersion, changes: [...changes], diff, updatedAt: new Date().toISOString() });
    return draft;
  } };
}
module.exports = { tools, createTools, SKILLS, SECTIONS, planSections };
