'use strict';
// Small, non-executing grammar. Equality is checked by exact integer products;
// six-place formatting is for display only. Never accept a suffix of a chain.
const form=x=>Number.isInteger(x)?String(x):String(Number(x.toFixed(6)));
// Recognize the entire quantity token. Unsupported units never degrade to a
// dimensionless number. Rates retain the divisor (a person is not an attempt).
const units={
  元:['currency',100],角:['currency',10],分:['currency',1],
  千米:['length',1000],米:['length',1],厘米:['length',0.01],毫米:['length',0.001],
  千克:['mass',1000],克:['mass',1],平方米:['area',1],平方厘米:['area',0.0001],平方毫米:['area',0.000001],平方千米:['area',1000000],
  秒:['time',1],分钟:['time',60],小时:['time',3600],
  件:['piece',1],次:['attempt',1],人:['person',1],个:['item',1],组:['group',1]
};
// Bound the accepted decimal grammar; unsupported notation is not a wrong
// answer. The fixed conversion table is also the parser's unit vocabulary.
const scalar=String.raw`\d+(?:\.\d+)?`;
const suffix=Object.keys(units).sort((a,b)=>b.length-a.length).join('|');

const atom=scalar+'(?:'+suffix+')?';
const measured=scalar+'(?:'+suffix+')';
const operand='((?:'+measured+'){0,3}'+atom+')';
const expression=new RegExp('(?<![\\d.负+×÷\\-])'+operand+'([÷×+\\-])'+operand+
  '(?![\\d÷×+\\-]|\\.\\d)(?:=('+scalar+')([^\\s,，。;；、!?！？:：|()（）【】「」“”"《》\\r\\n]*))?','gu');
const writtenExpression=new RegExp(atom+'\\s*[÷×=＝+＋−\\-]','u');
const rational=txt=>{
  if(!/^\d{1,15}(?:\.\d{1,8})?$/.test(txt))return;
  const [integer,decimal='']=txt.split('.');
  return [BigInt(integer+decimal),10n**BigInt(decimal.length)];
};
const times=([a,b],[c,d])=>[a*c,b*d];
const over=([a,b],[c,d])=>[a*d,b*c];
const plus=([a,b],[c,d],sign=1n)=>[a*d+sign*c*b,b*d];
const value=([a,b])=>b===0n?null:Number(a)/Number(b);
const equal=([a,b],[c,d])=>a*d===b*c;
const dimension=u=>units[u]?.[0]||'scalar';
const scale=u=>rational(String(units[u]?.[1]||1));
function quantity(raw){
  const pieces=[...raw.matchAll(new RegExp('('+scalar+')('+suffix+')?','gu'))];
  if(!pieces.length||pieces.map(m=>m[0]).join('')!==raw)return;
  const u=pieces[0][2]||'';
  let sum=[0n,1n],last;
  for(const [,text,unit=''] of pieces){
    const q=rational(text);
    if(!q||dimension(u)!==dimension(unit)||last!==undefined&&value(scale(last))<=value(scale(unit)))return;
    sum=plus(sum,times(q,scale(unit)));
    last=unit;
  }
  return {u,q:over(sum,scale(u))};
}
function compute(x,y,op){
  const {u,q:a}=x,{u:v,q:b}=y;
  const same=dimension(u)===dimension(v);
  if(op==='+'||op==='-'){
    if(!same)return {unitConflict:true};
    return {q:plus(a,over(times(b,scale(v)),scale(u)),op==='+'?1n:-1n),unit:u};
  }
  if(op==='×'){
    if(!u||!v)return {q:times(a,b),unit:u||v};
    if(!same||dimension(u)!=='length')return;
    const unit=u===v?'平方'+u:'平方米';
    return {q:over(times(times(a,b),times(scale(u),scale(v))),scale(unit)),unit};
  }
  if(!u&&v)return;
  if(same)return {q:over(times(a,scale(u)),times(b,scale(v))),unit:''};
  return {q:over(a,b),unit:u+(v?'/'+v:'')};
}
function compare(unit,raw,q,given){
  if(given===undefined)return {};
  if(!q||q[1]===0n)return {mismatch:true};
  const actual=rational(given);
  if(!raw||unit===raw)return {mismatch:!equal(q,actual)};
  const [u,v]=unit.split('/');
  const [top,per,...extra]=raw.split('/');
  if(!Object.hasOwn(units,top)||per!==undefined&&!Object.hasOwn(units,per)||extra.length)
    return {mismatch:true,unitConflict:true,unitUnknown:true};
  if(dimension(top)!==dimension(u)||per!==undefined&&per!==v)return {mismatch:true,unitConflict:true};
  const converted=over(times(q,scale(u)),scale(top));
  const mismatch=!equal(converted,actual);
  return {mismatch,unitConflict:mismatch&&top!==u,conversion:top===u?undefined:form(value(converted))+top+(v?'/'+v:'')};
}
function arithmetic(text) {
  const found=[];
  const t=text.normalize('NFKC').replace(/\s+/g,'').replace(/−/g,'-');
  for(const m of t.matchAll(expression)){
    const [,left,op,right,given,unitGiven]=m;
    const before=t.slice(0,m.index),tail=t.slice(m.index+m[0].length);
    if(given!==undefined&&!rational(given)||/^(?:[×÷+\-=]|\.\d|,\d{3}(?!\d))/.test(tail)||
       /\d,$/.test(before)&&/^\d{3}(?!\d)/.test(left)||
       given===undefined&&/^[\p{L}/%$]/u.test(tail)||
       op==='-'&&given===undefined&&!/(?:计算|算式|减法)[：:]?$/.test(before))continue;
    const x=quantity(left),y=quantity(right);
    if(!x||!y)continue;
    const result=compute(x,y,op);
    if(!result)continue;
    const base={a:value(x.q),b:value(y.q),u:x.u,v:y.u,op,given,unitGiven,at:m.index};
    if(result.unitConflict){
      found.push({...base,expr:left+op+right+'（量纲不一致，不能相加减）',mismatch:true,unitConflict:true});
      continue;
    }
    const {q,unit}=result,n=value(q);
    if(n!==null&&(!Number.isSafeInteger(Math.trunc(n))||n!==0&&Number(form(n))===0))continue;
    const displayed=n===null?'不可计算，除数不能为零':form(n)+unit;
    // A worksheet may put the unit only after the answer. The arithmetic is
    // verifiable, but the bare operands cannot attest to the unit.
    const unitUnverified=!x.u&&!y.u&&unitGiven&&unitGiven.split('/').length<=2&&
      unitGiven.split('/').every(k=>Object.hasOwn(units,k));
    const checked=compare(unit,unitUnverified?undefined:unitGiven,q,given);
    found.push({...base,n,expr:left+op+right+(n!==null&&Number(form(n))!==n?'≈':'=')+displayed,
      mismatch:!!checked.mismatch,unitConflict:!!checked.unitConflict,unitUnknown:checked.unitUnknown,...(unitUnverified?{unitUnverified:true}:{}),conversion:checked.conversion});
  }
  return found;
}
// Flag unsupported spans even when another expression in the row succeeded.
function incomplete(text,parsed) {
  const operators=[...text.matchAll(/[×÷+−\-](?=\d)/g)].filter(m=>{
    const before=text.slice(Math.max(0,m.index-20),m.index);
    if(!/\d[^，、。；=,;]{0,12}$/.test(before))return false;
    if(/[-−]/.test(m[0])&&!/^[^，、。；,;]*=/.test(text.slice(m.index)))return false;
    return true;
  });
  return operators.length>parsed.length||parsed.some(e=>e.unitUnknown||e.unitUnverified);
}
// Public exact value for threshold comparisons. Dimensionless readings are
// explicit, and unknown units cannot silently become unitless quantities.
function baseValue(decimal,unit=''){
  const sign=decimal.startsWith('-')?-1n:1n;
  const q=rational(decimal.replace(/^[+-]/,''));
  if(!q||unit&&!Object.hasOwn(units,unit))return null;
  const [n,d]=times(q,scale(unit));
  return {n:sign*n,d,dimension:dimension(unit)};
}
module.exports={form,arithmetic,incomplete,writtenExpression,baseValue};
