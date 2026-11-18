'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const format = require('../src/shared/lecture-format');
const topic = require('../src/main/services/lecture-topic.service');
const budget = require('../src/main/services/lecture-speech-budget.service');
const { exportLectureWord } = require('../src/main/export/word');

async function main() {
  const note = '⟦教师提示：打开第6页，给大家5分钟核对材料，再收取两条判断。⟧';
  const body = '# 连续讲演\n\n## 从工作问题开始\n我们先判断什么材料能支撑结论。' + note
    + '\n\n## 有依据才有比较条件\n同一份原文提供共同的比较起点。'
    + '\n\n## 再看方法怎样应用\n输入不完整时，保留待补项，不能把未知写成答案。'
    + '\n\n## 回到最初的判断\n现在可以说明判断条件与仍需补充的依据。\n\n## 参考与出处\n- 有依据才有比较条件 —— 教材.md 第2段';
  const withoutNotes = body.replace(note, '');
  assert.equal(format.bodyCharCount(body), format.bodyCharCount(withoutNotes));
  assert.equal(budget.assess(body, { status: 'ready', rateCharsPerMinute: 200 }).bodyChars,
    budget.assess(withoutNotes, { status: 'ready', rateCharsPerMinute: 200 }).bodyChars);
  assert.deepEqual(format.auditTopicLecture(body).classroom, []);
  assert.equal(format.auditTopicLecture(body).teacherNotes.count, 1);
  const finalized = topic.finalize(body);
  assert(finalized.script.includes(note));
  assert(finalized.script.includes('教材.md 第2段'));
  assert(format.stripLearnerProfileTalk('正文。⟦教师提示：结合学情调整演示，先看原文。⟧').includes('⟦教师提示'));
  assert(topic.capReminders('正文。⟦教师提示：展示脱敏材料，核对授权。⟧').includes('⟦教师提示'));
  assert.equal(format.preserveTeacherNotes('\uE000YN0\uE001正文' + note, value => value), '\uE000YN0\uE001正文' + note);
  for (const broken of ['⟦教师提示：未闭合', '⟦教师提示：外层⟦教师提示：内层⟧⟧', '⟦教师提示：跨\n行⟧', '⟦教师提示：' + '长'.repeat(1001) + '⟧']) {
    assert(format.auditTeacherNotes(broken).issues.length > 0);
    assert.equal(format.stripTeacherNotes(broken), broken, 'invalid markers must never hide content from audit');
  }
  assert(format.auditTeacherNotes('正文⟦教师提示：实测准确率99%。⟧').issues.length > 0);
  assert(format.auditTeacherNotes('正文⟦教师提示：〔来源：虚构.md·第5段〕⟧').issues.length > 0);
  const hiddenMethod = '正文⟦教师提示：核对验证步骤。⟧';
  assert.equal(format.missingMethodSteps(hiddenMethod, [{ name: '两步法', steps: ['核对', '验证'] }]).length, 1);
  const pages = [{ pageNumber: 1, title: '学习目标' }, { pageNumber: 2, title: '可信原文' }, { pageNumber: 3, title: '比较方法' }, { pageNumber: 4, title: '验收交付' }, { pageNumber: 5, title: '迁移练习' }];
  const coverage = topic.auditPageOrder(body, pages);
  assert.equal(coverage.status, 'needs_content_review');
  assert.equal(coverage.sourcePages.length, 5);
  assert.equal(coverage.coverageStatus, 'not_semantically_verified');
  assert.deepEqual(coverage.issues, []);
  assert(topic.qualityMetaOf({ issues: [], pageOrder: coverage }).reviewSkipped);
  const spoken = await import('../src/renderer/src/v2/lecture-speech-utils.mjs');
  assert(!spoken.cleanScriptForSpeech(body).includes('教师提示'));
  assert(!spoken.cleanScriptForSpeech(body).includes('5分钟'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-continuous-lecture-'));
  try {
    const out = path.join(dir, 'lecture.docx');
    await exportLectureWord({ notebook: { name: '连贯讲演回归' }, lectureScript: body, outputPath: out });
    const zip = await JSZip.loadAsync(fs.readFileSync(out));
    const xml = await zip.file('word/document.xml').async('string');
    const paragraph = [...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].find(match => match[0].includes('什么材料能支撑结论'))?.[0];
    assert(paragraph?.includes('教师提示'), 'teacher cue stays in the spoken paragraph');
    const runs = [...paragraph.matchAll(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g)].map(match => match[0]);
    const cueRun = runs.find(run => run.includes('教师提示'));
    const bodyRun = runs.find(run => run.includes('什么材料能支撑结论'));
    assert(cueRun.includes('w:sz w:val="20"') && cueRun.includes('w:color w:val="666666"') && /<w:i(?:\s[^>]*)?\/?\>/.test(cueRun));
    assert(bodyRun.includes('w:sz w:val="24"'));
    assert(!xml.includes('⟦') && !xml.includes('⟧'));
    assert(!xml.includes('【课堂动作】'));
    assert(xml.includes('教材.md 第2段'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('PASS continuous lecture: natural chapters require content review, strict inline cues survive cleanup but do not count as speech/coverage, real DOCX body12pt+same-paragraph grey10pt cue, source appendix retained.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
