const {fixture,files,answer}=require('./learner-fixtures.cjs');
const {accept}=require('./pilot.cjs');
const x=fixture(),id=x.assign('z'),s=x.role('student','z'),{hash}=s.submit(id,answer(s.view(id)));
x.role('observer').observe(id,'independent');
const e=x.role('reviewer'),cmd={hash,pass:true,reason:'首审记录'};
const states=[e.review(id,cmd).status];s.appeal(id,'请复核');states.push(s.view(id).status);
e.review(id,cmd);states.push(s.view(id).status);
const q=accept(x.f,x.f.propose('homework',{base:x.r.hash},[{path:['extension'],value:'另附一份自查表。'}]));
let assigned;
try{assigned=s.view(x.assign('z','independent',{hash:q.hash,files:files('fresh')})).status}catch(error){assigned=error.code}
console.log(JSON.stringify({states,history:e.inspect(id).history,assigned,old:x.role('researcher').summary(x.r.id),current:x.role('researcher').summary(q.id)},null,2));
x.close();
