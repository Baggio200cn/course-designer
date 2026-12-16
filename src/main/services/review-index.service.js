'use strict';
// Internal offsets are UTF-16 indexes into the unabridged saved field. Never expose raw paths to teachers.
const {createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(value).digest('hex');
const places={
  inClass:'课堂',phases:'教学环节',teacherActions:'教师活动',studentActions:'学员活动',
  evaluation:'课堂评价',phase:'环节名称',duration:'时长',designIntent:'设计意图',teachingObjectives:'教学目标',
  knowledge:'知识目标',skills:'技能目标',literacy:'素养目标',teacherAnswer:'教师参考答案',
  evidence:'学员交付',experiment:'实验',assumption:'教学假设',variable:'可调变量',task:'操作要求',
  rule:'规则',acceptance:'验收要求',activities:'教学活动',lessons:'课次',pages:'页面',pptPages:'页面',
  questions:'题目',assignments:'作业',shots:'镜头',title:'标题',text:'正文',content:'内容',minutes:'分钟',
  points:'知识点',objective:'教学目标',excerpt:'引用片段',visualDirection:'视觉要求',goal:'课程目标',
  rubric:'评分标准',criteria:'评价要求',answer:'答案',materials:'素材',preClass:'课前',afterClass:'课后'
};
const names={current:'正文',blueprint:'蓝图',prep:'备课稿'};
function position(path,label,i) {
  const parts=path?.length?path:String(label||'').split(/\s*(?:\/|›)\s*/);
  const readable=parts.flatMap(p=>typeof p==='number'?['第'+(p+1)+'项']:
    Object.hasOwn(places,p)?[places[p]]:/^[\u3400-\u9fff0-9、（） ·]{1,30}$/.test(p)?[p]:[]);
  return readable.join(' › ')||'第'+(i+1)+'处';
}
const tech=/(?:\b(?:internal|inClass|lessonMeta|teachingObjectives|modelConfig|artifactId|teacherActions|studentActions|designIntent|blueprintEvidence|currentFacts|notebookId|sourceVersion|pageKey|phases|duration)\b|\b[a-zA-Z_$]\w*(?:(?:\[\d+\])?\.[a-zA-Z_$]\w*)+|\b[a-f0-9]{32,}\b|(?:\/opt\/yuke\/|[a-z]:\\))/i;
const hidden=t=>/^[a-f0-9]{32,}$/i.test(t.trim())&&/[a-f]/i.test(t);
function visible(text) {
  const clean=String(text).replace(/〔来源：[^〕]*〕/g,'').replace(/<br\s*\/?>/gi,' ').replace(/[\r\n\t]+/g,' ').trim();
  return tech.test(clean)?'（请在原文位置核对）':clean;
}
function makeIndex(fields,prep={},blue={},version,scope,view={}) {
  const rows=[],fragments=[],versions={current:version,blueprint:blue.version,prep:prep.version};
  function add(source,text,path,label,role,part={}) {
    if(typeof text!=='string'||!text.trim()||hidden(text))return;
    const location=position(path,label,rows.length);
    const {origin,offset=0,activity,chapter,lessonNumber,courseKey,activityKey}=part;
    const context={origin,activity,chapter,lessonNumber,courseKey,activityKey};
    const row={source,location,text,role,path,key:rows.length,hash:hash(text),offset,...context};
    rows.push(row);
    const segmented=text.replace(/<br\s*\/?>/gi,s=>'\n'.repeat(s.length));
    for(const m of segmented.matchAll(/[^。！？；\r\n\u2028]+[。！？；]?/gu)){
      const quote=m[0].trim();
      if(!quote)continue;
      const start=offset+m.index+m[0].indexOf(quote), end=start+quote.length;
      const wrong=/错误(?:示例|算式|计算示例)|反例|错例|错解|错误写法/.test(quote);
      const type=wrong?'错误示例':/目标/.test(location)?'目标':
        /教师(?:参考)?答案|参考解答/.test(location+quote)?'参考答案':
        /题目|题干/.test(location)?'题干':role||'正文';
      fragments.push({key:row.key,...context,start,end,source,location,quote,role:type,digest:hash(quote)});
    }
  }
  fields.forEach((f,i)=>add('current',f.text,f.path,f.label||'第'+(i+1)+'项',undefined,f));
  function walk(o,path) {
    if(typeof o==='string'){
      const parts=view.spans?.get(JSON.stringify(path))||[{text:o}];
      for(const part of parts)add('blueprint',part.text,path,undefined,undefined,part);
    }
    else if(Array.isArray(o))o.forEach((v,i)=>walk(v,[...path,i]));
    else if(o&&typeof o==='object')for(const [k,v] of Object.entries(o)){
      if(/^(?:id|source|name|key|materialId|locator|engine|.*Ids?|.*Hash|cases|initial|version)$/i.test(k))continue;
      walk(v,[...path,k]);
    }
  }
  if(['ready','已确认'].includes(blue.state)){
    for(const k of ['goal','visualDirection','boundaries','points','activities','lessons'])walk(blue[k],[k]);
  }
  if(prep.state==='已确认')for(const part of view.pieces||[prep])add('prep',part.text,[],'已确认备课稿',undefined,part);
  for(const source of Object.keys(names)){
    versions[source] ||= hash(JSON.stringify(rows.filter(r=>r.source===source).map(r=>[r.location,r.hash])));
  }
  function verify(f) {
    const row=rows[f.key];
    return !!row && row.source===f.source && row.location===f.location && f.end>f.start &&
      f.start>=row.offset&&f.end<=row.offset+row.text.length&&
      ['origin','activity','chapter','lessonNumber','courseKey','activityKey'].every(k=>row[k]===f[k])&&
      row.text.slice(f.start-row.offset,f.end-row.offset)===f.quote && hash(f.quote)===f.digest && versions[f.source]===f.version;
  }
  for(const f of fragments)f.version=versions[f.source];
  function citation(f,needle,width=72) {
    if(!verify(f))throw Error('引用已变化，请重新读取原文。');
    const pos=needle?Math.max(0,f.quote.search(needle)):0;
    const start=Math.max(0,Math.min(f.quote.length-width,pos-12));
    return names[f.source]+' · '+f.location+'「'+(start?'…':'')+visible(f.quote.slice(start,start+width))+
      (start+width<f.quote.length?'…':'')+'」';
  }
  return {rows,fragments,versions,verify,citation,scope:view.meta,partial:scope==='仅选中位置',
    ready:!view.meta?.excluded&&!view.meta?.uncertain&&prep.state==='已确认'&&!!prep.text&&['ready','已确认'].includes(blue.state)};
}

// Prompt excerpts are a bounded convenience. Decisions below use the whole verified index.
function anchors(index,instruction) {
  if(!/原始数据|已知条件|计算|案例|算式|复算|验算|核算|除数|分母|步长|滑块|范围|双色|观察记录/.test(instruction||''))return [];
  const topics=Array.from(new Set(instruction.match(/步长|滑块|范围|双色|记录|分母|除数|计费|零成功|时长/g)||[]));
  const rows=[];
  for(const f of index.fragments){
    if(f.source!=='current'||!index.verify(f))continue;
    const needle=/\d+\D+\d+|不可计算|不能计算|无定义|不能为零|除数|标注|分母|步长|上限|下限|滑块|记录|计费|零成功/;
    if(!needle.test(f.quote)||tech.test(f.quote))continue;
    const hit=topics.find(t=>f.quote.includes(t));
    const offset=Math.max(0,(hit?f.quote.indexOf(hit):f.quote.search(needle))-60);
    rows.push({label:f.location,quote:f.quote.slice(offset,offset+320),rank:hit?1:0});
  }
  let budget=5000;
  return rows.sort((a,b)=>b.rank-a.rank).filter(r=>(budget-=r.quote.length+40)>0)
    .map(({label,quote})=>({label,quote}));
}
module.exports={makeIndex,anchors,position,visible,tech,hidden,names,hash};
