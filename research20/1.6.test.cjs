const {trace,affected}=require('./maps.cjs'),a=require('node:assert/strict'),t=require('node:test');
t('skill requirements survive missing work and unrelated sources',()=>{
 const knowledge=['a','b','c'].map(id=>({id,version:'1',source:'basis',prerequisiteIds:id==='b'?['a']:[]}));
 const abilities=['b','c'].map(id=>({id,version:'1',points:[id],context:'陌生批次',goal:'独立整理',kind:'practical',operation:'整理',object:'文件',artifact:'异常清单',criterion:'不覆盖'}));
 const input={knowledge,abilities,tasks:[]};
 const graph=trace(input);a.equal(graph.gaps.length,2);
 input.tasks=abilities.map((s,i)=>({...s,skill:s.id,skillVersion:s.version,basis:graph.edges[i].basis,actor:'learner',independent:true}));
 const ok=trace(input);a.deepEqual(ok.gaps,[]);a.equal(ok.attainment,'未观察');
 for(const delta of [{kind:'choice'},{actor:'teacher'},{independent:false},{object:'纸桥'},{criterion:'写得好'},{basis:'old'}]){
  const changed=trace({...input,tasks:[{...input.tasks[0],...delta},input.tasks[1]]});
  a.equal(changed.gaps.length,1);a.deepEqual(affected(ok,changed),['b']);
 }
 knowledge[0].version='2';a.deepEqual(affected(ok,trace(input)),['b']);
 knowledge[0].prerequisiteIds=['b'];a.throws(()=>trace(input),/CYCLE/);
});
