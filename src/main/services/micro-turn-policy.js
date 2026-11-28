'use strict';
// The model may propose freely. Only this turn's explicit request grants a write capability.
const READ = new Set(['list_sources', 'read_source', 'load_skill', 'check_draft', 'redirect_to_lesson']);
const numerals = ['零','一','二','三','四','五','六','七','八','九','十','十一','十二','十三','十四','十五'];
const sections = [
  ['narration', /口播|旁白|台词/], ['prompts', /提示词/], ['storyboard', /分镜|画面/],
  ['concept', /开场|构思/], ['handoff', /交接/],
];
const advisory = /只(?:是)?(?:讨论|聊聊|问问|分析|给建议)|你觉得|你认为|你怎么看|怎么样|要不要|是否|能否|可否|如何修改|怎么改|合适吗|好不好|如果.*(?:改|写)|(?:改|写|做).{0,24}会怎样/;
const hold = /(?:先别|暂不|不要|不用|不必|请勿|别|不)(?:先|直接|实际|动手|真的|替我|帮我)?(?:动稿|改稿|修改|动笔|改|写入|保存|更新|生成|写|做|动)/;
const directive = /^(?:(?:现在|先|请你|请|帮我|替我|麻烦|那就|再|只需要|只要|只|仅|一起|直接|给我|为我)\s*)*(?:第[一二三四五六七八九十零\d]+(?:个)?镜|全片|整段口播|全部口播|每(?:一|个)?镜|各(?:个)?镜|逐镜|口播|修改|改|把|将|替换|调整|重写|重做|写|生成|制作|补|整理|整合|采用|使用|用|基于|根据|按|结合|完善|优化|润色|精简|缩短|压缩|扩写)/;
const action = /改|调整|替换|写|缩短|压缩|生成|整理|整合|制作|重做|完善|优化|润色|精简/;
const pack = /(?:整理|生成|写|制作|整合|重做|重写|完善)(?:为|成|出|一|个|份|套|版|完整|全套|的|本节|本课|[0-9]+秒|分钟|教师|口播|微课)*(?:制作包|完整包|片头包|完整方案|整套片头)|(?:生成|制作|重做).{0,8}[0-9]+秒片头(?!的)/;
const shotNumber = /(?:第\s*([一二三四五六七八九十零\d]+)\s*(?:个)?\s*镜(?:头)?|镜头\s*([一二三四五六七八九十零\d]+))/g;
const decision = (route, scope = null) => ({route, scope, writable: Boolean(scope || route === 'package')});

function turnPolicy(message, draft, mode, choices) {
  if (mode === 'plan') return decision('package'); // only the authenticated batch job can set this mode
  const plain = String(message).replace(/“[^”]*”|「[^」]*」|【[^】]*】|"[^"]*"/g, '引用').trim();
  // A suggestion card is a discussion result, never a mutation of the lesson draft.
  if (/^(?:老师|教师)?口播(?:类|型)?[。！]?$/.test(plain) || /(?:给|提|推荐|比较|讨论|想).{0,22}(?:开场|片头)?(?:方向|思路|备选)/.test(plain) && !/不要.{0,6}(?:方向|思路)/.test(plain)) return decision('directions');
  // A polite ending or a deferred export does not cancel an explicit request for a draft.
  // Teachers usually ask for concrete openings, without saying “方向”.
  const askOptions = /(?:给我|帮我|请|列出|写|来|提供|设计|起草|生成|出|想)[^。！？；]{0,12}(?:两|二|三|[23])(?:个|种|版|条|套)(?:不同的?)?(?:教师|老师)?(?:口播)?(?:类)?(?:的)?(?:开场|开头|片头)/u;
  if (askOptions.test(plain) && !/(?:不(?:用|要|必|是)|请勿|先别|别|如果|假如).{0,15}(?:给|写|出|来|提供|设计|起草|生成|想)/u.test(plain)) return decision('directions');
  const explicitPack = /(?:请(?:你)?(?:帮助我|帮我)?|帮我|替我|麻烦你|^)(?:(?:先|现在|直接)\s*)*(?:生成|整理|编写|起草|制作|出|做)(?:[^。！？；;]{0,85}?)(?:制作包|教学包|交付包|片头包|完整方案|完整包)/.test(plain);
  if (explicitPack && !/(?:先别|不要|暂不|不必|不用|别|请勿)(?:.{0,5})(?:生成|写|制作|整理|改)|只(?:讨论|聊聊)|如果|要不要|是否应该/.test(plain)) return decision('package');
  const clauses = plain.split(/[，,。；;！!\n]/u).map(s => s.trim()).filter(Boolean);
  // A global hold outranks every positive clause; a protected field ("不要改分镜") does not veto writing a different field.
  const globalHold = clauses.some(c => hold.test(c) &&
    /(?:动稿|改稿|动笔|改|修改|写入|保存|更新|生成|写|动)(?:稿子?|原稿|作品|右边|右侧)?(?:了|哦)?$/.test(c));
  if (advisory.test(plain) || globalHold) return decision('discussion');
  // A selected opening and its sentence are different targets from a shot number.
  const revise = plain.match(/^[「“]?(?:请)?(?:保留|选用|采用|选择|选|用)第?\s*([一二三123])\s*(?:个|种|版)(?:开场|开头|方案)?[，,、\s]*(?:请)?(?:只|仅)?(?:把|将)?(?:第一句|首句)(?:口播)?(?:改成|改为|改作|换成|换为|改一下|重写)([^。！？；;]{0,60})[。！]?[」”]?$/u);
  if (revise) {
    const number = Number(revise[1]) || numerals.indexOf(revise[1]);
    if (!choices?.options?.some(o=>o.number===number)) return decision('missing_direction');
    return decision('direction_edit', {tool:'revise_direction', number});
  }
  const command = clauses.filter(c => !hold.test(c) && !c.startsWith('保留') && directive.test(c)).join('，');
  if (!action.test(command) || /[吗呢？?]\s*$/.test(plain)) {
    const lookup = /讲稿|课件|教学设计|资料/.test(plain) && /有吗|有哪些|有没有|确认了|能看到|在吗|齐了吗/.test(plain);
    return decision(lookup ? 'source_lookup' : 'discussion');
  }
  const targets=clauses.filter(c=>!hold.test(c) && !/^(?:保留|保持)|不变$/.test(c)).join('，');
  const matches = [...targets.matchAll(shotNumber)].map(m => m[1] || m[2]);
  const section = sections.find(([, re]) => re.test(command))?.[0];
  const ids = [...new Set(matches.map(n => Number(n) || numerals.indexOf(n)))];
  const partOfPack = /(?:制作包|片头包|整包)(?:中|里)?的?(?:口播|台词|旁白|画面|分镜|提示词|标题)/.test(command);
  const spoken = /口播|旁白|台词/;
  const requestedNarration = clauses.some(c=>spoken.test(c) && !hold.test(c) && !/^保留/.test(c));
  const globallyWorded = /全片|全部(?:的)?(?:镜头|口播)|所有(?:的)?镜头|每(?:一|个|一个)?镜|逐镜|各(?:个)?镜/.test(targets) ||
    /每句/.test(targets) && /^(?:请|帮我|麻烦|你|直接|先|把|将|本节|本片|这段|整个|的|教师|老师|片头包)*(?:口播|台词|旁白)(?:都|全部|整体|重新|再|稍微)*(?:改|调整|压缩|润色)/.test(targets);
  const wholeNarration = globallyWorded && !/(?:只|仅)(?:把|将|要|需|改|修改|限)?第/.test(targets);
  const narrationOnly = requestedNarration && !/第一句|首句|末句|最后一句|第.{1,3}个字/.test(command) &&
    !clauses.some(c => !hold.test(c) && !/保留|不变|保持|不动/.test(c) && /画面|提示词|字幕|时长/.test(c) && action.test(c));
  if (draft.plan && narrationOnly && (!pack.test(command) || partOfPack) && !/(?:除|跳过|略过|除了|以外)|第[一二三四五六七八九十零\d]+[至到、\-~]/.test(plain) &&
      !clauses.some(c=>(hold.test(c) || /保留|不变/.test(c)) && !/时长|画面|顺序|数量/.test(c) &&
        (spoken.test(c) || /镜头|第.{1,3}镜/.test(c))) &&
      (wholeNarration || ids.length>1 || (!ids.length && !/开头|首镜|末镜|结尾|最后一镜|第一段|其中|某[一几]|这[一几]镜|那[一几]镜|第.{1,3}句|[头前后末]\s*[两三四五\d]+\s*镜/.test(plain)))) {
    if (ids.some(id=>!draft.plan.shots.some(s=>s.id===id))) return decision('clarify');
    const shotIds=!wholeNarration && ids.length ? ids : draft.plan.shots.map(s=>s.id);
    return decision('narrations',{tool:'patch_narrations',shotIds});
  }
  if (matches.length) {
    const id = Number(matches[0]) || numerals.indexOf(matches[0]);
    const field = { narration:'narration', prompts:'prompt', storyboard:'visual' }[section];
    if (new Set(matches).size !== 1 || !field || id<1 || id>15 || /(?:口播|台词|旁白|画面|提示词)(?:和|与|及|、)(?:口播|台词|旁白|画面|提示词)/.test(command) || (draft.plan && !draft.plan.shots.some(s => s.id === id)) ||
      /第一句|末句|最后一句|第.{1,3}个字/.test(command)) return decision('clarify');
    return decision('shot', { tool:draft.plan ? 'patch_plan' : 'write_shot', shotId:id, field });
  }
  if (pack.test(command) && !partOfPack) {
    const preservePack = clauses.some(c => hold.test(c) && /整包|制作包|整套|方案/.test(c));
    return decision(preservePack ? 'clarify' : 'package');
  }
  if (section && /第一句|首句/.test(command)) {
    const oldText = draft.sections?.[section]?.match(/^[\s\S]*?[。！？!?](?:[”」])?|^[^\n]+/u)?.[0];
    return !draft.plan && oldText ? decision('section', {tool:'patch_section', section, oldText}) : decision('clarify');
  }
  return section && !draft.plan ? decision('section', {tool:'write_section', section}) : decision('clarify');
}
function allowed(turn, name, message) {
  if (name === 'present_directions') return turn.route === 'directions';
  if (READ.has(name)) return true;
  if (name === 'remember_preference') return /记住|今后|以后都|请记下/.test(message);
  return turn.scope ? name === turn.scope.tool : turn.route === 'package' && name === 'set_plan';
}
module.exports = { turnPolicy, allowed };
