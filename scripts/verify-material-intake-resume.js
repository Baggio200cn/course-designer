'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const Db = require('../src/main/database/db-pg'), pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/material-intake-audit.service');
const understanding = require('../src/main/services/material-understanding.service');
async function main() {
  const db = Db.fromTenant('intake-resume-teacher');
  let materials = Array.from({ length: 36 }, (_, index) => ({ id: 'm' + index, fileName: '第' + (Math.floor(index / 4) + 1) + '节资料' + index + '.md',
    lessonScope: [Math.floor(index / 4) + 1], tags: ['content'], text: Array.from({ length: 28 }, (_, part) => '第' + index + '份第' + part + '段：' + '先核查证据，再说明客户任务的验收条件。'.repeat(30)).join('\n\n') }));
  materials.push({ id: 'shared', fileName: '全课程共享指导.md', lessonScope: [1,2,3,4,5,6,7,8,9], tags: ['example'], text: '共享背景只读一次，不把已有讲稿当作原始事实。'.repeat(400) });
  if(process.argv[2])materials=JSON.parse(fs.readFileSync(process.argv[2],'utf8')).materials;
  assert.equal(materials.length,37);
  const book = await db.createNotebook({ name: '37份大资料自动续读测试', courseMaterials: materials });
  for (const [key,value] of Object.entries({ ai_provider: 'moma', moma: 'synthetic-key', moma_model_text: 'kimi-k3' })) await db.saveApiKey(key,value);
  await service.setGoal(db,{notebookId:book.id,goal:'客户经理学会核对资料证据与验收条件。'});
  const paidInputs = new Set(); let calls = 0;
  const client = { chatJson: async ({ userPrompt, systemPrompt }) => {
    const key=crypto.createHash('sha256').update(systemPrompt+'\n'+userPrompt).digest('hex');
    assert(!paidInputs.has(key),'successful indexed request must never be billed twice after continuation'); paidInputs.add(key); calls++;
    const input=JSON.parse(userPrompt);
    if(input.phase) return { suggestions: input.materials.map(item=>({materialId:item.materialId,purposes:['content'],lessonScope:item.allowedLessons,
      reason:'本组资料说明证据与客户验收条件。',evidenceRole:'primary-source',citations:item.chunks.slice(0,1),signals:[]})),conflicts:[] };
    return {existing:[{topic:'本组已有证据核对的说明',citations:[input.materials[0].citations[0]]}],missing:[],irrelevant:[],links:[]};
  } };
  let state=await service.state(db,{notebookId:book.id}),rounds=0;
  const key=state.auditKey;
  while(state.report?.state!=='complete') {
    const before=calls;
    await Promise.all([service.run(db,{notebookId:book.id,auditKey:key},client),service.run(db,{notebookId:book.id,auditKey:key},client)]);
    state=await service.state(db,{notebookId:book.id}); rounds++;
    assert(calls-before<=12,'one worker turn must stay within bounded new calls');
    assert(!state.report.checkpoint,'UI must not download full checkpoint payload');
    if(state.report.state==='paused'){
      assert(state.needsAudit);assert(state.continuation>0);assert(!state.report.coverage || state.report.coverage.coveredCharacters<state.report.coverage.totalCharacters,'paused is never a final full coverage report');
      if(rounds===1){
        const checkpointCalls=calls;
        await db.updateNotebook(book.id,{courseMaterials:materials.map((item,index)=>index===0?{...item,text:item.text+'新来源版本'}:item)});
        await assert.rejects(service.run(db,{notebookId:book.id,auditKey:key},client),{code:'AUDIT_SOURCE_CHANGED'});
        assert.equal(calls,checkpointCalls,'changed-source continuation must stop before model billing');
        await db.updateNotebook(book.id,{courseMaterials:materials});
        state=await service.state(db,{notebookId:book.id});assert.equal(state.auditKey,key);
      }
    }
    assert(rounds<20,'background continuation must finish without teacher repeatedly selecting files');
  }
  const total=materials.reduce((sum,item)=>sum+understanding.chunksOf(item).coverage.totalCharacters,0);
  assert.equal(state.report.coverage.coveredCharacters,total);assert.equal(state.report.coverage.totalCharacters,total);
  assert.equal(state.report.coverage.groups,10);assert(calls>24&&rounds>1);assert.equal(state.needsAudit,false);
  const doneCalls=calls;await service.run(db,{notebookId:book.id,auditKey:key},client);assert.equal(calls,doneCalls);
  const stored=(await db.getArtifactsByNotebook(book.id)).filter(item=>item.type===service.REPORT);
  assert.equal(stored.length,1,'continuations reuse one persistent report');
  const shared=materials.filter(item=>service.groupsOf([item])[0].key==='shared');
  assert.equal(stored[0].content.checkpoint.groups.shared.coverage.totalCharacters,shared.reduce((sum,item)=>sum+understanding.chunksOf(item).coverage.totalCharacters,0));
  console.log('PASS real PG 37-material resumable intake: '+total+' characters, '+calls+' unique mocked calls across '+rounds+' bounded turns, ten groups/shared once, persistent hash checkpoints, concurrent cache, full coverage only at completion, refresh-safe UI state. No real model calls.');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>pg.closeAll());
