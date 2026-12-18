'use strict';
const {createHash}=require('node:crypto');
const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const scopes={
 course:['read','discuss','propose','saveCandidate','pause','confirmBlueprint','adoptDelivery','exportDelivery','releaseTask','reportIncident'],
 learning:['readTask','submitAttempt','assign','assess','report','observe','incident'],
 improvement:['readSignal','replay']
};
function check(ok,code){if(!ok)throw Object.assign(new Error(code),{code});}
// Principal, scope grants and clock are supplied by the host, never by a tool payload.
function authorize(principal,resource,action,now=Date.now()){
 const {domain,space,course,lesson,batch,purpose}=resource;
 check(Object.hasOwn(scopes,domain)&&scopes[domain].includes(action),'ACTION_DENIED');
 const keys=[domain,space,course,lesson,purpose,...(domain==='learning'?[batch]:[])];
 check(keys.every(v=>typeof v==='string'&&v.trim())&&typeof principal?.id==='string'&&principal.id.trim(),'NO_SCOPE');
 check(principal.grants?.some(g=>g.domain===domain&&g.space===space&&g.course===course&&g.lesson===lesson&&
   g.batch===batch&&g.purpose===purpose&&Array.isArray(g.actions)&&g.actions.includes(action)&&
   Number.isFinite(g.until)&&g.until>now),'SCOPE_DENIED');
 return digest([...keys,principal.id,batch??null]);
}
module.exports={authorize,check,digest};
