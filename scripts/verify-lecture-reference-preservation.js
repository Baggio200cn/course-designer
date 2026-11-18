'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const lecture = require('../src/shared/lecture-format');
const topic = require('../src/main/services/lecture-topic.service');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const count = (source, needle) => source.split(needle).length - 1;
const free = '主要依据为冻结快照中的原始教材，采用“上下文与记忆”小节。\n\n原API只解释指定版本，尚缺稳定段落编号，不据此推断已经验证。';
const input = '# 连贯讲演\n\n## 开场\n正文连续展开。⟦教师提示：并排展示原始材料。⟧\n\n## 参考与出处\n\n' + free;
const reader = lecture.toReaderVersion(input);
assert(lecture.splitRefs(reader).refs.includes(free));
assert.equal(lecture.toReaderVersion(reader), reader);
assert.equal(lecture.parseEndnotes(reader).length, 0);
assert.equal(lecture.referenceAudit(reader).state, 'unlocated');
assert.match(topic.qualityMetaOf(lecture.auditTopicLecture(reader)).reviewSkipReason, /尚未机器定位.*不表示无出处/);
const mixed = '# 混合来源\n\n## 专业解释\n保留解释。〔来源：教材.md·第2段〕\n\n## 参考与出处\n\n- 专业解释 —— 教材.md 第3段\n\n' + free;
const normalized = lecture.toReaderVersion(mixed);
assert.equal(lecture.parseEndnotes(normalized).length, 2);
assert.equal(lecture.referenceAudit(normalized).state, 'partially_located');
assert.equal(count(normalized, free), 1);
assert.equal(count(normalized, '## 参考与出处'), 1);
assert.equal(lecture.toReaderVersion(normalized), normalized);
assert.equal(count(lecture.toReaderVersion(normalized), free), 1);
assert.equal(lecture.referenceAudit('## 开场\n正文。').state, 'absent');
assert.equal(lecture.referenceAudit('## 参考与出处\n- 开场 —— 教材.md 第2段').state, 'located');
let actual = [];
const flag = process.argv.indexOf('--directory');
if (flag >= 0) {
  const directory = path.resolve(process.argv[flag + 1] || '');
  const files = fs.readdirSync(directory).filter(file => /^L\d{2}_连贯讲演稿\.md$/.test(file)).sort();
  assert.equal(files.length, 9, 'actual regression requires the explicit nine-file delivery directory');
  actual = files.map(file => {
    const source = fs.readFileSync(path.join(directory, file), 'utf8');
    const before = lecture.splitRefs(source).refs.replace(/\r\n/g, '\n').trim();
    const revised = lecture.toReaderVersion(source);
    const after = lecture.splitRefs(revised).refs;
    assert(before.length > 0, file + ': source appendix exists');
    assert(after.includes(before), file + ': the existing source appendix must not disappear or be paraphrased');
    assert.equal(lecture.toReaderVersion(revised), revised, file + ': idempotent save/revision cleanup');
    assert.equal(lecture.auditTeacherNotes(revised).count, lecture.auditTeacherNotes(source).count);
    return { file, originalSha256: sha(source), cleanedSha256: sha(revised), referenceCharsBefore: before.length,
      referenceCharsAfter: after.trim().length, referenceAudit: lecture.referenceAudit(revised), idempotent: true };
  });
}
const output = process.argv.indexOf('--output');
if (output >= 0) fs.writeFileSync(path.resolve(process.argv[output + 1]), JSON.stringify({ observedAt: new Date().toISOString(),
  checks: 'synthetic free-form and mixed references; unknown text preserved without inventing locations', actual }, null, 2));
console.log(`PASS source appendix preservation: free/mixed references retained once, recognized citations merged, missing location distinguished from missing sources${actual.length ? '; actual nine lectures preserve all reference prose through repeat cleanup' : ''}.`);
