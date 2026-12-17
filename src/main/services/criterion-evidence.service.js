'use strict';
// Evidence for a relation is the predicate and BOTH arguments. A list of
// observations is a conjunction. Use these rules only for scoring;
// equivalence of pH and acidity here must not erase a task's sample type.
const {canonical}=require('./learner-vocabulary.service');
const clean=t=>canonical(t).replace(/\s+/gu,'').replace(/(?<![a-z])ph(?:值)?(?![a-z])/giu,'酸碱度');
const join=/以及|和|与|及|、/u;
const record=/^(?:请|将|应当|需要|应|需|须|必须|依次|分别|如实|清楚|准确|完整|逐次|逐个|逐份|逐一|逐项|每次|按顺序|按要求)*(记录|登记|记下|写下|标注|标明|注明|写明|列出|列明)(.+)$/u;
const noun=s=>s.replace(/^(?:对应的?|相应的?|各项|各自的?|本次|所选的?|选择的|使用的|采用的|对应的|选取的|所用的?|所需的?|所测的?)+/u,'')
  .replace(/(?:的|应当|必须|需要|应|须|需|能|可以|要|相互|彼此|完全)+$/u,'');
function observation(t){
  const m=record.exec(t);
  if(m){
    const kind=/列/.test(m[1])?'list':/标|明|注/.test(m[1])?'mark':'record';
    const items=m[2].split(join).map(s=>noun(s.replace(record,'$2')));
    return {kind,items};
  }
  // A paired measurement table may name the values in either order.
  const relation=t.match(/^(.+?)((?:一一|能|需|应当|要|应)?对应|准确|齐全|完整)(?:无误)?$/u);
  if(relation&&join.test(relation[1]))return {kind:'record',items:relation[1].split(join).map(noun)};
  return null;
}
const predicate=/适合|适用于|适配|匹配|相符|相配|吻合|契合|符合/u;
function relation(t){
  const m=predicate.exec(t);
  if(!m)return null;
  let left=t.slice(0,m.index),right=t.slice(m.index+m[0].length);
  right=right.replace(/(?:也|仍)(?:可|可以|算|能|视为|判为)?(?:合格|通过|达标|得分)$/u,'');
  const denied=/(?:并非|不是|不|未|没有|严禁|不能|不应|不得|无需|难以)(?:完全|较好|很|再)?$/u;
  const negative=denied.test(left);
  left=left.replace(denied,'');
  const pair=right?[left,right]:left.split(join);
  if(pair.length!==2)return null;
  const names=pair.map(noun).sort();
  if(!names.every(Boolean))return null;
  return {names,negative};
}
const dismissed=/不应|无需|不需要|不必|不要求|不计分|可以不|允许不|无须|只需(?:说出|说明|介绍|解释)|可不|也算|可选|不再|(?:选|任)做|(?:或|任)选|二选一/u;
function covered(expected,actual){
  const ref=clean(expected),items=actual.map(clean);
  const edge=relation(ref);
  if(edge){
    let supported=false;
    for(const text of items){
      const candidate=relation(text);
      if(!candidate||!edge.names.every((n,k)=>n===candidate.names[k]))continue;
      if(candidate.negative!==edge.negative||dismissed.test(text))return false;
      supported=true;
    }
    return supported;
  }
  const fields=observation(ref);
  if(!fields)return undefined;
  const seen=new Set();
  for(const text of items){
    if(dismissed.test(text)||/或|任选|不记录|不标注|免填|免记/u.test(text))continue;
    const result=observation(text);
    if(result&&result.kind===fields.kind)for(const value of result.items)seen.add(value);
  }
  return fields.items.every(x=>!!x&&seen.has(x));
}

function splitList(statement){
  // The enumeration mark groups the objects of one verb, but can also
  // separate two full criteria (including two numerical comparisons).
  return record.test(statement)&&!/[0-9]/.test(statement)?[statement]:statement.split('、');
}
module.exports={covered,splitList};
