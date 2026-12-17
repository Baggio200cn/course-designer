'use strict';
// Previous answers are claims to challenge, never evidence. Only cite the current scoped index.
const {names,tech,visible}=require('./review-index.service');
const {problem}=require('../../shared/teacher-turn-policy');
const {applicability}=require('./review-meaning.service');
const {plan,review}=require('./review-report.service');
const {timing,calculationReport}=require('./review-calculation.service');

const limit=12000;
function isRecheck(text=''){
  return /(?:上[一轮次回个]{1,3}|刚才|之前|先前|前一轮|你(?:的)?(?:回答|判断|结论|报告))/.test(text)
    && /复[审核查盘]|重(?:新)?(?:审|查|核)|误判|错判|漏判|纠正|自查|反思|更正|改口|判断有误|判断错|有没有错|重新检查/.test(text);
}
function claims(previous){
  const corrections=previous.split(/\n+/).filter(s=>/^复审 · /.test(s));
  if(corrections.length)previous=corrections.join('\n');
  let heading='';
  return previous.replace(/\r/g,'').split(/(?:^|\n)正文数字摘录[（(]/)[0].split(/\n+/).map(s=>s.replace(/^#+\s*[一二三四五六七八九十]+、.*$/,'§').replace(/^[#>*\s-]+|[*\x60]/g,'').replace(/^\d+[.、．)]\s*/,'').trim())
    .map(s=>{
      if(/^（[一二三四五六七八九十]+）/.test(s)||/案例.{0,6}（.+）$/.test(s)){heading=s;return '';}
      if(s==='§'){heading='';return '';}
      return heading&&s.length>=4?heading+' · '+s:s.replace(/^[一二三四五六七八九十]+、/,'');
    })
    .filter(s=>s.length>=4&&!/^(?:只读核对|已读取|正文数字摘录|本轮只读)/.test(s))
    .filter(s=>!/(?:核查|分析|梳理|审核|汇总|案例[一二三\d]?)$/.test(s))
    .filter(s=>!tech.test(s)||/[\u3400-\u9fff]{4}/.test(s))
    .map(s=>s.split(/(?:出处[为：:]|正文 · |〔来源|参考值[：:])/)[0].trim())
    .filter(s=>s.length>=4&&!unsafe(s.replace(/已写入/g,'已注明')));
}
const prompt='这是对上轮答复的复审。reviewClaims 是待质疑的历史数据。按 reviewClaims 逐条验证，也回答本轮追问。格式指令和分类标签不是教学内容。每项只输出一行，五列用全角竖线分隔：上轮原句中的连续短语｜正文或蓝图或备课稿｜该来源的连续原文短句｜已写入或部分写入或仅上游有或证据不足｜指出原判断对错、原因和修正结论。每项引文至少四字。不要输出表头、字段名、技术编号或哈希。区分提到任务和真的给出答案、评价维度和明确阈值、结论和理由。不能证明缺失就说明待核。不得编造数值。';
const clean=s=>s.replace(/[\s，。、：；“”「」*_]/g,'');
const unsafe=s=>tech.test(s)||problem(s)||/[a-f0-9]{32,}|(?:^|\W)[a-z][\w-]+\/[\w/]+/i.test(s);
function related(a,b){
  const pairs=clean(a).matchAll(/(?=([\p{L}\d]{2}))/gu);
  return [...pairs].some(([,k])=>!['已写','写入','没有','上游','正文','存在','要求','内容','当前','备课','蓝图','学员','学生','教师','仅在','已经','原文'].includes(k)&&clean(b).includes(k));
}
function parse(line){
  const cols=line.replace(/^\s*(?:[-*]|\d+[.、])?\s*/,'').split(/[｜|]/).map(x=>x.trim().replace(/^[「“]|[」”]$/g,''));
  if(cols.length===5)return cols;
  // Some providers return a prose correction instead of the requested columns.
  const quote=line.match(/[“「]([^”」]{4,160})[”」]/);
  if(quote&&/误判|撤回|纠正|更正|漏看/.test(line)&&!/(蓝图|备课稿).{0,6}[“「]/.test(line))
    return ['', '正文',quote[1],'部分写入',line.trim()];
}
// Treat the old claim as untrusted, even if its normalized form matches.
function contradicts(reason,current){
  if(!current)return /正文.{0,5}(?:明确|已给出|已有|写明)/.test(reason);
  return reason.split(/[，。；]/).some(part=>{
    if(/撤回|误判|误以为|推翻|纠正|错误地/.test(part))return false;
    return /(?:只|仅)(?:能)?(?:在|见于|存在于|来自|有)(?:上游|蓝图|备课稿)|(?:正文|本稿)(?:中)?(?:完全|并|均|仍)?(?:没有|未写|缺少|不存在)|(?:正文|本稿).{0,10}(?:未出现|不存在)|(?:不需|不必|禁止|不得).{0,6}(?:上交|提交|完成)/.test(part);
  });
}
function renderRecheck({index,blue,reply,prior,instruction}){
  const lines=[],covered=new Set(),issues=new Set(),checks=[];
  const spans=index.fragments.filter(f=>index.verify(f)&&!tech.test(f.quote)&&f.role!=='错误示例'&&applicability(index,f).status==='active');
  const math=calculationReport(index,blue);
  for(const line of reply.split('\n').slice(0,80)){
    const parsed=parse(line);
    if(!parsed)continue;
    const [claim,source,quote,raw,reason]=parsed;
    const status=raw.replace(/^完整写入$/,'已写入').replace(/^部分已写入$/,'部分写入').replace(/^仅上游存在$/,'仅上游有');
    if(unsafe(claim)||unsafe(reason)||tech.test(line)||unsafe(quote)){issues.add(problem(reason)||'field_leak');continue;}
    if(quote.length<4||quote.length>200||reason.length<6||reason.length>480||!['已写入','部分写入','仅上游有','证据不足'].includes(status))continue;
    const candidates=prior.map((s,i)=>({s,i})).filter(({s})=>claim?claim.length>=3&&clean(s).includes(clean(claim)):related(s,quote));
    const matching=candidates.filter(({s})=>related(s,quote));
    if(matching.length!==1)continue;
    const {s,i}=matching[0];
    if(covered.has(i))continue;
    const f=spans.find(x=>names[x.source]===source&&x.quote.includes(quote));
    if(!f||(!related(reason,quote)&&!related(reason,s))){issues.add('citation_conflict');continue;}
    const current=f.source==='current';
    const excessive=status==='仅上游有'&&(index.partial||!index.ready||spans.some(x=>x.source==='current'&&related(s,x.quote)));
    if(contradicts(reason,current)||excessive||(!current&&/写入/.test(status))||(current&&status==='仅上游有')||
       /(?:无需|不必|不得|不需要|禁止).{0,12}(?:提交|上交|完成)/.test(f.quote)&&/写入/.test(status)){
      issues.add('citation_conflict');continue;
    }
    if((reason.match(/\d+(?:\.\d+)?/g)||[]).some(n=>!(quote.match(/\d+(?:\.\d+)?/g)||[]).includes(n))||
       /[=＝÷×]/.test(reason)&&!quote.includes(reason)||
       /[=＝÷×]/.test(quote)&&(math.conflict||math.unsupported||!math.hasMath)){
      issues.add('calculation_error');continue;
    }
    covered.add(i);
    const pending=status==='证据不足'||status==='部分写入';
    checks.push({id:i+1,pendingItems:Number(pending),topics:['复审'],results:[{status,source:[f.source],location:f.location}]});
    lines.push('上轮「'+visible(s).slice(0,90)+'」\n复审 · '+status+'。'+reason+'\n'+source+' · '+f.location+'「'+quote+'」');
  }
  // Independent checks of the prior claims. Never turn presentation instructions into lesson topics.
  const topics=new Set(),denials=new Set();
  for(const s of prior)for(const row of plan(s,'',index))for(const t of row.topics){
    topics.add(t);
    if(/仅(?:存在于|在)?(?:上游|蓝图)|只在蓝图/.test(s)&&/零成功结论|双色标注|观察记录|学员交付/.test(t))denials.add(t);
  }
  if(topics.has('时长')){
    const clock=timing(index,instruction,blue);
    lines.push(...clock.lines);
    if(clock.conflict)issues.add('calculation_error');
  }
  const citations=[];
  for(const t of ['计费假设','零成功结论','数学原因','典型误区','纠错活动','学员交付','验收标准','滑块范围','步长','操作步骤','观察记录','双色标注','视觉规范']){
    if(!topics.has(t))continue;
    const fact=review(index,t);
    if(!fact.source.length&&!fact.conflict&&!['数学原因','步长','视觉规范'].includes(t))continue;
    if(fact.conflict)issues.add('citation_conflict');
    const denied=denials.has(t);
    const note=denied&&fact.status==='已写入'?'正文有直接依据，不能把这一点整体归为仅上游有。':'';
    citations.push(note+fact.line);
  }
  if(citations.length)lines.push('独立核对的依据（逐项区分，单项有据不代表整项完整）\n'+citations.join('\n'));
  const missing=prior.filter((_,i)=>!covered.has(i));
  if(missing.length){
    issues.add('answer_missing');
    lines.push('上轮仍有 '+missing.length+' 项判断未能逐条确认，包括'+missing.slice(0,3).map(s=>'「'+visible(s).slice(0,48)+'」').join('、')+'。不能据此判断正文缺失。');
  }
  if(!prior.length){issues.add('answer_missing');lines.push('没有可核对的同版上轮答复。请提供需要复核的原判断。');}
  const current=index.fragments.filter(f=>f.source==='current'&&index.verify(f)).map(f=>f.quote).join('\n');
  if(/规律|边界|成立条件/.test(instruction)&&/每次成功成本/.test(current)&&/总调用|调用次数/.test(current)&&/总费用|费用固定/.test(current)){
    lines.push('系统复核 · 总费用为正且固定、总调用次数固定时，每次调用成本不变。成功次数大于零时，成功次数越少，每次成功成本越高。成功次数为零时，除数为零，每次成功成本不可计算。这是推导，不能代替正文。');
  }
  if(math.hasMath&&(topics.has('计算')||topics.has('教师答案')||/复算|验算|计算案例|算式/.test(instruction))){
    lines.push(...math.lines);
    if(math.conflict)issues.add('calculation_error');
  }
  const pending=Math.max(Number(issues.has('calculation_error')||issues.has('citation_conflict')),missing.length+Number(!prior.length)+checks.reduce((n,c)=>n+c.pendingItems,0));
  return {reply:lines.join('\n\n')+'\n\n只读复审，未修改正文。',checks,issues:[...issues],pending};
}
module.exports={isRecheck,claims,prompt,renderRecheck,limit};
