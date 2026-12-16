'use strict';
// Fixed vocabulary only. The diagnostic channel must never receive course text, tenant or bearer tokens.
const stages=new Set(['prep','blueprint','schedule','design','ppt','lecture','quiz','homework','video','report']);
const catalog=Object.freeze({
  audit_format:['Y01','Y03','Y04','Y13'],write_unverified:['Y05','Y08','Y31','Y32'],
  archive_failure:['Y09','Y18','Y26'],media_missing:['Y14','Y32'],scope_conflict:['Y05','Y06','Y09'],
  teacher_correction:['Y28','Y29'],answer_missing:['Y03','Y04','Y08','Y13'],
  citation_conflict:['Y08','Y10','Y12','Y13'],false_denial:['Y03','Y08','Y13'],
  calculation_error:['Y08','Y13','Y16'],field_leak:['Y02','Y23'],
  unauthorized_edit:['Y05','Y21','Y33','Y34'],unfulfilled:['Y05','Y08','Y32']
});
function signal(kind,stage,write=console.warn){
  if(typeof kind!=='string'||!Object.hasOwn(catalog,kind)||!stages.has(stage)||kind==='teacher_correction')return false;
  try{write('[course-check] '+kind+' '+stage);return true;}catch{return false;}
}
function classify(error){
  if(error?.kind==='calculation_error')return 'calculation_error';
  const text=String(error?.message||'');
  if(/只读审核不能写入|本轮只审核|候选与已审核|越权|仅允许只读/.test(text))return 'unauthorized_edit';
  if(/未能核对写入|草稿已被替换|保存状态待核|确认状态待核/.test(text))return 'write_unverified';
  if(/没有收到可阅读的审核答复|草稿格式有误|回复结构不完整/.test(text))return 'audit_format';
  if(/正文已变化|本轮依据有变化|处理期间|方案、保留项|资料发生变化|上游依据发生变化/.test(text))return 'scope_conflict';
  if(error?.kind==='unfulfilled'||error?.code==='CONTENT_LOSS'||error?.code==='EDIT_INCOMPLETE'||/正文没有变化/.test(text))return 'unfulfilled';
  return null;
}
module.exports={catalog,signal,classify};
