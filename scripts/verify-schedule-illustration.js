'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateIllustration, readIllustration } = require('../src/main/services/schedule-illustration.service');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-schedule-image-'));
  try {
    const imagePath = path.join(dir, 'image.png');
    fs.writeFileSync(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64'));
    const artifact = { id: 10, notebookId: 20, content: { header: { courseName: '测试课程' }, objective: '练习', schedule: [{ chapterTitle: '一', content: '练习', session: 1, hours: 2 }] } };
    const items = [artifact];
    let calls = 0, fail = true;
    const resource = { id: 100, notebookId: 20, storagePath: imagePath };
    const db = { getArtifactsByNotebook: async () => items,
      createArtifact: async a => { const saved = { ...a, id: items.length + 20, createdAt: new Date().toISOString() }; items.push(saved); return saved; },
      getResourceById: async () => resource };
    const imageGeneratorService = { generateImage: async args => {
      calls++;
      assert.equal(args.model, 'seedream'); assert.equal(args.sceneType, 'schedule'); assert.equal(args.retries, 0);
      assert.match(args.promptFinal, /测试课程/);
      if (fail) throw new Error('upstream timeout');
      return { resourceId: 100, imagePath, provider: 'moma', endpointId: 'seedream' };
    } };
    const before = JSON.stringify(artifact);
    assert.equal((await generateIllustration({ db, artifact, imageGeneratorService })).status, 'failed');
    assert.equal(JSON.stringify(artifact), before, '配图失败不能覆盖正文');
    fail = false;
    assert.equal((await generateIllustration({ db, artifact, imageGeneratorService })).status, 'ready');
    assert.equal((await readIllustration(db, artifact)).imagePath, imagePath);
    await generateIllustration({ db, artifact, imageGeneratorService });
    assert.equal(calls, 2, '已有本版本配图不能重复付费');
    artifact.content.objective = '新目标';
    assert.equal((await readIllustration(db, artifact)).status, 'stale');
    await generateIllustration({ db, artifact, imageGeneratorService });
    resource.notebookId = 999;
    assert.equal((await readIllustration(db, artifact)).status, 'failed', '不能跨课程读取图片');
    resource.notebookId = 20;
    const outputPath = path.join(dir, 'schedule.docx');
    await require('../src/main/export/schedule-word').exportScheduleWord({ schedule: artifact.content, outputPath, illustrationPath: imagePath });
    const zip = await require('jszip').loadAsync(fs.readFileSync(outputPath));
    assert.ok(Object.keys(zip.files).some(name => name.startsWith('word/media/')));
    assert.match(await zip.file('word/document.xml').async('string'), /AI生成/);
    console.log('Schedule illustration: failure retention, retry, reuse, stale detection, course isolation and Word embedding passed.');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
