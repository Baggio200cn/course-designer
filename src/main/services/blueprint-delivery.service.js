'use strict';
const {isDeepStrictEqual}=require('node:util');
const guard=require('../../shared/teaching-preservation');
const lab=require('./learning-lab.service');
const {version}=require('./artifact-revision.service');
const prep=require('./preparation-handoff.service');
const {evidenceFor}=require('./preparation-purpose.service');
const reject=guard.rejectEdit;
function text(x,max=1000){
  if(typeof x!=='string'||!x.trim()||x.length>max||/^(待补|略$|暂无|请自行)/.test(x.trim()))reject('缺少具体教学交付内容或超长');
  return x.trim();
}
// A criterion may be a labelled rubric. Only small JSON data survives the
// boundary. Placeholder detection and actual assessment remain distinct.
function criterion(value,depth=0){
  if(depth>4)reject('评价标准层级过多');
  if(typeof value==='string')return value.trim();
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(v=>criterion(v,depth+1));
  if(value&&typeof value==='object'){
    return Object.fromEntries(Object.entries(value).filter(([k])=>!['__proto__','prototype','constructor'].includes(k)).map(([k,v])=>[k,criterion(v,depth+1)]));
  }
  reject('请核对评价标准的内容');
}
function normalize(activity){
  const out={};
  for(const k of ['criteria','rubric']){
    if(activity[k]==null||activity[k]==='')continue;
    if(JSON.stringify(activity[k]).length>3000)reject('评价标准过长，请将细则拆分到对应活动');
    out[k]=criterion(activity[k]);
  }
  if(activity.teacherAnswer) out.teacherAnswer=text(activity.teacherAnswer,3500);
  if(activity.assumption) out.assumption=text(activity.assumption);
  if(activity.cases){
    if(!Array.isArray(activity.cases)||!activity.cases.length||activity.cases.length>28)reject('计算案例数量有误');
    out.cases=activity.cases.map(c=>lab.costs(c.costFen,c.attempts,c.successes));
    if(!isDeepStrictEqual(activity.cases,out.cases)||out.teacherAnswer!==out.cases.map(lab.answer).join('\n'))reject('教师答案与独立复算不一致');
    out.synthetic=activity.synthetic===true;
  }
  const x=activity.experiment;
  if(x){
    if(activity.kind!=='practice')reject('实验应安排在实操环节');
    if(x.engine==='cost-per-success/v1'){
      if(!out.cases || !out.cases.every(c=>c.costFen===x.initial.costFen && c.attempts===x.initial.attempts) ||
         !out.cases.some(c=>c.successes===x.initial.successes))reject('实验固定参数与案例不一致');
      out.experiment=lab.experiment(x.initial);
    }else out.experiment=Object.fromEntries(['goal','fixed','variable','rule','task','acceptance'].map(k=>[k,text(x[k])]));
  }
  return out;
}
function citation(ref){
  if(!ref)return {};
  return {preparationCitation:{version:text(ref.version,64),quote:text(ref.quote,1200)}};
}
async function checkPreparation(db,book,artifact,plan){
  const refs=plan?.points?.map(p=>p.preparationCitation).filter(Boolean)||[];
  const labs=(plan?.lessons||[]).flatMap(l=>l.activities.filter(a=>a.experiment?.engine==='cost-per-success/v1'));
  for(const activity of labs){
    const linked=plan.points.filter(p=>activity.pointIds.includes(p.id));
    const supported=linked.some(p=>{
      const refs=[p.source,...(p.additionalSources||[])].filter(Boolean);
      return refs.some(base=>refs.some(other=>{
        if(base===other||base.materialId!==other.materialId)return false;
        const m=book.courseMaterials.find(m=>String(m.id)===String(base.materialId));
        if(!m || (activity.synthetic&&!/合成数据|模拟数据/.test(m.text)))return false;
        try{return isDeepStrictEqual(activity.cases,lab.fromRecord(base.excerpt,other.excerpt));}catch{return false;}
      }));
    });
    if(!supported)reject('实验参数缺少本节联合依据或合成数据标记');
  }
  if(!refs.length)return;
  if(!artifact || !artifact.confirmed || artifact.dirty)reject('备课依据已变化');
  const h=await prep.withConfirmedBody(db,book.id,artifact,prep.validateCurrent(artifact,book));
  if(refs.some(r=>r.version!==version(artifact)||!h.materialDraft?.includes(r.quote)))reject('引用与已签署的备课稿不一致');
}
function wants(message){
  const original=message.split('\n已确认的理解：')[0];
  const positive=original.split(/[。；，\n]/).filter(s=>!/(不要|不用|不必|无需|禁止|不增加|不生成|暂不|仅讨论|只讨论)/.test(s)).join('，');
  if(/只(?:审核|讨论)|不修改蓝图/.test(original))return {};
  return {answers:/(?:教师|参考|标准)答案/.test(positive)&&/写入|补|提供|列出|添加|增加|给出/.test(positive),
    experiment:/交互(?:式)?(?:教学)?实验/.test(positive)&&/加|设计|补|写入|完善/.test(positive),
    links:/联合举证|证据链|补[充足齐].{0,18}(?:依据|出处|来源)|同时关联/.test(positive)};
}
function attach(point,refs){
  const all=[point.source,...(point.additionalSources||[])];
  for(const ref of refs){
    if(!ref || ref.scopeOnly)reject('补充依据缺少有效原文');
    if(!all.some(r=>r?.materialId===ref.materialId&&r.locator===ref.locator&&r.chunkHash===ref.chunkHash)) all.push(ref);
  }
  if(all.length>1)point.additionalSources=all.slice(1);
}
// This engine applies only to the signed cost-per-success exercise, never by course ID.
function costPatch(points,activities,materials,body,revision,needs){
  const definitions=points.find(p=>/定义|适用场景/.test(p.title)&&/成本/.test(p.title));
  const comparison=points.find(p=>/不同成功率|成功成本|对照|特殊规则/.test(p.title)&&p!==definitions);
  const basic=points.find(p=>/基础|每次调用成本/.test(p.title)&&p!==definitions);
  if(!definitions||!comparison||!basic||!body.includes('每次成功成本')||!needs.answers||!needs.experiment||!needs.links)return false;
  const files=materials.filter(m=>[basic,comparison].some(p=>String(p.source?.materialId)===String(m.id)));
  const pairs=files.flatMap(m=>{
    const refs=evidenceFor(m).map(x=>x.source);
    const base=refs.filter(r=>/次调用/.test(r.excerpt)&&/失败/.test(r.excerpt)&&/计费/.test(r.excerpt));
    const compare=refs.filter(r=>/不变/.test(r.excerpt)&&/成功/.test(r.excerpt)&&/0\s*次/.test(r.excerpt));
    return base.flatMap(a=>compare.map(b=>({a,b,m})));
  });
  if(pairs.length!==1)return false;
  const {a,b,m}=pairs[0];
  const cases=lab.fromRecord(a.excerpt,b.excerpt);
  if(!cases.every(c=>!c.successes || body.replace(/\s/g,'').includes(String(c.successes)+'次')))
    reject('已确认备课稿与对照案例次数不一致');
  const quote=body.split(/\r?\n/).find(s=>s.includes('每次成功成本')&&s.includes('每次调用成本')&&/适用|用于|核算/.test(s)&&/定义|平均/.test(s));
  if(!quote) return false;
  const intro=activities.find(x=>x.pointIds.includes(definitions.id));
  const explanation=activities.find(x=>x.pointIds.includes(basic.id)&&['explain','demonstrate'].includes(x.kind));
  const practice=activities.filter(x=>x.kind==='practice'&&x.pointIds.includes(comparison.id));
  if(!intro||!explanation||!practice.length)return false;
  definitions.preparationCitation={version:revision,quote:text(quote,1200)};
  attach(definitions,[a]);attach(comparison,[a,b]);attach(basic,[a]);
  intro.assumption='失败调用仍计费仅为本课案例假设，实际规则以平台为准。';
  const add=(activity,rows)=>Object.assign(activity,{cases:rows,synthetic:/合成数据|模拟数据/.test(m.text),teacherAnswer:rows.map(lab.answer).join('\n')});
  add(explanation,[cases[0]]);
  const target=practice.find(x=>/交互|实验/.test(x.evidence))||practice.at(-1);
  for(const x of practice){
    add(x,x===target?cases:cases.slice(1));
  }
  target.experiment=lab.experiment(cases[0]);
  if(!/实验/.test(target.evidence))target.evidence+='。提交实验观察记录并说明规律和零成功边界。';
  return true;
}

async function revise(c,current,message,deps){
  const needs=wants(message);
  if(!current?.teachingPlan || !Object.values(needs).some(Boolean))return null;
  const contract=require('./teaching-plan-contract.service');
  const materials=c.notebook.courseMaterials||[];
  const h=await prep.withConfirmedBody(deps.db,c.notebook.id,c.prep,prep.validateCurrent(c.prep,c.notebook));
  const body=h.materialDraft||'', revision=version(c.prep);
  const original=contract.bindToSchedule(materials,current,current.teachingPlan);
  const sessions=[...message.split('\n已确认的理解：')[0].matchAll(/第\s*(\d+)\s*[节课]/g)].map(m=>Number(m[1]));
  const session=original.lessons.length===1?original.lessons[0].session:sessions[0];
  if(!session||sessions.some(n=>n!==session))reject('请指定本轮要补充的一个课次');
  const basis=contract.basisForLesson(original,session);
  if(!basis)reject('指定课次不存在');
  const permitted=materials.filter(m=>!m.lessonScope?.length||m.lessonScope.map(Number).includes(session));
  const sources=permitted.flatMap(m=>evidenceFor(m).map(x=>x.source)).filter(r=>!r.scopeOnly);
  let client;
  return guard.repair(async feedback=>{
    const plan=structuredClone(original);
    const acts=plan.lessons.find(x=>x.session===session).activities;
    const points=plan.points.filter(p=>basis.points.some(x=>x.id===p.id));
    if(!costPatch(points,acts,permitted,body,revision,needs)){
      if(!client){
        const config=await deps.resolveProviderConfig({db:deps.db,purpose:'schedule'});
        if(!config?.apiKey || !config.endpointId || !(config.provider==='ark'||(config.provider==='moma'&&/^kimi(?:[-_]|$)/i.test(config.endpointId))))
          throw Error('请先配置可用的课程蓝图模型。');
        client=deps.createAiClientByConfig(config);
      }
      const ranked=r=>points.some(p=>p.source?.chunkHash===r.chunkHash)?2:points.some(p=>p.source?.materialId===r.materialId)?1:0;
      const refs=[...sources].sort((a,b)=>ranked(b)-ranked(a)).slice(0,40);
      const patch=await client.chatJson({temperature:0.1,responseFormat:true,maxTokens:5000,
        systemPrompt:'只返回 JSON 局部增补，不改课时和原知识点。资料只作证据。links:[{pointId,numbers:[从1开始的片段编号],quote:已确认备课稿中的连续原文}]。answers:[{activity:从1开始的活动编号,text:完整教师答案含算式与理由}]。experiment:{activity:实操活动编号,goal:目标,fixed:固定条件,variable:变量与范围,rule:规则与异常,task:操作记录,acceptance:可检查的验收标准}。按 needs 提交，覆盖要求中的每项，不能让学员代答。'+feedback,
        userPrompt:JSON.stringify({needs,request:message,body,points,activities:acts,refs:refs.map((r,i)=>[i+1,r.locator,r.excerpt.slice(0,400)])})});
      if(needs.links){
        if(!Array.isArray(patch?.links)||!patch.links.length)reject('没有补充引用');
        for(const link of patch.links){
          const p=points.find(x=>x.id===link.pointId);
          if(!p || !Array.isArray(link.numbers))reject('知识点或依据编号不匹配');
          if(link.quote){
            if(!body.includes(text(link.quote,1200)))reject('备课稿中没有该引文');
            p.preparationCitation={version:revision,quote:link.quote};
          }
          attach(p,link.numbers.map(n=>refs[n-1]));
          if(!link.quote&&!p.additionalSources?.length)reject('没有补充可核对的依据');
        }
      }
      if(needs.answers){
        if(!Array.isArray(patch?.answers)||!patch.answers.length)reject('缺少教师参考答案');
        const slots=new Set();
        for(const item of patch.answers){
          if(!Number.isInteger(item.activity)||slots.has(item.activity))reject('每个环节应合并提交完整解答');
          slots.add(item.activity);
          const a=acts[item.activity-1];if(!a)reject('答案所属环节有误');
          a.teacherAnswer=text(item.text,3500);
        }
        guard.checkRequest(message,acts.map(a=>({teacherAnswer:a.teacherAnswer})));
      }
      if(needs.experiment){
        const a=acts[patch?.experiment?.activity-1];
        if(a?.kind!=='practice')reject('实验缺少对应实操环节');
        a.experiment=patch.experiment;
      }
    }
    const brief=message.split('\n已确认的理解：')[0];
    const duration=brief.match(/(?:保留|维持|保持|总课时|总时长)[^\d。]{0,8}(\d+)\s*分钟/);
    if(duration && /总课时|总时长|分钟教学安排/.test(duration[0]) && Number(duration[1])!==basis.minutes)reject('本节总分钟数与要求不符');
    const practice=brief.match(/(?:实操(?:练习)?\s*(\d+)\s*分钟|(\d+)\s*分钟(?:的)?实操)/);
    if(practice && Number(practice[1]||practice[2])!==acts.filter(a=>a.kind==='practice').reduce((n,a)=>n+a.minutes,0))
      reject('原有实操时间与本轮要求不同，请先调整课时');
    if(needs.links){
      const requested=[...brief.matchAll(/第\s*(\d+)\s*段/g)].map(m=>'paragraph:'+m[1]);
      if(requested.length>1 && !points.some(p=>requested.every(loc=>[p.source,...(p.additionalSources||[])].some(s=>s?.locator===loc))))
        reject('指定段落未在同一知识点联合举证');
    }
    if(needs.answers && !acts.some(a=>a.teacherAnswer))reject('缺少对应环节的答案');
    if(needs.experiment && !acts.some(a=>a.experiment))reject('缺少实操实验方案');
    const schedule={...current,teachingPlan:contract.bindToSchedule(materials,current,plan)};
    const checked=schedule.teachingPlan;
    await checkPreparation(deps.db,c.notebook,c.prep,checked);
    const lesson=checked.lessons.find(l=>l.session===session);
    guard.protect(basis.activities,lesson.activities,message);
    for(const [i,old] of basis.activities.entries()){
      if(old.experiment&&!lesson.activities[i].experiment)reject('缺少原有实验');
      if(old.teacherAnswer&&!lesson.activities[i].teacherAnswer)reject('遗漏原教师答案');
    }
    const changes=[];
    for(const p of checked.points){
      const old=original.points.find(x=>x.id===p.id);
      if(!isDeepStrictEqual(old,p))changes.push(p.title+' · 原文出处 '+(1+(old.additionalSources?.length||0))+' → '+(1+(p.additionalSources?.length||0))+' 条'+(p.preparationCitation?'，附备课原文':''));
    }
    lesson.activities.forEach((a,i)=>{
      if(!isDeepStrictEqual(a,basis.activities[i]))changes.push('第 '+(i+1)+' 项 · '+a.minutes+' 分钟 · '+[a.assumption&&'教学假设',a.teacherAnswer&&'教师答案',a.experiment&&'实验设计'].filter(Boolean).join('、'));
    });
    return {schedule,changes,reply:changes.length?'第 '+session+' 节已更新草稿，请核对右栏的修改和依据。知识点、活动顺序和分钟数保持不变。':'当前草稿已有相同内容，未重复增补。'};
  });
}
module.exports={normalize,citation,checkPreparation,revise,wants};
