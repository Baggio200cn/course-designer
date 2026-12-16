'use strict';
const assert = require('assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.YUKE_PG_URL = 'pglite://memory';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-revision-'));
require('../src/main/host/electron').__setHost({ app: { getPath: () => tmp, isPackaged: false } });
const Pg = require('../src/main/database/db-pg');
const Json = require('../src/main/database/db-simple');
const svc = require('../src/main/services/artifact-revision.service');
const technical = { title: 'Teaching title', pageKey: 'p1', pageType: 'cover', themeMode: 'dark', imageModel: 'model', imageBase64: 'binary', imagePrompt: 'prompt', layoutType: 'title' };
assert.deepEqual(svc.fields(technical).map(f => f.path), [['title']], 'only teaching text, not rendering identifiers/options');
for (const key of Object.keys(technical).filter(k => k !== 'title')) assert.throws(() => svc.replace({ content: technical }, [key], 'changed'), /可编辑/);
async function run(db, name) {
  const {audit,readable}=require('../src/main/services/revision-audit.service');
  assert.equal(readable('```json\n{"reply":"答复"}\n```'),'答复');
  assert.throws(()=>readable('{bad'),/正文未改动/);
  const longText='课堂练习'.repeat(9200)+'末尾验收';
  const input={fields:[{label:'讲稿',text:longText}],blueprintEvidence:{state:'legacy'},prep:{state:'未取得'}};
  const parts=[];
  const result=await audit({chatJson:async ({userPrompt})=>{
    const body=JSON.parse(userPrompt);
    if(body.notes)return '汇总审核';
    parts.push(...body.fields.map(row=>row.text));
    return '核查记录';
  }},input);
  assert(result.coverage.segments>1);
  assert.equal(result.reply,'汇总审核');
  assert.equal(parts.join(''),longText);
  await assert.rejects(audit({chatJson:async()=>'未完',lastMeta:{finishReason:'length'}},input),/截断/);
  // A single draft and its references must not become rival draft reviews.
  for (const size of [18000,40000]) {
    const calls=[];
    await audit({chatJson:async ({userPrompt})=>{
      const data=JSON.parse(userPrompt);
      calls.push(data);
      return '本段摘录';
    }},{fields:[{label:'实验操作',text:'先预测再拖动滑块'}],
      blueprintEvidence:{state:'已确认',activities:[{text:'蓝图参考'}]},
      prep:{state:'已确认',text:'上'.repeat(size)}});
    const final=calls.at(-1);
    assert.equal(final.fields?.[0].text,'先预测再拖动滑块','汇总必须直接看到已保存正文');
    if(size===18000) assert.equal(calls.length,1);
    else {
      assert(final.notes.every(n=>n.source.startsWith('上游')));
      assert(calls.slice(0,-1).every(c=>new Set(c.fields.map(f=>f.source)).size===1));
    }
  }
  for (const original of ['总费用2000分、总调用100次，成功次数分别为50次、0次','采购35件，单价27元']) {
    const auditCase = {instruction:'核对案例原始数据、计算过程和教师参考答案',
      fields:[{label:'第3项',text:original+'。请独立作答。'}],
      blueprintEvidence:{state:'ready'},prep:{state:'已确认',text:'上游答案为945元'}};
    let seen;
    const answer = await audit({chatJson:async ({userPrompt})=>{
      seen=JSON.parse(userPrompt); return '请查阅证据';
    }},auditCase);
    assert.equal(seen.currentFacts?.[0].quote,original+'。');
    assert.equal(seen.currentFacts[0].label,'第3项');
    assert(!JSON.stringify(seen.currentFacts).includes('945'));
    assert(answer.reply.includes(original));
    await audit({chatJson:async ({userPrompt})=>{
      assert(!JSON.parse(userPrompt).currentFacts); return '阅读';
    }},{...auditCase,instruction:'梳理课文修辞方法'});
  }
  const digest='a0b2'.repeat(16);
  const keyEvidence=['明确零成功时成功成本不可计算的规则','用双色标注两类成本的分母差异'];
  const review=await audit({chatJson:async ({userPrompt})=>{
    assert(!userPrompt.includes(digest),'校验值不应混入正文');
    const quotes=JSON.parse(userPrompt).currentFacts.map(f=>f.quote);
    for(const item of keyEvidence)assert(quotes.includes(item));
    return '已核对';
  }},{instruction:'核查计算案例的原始数据',fields:[digest,...keyEvidence].map(text=>({label:'教学目标',text})),
    blueprintEvidence:{},prep:{}});
  assert(!review.reply.includes(digest));
  const nb = await db.createNotebook({ name: 'revision test' });
  const handlers = new Map();
  require('../src/main/ipc/v2/revision.handlers').register({ handle: (ch, fn) => handlers.set(ch, fn) }, () => ({ db }));
  const call = async (ch, payload) => handlers.get('v2:revision' + ch)(null, payload);
  for (const [stage, type] of Object.entries(svc.TYPES)) {
    const a = await db.createArtifact({ notebookId: nb.id, stage, type, content: { text: 'original', id: 'protected' }, metadata: { lessonNumber: 1 } });
    const scope = { notebookId: nb.id, stage, lessonNumber: 1 };
    const r = await call('Read', scope); assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.data.fields.some(f => f.path.includes('id')), false);
    const p = { ...scope, version: r.data.version, artifactId: a.id, path: ['text'], text: 'teacher revised' };
    assert.equal((await call('Apply', { ...p, path: ['__proto__', 'polluted'] })).success, false);
    assert.equal((await call('Apply', { ...p, notebookId: nb.id + 1 })).success, false);
    const view=(await call('Read',scope)).data;
    const approved={...p,basis:view.basis,operationId:'test-operation-'+stage};
    const first=await call('Apply',approved);
    assert(first.data?.receipt?.verified,'missing verified write receipt: '+JSON.stringify(first));
    const again=await call('Apply',approved);
    assert(again.data?.replayed,'retry did not recover original receipt');
    assert.equal((await call('Apply',{...approved,text:'different'})).success,false);
    assert.equal((await call('Apply',{...approved,mode:'question'})).success,false);
    assert.equal((await call('Apply', p)).success, false, 'stale version cannot overwrite');
    const after = await db.getArtifactById(a.id);
    assert.equal(after.content.text, 'teacher revised'); assert.equal(after.confirmed, false);
    assert.equal(after.metadata.teacherRevisions[0].before, 'original');
    const v = svc.version(after);
    await db.updateArtifact(a.id, { content: { ...after.content, text: 'other editor' } });
    await assert.rejects(async () => db.updateArtifact(a.id, { content: { text: 'stale' } }, { expectedRevision: v }), /正文已变化/);
  }
  console.log(name + ': 8 stages; manual save, history, protected paths, cross-course and stale CAS passed');
  const newLecture = { notebookId: nb.id, stage: 'lecture', type: 'lecture_final',
    content: { finalScript: '候选讲稿' }, metadata: { lessonNumber: 11 } };
  const contenders = await Promise.allSettled([1, 2].map(async attempt =>
    db.createArtifact({ ...newLecture, title: '候选 ' + attempt }, { expectedLatestLectureRevision: null })));
  assert.equal(contenders.filter(result => result.status === 'fulfilled').length, 1, 'two batches must not each create the missing lecture');
  const rejected = contenders.find(result => result.status === 'rejected');
  assert.equal(rejected?.reason.code, 'LECTURE_TARGET_CHANGED');
  const created = contenders.find(result => result.status === 'fulfilled').value;
  const baseline = await db.getArtifactById(created.id);
  const priorVersion = svc.version(baseline);
  await db.updateArtifact(created.id, { content: { finalScript: '老师已修改' } });
  await assert.rejects(async () => db.createArtifact(newLecture, { expectedLatestLectureRevision: priorVersion }),
    { code: 'LECTURE_TARGET_CHANGED' });
  assert.equal((await db.getArtifactById(created.id)).content.finalScript, '老师已修改');
  console.log(name + ': conditional lecture insert preserves concurrent and edited drafts');
  const a = await db.createArtifact({ notebookId: nb.id, stage: 'lecture', type: 'lecture_final', content: { finalScript: 'Read generation_time_seconds without changing its meaning.' }, metadata: { lessonNumber: 9 } });
  const p = { notebookId: nb.id, stage: 'lecture', lessonNumber: 9, artifactId: a.id, version: svc.version(a), path: ['finalScript'], instruction: 'Make this easier to read.' };
  const provider = require('../src/main/api/provider-config');
  const originalResolve = provider.resolveProviderConfig, originalCreate = provider.createAiClientByConfig;
  let raw = { text: 'Read the duration.' };
  provider.resolveProviderConfig = async () => ({});
  let responses = [];
  let modelCalls = 0, lastInput;
  provider.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
    modelCalls++;
    lastInput = JSON.parse(userPrompt);
    return responses.length ? responses.shift() : raw;
  } });
  try {
    assert.equal((await call('Suggest', p)).success, false, 'do not drop technical identifiers');
    raw = { text: 'Read generation_time_seconds (seconds).' };
    assert.equal((await call('Suggest', p)).success, true);
    assert.equal(svc.version(await db.getArtifactById(a.id)), p.version, 'AI candidate must not save');
    raw = { reply: '这是一条需要核对原文的说明。' };
    const answer = await call('Suggest', { ...p, path: undefined, mode: 'question',
      instruction: '这处的教学依据是什么？', previousAnswer: '上一轮在核对文字含义。' });
    assert.equal(answer.data.reply, raw.reply);
    assert.equal(lastInput.previousAnswer, '上一轮在核对文字含义。');
    assert.equal(lastInput.blueprintEvidence.state, 'legacy');
    assert.equal(svc.version(await db.getArtifactById(a.id)), p.version, 'read-only question must not write');
    for (const [stage,type] of Object.entries(svc.TYPES)) {
      const item = await db.createArtifact({ notebookId: nb.id, stage, type, metadata:{lessonNumber:17},
        content:{text:'前文', sections:[...Array(20).fill('教学环节'), '内容'.repeat(400)+'第21项末尾证据']} });
      const payload = {notebookId:nb.id,stage,lessonNumber:17,artifactId:item.id,version:svc.version(item),path:['text'],
        mode:'question',instruction:'完整审核，逐项检查，不修改正文'};
      raw='普通文字审核答复';
      const result = await call('Suggest',payload);
      assert.equal(result.data?.reply,raw,JSON.stringify(result));
      assert(lastInput.fields.some(row=>row.text.endsWith('第21项末尾证据')));
      raw='{"changes":[]}';
      const error = await call('Suggest',payload);
      assert.match(error.error,/正文未改动/);
      assert.equal(svc.version(await db.getArtifactById(item.id)),payload.version);
    }
    console.log(name+': PASS 8 stages read-only plain text, tail evidence and invalid answers');
    raw = { text: 'Inspect generation_time_seconds (seconds).' };
    await call('Suggest', { ...p, previousDraft: 'Read generation_time_seconds (seconds).' });
    assert.equal(lastInput.previousDraft, 'Read generation_time_seconds (seconds).');
    raw = { text: null }; assert.equal((await call('Suggest', p)).success, false);
    raw = '{bad JSON'; assert.equal((await call('Suggest', p)).success, false);
    const ppt = await db.createArtifact({ notebookId: nb.id, stage: 'ppt', type: 'ppt_outline',
      content: { pages: [{ pageNumber: 1, title: '三大原则', keyContent: ['第一项', '第二项'],
        speakerNotes: '逐页备注测试内容', _designReview: ['speakerNotes：旧备注不一致'] },
        { pageNumber: 14, dataPoint: '范围卡考核权重以老师课堂公布为准', notes: '旧备注' },
        { pageNumber: 17, dataPoint: '记录 generation_time_seconds' }] },
      metadata: { lessonNumber: 7 } });
    const batch = { notebookId: nb.id, stage: 'ppt', lessonNumber: 7, artifactId: ppt.id,
      version: (await call('Read', { notebookId: nb.id, stage: 'ppt', lessonNumber: 7 })).data.version, mode: 'findings', instruction: '本节全部检查' };
    const readPpt = await call('Read', batch);
    assert.equal(readPpt.data.fields.some(field => field.path.some(key => ['speakerNotes', 'notes'].includes(key))), false);
    assert.equal(readPpt.data.findings.some(finding => /speakerNotes/.test(finding.detail)), false);
    const exact = await call('Suggest', { ...batch, instruction:
      '本轮只起草一处修改：把第 14 页原文「范围卡考核权重以老师课堂公布为准」替换为「本节考核项目及权重见第 15 页。」' });
    assert.equal(exact.success, true, JSON.stringify(exact));
    assert.deepEqual(exact.data.changes.map(({ text }) => text), ['本节考核项目及权重见第 15 页。']);
    assert.deepEqual(exact.data.pending, []);
    raw = { changes: [{ id: 0, text: '更新时间字段 generation_time_seconds' }], pending: [] };
    const screenshotText = '图中注明生成时间，保留脚注的字段名。';
    const screenshotDraft = await call('Suggest', { ...batch, mode: 'screenshot', pageNumber: 17, screenshotText });
    assert(screenshotDraft.success, screenshotDraft.error);
    assert.equal(lastInput.screenshotObservation, screenshotText);
    assert.equal(lastInput.fields.length, 1);
    assert.equal(lastInput.fields[0].pageNumber, 17);
    assert.deepEqual(screenshotDraft.data.changes[0].path, ['pages', 2, 'dataPoint']);
    assert.equal(svc.version(await db.getArtifactById(ppt.id)), batch.version);
    const decorated = '【P14 dataPoint】修改前：旧文 → 修改后：新文';
    raw = { changes: [{ id: 0, text: decorated }], pending: [] };
    assert.match((await call('Suggest', batch)).error, /候选稿含修改说明/);
    assert.match((await call('Apply', { ...batch, path: ['pages', 1, 'dataPoint'], text: decorated })).error, /候选稿含修改说明/);
    assert.equal((await call('Apply', { ...batch, path: ['pages', 0, 'speakerNotes'], text: '修改备注' })).success, false);
    raw = { changes: [{ id: 0, text: '两大原则' }, { id: 1, text: '第一项说明' }], pending: [] };
    const validJson = JSON.stringify(raw);
    responses = [{ changes: [] }, { changes: [{ id: 0, text: '两大原则' },
      { id: 4, text: '记录生成时间' }], pending: [] }];
    const callsBeforeRetry = modelCalls;
    const partial = await call('Suggest', batch);
    assert.equal(modelCalls - callsBeforeRetry, 2);
    assert.equal(partial.success, true, JSON.stringify(partial));
    assert.deepEqual(partial.data.changes.map(change => change.text), ['两大原则']);
    assert.match(partial.data.pending[0], /第 17 页.*generation_time_seconds/);
    raw = { pending: [] };
    const callsBeforeFailure = modelCalls;
    assert.match((await call('Suggest', batch)).error, /未返回完整/);
    assert.equal(modelCalls - callsBeforeFailure, 2);
    raw = '```json\n' + validJson + '\n```\n请核对上述草稿。';
    const proposal = await call('Suggest', batch);
    assert.equal(proposal.success, true, JSON.stringify(proposal));
    assert.equal(proposal.data.changes.length, 2);
    raw = validJson + '\n' + validJson;
    assert.match((await call('Suggest', batch)).error, /草稿格式有误/);
    raw = validJson.slice(0, -1);
    assert.match((await call('Suggest', batch)).error, /草稿格式有误/);
    assert.equal(svc.version(await db.getArtifactById(ppt.id)), batch.version);
    const changes = proposal.data.changes.map(({ path, text }) => ({ path, text }));
    assert.equal((await call('Apply', { ...batch, changes: [...changes, changes[0]] })).success, false);
    assert.equal((await call('Apply', { ...batch, changes })).success, true);
    assert.equal((await call('Apply', { ...batch, changes })).success, false);
    assert.equal((await db.getArtifactById(ppt.id)).metadata.teacherRevisions.length, 2);
  } finally { provider.resolveProviderConfig = originalResolve; provider.createAiClientByConfig = originalCreate; }
  console.log(name + ': AI candidates, malformed outputs and identifier-loss guards passed');
}
(async () => {
  try { await run(new Json(), 'JSON'); await run(Pg.fromTenant('revision-test'), 'Postgres'); }
  finally { await Pg.closeAll(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
