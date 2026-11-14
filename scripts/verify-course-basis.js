'use strict';
// Isolated real storage tests: never connect to production or call a model.
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/course-basis.service');
const handlers = require('../src/main/ipc/v2/course-basis.handlers');
let count = 0;
const check = (condition, label) => { assert.ok(condition, label); console.log('PASS ' + label); count++; };
async function main() {
  await pg.ensureSchema();
  const db = { kind: 'pg', tenant: 'teacher-a' }, other = { kind: 'pg', tenant: 'teacher-b' };
  let notebook = { id: 1, name: '合成课', courseMaterials: [
    { id: 'm1', fileName: '素材.md', text: '原始知识说明', kind: '教材原文', tags: ['content'] },
  ], normPack: { id: 'test', version: 1, name: '测试规则', ppt: { defaultStyleMode: 'reference' }, extraRules: [{ id: 'r1', text: '明确来源' }] }, normPackRef: { id: 'test', version: 1 }, apiKey: 'DO-NOT-SNAPSHOT' };
  const put = () => pg.query('UPDATE notebooks SET doc=$1::jsonb WHERE tenant=$2 AND id=1', [JSON.stringify(notebook), db.tenant]);
  await pg.query('INSERT INTO notebooks (tenant,id,doc) VALUES ($1,1,$2::jsonb)', [db.tenant, JSON.stringify(notebook)]);
  const s0 = await service.status(db, 1);
  check(s0.revision === 0 && s0.changed && s0.changes.sources[0].change === 'added', '旧课程首次读取不补造历史');
  await assert.rejects(service.status(other, 1), { code: 'NOT_FOUND' }); count++; console.log('PASS 跨账号读取拒绝');
  const recorded = await service.record(db, 1, s0);
  check(recorded.revision === 1 && recorded.created, '首次留档写入数据库');
  const s1 = await service.status(db, 1);
  check(!s1.changed && !(await service.record(db, 1, s1)).created, '相同内容幂等，不产生重复版本');
  check(!JSON.stringify(s1).includes('DO-NOT-SNAPSHOT'), '课程额外密钥字段不进入版本');
  notebook.courseMaterials[0].text = '老师修订后的知识说明'; await put();
  await assert.rejects(service.record(db, 1, s1), { code: 'BASIS_CHANGED' }); count++; console.log('PASS 旧页面不能留档已变化的资料');
  const change = await service.status(db, 1);
  check(change.changes.sources.length === 1 && change.changes.sources[0].change === 'changed', '识别正文修改');
  const comparison = await service.compare(db, 1, { revision: 1, key: 'id:m1' });
  check(comparison.before.text === '原始知识说明' && comparison.after.text === notebook.courseMaterials[0].text, '历史正文不可变，对照当前正文');
  const raced = await Promise.allSettled([service.record(db, 1, change), service.record(db, 1, change)]);
  check(raced.filter(r => r.status === 'fulfilled').length === 1 && raced.find(r => r.status === 'rejected').reason.code === 'BASIS_CHANGED', '并发留档只有一份，另一请求提示刷新');
  notebook.totalHours = 120; await put(); await service.record(db, 1, await service.status(db, 1));
  const historical = await service.status(db, 1, { revision: 1 });
  check(historical.revision === 3 && historical.comparedRevision === 1 && !historical.changed && historical.changes.metadataChanged && historical.changes.sources.length === 1, '历史对照独立于当前留档状态');
  check(historical.baseline.metadata.totalHours === undefined && historical.current.metadata.totalHours === 120, '历史课程信息保持原值');
  await assert.rejects(service.status(db, 1, { revision: 99 }), { code: 'NOT_FOUND' });
  await assert.rejects(service.status(db, 1, { revision: -1 }), { code: 'BAD_ARGS' });
  count++; console.log('PASS 无效历史版本不回退或伪造');
  check(Number((await pg.query('SELECT count(*) AS n FROM course_basis_blobs')).rows[0].n) === 2, '只改课程信息不会重复保存素材正文');
  notebook.normPack.ppt.defaultStyleMode = 'other'; await put();
  check((await service.status(db, 1)).changes.rulesChanged, '规则中的排版配置变化也可识别');
  notebook.courseMaterials = []; await put();
  check((await service.status(db, 1)).changes.sources[0].change === 'removed', '从素材池移除文件可追溯');
  const removed = await service.compare(db, 1, { revision: 1, key: 'id:m1' });
  check(removed.before.text === '原始知识说明' && removed.after === null, '已移出素材仍可查看留档原文');
  const channels = new Map();
  handlers.register({ handle: (name, fn) => channels.set(name, fn) }, () => ({ db: other }));
  const foreign = await channels.get('v2:courseBasisCompare')(null, { notebookId: 1, revision: 1, key: 'id:m1', tenant: 'teacher-a' });
  check(!foreign.success && foreign.code === 'NOT_FOUND', 'IPC 忽略伪造 tenant，按登录账号隔离');
  const invalid = await channels.get('v2:courseBasisRecord')(null, { notebookId: 1, revision: -1, fingerprint: 'x' });
  check(!invalid.success && invalid.code === 'BAD_ARGS', 'IPC 拒绝缺少版本凭据的写入');
  await pg.query('DELETE FROM notebooks WHERE tenant=$1 AND id=1', [db.tenant]);
  check(Number((await pg.query('SELECT count(*) AS n FROM course_basis_versions')).rows[0].n) === 0 && Number((await pg.query('SELECT count(*) AS n FROM course_basis_blobs')).rows[0].n) === 0, '删除课程同时清除所属版本与正文副本');
  console.log(`PASS ${count} course basis checks`);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => pg.closeAll());
