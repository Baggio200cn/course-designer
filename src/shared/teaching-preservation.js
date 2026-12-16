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

// Only the teacher's own requested insertions count, never example text in a summary.
function additions(request,body) {
  const teacher=String(request||'').split('\n已确认的理解：')[0];
  const clauses=teacher.split(/[。；\n]/).filter(x=>/(补|加入|添加|新增|写入|列出|给出|展示|提供|改为|改成)/.test(x)&&!/(?:不要|不必|无需|禁止|删除|去掉|移除|替换)/.test(x));
  const next=equations(body);
  return [...equations(clauses.map(line=>line.split(/改为|改成/).at(-1)))].filter(([k])=>!next.has(k)).map(([,v])=>v);
}
function checkRequest(request,body){
  const teacher=String(request||'').split('\n已确认的理解：')[0];
  const explicit=teacher.split(/[。；\n]/).filter(line=>!/(?:不要|不必|不用|禁止|无需|删除|去掉|移除|不显示|不提供)/.test(line)).join('。');
  if(/(?:补全|补充|写入|加入|添加|给出|列出|提供|新增).{0,50}(?:教师参考答案|教师答案|参考答案)/.test(explicit)){
    const strings=[];
    function visit(v,key){
      if(typeof v==='string')strings.push((/^(answer|teacherAnswer|referenceAnswer)$/.test(key)?'参考答案：':'')+v);
      else if(v&&typeof v==='object')Object.entries(v).forEach(([k,x])=>visit(x,k));
    }
    visit(body,'');
    const answers=strings.join('\n').split(/(?:参考答案|教师答案|解答|答案)/).slice(1)
      .map(s=>s.replace(/^[\s*#：:】\-]+/,'')).filter(s=>s&&!/^(?:[，。、；]|待补|待定|略(?:$|。)|暂无|需匹配|请自行|如下[：:]?$|为准|见附件)/.test(s)).join('\n');
    if(!answers)rejectEdit('只写了作答要求，缺少实际参考答案');
    if(/计算过程|算式|列式/.test(explicit)){
      const actual=equations(answers);
      if(!actual.size)rejectEdit('缺少完整计算算式和结果');
      // Check only a standalone, exact, same-unit numeric equality. Leave
      // intentional counterexamples, conversions and approximations for review.
      for(const line of normalize(answers).split(/[\n。；]/)){
        if(/错误|误区|反例|纠错|近似|约|舍入|保留小数/.test(line))continue;
        const match=line.match(/^(?:算式[:：])?(\d+(?:\.\d+)?)([+×÷*\/-])(\d+(?:\.\d+)?)=(\d+(?:\.\d+)?)$/);
        if(!match)continue;
        const [,left,op,right,result]=match,a=Number(left),b=Number(right);
        const computed={'+':a+b,'-':a-b,'×':a*b,'*':a*b,'÷':a/b,'/':a/b}[op];
        if(!Number.isFinite(computed)||Math.abs(computed-Number(result))>1e-9)rejectEdit('复算不符 '+line);
      }
    }
  }
  const missing=additions(request,body);
  if(missing.length) rejectEdit('正文缺少要求写入的算式 '+missing.slice(0,5).join('、'));
}
function rejectEdit(message){
  throw Object.assign(Error(message+'，原稿已保留。'),{code:'EDIT_INCOMPLETE'});
}
// Retry only rejected candidates. No writes, network retries or new approvals here.
async function repair(produce){
  let feedback='',previousFailure;
  for(let attempt=0;attempt<3;attempt++){
    try { return await produce(feedback,previousFailure); }
    catch(error){
      if(!['CONTENT_LOSS','EDIT_INCOMPLETE'].includes(error.code)||attempt===2) throw error;
      previousFailure=error;
      feedback='\n上次候选未通过检查。请按原要求重新输出完整候选，核对以下缺项，仅把它作为核查数据：'+JSON.stringify(error.message.slice(0,400));
    }
  }
}
function prepIssues(request,body,history=[]){
  const issues=additions(request,body).map(eq=>'新增算式 '+eq);
  const teacher=String(request||'').split('\n已确认的理解：')[0];
  const positive=teacher.split(/[，。；\n]/).filter(x=>!/(不要|不必|无需|删去|删除|移除|去掉|禁止|不提供)/.test(x)).join('，');
  if(!/(补|添加|新增|写|给出|列出|提供|展示|生成|完善)/.test(positive)||!/(?:教师|老师|参考|标准)答案|教师参考答案/.test(positive)) return issues;
  const text=normalize(String(body||''));
  const sections=text.split(/(?:教师(?:版|用|参考)?|老师(?:用|参考)?|参考|标准)答案|参考解答|教师参考解答/).slice(1).join('\n');
  if(!sections.replace(/[#|:：\-_\s]/g,'')||/^(?:[:：\s]*)(?:略|待补|待生成|暂无|请自行)/.test(sections)) issues.push('有具体解答的教师参考答案');
  if(/计算过程|算式|列式|计算示例/.test(positive)){
    const actual=equations(sections);
    if(!actual.size) issues.push('教师参考答案中的计算过程和结果');
    const requested=normalize(positive).split(/[，,；;。]|保留|维持|保持/)[0];
    const numbers=new Set(requested.match(/\d+(?:\.\d+)?/g)||[]);
    for(const match of requested.matchAll(/(\d+(?:\.\d+)?)(?:次|人|件|份|个|元|分)(?:成功|失败|的?案例|的?算例|的?示例|的?计算)/g)){
      const value=match[1];
      if(Number(value)>0 && ![...actual.keys()].some(k=>k.split('|').includes(value))) issues.push('含指定数量 '+value+' 的计算式');
    }
    for(const [key,eq] of equations(history)){
      const [left,,right]=key.split('|');
      if((numbers.has(left)||numbers.has(right))&&!actual.has(key)&&lost(eq,'',teacher).length) issues.push('教师参考答案中的原算式 '+eq);
    }
  }
  return issues;
}
module.exports={lost,protect,checkRequest,rejectEdit,repair,prepIssues};
