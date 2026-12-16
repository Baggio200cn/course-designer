'use strict';
// A requested position is resolved against the current artifact in BOTH the
// renderer and IPC. Never infer paragraph N from field order, page N or shot N.
const positional=target=>/^(?:paragraph:\d+|ending)$/.test(target);
const scoped=policy=>!!policy.allowed?.some(positional);
function number(raw) {
  const s=raw.normalize('NFKC').replace(/两/g,'二');
  if(/^\d+$/.test(s))return Number(s);
  const n=x=>'零一二三四五六七八九'.indexOf(x);
  if(s.length===1&&s!=='十')return n(s);
  const m=/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(s);
  return m?(m[1]?n(m[1]):1)*10+(m[2]?n(m[2]):0):0;
}
const ordinal='第([0-9０-９一二三四五六七八九十零两]+)(?:自然)?段';
const position=new RegExp(ordinal+'|结尾|结语|末段','g');
function targets(clause) {
  return [...clause.matchAll(position)].map(m=>m[1]?'paragraph:'+number(m[1]):'ending');
}
function slice(text,start,end,oneLine){
  const value=text.slice(start,end).trim();
  if(!value)return null;
  const at=text.indexOf(value,start);
  return {before:text.slice(0,at),value,after:text.slice(at+value.length),oneLine};
}
function locate(policy,field){
  if(!scoped(policy)||policy.allowed.length!==1||!Array.isArray(field?.path)||typeof field.text!=='string')return null;
  const [target]=policy.allowed, {path,text}=field;
  const leaf=String(path.at(-1));
  if(target==='ending'){
    if(!/^(?:ending|outro|conclusion|closing|结尾|结语|末段)$/i.test(leaf))return null;
    return slice(text,0,text.length,false);
  }
  const ordinalIndex=Number(target.slice(10))-1;
  if(!Number.isSafeInteger(ordinalIndex)||ordinalIndex<0)return null;
  const group=path.findIndex(k=>/^(?:paragraphs|自然段|段落)$/i.test(k));
  if(group>=0){
    if(path[group+1]!==ordinalIndex||!(path.length===group+2||
       path.length===group+3&&/^(?:text|body|content|正文|文字)$/i.test(leaf)))return null;
    return slice(text,0,text.length,false);
  }
  const named=leaf.match(new RegExp('^'+ordinal+'$'));
  if(named)return number(named[1])===ordinalIndex+1?slice(text,0,text.length,false):null;
  if(!/^(?:body|text|content|finalScript|script|speech|description|teacherActions?|teacherActivity|studentActions?|studentActivity|notes|speakerNotes|narration|正文|讲稿|文字|口播|教师活动|学生活动)$/i.test(leaf))return null;
  // Explicit blank lines define paragraphs, otherwise use nonempty lines.
  // Offsets keep original indentation, trailing whitespace and CRLF intact.
  const delim=/(?:\r\n|\n|\r(?!\n)|[\u2028\u2029])[^\S\r\n\u2028\u2029]*(?:\r\n|\n|\r(?!\n)|[\u2028\u2029])/u;
  const separated=delim.test(text);
  const lines=[...text.matchAll(/[^\r\n\u2028\u2029]+/gu)].filter(m=>m[0].trim());
  const parts=[];
  for(const line of lines){
    const last=parts.at(-1);
    if(last&&separated&&!delim.test(text.slice(last.end,line.index)))last.end=line.index+line[0].length;
    else parts.push({start:line.index,end:line.index+line[0].length});
  }
  if(parts.length<2)return null;
  const heading=new RegExp('^\\s*'+ordinal+'\\s*[：:、.]\\s*');
  const headed=parts.map(p=>text.slice(p.start,p.end).match(heading));
  const labeled=headed.some(Boolean);
  const candidates=parts.flatMap((p,i)=>(labeled?headed[i]&&number(headed[i][1])===ordinalIndex+1:i===ordinalIndex)?
    [{start:p.start+(headed[i]?.[0].length||0),end:p.end}]:[]);
  const chosen=candidates.length===1&&candidates[0];
  return chosen?slice(text,chosen.start,chosen.end,true):null;
}
function validate(span,result){
  if(!span||typeof result!=='string'||!result.startsWith(span.before)||!result.endsWith(span.after)||
     result.length<=span.before.length+span.after.length)return false;
  const middle=result.slice(span.before.length,result.length-span.after.length);
  return !!middle.trim()&&(!span.oneLine||!/[\r\n\u2028\u2029]/.test(middle));
}
module.exports={number,positional,scoped,targets,locate,validate};
