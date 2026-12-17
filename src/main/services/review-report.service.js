'use strict';
const {names,tech,visible}=require('./review-index.service');
const {calculationReport,timing,writtenExpression}=require('./review-calculation.service');
const {runBounded,literal,groundedSubjects,subjectParts}=require('./review-grounding.service');
const {describe,countFor}=require('./review-answer.service');
const {assess,sameSubject}=require('./review-meaning.service');
const checks={
  原始条件:/总费用|次调用|总调用|单价|采购|已知条件|原始数据/,
  算式:new RegExp('(?:'+writtenExpression.source+'|总费用\\s*[÷/])','u'),
  教师答案:/教师(?:参考)?答案[：:，\s（(]|参考解答|标准答案[：:]/,
  计费假设:/失败(?:调用)?(?:仍然|仍|也|照常)?计费/,
  零成功结论:/(?:零成功|无成功|没有成功|成功(?:调用)?(?:次数|数)?(?:为|改为)?[0零]).{0,45}(?:不可|无法|不能)(?:计算|核算)|(?:每次|单位)成功(?:调用)?成本\s*(?:[：:]|为)?\s*(?:不可|无法|不能)(?:计算|核算).{0,25}(?:零成功|无成功|没有成功|成功(?:调用)?(?:次数|数)?(?:为|改为)?[0零])/,
  数学原因:/(?:分母|除数)(?:不(?:可|能)|不允许|为|是).{0,6}[零0]|不能作除数/,
  典型误区:/典型误区|误将|错误(?:的|示例|算式|分母)|均?除以总调用次数/,
  纠错活动:/圈出|圈错|标出.{0,12}错|改正|改写|纠错|订正/,
  学员交付:/提交|上交|交付|作答结果|交回/,
  验收标准:/即达标|才算达标|通过标准|正确.{0,26}解释|(?:能|独立).{0,24}(?:说明|解释|完成|写出)|才算通过/,
  滑块范围:/\d+\s*次?\s*(?:[～~—–-]|至|到)\s*\d+\s*次?/,
  步长:/步长(?:为|是)?\s*\d+|每(?:次|格)(?:调整|增减|变化|增加|移动)?\s*\d+\s*次/,
  操作步骤:/拖动|调整.{0,10}滑块|预测|操作步骤|开启|操作流程|再观察|旋转|调节|测量|按下|先观察/,
  观察记录:/(?<!调用|课堂|档案)(?:记录|填入|记下).{0,26}(?:成本|变化|现象|结果|测量|数据|数值)|填写.{0,16}观察表/,
  双色标注:/双色|两种颜色|蓝色.{0,38}绿色|绿色.{0,38}蓝色/,
  视觉规范:/字号|字重|配色|字体|色值|视觉规范|版式/
};
const categories=[
  [/总课时|学时|时长|实操时间|(?:分钟|时间).{0,6}(?:实操|练习|占比)|时间分配/,'时长'],
  [/计算案例|调用案例|原始数据|已知条件|原始条件|题干/,'原始条件'],
  [/复算|验算|计算过程|算式|计算步骤|核算|计算示例|计算案例/,'计算','算式'],
  [/参考答案|教师答案|标准答案|参考解答|答案/,'教师答案'],
  [/计费|费用假设/,'计费假设'],
  [/零成功|无成功|没有成功|成功.{0,5}[零0]次|除数|分母为零/,'零成功结论','数学原因'],
  [/误区|易错|错例|错误示例/,'典型误区'],
  [/纠错|纠正|订正/,'纠错活动'],[/交付|提交|学员作品|学生作品/,'学员交付'],
  [/验收|达标|评价标准/,'验收标准'],
  [/滑块|滑杆/,'滑块范围','步长'],[/步长|每格/,'步长'],
  [/操作步骤|实验步骤|操作流程|实验操作|互动实验|交互式实验|交互实验/,'操作步骤','观察记录'],
  [/观察|记录要求/,'观察记录'],[/双色|两种颜色|配色|视觉|色彩标注/,'双色标注','视觉规范'],
  [/哪些.{0,10}(?:写入|缺失)|仅存|归属|来源对照|上游材料/,'来源对照']
];
function plan(instruction='',previous='',index) {
  const content=String(instruction).trim();
  const split=content.split(/(?:^|\n|(?<=[。？；]))\s*(?:第?\d+[.、．）)]|[一二三四五六七八九十]+、)\s*/u);
  const numbered=split.length>1;
  const lines=numbered?split.slice(1):[content];
  const context=index.fragments.some(f=>/滑块|滑杆/.test(f.quote))||/滑块|滑杆/.test(previous);
  const preserve=content.split(/[。；\n]/).filter(s=>/保留|不改|不(?:要)?修改|不改变|不得|只读|不重新生成/.test(s)).map(s=>s.trim());
  return lines.map((line,i)=>{
    const clause=line.split(/\n\s*本轮/)[0].trim();
    const topics=new Set();
    const active=clause.split(/[，。；]/).filter(v=>!/(?:不要|无需|不用|跳过|不必|排除|别再)(?:再)?(?:核查|查看|检查|回答|审核|提及|复算|核对|列出|计算|分析|讨论|解释)/.test(v)).join('，');
    for(const [pattern,...actions] of categories)if(pattern.test(active))for(const item of actions)topics.add(item);
    if(/案例/.test(active)&&index.fragments.some(f=>/费用|计算|算式|次调用/.test(f.quote)))topics.add('原始条件');
    if(/标注/.test(active)&&index.fragments.some(f=>checks.双色标注.test(f.quote)))topics.add('双色标注');
    if(literal(index,active))topics.add('原句');
    if(context&&/范围|滑杆|区间|实验|多少次/.test(active))topics.add('滑块范围');
    if(context&&/实验|滑杆/.test(active))topics.add('步长');
    if((topics.has('原始条件')&&topics.has('教师答案'))||(/成本/.test(active)&&/分母|算|多少/.test(active)))topics.add('计算');
    if(/实验|交互/.test(active)&&index.fragments.some(f=>checks.双色标注.test(f.quote)))topics.add('双色标注');
    if(/^(?:那|还有|再|接着|上次|刚才|第.{1,3}项|这项)/.test(active)&&!topics.size){
      for(const [pattern,...actions] of categories)if(pattern.test(previous))actions.forEach(a=>topics.add(a));
    }
    return {id:i+1,action:'只读核对',scope:index.partial?'选中位置':'已读取正文',preserve,
      requirement:clause,topics:[...topics],criteria:[...topics].map(t=>t==='计算'?'核对原始量与单位后复算':t+'须有可定位原文')};
  });
}
function review(index,topic) {
  const needle=checks[topic];
  const evidence=assess(index,topic,needle,f=>{
    if(topic==='验收标准'&&/目标/.test(f.location)&&!/达标|验收/.test(f.quote))return false;
    if(topic==='步长'&&!/步长|滑块|滑杆|每格|可调变量/.test(f.location+f.quote)&&!/成功次数/.test(f.quote))return false;
    if(topic==='教师答案'&&(f.role==='错误示例'||/匹配教师|对照教师|参照教师|请补|待补|待填|省略|答案[：:]?略/.test(f.quote)))return false;
    if(topic==='原始条件'&&f.role==='目标'&&!/\d/.test(f.quote))return false;
    if(['算式','原始条件'].includes(topic)&&f.role==='错误示例')return false;
    return true;
  });
  const affirmative=evidence.filter(e=>e.status==='active');
  const negations=evidence.filter(e=>e.status==='negative');
  const unresolved=evidence.filter(e=>e.status!=='active'&&e.status!=='negative');
  const matches=[...new Set([...affirmative,...negations,...unresolved].map(e=>e.f))];
  for(const {context} of evidence)if(context&&!matches.includes(context))matches.push(context);
  const labels=new Map(matches.map(f=>[f,new Set()]));
  for(const e of evidence)if(e.context)labels.get(e.context).add('condition');
  for(const e of evidence)labels.get(e.f).add(e.status);
  const positives=affirmative.map(e=>e.f);
  const current=positives.filter(f=>f.source==='current');
  const upstream=positives.filter(f=>f.source!=='current');
  const explicit=negations.some(e=>e.f.source==='current');
  const values=topic==='滑块范围'||topic==='步长'?
    new Set(affirmative.map(e=>e.mention.match(/\d+/g).join('/'))):new Set();
  const opposites=affirmative.some(a=>a.f.source==='current'&&negations.some(b=>b.f.source==='current'&&sameSubject(a,b)));
  const conflict=values.size>1||opposites;
  let status=conflict?'冲突，待核':current.length?'已写入':explicit?'正文有明确否定，待核':
    index.partial?'选中范围证据不足，待核':upstream.length?'上游有据，正文待核':'证据不足，待核';
  if(unresolved.length&&!current.length&&!explicit&&!upstream.length){
    const causes={conditional:'条件未确认生效，不能算作当前交付要求',permission:'仅说明可以提交，未证明必须交付',teacher:'属于教师行为',thirdParty:'属于其他人员的行为',question:'仅见待判断的题干',superseded:'非现行要求',tentative:'尚未明确要求',counterexample:'反例不能作依据',quoted:'仅见引用',unknown:'适用条件不明'};
    status=(causes[unresolved[0].status]||'证据不足')+'，待核';
  }
  if(topic==='视觉规范'&&current.length&&!conflict)status='部分写入，完整规范待核';
  if(topic==='教师答案'&&current.length&&!conflict)status='见答案标记，完整性待核';
  const citations=[];
  for(const s of Object.keys(names)){
    const local=matches.filter(f=>f.source===s);
    const first=local[0];
    if(first)citations.push(first);
    const other=evidence.find(e=>e.f===first&&e.context)?.context||local.find(f=>f!==first&&(conflict||f.location!==first.location));
    if(other&&s==='current')citations.push(other);
  }
  return {topic,status,conflict,source:[...new Set(positives.map(f=>f.source))],
    line:topic+' · '+status+(citations.length?'。'+citations.map(f=>index.citation(f,needle)).join('；'):'。'),
    refs:matches.map(f=>{const {quote,...ref}=f;return {...ref,applicability:[...labels.get(f)]};})};
}
function render({index,blue,instruction,previousAnswer,reply}) {
  const requests=plan(instruction,previousAnswer,index);
  const issues=new Set(), groups=[],verified=new Map();
  const isChecklist=requests.length>1||/核查|核对|核验|查验|请查|审阅|复核|复查|查证|验算|复算|对照|检查|列出|审核|审查|评一评|评价一下|评审|有没有写|是否写|给出算式|那范围|仅看|还缺|逐项|审不改|只审|核实/.test(instruction||'');
  const denied=/全文.{0,8}(?:没有|缺少)|正文.{0,18}(?:没有|未写|未见|缺少|未提及)|仅(?:在|存在于)?上游|仅备课稿|均无/.test(reply);
  const protectedReview=isChecklist||denied||requests.some(t=>t.topics.includes('原句'));
  if(tech.test(reply))issues.add('field_leak');
  const unsafe=require('../../shared/teacher-turn-policy').problem(reply);
  if(unsafe)issues.add(unsafe);
  if(!protectedReview&&requests.length<=1){
    if(denied)issues.add('citation_conflict');
    if(issues.size)return {reply:'本轮仅核对，原稿未改动。答复含无法核实的信息，请核对正文位置后重试。',issues:[...issues],pending:1};
    return {reply,issues:[],pending:0};
  }
  if(requests.length===1&&!requests[0].topics.length&&!subjectParts(requests[0]).length&&!issues.size&&
     /^[\p{L}]{0,5}(?:审核|核查|核对|审阅|复核)(?:答复|结果|记录|意见)?[。！]?$/u.test(reply)){
    // Preserve a plain acknowledgement in the chat, but do not count it as proof of a review.
    return {reply,checks:[{id:1,topics:[],pendingItems:1,results:[]}],issues:['answer_missing'],pending:1};
  }
  let pending=0,math,clock;
  const topics=[...new Set(requests.flatMap(r=>r.topics))].filter(t=>Object.hasOwn(checks,t));
  const repaired=runBounded(topics.map(id=>({id})),({id},attempt)=>{
    const fact=review(index,id);
    const contradiction=denied&&fact.source.includes('current');
    if(contradiction)issues.add('false_denial');
    // First pass only accepts supported answers. On a miss use independently verified spans.
    if(!attempt&&(contradiction||tech.test(reply)||!reply.includes(id)))return {verified:false};
    return {verified:true,fact};
  });
  for(const [id,x] of repaired.locked)verified.set(id,x.fact);
  for(const r of requests){
    const lines=[],results=[],previousPending=pending;
    const expected=countFor(r.requirement);
    const calculate=r.topics.includes('计算');
    if(calculate||r.topics.includes('教师答案'))math ||= calculationReport(index,blue);
    const cases=math?.caseChecks||[];
    const shortOf=expected&&cases.length!==expected;
    if(shortOf){
      lines.push('要求 '+expected+' 个案例，当前能明确归属的有 '+cases.length+' 个，范围或数量待核。');
      pending++;
      issues.add('answer_missing');
    }
    for(const topic of r.topics){
      if(topic==='来源对照')continue;
      if(topic==='时长'){
        const summary=timing(index,r.requirement,blue);
        clock=summary;
        lines.push(...summary.lines);
        if(summary.conflict)issues.add('calculation_error');
        if(!summary.complete||summary.conflict)pending++;
      }else if(topic==='计算'){
        lines.push(...math.lines);
        if(math.conflict)issues.add('calculation_error');
        if(math.conflict||math.unsupported||!math.hasMath)pending++;
      }else{
        let fact=topic==='原句'?literal(index,r.requirement):verified.get(topic);
        if(fact&&topic==='算式'&&math&&(math.conflict||math.unsupported||!math.hasMath)){
          const status=math.conflict?'检测到算式或单位冲突，待核' :math.unsupported?'存在未支持的表达，保留原式待核':'没有可确认的现行算式，待核';
          fact={...fact,status,conflict:math.conflict,line:'算式 · '+status+'。'};
          verified.set(topic,fact);
        }
        if(topic==='教师答案'&&cases.length){
          const conflict=cases.some(c=>c.status==='conflict');
          const satisfied=!shortOf&&cases.every(c=>c.status==='written');
          const status=conflict?'参考答案或分母冲突，待核':satisfied?'已写入':'部分或全部案例待核';
          if(conflict)issues.add('calculation_error');
          const sources=new Set(cases.flatMap(c=>c.refs.map(r=>r.source)));
          fact={topic,status,satisfied,conflict,refs:cases.flatMap(c=>c.refs),source:[...sources],
            line:'教师答案 · '+status+'。\n'+cases.map(describe).join('\n')};
          verified.set(topic,fact);
        }
        if(!fact){lines.push(topic+' · 已达核对上限，保留原文，请按本项重试。');pending++;issues.add('answer_missing');continue;}
        results.push(fact);
        lines.push(fact.line);
        if(fact.status!=='已写入')pending++;
        if(fact.conflict)issues.add('citation_conflict');

      }
    }
    const extra=r.topics.length?subjectParts(r).filter(s=>s.length>=3&&/以及|并且|[、及与和]/.test(r.requirement)&&
      !categories.some(([re])=>re.test(s))&&!/^(?:已)?确认(?:的课程)?蓝图(?:一致|相符)?$|范围|计算|步骤|视觉|来源|第.{0,4}节|上游|缺失|内容|要求|原文|［|「|“/.test(s)):[];
    if(!r.topics.length||extra.length){
      const open=groundedSubjects(r,index,reply,extra.length?extra:undefined);
      for(const fact of open){
        lines.push(fact.line);results.push(fact);if(!fact.satisfied)pending++;
        if(fact.conflict)issues.add('citation_conflict');
        if(!fact.matched)issues.add('answer_missing');
      }
    }
    groups.push({r,lines,results,pendingItems:pending-previousPending});
  }
  const summary=()=>{
    const rows=math?.caseChecks||[];
    const all=[...verified.values()].filter(f=>!rows.length||f.topic!=='教师答案');
    const known=all.filter(f=>f.status==='已写入').map(f=>f.topic);
    const partial=all.filter(f=>f.source.includes('current')&&f.status!=='已写入'&&!f.conflict).map(f=>f.topic);
    const upper=all.filter(f=>!f.source.includes('current')&&f.source.length).map(f=>f.topic);
    const open=all.filter(f=>f.conflict||!f.source.length).map(f=>f.topic);
    if(clock){
      if(clock.conflict||!clock.complete)open.push('环节时长与实操占比');
      else known.push('总时长'+clock.total+'分钟，实操'+clock.practice+'分钟');
    }
    for(const row of rows){
      const name='成功'+row.successes+'次的教师答案';
      if(row.status==='written')known.push(name);
      else if(row.status==='upstream')upper.push(name+'（'+row.upstream.map(s=>names[s]).join('、')+'）');
      else if(row.status==='conflict')open.push(name+'存在冲突');
      else (row.current.givens||row.current.perCall||row.current.perSuccess?partial:open).push(name);
    }
    return ['正文有据：'+(known.join('、')||'待核')+'。',...(partial.length?['部分有据，完整性待核：'+partial.join('、')+'。']:[]),'上游有据，正文尚待核实：'+(upper.join('、')||'暂无独立结论')+'。',
      '证据不足或冲突：'+(open.join('、')||'未发现明确冲突')+'。未检出不能证明缺失。'];
  };
  for(const g of groups)if(g.r.topics.includes('来源对照'))g.lines.push(...summary());
  if(requests.length>1&&!/2[.、．）]|第2项/.test(reply))issues.add('answer_missing');
  const text=groups.map(({r,lines})=>r.id+'. '+(r.topics.join('、')||visible(r.requirement).slice(0,48))+'\n'+lines.join('\n')).join('\n\n');
  return {reply:text+'\n\n只读核对，未修改正文。'+(index.partial?'仅覆盖选中位置。':'')+(pending?'待核处保留原文，可按对应环节继续核对。':''),
    ...(math?.caseChecks?.length?{caseChecks:math.caseChecks}:{}),
    checks:groups.map(({r,results,pendingItems})=>({id:r.id,topics:r.topics,pendingItems,results:results.map(({line,...rest})=>rest)})),pending,issues:[...issues]};
}
module.exports={plan,review,render};
