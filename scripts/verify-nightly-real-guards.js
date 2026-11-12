#!/usr/bin/env node
'use strict';
// 使用与9题运行器相同的真实服务端注册、数据库与参考清洗路径；禁止联网/模型调用。
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expectedRejection } = require('./deploy/nightly-eval');
const refs = require('./deploy/fixtures/nightly-ppt-references.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-nightly-real-'));
for (const k of Object.keys(process.env)) if (k.startsWith('YUKE_')) delete process.env[k];
process.env.YUKE_DATA_ROOT = tmp;
process.env.YUKE_PG_URL = 'pglite://memory';
process.env.YUKE_VECTOR_RETRIEVAL = '0';
const saved = { log: console.log, warn: console.warn, error: console.error, fetch: global.fetch };
let fetches = 0;
global.fetch = async () => { fetches++; throw new Error('NETWORK_FORBIDDEN_IN_GATE'); };
console.log = console.warn = console.error = () => {};
(async () => {
  try {
    require('../src/server/boot').install({ adminCodes: new Set(['YK-NIGHTLY-GATE']) });
    const ctx = require('../src/server/context');
    const shim = require('../src/server/electron-shim');
    const Pg = require('../src/main/database/db-pg');
    await ctx.runAs({ userId: 'YK-NIGHTLY-GATE' }, async () => {
      const db = Pg.fromTenant('YK-NIGHTLY-GATE');
      await db.saveApiKey('ark', 'offline-gate'); await db.saveApiKey('ark_endpoint_text', 'ep-offline-gate');
      const call = (name, payload) => {
        assert.equal(typeof shim.handlers.get(name), 'function', `真实通道存在：${name}`);
        return shim.handlers.get(name)({ sender: {} }, payload);
      };
      for (const ch of ['v2:pptLessonBatchStep', 'v2:lectureLessonBatchStep', 'v2:quizLessonBatchStep']) assert(shim.handlers.has(ch));
      const nb = await db.createNotebook({ name: '离线夜巡仪器验证', totalHours: 4, hoursPerSession: 2, minutesPerHour: 45, school: '夜跑测试' });
      const payload = { notebookId: nb.id, lessonNumber: 1 };
      const before = await call('v2:generatePptPlan', payload);
      assert.equal(before.code, 'PPT_REFS_MISSING'); assert.equal(expectedRejection('B1', before), false);
      const savedRefs = await call('v2:savePptReferences', { ...payload, styleMode: 'reference', externalReferences: refs });
      assert.equal(savedRefs.success, true, savedRefs.error);
      const gate = await call('v2:pptReferenceGate', payload);
      assert.equal(gate.data.ok, true); assert.deepEqual(gate.data.counts, { style: 1, content: 1, imageStyle: 1 });
      const b1 = await call('v2:generatePptPlan', payload);
      assert.equal(expectedRejection('B1', b1), true, b1.error);
      assert.equal(expectedRejection('B1', { ...b1, success: true }), false, '成功响应不能充当拒答证据');
      assert.equal(expectedRejection('B2', b1), false, '设计闸门不能充当课件闸门证据');
      for (const error of ['NETWORK_FORBIDDEN_IN_GATE', '教学设计模型调用超时', 'PPT参考资料缺失']) {
        assert.equal(expectedRejection('B1', { success: false, error }), false, '基础设施或其他闸门不能算设计拒答通过');
      }
      const b2 = await call('v2:quizGenerate', payload);
      assert.equal(expectedRejection('B2', b2), true, b2.error);
      assert.equal(fetches, 0, '前置拒答不调用模型');
    });
    saved.log('verify-nightly-real-guards: 真实注册/参考清洗/数据库持久化/B1/B2 已通过；模型调用0次');
  } finally {
    Object.assign(console, { log: saved.log, warn: saved.warn, error: saved.error }); global.fetch = saved.fetch;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().then(() => process.exit(0), e => { saved.error(e); process.exit(1); });
