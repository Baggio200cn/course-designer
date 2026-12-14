'use strict';
// Compare complete numeric equalities, not isolated numbers such as lesson times.
const number = String.raw`\d+(?:\.\d+)?`;
const unit = String.raw`(?:[\u4e00-\u9fffA-Za-z%]{1,5})?`;
const pattern = new RegExp('('+number+')'+unit+'([÷×*/+−-])('+number+')'+unit+'=('+number+')(?![.\\d])','gu');
function normalize(value){
  return value.normalize('NFKC').replace(/<br\s*\/?>/gi,'\n').replace(/\*\*/g,'').replace(/[ \t]/g,'').replace(/−/g,'-');
}
function equations(value){
  const items=new Map();
  function visit(x){
    if(typeof x==='string'){
      const normalized=normalize(x);
      for(const match of normalized.matchAll(pattern)){
        const [expr,a,op,b,c]=match;
        const tail=x=>x.match(/^(?:分|元|次|秒|分钟|千克|克|米|毫升|升|%|℃|kg|km|ms|kPa)(?:\/(?:次|人|件|秒|课时))?/u)?.[0]||'';
        const suffix=tail(normalized.slice(match.index+expr.length));
        items.set([a,op==='/'?'÷':op==='*'?'×':op,b,c].join('|'),expr+suffix);
      }
    }else if(x && typeof x==='object')Object.values(x).forEach(visit);
  }
  visit(value);
  return items;
}
function lost(before,after,request=''){
  const old=equations(before), next=equations(after);
  const teacher=String(request).split('\n已确认的理解：')[0];
  const authorized=equations(teacher.split(/[。；\n]/).filter(line=>/(?:删除|删去|移除|去掉|替换|改为|改成|更正|修正)/.test(line)&&!/(不要|不得|保留|不改)/.test(line)));
  return [...old].filter(([k])=>!next.has(k)&&!authorized.has(k)).map(([,v])=>v);
}
function protect(before,after,request){
  const absent=lost(before,after,request);
  if(absent.length) throw Object.assign(Error('改稿遗漏或改变原算式 '+absent.slice(0,4).join('、')+'，原稿已保留。若要修改，请写明原算式和改法。'),{code:'CONTENT_LOSS'});
}
module.exports={lost,protect};
