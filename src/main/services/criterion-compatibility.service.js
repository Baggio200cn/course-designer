'use strict';
// Compare complete, currently applicable rubric bounds. This is advisory:
// unrecognized syntax, missing metrics or disagreement never grants a match.
const {baseValue}=require('./review-equation.service');
const {canonical}=require('./learner-vocabulary.service');
const {covered,splitList}=require('./criterion-evidence.service');
const {checkStatus}=require('./criterion-status.service');

const aliases=new Map(Object.entries({
  mm:'毫米',cm:'厘米',m:'米',km:'千米',kg:'千克',g:'克',s:'秒',min:'分钟',h:'小时',
  '°c':'摄氏度','℃':'摄氏度','％':'%'
}));
const directions=[
 ['<=','不超过|不可超过|不得超过|不能超过|不大于|不得大于|不得高于|不高于|最多|至多|≤|<='],
 ['>=','不低于|不得低于|不能低于|不少于|不小于|至少|≥|>='],
 ['<','小于|低于|少于|不足|<'],['>','大于|高于|多于|超过|>'],['=','等于|为|=']
];
const cmpPattern=directions.map(([,s])=>s).join('|');
const decimal='[+-]?[0-9]+(?:\\.[0-9]+)?';
const unit='[a-z\\u4e00-\\u9fff°%]{0,8}';
const point='('+decimal+')('+unit+')';
const single=new RegExp('^('+cmpPattern+')'+point+'$','u');
const postfix=new RegExp('^(?:在|为)?'+point+'(以内|以下|以上)$','u');
const range=new RegExp('^(?:在|为|介于|=)?'+point+'(至|到|~|–|—|-|±)'+point+'(?:之间)?$','u');
const bracket=new RegExp('^(?:在|为|介于|=)?(\\[|\\()'+point+','+point+'(\\]|\\))('+unit+')$','u');
const begin=new RegExp('(?:'+cmpPattern+'|在|介于)?(?=[\\[\\(]?[+-]?\\d)','u');
const operator=new Map(directions.flatMap(([kind,tokens])=>tokens.split('|').map(t=>[t,kind])));
const special=new Map([['%','percent'],['摄氏度','temperature'],['项','items'],['张','sheets'],['份','copies']]);
// Only explicit cost metrics can convert 分 as money. With an unspecified
// measure, two 分 readings may agree but they cannot be converted into yuan.
function amount(metric,number,unit){
  let u=aliases.get(unit)||unit, kind=special.get(u);
  if(u==='分'&&!/成本|费用|价格|支出|钱|金额|预算|单价|总价|收费|计费/.test(metric)){
    if(/耗时|用时|时间|时长|时限/.test(metric))u='分钟';
    else kind='points';
  }
  if(u==='度'||u==='°'){
    if(/夹角|角度|转角|倾角|仰角|方位角|旋转|圆心角/.test(metric))kind='degrees';
    else return null;
  }
  if(!kind)return baseValue(number,u);
  const q=baseValue(number);
  return q?{...q,dimension:kind}:null;
}
const compare=(a,b)=>a.n*b.d-b.n*a.d;
function band(lo,hi,left,right){
  if(!lo&&!hi)return null;
  if(lo&&hi&&(lo.dimension!==hi.dimension||compare(lo,hi)>0n||compare(lo,hi)===0n&&!(left&&right)))return null;
  return {lo,hi,left:!!lo&&left,right:!!hi&&right};
}
function parseBound(text,metric){
  const read=(number,unit)=>amount(metric,number,unit);
  let m=postfix.exec(text);
  if(m){
    const v=read(m[1],m[2]);
    if(!v)return null;
    return m[3]==='以上'?band(v,null,true,false):band(null,v,false,true);
  }
  m=single.exec(text);
  if(m){
    const value=read(m[2],m[3]),op=operator.get(m[1]);
    if(!value||!op)return null;
    return band(op.startsWith('<')?null:value,op.startsWith('>')?null:value,op.includes('='),op.includes('='));
  }
  m=bracket.exec(text);
  if(m){
    if(m[7]&&(m[3]||m[5]))return null;
    const a=read(m[2],m[3]||m[7]||m[5]),b=read(m[4],m[5]||m[7]||m[3]);
    return a&&b?band(a,b,m[1]==='[',m[6]===']'):null;
  }
  m=range.exec(text.replace(/之间$/,''));
  if(!m)return null;
  const a=read(m[1],m[2]||m[5]),b=read(m[4],m[5]||m[2]);
  if(!a||!b||a.dimension!==b.dimension)return null;
  if(m[3]==='±'){
    if(b.n<0n)return null;
    const add=sign=>({dimension:a.dimension,d:a.d*b.d,n:a.n*b.d+sign*b.n*a.d});
    return band(add(-1n),add(1n),true,true);
  }
  return band(a,b,true,true);
}
const sameValue=(a,b)=>!a||!b?a===b:a.dimension===b.dimension&&compare(a,b)===0n;
function equal(a,b){
  return a.left===b.left&&a.right===b.right&&sameValue(a.lo,b.lo)&&sameValue(a.hi,b.hi);
}
function combine(a,b){
  if(equal(a,b))return a;
  // Only a lower and an upper bound compose an interval. Two differing
  // limits on the same side may represent separate levels or a conflict.
  if(a.lo&&b.lo||a.hi&&b.hi)return null;
  return band(a.lo||b.lo,a.hi||b.hi,a.left||b.left,a.right||b.right);
}
const unsafe=/无需|无须|不要求|不必|不应(?!超过)|取消|作废|除外|并非|错误|误以为|暂定|暂不|允许超过|可超过|建议|例如|近似|是否|如果|假如|尚待|可以不|左右|大约|约为|或|不得不|未确认/;
const numeral=/\d|[≤≥<>±]|(?:至少|至多|不少于|不得低于|不超过|不低于|小于|大于|等于)(?=[一二三四五六七八九十百千万零两])/;
function pieces(text){
  // Protect a comma between two numeric endpoints before clause splitting.
  return canonical(text).replace(/\s+/g,'').replace(/−/g,'-').replace(/[\[(][^()[\]]{1,60}[\])]/g,t=>t.replace(/,/g,'\u0001'))
    .split(/[，,。；;\n]|并且|且|同时/).flatMap(splitList).map(s=>s.replace(/\u0001/g,',')).filter(Boolean);
}
function constraints(texts){
  const values=new Map(),qualitative=[];
  let invalid=false,numeric=false;
  for(const text of texts){
    if(typeof text!=='string'||text.length>4096)return {numeric:true,invalid:true,values,qualitative};
    let previous=null;
    for(const statement of pieces(text)){
      if(!numeral.test(statement)){previous=null;qualitative.push(statement);continue;}
      numeric=true;
      const split=statement.search(begin);
      if(split<0||statement.length>160||unsafe.test(statement)){invalid=true;continue;}
      const prefix=statement.slice(0,split);
      const metric=prefix.replace(/(?:应当|必须|应|须|要求|要|需|控制|保持|限定|:)+$/u,'')
        .replace(/^每(?:组|位|名|人|次|份)/,'').replace(/的/g,'')||previous;
      const expression=statement.slice(split);
      const bound=metric&&parseBound(expression,metric);
      if(!metric||!bound||!/^[\u4e00-\u9fffa-z]{1,36}$/u.test(metric)||/(?:不|没|免|非|未|负|约)$/.test(metric)){
        invalid=true;continue;
      }
      previous=metric;
      const prev=values.get(metric),joined=prev?combine(prev.bound,bound):bound;
      if(!joined){invalid=true;continue;}
      const display=prefix.startsWith(metric)?statement.slice(metric.length):expression;
      values.set(metric,{bound:joined,display:prev&&!equal(prev.bound,bound)?prev.display+'且'+expression:display});
    }
  }
  return {values,invalid,numeric,qualitative};
}
// Qualitative requirements are a conjunction. Sharing a noun cannot turn a
// definition or an opposite property into evidence of the desired quality.
const dimensions=[
 [/均匀|均衡|匀称|均一/,/参差|疏密不一/],
 [/平整|平顺|平滑|平坦/,/起伏|凹凸|褶皱/],
 [/牢固|稳固|紧固|扎实/,/松动|松散|脱落/],
 [/稳定|平稳|恒定/,/波动|漂移|抖动/],
 [/准确|正确|精确|无误/,/错误|差错|有误/],
 [/完整|齐全|完备/,/缺失|残缺|漏项/],
 [/清楚|清晰|可辨/,/模糊|含混/]
];
const waived=/无需|无须|不要求|不用|不必|免于|可省略|随意|(?:允许|可以|可)(?:不|少|漏)|(?:也|仍)(?:可|算|能|视为)?(?:合格|通过)/;
const negated=/(?:不|未|没|非|无|欠|缺乏|并非|不够|不足以)(?:再|够|很|太|完全|足够|保持|做到)?$/u;
function descriptors(text){
 const found=new Map();
 for(const [index,pair] of dimensions.entries()){
   for(const [part,pattern] of pair.entries()){
     for(const m of text.matchAll(new RegExp(pattern.source,'gu'))){
       const positive=(part===0)!==negated.test(text.slice(0,m.index));
       const polarity=positive?1:-1;
       if(found.has(index)&&found.get(index)!==polarity)found.set(index,0);
       else found.set(index,polarity);
     }
   }
 }
 return found;
}
function textMatches(expected,actual,related){
  const matches=actual.filter(t=>expected===t||related(expected,t));
  if(matches.some(t=>waived.test(t)&&!waived.test(expected)))return false;
  const projection=covered(expected,actual);
  if(projection!==undefined)return projection;
  if(!matches.length)return false;
  const attributes=descriptors(expected);
  let supported=false;
  for(const item of matches){
    if(expected===item){supported=true;continue;}
    // Unmodelled predicates need literal support. An empty set of
    // attributes cannot turn an overlapping noun into a passing score.
    if(!attributes.size)continue;
    const supplied=descriptors(item);
    if([...attributes].some(([k,v])=>!v||supplied.has(k)&&supplied.get(k)!==v))return false;
    if([...attributes].every(([k,v])=>supplied.get(k)===v))supported=true;
  }
  return supported;
}
function compareCriteria(plan,actual,related,sources=[['蓝图',plan],['本项评价',actual]]){
  const a=constraints(plan),b=constraints(actual);
  if(!a.numeric&&!b.numeric&&!a.qualitative.length)return null;
  const unknown=reason=>({standard:false,reason,kind:'unverified'});
  const reason=checkStatus(a,sources,pieces);
  if(reason)return unknown(reason);
  if(a.invalid||b.invalid)return unknown('评分条件的数值、单位或适用范围尚不能完整核对。');
  for(const [metric,r] of a.values){
    const candidate=b.values.get(metric);
    if(!candidate)return unknown('蓝图要求「'+metric+r.display+'」，当前评价未找到相同指标的完整要求。');
    if(!equal(r.bound,candidate.bound))return {standard:false,kind:'conflict',
      reason:metric+'的评分条件不同。蓝图要求「'+r.display+'」，当前评价为「'+candidate.display+'」。'};
  }
  for(const [metric,r] of b.values)if(!a.values.has(metric))
    return unknown('当前评价有「'+metric+r.display+'」，蓝图未找到同一指标的要求。');
  const gap=a.qualitative.find(t=>!textMatches(t,b.qualitative,related));
  if(gap){
    const reference=/^[\u4e00-\u9fff、]{2,48}$/u.test(gap)?'「'+gap+'」':'';
    return unknown('蓝图中的文字评分要求'+reference+'未逐项对应，请核对评价对象、条件和表述方向。');
  }
  return {standard:true,kind:'matched'};
}
module.exports={compareCriteria};
