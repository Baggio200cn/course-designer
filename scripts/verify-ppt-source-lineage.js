#!/usr/bin/env node
'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const lineage = require('../src/main/services/ppt-source-lineage.service');
const art = (id, lessonNumber, extra = {}) => ({ id, type:'design_doc', stage:'design', confirmed:true, status:'confirmed', metadata:{lessonNumber}, ...extra });
let checks = 0;
function test(name, run) { run(); checks++; console.log('PASS ' + name); }

async function main() {
  const old = art(10, 2); const fresh = art(20, 2, {confirmed:false}); const other = art(30, 3);
  test('new unconfirmed revision blocks stale confirmed revision', () => {
    assert.throws(() => lineage.selectDesign([old,fresh,other], {designId:10}), /过期/);
    assert.throws(() => lineage.selectDesign([old,fresh,other], {lessonNumber:2}), /未确认/);
  });
  test('dirty design cannot be consumed and cannot fall back to another lesson', () => {
    assert.throws(() => lineage.selectDesign([art(20,2,{dirty:true}),other], {designId:20}), /上游已变化/);
    assert.throws(() => lineage.selectDesign([other], {designId:99}), /不会改用其他课次/);
  });
  test('explicit lesson wins over a different session; mismatching id rejected', () => {
    assert.equal(lineage.selectDesign([old,other], {lessonNumber:2,sessionDesignId:30}).id,10);
    assert.throws(() => lineage.selectDesign([old,other], {designId:30,lessonNumber:2}), /不一致/);
  });
  test('metadata-less legacy lessonMeta works; deleted revision ignored', () => {
    assert.equal(lineage.selectDesign([art(50,2,{status:'deleted'}), {...old,metadata:{},content:{lessonMeta:{lessonNumber:2}}}],{lessonNumber:2}).id,10);
    assert.equal(lineage.selectDesign([],{}),null);
  });
  test('stale session cannot silently select only remaining different design', () => {
    assert.throws(() => lineage.selectDesign([other],{sessionDesignId:10}), /过期/);
  });

  // Execute the real index.js helper without booting Electron/network. Database
  // updates use partial-patch semantics, as the production adapter does.
  const code = fs.readFileSync(path.join(root,'src/main/index.js'),'utf8');
  const body = code.slice(code.indexOf('async function upsertStageArtifact('), code.indexOf('\nasync function createTrackedArtifact('));
  let stored = { id:71, notebookId:1, type:'ppt_outline', stage:'ppt', metadata:{lessonNumber:2}, parentArtifactId:10, sourceArtifactIds:[10], sourceRefs:[{kind:'artifact',ref:'10'}] };
  const scope = { buildArtifactEvidence:()=>({sourceRefs:[],reviewFlags:[],validationResults:[],blockingIssues:[]}),
    ensureWorkflowStateForNotebook:async()=>({currentArtifactRefs:{pptOutlineId:71}}),
    db:{ listArtifacts:async()=>[stored], upsertWorkflowState:async()=>{} },
    updateTrackedArtifact:async(id,patch)=>(stored={...stored,...patch}),
    createTrackedArtifact:async(id,patch)=>(stored={id:72,...patch}) };
  vm.createContext(scope); vm.runInContext(body+'\nthis.upsert = upsertStageArtifact;',scope);
  await scope.upsert(1,{refKey:'pptOutlineId',type:'ppt_outline',stage:'ppt',lessonNumber:2,content:{pptPages:[]}});
  test('ordinary save preserves parent and both source arrays',()=>{
    assert.equal(stored.parentArtifactId,10); assert.deepEqual(stored.sourceArtifactIds,[10]); assert.equal(stored.sourceRefs[0].ref,'10');
  });
  await scope.upsert(1,{refKey:'pptOutlineId',type:'ppt_outline',stage:'ppt',lessonNumber:2,parentArtifactId:20,sourceArtifactIds:[20],sourceRefs:[{kind:'artifact',ref:'20'}]});
  test('explicit generation lineage replaces previous lineage',()=>assert.equal(stored.sourceRefs[0].ref,'20'));
  await scope.upsert(1,{refKey:'pptOutlineId',type:'ppt_outline',stage:'ppt',lessonNumber:2,parentArtifactId:null,sourceArtifactIds:[],sourceRefs:[]});
  test('explicit resets remain possible',()=>{assert.equal(stored.parentArtifactId,null);assert.equal(stored.sourceRefs.length,0);assert.equal(stored.sourceArtifactIds.length,0);});

  // Exercise the real IPC selection path. Only the unrelated reference gate is
  // stubbed; no model is initialized or called for a stale/invalid source.
  const gate = require('../src/main/services/ppt-reference-gate.service');
  const originalGate = gate.checkPptReferenceGate;
  gate.checkPptReferenceGate = async()=>({ok:true});
  const handlers = new Map(); let writes = 0;
  const db = {getNotebookById:async()=>({id:1}),getModulesByNotebook:async()=>[],listArtifacts:async()=>[old,fresh,other],getSessionContext:async()=>({activeDesignArtifactId:30}),updateArtifact:async()=>{writes++;}};
  require('../src/main/ipc/v2/ppt.handlers').register({handle:(name,fn)=>handlers.set(name,fn)},()=>({db}));
  const list = await handlers.get('v2:listConfirmedDesigns')({},1);
  test('real list handler omits newer draft lesson and makes no cleanup writes',()=>{assert.equal(list.success,true);assert.deepEqual(list.data.designs.map(d=>d.designId),[30]);assert.equal(writes,0);});
  const rejected = await handlers.get('v2:generatePptPlan')({}, {notebookId:1,designId:10,lessonNumber:2});
  test('real generation handler rejects outdated explicit id before model config',()=>{assert.equal(rejected.success,false);assert.match(rejected.error,/过期/);});
  gate.checkPptReferenceGate = originalGate;
  console.log(`${checks}/${checks} passed; no model calls or production writes.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
