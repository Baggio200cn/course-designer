'use strict';
// Offline triage. Only pseudonymous bindings, finite options and controlled event kinds enter this store.
const crypto=require('node:crypto');
const {event}=require('../deploy/course-improvement');
const scopes={lesson:['school','teacher','course','lesson'],teacher:['school','teacher'],school:['school']};
const keys={order:['example-first','explanation-first'],minutes:['practice','lesson'],rubric:['school-approved','requires-work']};
function policyStore(secret){
  if(!Buffer.isBuffer(secret)||secret.length<32)throw Error('需要独立审核库的密钥');
  const tag=x=>crypto.createHmac('sha256',secret).update(JSON.stringify(x)).digest('hex');
  const bound=(scope,owner)=>{
    if(!Object.hasOwn(scopes,scope))throw Error('单条反馈不能提升为全局规则');
    const fields=scopes[scope].map(k=>String(owner?.[k]??'').trim());
    if(fields.some(s=>!s))throw Error('适用对象不完整');
    return tag([scope,...fields]);
  };
  const records=[];
  function record({owner,scope,key,value,version,startsAt,expiresAt,withdrawn=false,stage='design'}){
    const target=bound(scope,owner);
    if(typeof key!=='string'||!Object.hasOwn(keys,key)||!Number.isSafeInteger(version)||version<1||
      !Number.isSafeInteger(startsAt)||!Number.isSafeInteger(expiresAt)||startsAt>=expiresAt||
      typeof withdrawn!=='boolean')throw Error('偏好定义或有效期无效');
    const previous=records.findLast(r=>r.target===target&&r.key===key&&r.stage===stage);
    if((previous?.version||0)+1!==version||previous&&startsAt<previous.startsAt)throw Error('反馈版本顺序不正确');
    if(!withdrawn&&(key==='minutes'?scope!=='lesson'||!Number.isSafeInteger(value)||value<=0||value>1440:
      !keys[key].includes(value)))throw Error('反馈内容超出范围');
    if(key==='rubric'&&scope!=='school')throw Error('校本规范须独立核对');
    const row={...event({kind:'teacher_correction',scope,stage}),key,value:withdrawn?null:value,
      version,startsAt,expiresAt,withdrawn,target,approval:'pending'};
    records.push(row);
    return structuredClone(row);
  }
  function review(owner,now=Date.now(),stage='design'){
    if(!Number.isSafeInteger(now))throw Error('检查时间无效');
    const current=new Map();
    for(const r of records){
      if(r.stage!==stage||r.startsAt>now||r.target!==bound(r.scope,owner))continue;
      current.set(r.scope+'/'+r.key,r);
    }
    const active=[...current.values()].filter(r=>!r.withdrawn&&now<r.expiresAt);
    const conflicts=[...new Set(active.filter(a=>active.some(b=>a.key===b.key&&a.value!==b.value)).map(r=>r.key))];
    return {active:structuredClone(active),conflicts,action:'review-only',autoApply:false};
  }
  return {record,review};
}
module.exports={policyStore};
