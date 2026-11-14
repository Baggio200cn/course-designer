'use strict';
// Inspect real exported files: approval status, complete body and image geometry.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const sharp = require('sharp');
const { exportLectureWord } = require('../src/main/export/word');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-lecture-word-'));
  const cover = path.join(dir, 'cover.png');
  await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#bbaa99' } }).png().toFile(cover);
  const body = '# 开场\n\n定义用**生活类比**解释，保留 `cost_per_success`。\n\n教师讲述：**同一口径**才能比较。\n- 看 `generation_time_seconds`\n\n课堂动作：**核对来源**\n- 写出 `PASS`\n\n## 结尾\n完整讲稿最后一句。';
  let checks = 0;
  for (const [name, artifact, label] of [
    ['draft', null, '讲稿草稿 · 待教师确认'],
    ['confirmed', { confirmed: true, dirty: false }, '教师已确认讲稿'],
    ['dirty', { confirmed: true, dirty: true }, '待复核讲稿'],
  ]) {
    const out = path.join(dir, name + '.docx');
    await exportLectureWord({ notebook: { name: '隔离测试课' }, lectureScript: body, outputPath: out, coverImagePath: cover, sourceArtifact: artifact });
    const zip = await JSZip.loadAsync(fs.readFileSync(out));
    const xml = await zip.file('word/document.xml').async('string');
    const header = await zip.file('word/header1.xml').async('string');
    assert.ok(xml.includes(label) && header.includes(label), name + ' approval label'); checks++;
    assert.ok(!xml.includes('正式讲稿') && !header.includes('正式讲稿')); checks++;
    const text = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('');
    for (const needle of ['生活类比', 'cost_per_success', '同一口径', 'generation_time_seconds', '核对来源', 'PASS', '完整讲稿最后一句。']) {
      assert.ok(text.includes(needle), 'lost body: ' + needle); checks++;
    }
    assert.ok(!text.includes('**') && !text.includes('`') && !text.includes('##')); checks++;
    assert.ok(xml.includes('w:keepNext') && xml.includes('w:widowControl')); checks++;
    const extent = xml.match(/<wp:extent cx="(\d+)" cy="(\d+)"/);
    assert.ok(extent && Math.abs(Number(extent[1]) / Number(extent[2]) - 16 / 9) < 0.01, 'cover stretched'); checks++;
  }
  const out = path.join(dir, 'duplicate-title.docx');
  const schedule = { type: 'schedule_table', status: 'confirmed', confirmed: true,
    content: { schedule: [{ session: 1, durationMinutes: 100 }, { session: 2, durationMinutes: 120 }] } };
  const db = { listArtifacts: async () => [schedule] };
  const duration = require('../src/main/services/lecture-cover.service').durationMinutes;
  assert.equal(await duration(db, 1, 2), 120);
  assert.equal(await duration({ listArtifacts: async () => [{ ...schedule, dirty: true }] }, 1, 2), null);
  await exportLectureWord({ notebook: { name: '课程', lessonMeta: { topic: '资料可信度', durationMinutes: await duration(db, 1, 2) } },
    lectureTitle: '资料可信度', lectureScript: '# 课程 · 第 2 节 · 资料可信度 · 课堂讲稿\n\n# 教师自拟开场\n\n正文。', outputPath: out });
  const xml = await (await JSZip.loadAsync(fs.readFileSync(out))).file('word/document.xml').async('string');
  assert.ok(!xml.includes('课程 · 第 2 节 · 资料可信度 · 课堂讲稿'));
  assert.ok(xml.includes('教师自拟开场'));
  assert.ok(xml.includes('120 分钟') && !xml.includes('100 分钟'));
  checks += 5;
  const draftOut = path.join(dir, 'saved-draft.docx');
  const handlers = {};
  const draft = { id: 7, notebookId: 1, metadata: { lessonNumber: 2, topic: '资料可信度' },
    content: { finalScript: '', draftScript: body } };
  const host = require('../src/main/host/electron');
  host.__setHost({ dialog: { showSaveDialog: async () => ({ filePath: draftOut }) } });
  try {
    require('../src/main/ipc/v2/lesson.handlers').register({ handle: (name, handler) => { handlers[name] = handler; } },
      () => ({ db: { listArtifacts: async () => [draft, schedule], getNotebookById: async () => ({ name: '课程' }) } }));
    const exportSaved = handlers['v2:lessonExportWord'];
    const result = await exportSaved({}, { lessonId: 7 });
    assert.equal(result.success, true, result.error);
    const savedXml = await (await JSZip.loadAsync(fs.readFileSync(draftOut))).file('word/document.xml').async('string');
    assert.ok(savedXml.includes('讲稿草稿 · 待教师确认'));
    assert.ok(savedXml.includes('完整讲稿最后一句。'));
    draft.content.draftScript = '';
    assert.equal((await exportSaved({}, { lessonId: 7 })).success, false);
    checks += 4;
  } finally {
    host.__setHost(null);
  }
  console.log(JSON.stringify({ pass: checks, fail: 0, dir }));
})().catch(error => { console.error(error); process.exitCode = 1; });
