'use strict';
const assert = require('node:assert/strict');
const lib = require('../src/main/services/material-library.service');
const retrieval = require('../src/main/services/textbook-retrieval.service');
const contract = require('../src/main/services/source-contract.service');
const materials = [
  { id: 'book', fileName: '教材原文', tags: ['content'], text: '动线设计：入口建立第一视觉焦点。' },
  { id: 'style', fileName: '教材样式', tags: ['style'], text: '动线设计：绝密样式中的虚构事实。' },
  { id: 'empty', fileName: '教材未采用', tags: [], text: '动线设计：教师未授权的事实。' },
  { id: 'rule', fileName: '学校规则', tags: ['boundary'], text: '动线设计：学校规则。' },
];
assert.deepEqual(lib.selectForPurpose(materials, ['content']).map(m => m.id), ['book']);
assert.deepEqual(lib.deriveTags(materials[2]), []);
const result = retrieval.retrieveForLesson(materials, { topic: '动线设计', keyPoints: ['第一视觉焦点'], lessonNumber: 1 });
assert.equal(result.ok, true);
assert(result.passages.every(p => p.source === '教材原文'));
assert.equal(retrieval.retrieveForLesson(materials.slice(1), { topic: '动线设计' }).ok, false);
const audit = contract.auditPptPages({ pages: [{ pageType: '知识讲解', title: '动线设计', speakerNotes: '隐藏知识点〔来源：旧备注·第1段〕' }], designContent: { keyPoints: ['隐藏知识点'] } });
assert.equal(audit.keyPointsCovered, 0);
assert.equal(audit.citedPages, 0);
assert(!contract.renderDesignEvidencePacks([{ kind: '知识点', text: '动线', passages: [{ source: '教材', index: 1, text: '正文' }] }]).includes('speakerNotes'));
console.log('PASS: actual retrieval respects teacher purposes; retired notes neither cover content nor count as sources.');
