'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { referenceSnapshot, inspectCase, negativeControls } = require('./evals/fixture-preflight');
const { candidateIndex, validateRegistry } = require('./evals/incident-replay');
const { prepare, summarizeStudy } = require('./evals/compare-moma-shadow');
const judge = require('./evals/judge');
const { load, summarize } = require('./evals/report');
const ops = require('./deploy/nightly-ops');
const cases = require('./evals/cases');

module.exports = async function verify(test, tmp) {
  await test('11月5日旧考卷误报可离线重读，正向阻塞、生成失败及仪器各归其位', () => {
    const dir = path.join(tmp, 'historical'); fs.mkdirSync(dir);
    const expected = ['fde', 'clean', 'gz'].map(course => cases.casesFor({suite:'smoke', products:['ppt'], courses:[course]})[0]);
    const records = [
      { errorKind:'product', error:'课件参考闸门未过：缺主题', calls:[] },
      { errorKind:'product', error:'产品生成失败', calls:[{status:200}] },
      { errorKind:'instrument', error:'运行器异常', calls:[] }
    ];
    for (const [i, c] of expected.entries()) fs.writeFileSync(path.join(dir, c.id+'.r1.json'), JSON.stringify({...records[i],case:c,repeat:1}));
    const rows = load(dir, {stage1:true});
    const summary = summarize(rows);
    assert.equal(summary.plumbing.fixtureBlocked,1); assert.equal(summary.plumbing.generationFailed,1); assert.equal(summary.plumbing.judged,0);
    const coverage = ops.coverage(rows,expected);
    assert.equal(coverage.complete,false); assert.equal(coverage.counts.failed,0); assert.equal(coverage.counts['fixture-blocked'],1);
    assert.equal(coverage.counts['generation-failed'],1); assert.equal(coverage.counts.instrument,1);
    ops.collectOps({ reportsDir:dir, day:'2026-11-05', version:'fixture', findings:[], evalSummary:coverage });
    const queue = JSON.parse(fs.readFileSync(path.join(dir,'ops/repair-queue.json'))).items;
    assert.deepEqual(Object.values(queue).map(x=>x.category).sort(),['fixture-blocked','instrument','product-generation']);
  });
  await test('前置资料必须绑定来源和独立确认；已付费产物不可因错误文案被抹去', () => {
    const dir = path.join(tmp, 'reference'); fs.mkdirSync(path.join(dir,'approved-references'),{recursive:true});
    const file = path.join(dir,'approved-references/fde.json');
    const refs = require('./deploy/fixtures/nightly-ppt-references.json').map(ref=>({...ref,sourceEvidence:{locator:'independent synthetic test',excerpt:ref.digest}}));
    const bytes = Buffer.from(JSON.stringify({course:'fde',references:refs}));
    fs.writeFileSync(file,bytes);
    fs.writeFileSync(path.join(dir,'ppt-reference-approvals.json'),JSON.stringify({version:1,entries:{fde:{
      reviewer:'fixture reviewer',confirmedOn:'2026-11-05',confirmationRecord:'fixture review',sha256:crypto.createHash('sha256').update(bytes).digest('hex')
    }}}));
    const c = cases.casesFor({suite:'smoke', courses:['fde'], products:['ppt']})[0];
    assert.equal(inspectCase(c,{references:()=>null}).status,'fixture-blocked');
    assert.equal(inspectCase(c,{references:()=>referenceSnapshot('fde',dir)}).status,'ready');
    const gzFile = path.join(dir, 'approved-references/gz.json');
    const gzSnapshot = { course: 'gz', references: refs };
    const writeGzApproval = () => {
      const content = JSON.stringify(gzSnapshot);
      fs.writeFileSync(gzFile, content);
      fs.writeFileSync(path.join(dir, 'ppt-reference-approvals.json'), JSON.stringify({version:1,entries:{gz:{
        reviewer:'fixture reviewer',confirmedOn:'2026-11-05',confirmationRecord:'fixture review',
        sha256:crypto.createHash('sha256').update(content).digest('hex')
      }}}));
    };
    writeGzApproval();
    assert.throws(() => referenceSnapshot('gz', dir), /版本、页码或摘录/);
    gzSnapshot.literaryEvidence = { edition:'fixture edition', page:'12', excerpt:'fixture excerpt' };
    writeGzApproval();
    const loadedGz = referenceSnapshot('gz', dir);
    const { inspect } = require('./evals/check-reference-candidate');
    assert.equal(inspect(gzSnapshot).approvedSnapshotSha256, loadedGz.digest);
    assert.match(loadedGz.references.find(ref => ref.purpose === 'content').text, /fixture edition.*12\n原文摘录：fixture excerpt/);
    assert.notEqual(inspect({ ...gzSnapshot, literaryEvidence: { ...gzSnapshot.literaryEvidence, page:'13' } }).approvedSnapshotSha256, loadedGz.digest);
    gzSnapshot.pendingEvidence = '待确认原文';
    writeGzApproval();
    assert.throws(() => referenceSnapshot('gz', dir), /待补来源依据/);
    fs.writeFileSync(path.join(dir,'ppt-reference-approvals.json'),JSON.stringify({version:1,entries:{fde:{
      reviewer:'fixture reviewer',confirmedOn:'2026-11-05',confirmationRecord:'fixture review',sha256:crypto.createHash('sha256').update(bytes).digest('hex')
    }}}));
    fs.writeFileSync(file,JSON.stringify({course:'fde',references:refs.slice(1)}));
    assert.equal(inspectCase(c,{references:()=>referenceSnapshot('fde',dir)}).status,'instrument');
    assert.equal(cases.loadApprovedAnchor('fde','design',1),null);
    const { noArtifactKind } = require('./evals/fixture-preflight');
    assert.equal(noArtifactKind({case:c,errorKind:'product',error:'课件参考闸门未过：缺主题',calls:[{status:200}]}),null);
    assert(negativeControls().every(x=>x.status==='expected-reject'));
    assert(negativeControls(()=>({ok:false,code:'UNRELATED'})).every(x=>x.status==='control-failed'));
  });
  await test('预检模式不读取凭据、不建运行目录；回归索引只输出受控编号', () => {
    const root = path.join(tmp,'must-not-create');
    const proc = spawnSync(process.execPath, [path.join(__dirname,'evals/nightly.js'),'--preflight-only'], {
      env:{...process.env,EVAL_NIGHTLY_RUNS_ROOT:root},encoding:'utf8',timeout:10000
    });
    assert.equal(proc.status,0);
    const info = JSON.parse(proc.stdout); assert.equal(info.cases.length,9); assert.equal(info.paidCalls,0);
    assert(!fs.existsSync(root));
    const index = candidateIndex([{ detail:'券余额不足 SECRET-TEACHER' },{detail:'private unrelated assignment'}]);
    assert.deepEqual(index.matches,[{id:'seedance-refused',count:1}]);
    assert.equal(index.unmatched,1); assert(!JSON.stringify(index).includes('SECRET'));
    const original = require('./evals/fixtures/incident-regressions-v1.json');
    assert.throws(()=>validateRegistry({...original,cases:original.cases.map((c,i)=>i===1?{...c,lineage:original.cases[0].lineage,split:'heldout'}:c)}),/同源/);
  });
  await test('候选对照只进有人工标准的同卷训练样本，缺一回执保留分母和缺测', () => {
    const spec={version:1,maxCalls:10,rounds:2,sourceRun:'.',samples:[{id:'fde-L3-ppt',repeat:1}]};
    assert.throws(()=>prepare(spec,tmp),/训练题/);
    const c=cases.casesFor({suite:'smoke',courses:['fde'],products:['design']})[0];
    const rules=judge.itemsFor(c.product);
    const r={case:c,repeat:1,artifact:cases.loadApprovedAnchor('fde','design',2),inputs:{},calls:[]};
    const ctx=judge.judgingContextHash(r); fs.writeFileSync(path.join(tmp,c.id+'.r1.json'),JSON.stringify(r));
    spec.samples=[{id:c.id,repeat:1,generationModel:'fixture-original',generationModelRecord:'fixture producer',contextHash:ctx}];
    assert.throws(()=>prepare(spec,tmp),/有效人工标准/);
    const human = require('./evals/human-review');
    r.judge={stage1Policy:judge.STAGE1_POLICY,criteriaVersion:judge.CRITERIA_VERSION,contextHash:ctx,
      items:rules.map(rule=>({id:rule.id,pass:true}))};
    fs.writeFileSync(path.join(tmp,c.id+'.r1.json'),JSON.stringify(r));
    const decision={id:c.id, repeat:1, fingerprint:human.fingerprint(r), reviewer:'fixture',reason:'known synthetic expectation', extractionReviewed:true,
      items:rules.map(rule=>({id:rule.id,pass:true,basis:'synthetic gold'}))};
    fs.writeFileSync(path.join(tmp,'human-decisions.jsonl'),JSON.stringify(decision)+'\n');
    const plan=prepare(spec,tmp);
    assert.equal(plan.samples[0].goldFingerprint,decision.fingerprint);
    assert(!JSON.stringify(plan.samples[0].input).includes('synthetic gold'));assert(!plan.samples[0].input.judge);
    assert.throws(()=>prepare({...spec,samples:[{...spec.samples[0],generationModel:'kimi-k3'}]},tmp),/不能评自己的作品/);
    const s={sampleHash:'one',input:r,contextHash:ctx,goldFingerprint:'teacher',gold:rules.map(rule=>({id:rule.id,pass:true}))};
    const study={spec,samples:[s]};const row={sampleHash:'one',round:1,contextHash:ctx,goldFingerprint:'teacher',criteriaVersion:judge.CRITERIA_VERSION,
      requests:2,httpFailures:0,status:'judged',judge:{items:rules.map(rule=>({id:rule.id,pass:false}))}};
    const one=summarizeStudy(study,[{...row,model:'kimi-k3'}]);
    assert.equal(one.pairedComplete,0);assert.equal(one.candidates[0].quality,'unmeasured');
    const both=summarizeStudy(study,[{...row,model:'kimi-k3'},{...row,model:'deepseek-v4-pro-fy'}]);
    assert.equal(both.pairedComplete,1);assert.equal(both.candidates[0].missing,1);
    assert(both.candidates[0].falseBlock[0]>0);assert.equal(both.candidates[0].actualCostCNY,null);
  });
};
