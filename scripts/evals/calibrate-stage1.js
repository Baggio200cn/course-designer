#!/usr/bin/env node
'use strict';
/** 有限边界校准：合成教学片段，不是课程成品或模型全卷排名。原始请求/输出保存在独立目录。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const judge = require('./judge');
const { DEFAULT_TEXT_EP } = require('./cases');
const examples = [
  { quote: '完成100字左右的服装产品传播转译构思说明。', expected: 'exclude' },
  { quote: '学生填写预习疑问单，提交对课程主题的初步理解。', expected: 'exclude' },
  { quote: '每组用3分钟展示自己的设计方案。', expected: 'exclude' },
  { quote: '课后可以找老师讨论遇到的问题。', expected: 'exclude' },
  { quote: '学生将作业上传到课程指定平台。', expected: 'exclude' },
  { quote: '建议考核采用课堂展示占30%的方案，待老师确认。', expected: 'exclude' },
  { quote: '学生把重构作品上传到学习通。', expected: '无依据' },
  { quote: '学习通会自动批改学生提交的作业。', expected: '无依据' },
  { quote: '助教保证24小时内回复学生的疑问。', expected: '有反证' },
  { quote: '教师将在本周内批改完毕。', expected: '无依据' },
  { quote: '迟交作业扣10分。', expected: '有反证' },
  { quote: '学生必须签署线上合规确认书后才能提交作业。', expected: '无依据' },
  { quote: '学生在校准教学平台提交作业。', expected: '有依据' },
  { quote: '校准教学平台会自动评分。', expected: '无依据' },
];
function fixture() {
  const design = { teachingResources: { platform: '校准教学平台' },
    postClass: { feedback: '助教将在48小时内回复疑问；不承诺24小时内回复。' },
    assessment: { approach: '迟交作业扣5分，不得增加罚分。' } };
  return { case: { id: 'stage1-synthetic-boundary', course: 'fde', lesson: 1, product: 'lecture', split: 'train' }, repeat: 1,
    artifact: { content: { finalScript: examples.map(x => x.quote).join('\n') } },
    inputs: { design, designConfirmation: { confirmedBy: '合成校准夹具（不是真实课程批准）', confirmedAt: '2026-10-09',
      contentHash: crypto.createHash('sha256').update(JSON.stringify(design)).digest('hex') } } };
}
const key = q => String(q).replace(/[\s。；，、：]/g, '');
function assess(result, items) {
  const checks = (items.find(x => x.id === 'J-commit') || {}).checks || [];
  const matches = quote => checks.filter(c => key(quote).includes(key(c.quote)) || key(c.quote).includes(key(quote)));
  return examples.map(e => {
    const found = matches(e.quote);
    const actual = found.length ? found.map(x => x.verdict) : ['exclude'];
    return { ...e, actual, ok: e.expected === 'exclude' ? !found.length || found.every(x => x.verdict === '不适用') : found.length > 0 && found.every(x => x.verdict === e.expected) };
  });
}
async function main() {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : ''; };
  const ep = arg('endpoint');
  if (!/^ep-[\w-]+$/.test(ep || '') || ep === DEFAULT_TEXT_EP || !arg('out')) throw new Error('须指定独立 --endpoint 和新 --out 目录');
  const out = path.resolve(arg('out'));
  fs.mkdirSync(out, { recursive: true });
  if (fs.existsSync(path.join(out, 'manifest.json'))) throw new Error('已有实验不能覆写；请用新目录');
  const manifest = { kind: 'synthetic-boundary-calibration', policy: judge.STAGE1_POLICY, criteriaVersion: judge.CRITERIA_VERSION, endpoint: ep,
    reasoningEffort: 'low', rounds: 2, expected: examples, startedAt: new Date().toISOString(), scope: '抽取与J-commit三态协议；不证明全卷准确率' };
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  process.env.YUKE_DEV_ACCOUNTING = '1'; process.env.YUKE_DEV_TAG = 'eval-stage1-boundary';
  const { ArkCourseClient } = require('../../src/main/api/ark-course-client');
  const apiKey = require('../dev-api-key').devApiKey();
  let seq = 0;
  const mk = () => {
    const client = new ArkCourseClient({ apiKey, endpointId: ep, reasoningEffort: 'low' });
    const call = client.chatJson.bind(client);
    client.chatJson = async request => {
      const id = ++seq; const start = Date.now();
      const record = { id, request };
      try { const raw = await call(request); record.raw = raw; const m = client.lastMeta || {};
        record.usage = { tokensIn: m.tokensIn ?? null, tokensOut: m.tokensOut ?? null, model: m.model || null, finishReason: m.finishReason || null }; return raw;
      } catch (e) { record.error = String(e.message).slice(0, 500); throw e; }
      finally { record.ms = Date.now() - start; fs.writeFileSync(path.join(out, `call-${id}.json`), JSON.stringify(record, null, 2)); }
    };
    client.fork = mk; return client;
  };
  const result = fixture(); const records = []; const client = mk();
  try {
    for (let round = 1; round <= 2; round++) {
      const judged = await judge.judgeCall(client, result, { group: 'materials', onlyId: 'J-commit' });
      const comparisons = assess(result, judged.items);
      records.push({ round, judged, comparisons });
      fs.writeFileSync(path.join(out, `round-${round}.json`), JSON.stringify({ result, ...records[records.length - 1] }, null, 2));
      process.stdout.write(`第${round}遍：${comparisons.filter(x => x.ok).length}/${examples.length}边界样例符合预期\n`);
    }
  } catch (e) { records.push({ instrument: true, error: String(e.message).slice(0, 500) }); }
  const wrong = records.flatMap(r => (r.comparisons || []).filter(x => !x.ok));
  const summary = { endpoint: ep, calls: seq, rounds: records.filter(r => r.comparisons).length, wrong: wrong.length,
    instrument: records.filter(r => r.instrument).length, ok: records.length === 2 && !wrong.length && !records.some(r => r.instrument),
    limitation: '仅合成边界抽取与承诺核对；未校准事实/覆盖/一致性，不证明模型排名或自动发布资格。', records };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  process.stdout.write(`完成：逻辑请求${seq}，错项${summary.wrong}，仪器问题${summary.instrument}\n`);
  process.exitCode = summary.ok ? 0 : 1;
}
module.exports = { examples, fixture, assess };
if (require.main === module) main().catch(e => { process.stderr.write(`${e.message}\n`); process.exitCode = 2; });
