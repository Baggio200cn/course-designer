'use strict';
const assert = require('node:assert/strict');
const Db = require('../src/main/database/db-pg');
const planContract = require('../src/main/services/teaching-plan-contract.service');
const { fingerprint } = require('../src/main/services/course-material-write.service');
process.env.YUKE_PG_URL = 'pglite://memory';

async function main() {
  const db = Db.fromTenant('lesson-edit-verification');
  const output = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'yuke-edit-'));
  await db.saveApiKey('workspace_root', output);
  const handlers = {};
  require('../src/main/ipc/v2/schedule.handlers').register({ handle: (name, fn) => { handlers[name] = fn; } }, () => ({db}));
  const ok = async operation => { const result = await operation; assert(result.success, result.error); return result.data; };
  for (const contract of [false, true]) {
    const notebook = await db.createNotebook({name: contract ? '带知识点合同' : '历史进度表'});
    const schedule = [1,2].map(session => ({ session, content: '原教学内容', method: '讨论', hours:1, durationMinutes:45, homework:1 }));
    const teachingPlan = { totalMinutes:90, sourceFingerprint:fingerprint([]), points:[{id:'p',title:'日期',objective:'区分两种日期',disposition:'required',difficulty:1,estimateMinutes:5,prerequisiteIds:[],sourceKind:'teacher-design',sourceNote:'教师设计'}],
      lessons: [1,2].map(session => ({session,minutes:45,activities:[{kind:'explain',minutes:20,pointIds:['p'],evidence:''},{kind:'practice',minutes:25,pointIds:['p'],evidence:'日期标注'}]})),
      gradePlans:['小学','初中'].map(level => ({level,goal:'原目标'})) };
    const art=await db.createArtifact({notebookId:notebook.id,type:'schedule_table',stage:'schedule',confirmed:true,status:'confirmed',content:{schedule,...(contract?{teachingPlan}:{})}});
    const designs = await Promise.all([1,2].map(session=> db.createArtifact({notebookId:notebook.id,type:'design_doc',stage:'design',confirmed:true,status:'confirmed',metadata:{lessonNumber:session},content:{}})));
    const invoke = lessonEdit=>handlers['v2:saveSchedule']({}, {notebookId:notebook.id,artifactId:art.id,lessonEdit:{session:1,...lessonEdit}});
    const old=await ok(invoke({readOnly:true}));
    assert.equal((await invoke({version:old.version,changes:{session:2}})).success,false);
    assert.equal((await invoke({version:old.version,changes:{activityMinutes:[20,24]}})).success,false);
    const edit=await ok(invoke({version:old.version,changes:{goal:'区分发布日期与生效日期',keyPoints:'发布日期',difficulties:'生效日期',method:'对照',...(contract?{activityMinutes:[15,30]}:{})}}));
    assert.equal(edit.changed,true);assert.notEqual(edit.version,old.version);
    assert.equal((await invoke({version:old.version,changes:{method:'过期'}})).success,false);
    const draft=await db.getArtifactById(art.id);assert.equal(draft.confirmed,false); assert.deepEqual(draft.content.schedule[1],schedule[1]);
    if(contract){assert.deepEqual(draft.content.teachingPlan.points,teachingPlan.points);assert.deepEqual(draft.content.teachingPlan.lessons[1],teachingPlan.lessons[1]);assert.deepEqual(draft.content.teachingPlan.gradePlans[1],teachingPlan.gradePlans[1]);}
    await ok(handlers['v2:confirmSchedule']({}, {notebookId:notebook.id,artifactId:art.id,version:edit.version}));
    assert.equal((await db.getArtifactById(designs[0].id)).dirty,true);
    assert.notEqual((await db.getArtifactById(designs[1].id)).dirty,true);
    if(contract){const basis=planContract.readLessonBlueprint(await db.listArtifacts({notebookId:notebook.id}),[],1).lesson;assert.equal(basis.keyPoints,'发布日期');assert.equal(basis.gradeGoal,'区分发布日期与生效日期');assert.deepEqual(basis.activities.map(a=>a.minutes),[15,30]);}
    console.log('PASS '+(contract?'教学合同课表':'历史课表')+'；目标、重难点、课时守恒、版本冲突及按节失效');
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>Db.closeAll());
