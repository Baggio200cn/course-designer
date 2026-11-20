'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Db = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const config = require('../src/main/api/provider-config');
async function main() {
  let model = 'deepseek-v4-pro-fy';
  let calls = 0;
  config.resolveProviderConfig = async () => ({ provider: 'moma', endpointId: model });
  config.createAiClientByConfig = () => ({
    chatJson: async ({ userPrompt }) => {
      calls++;
      const turn = JSON.parse(userPrompt);
      assert.equal(turn.current.hours, 1);
      assert.equal(turn.course, 'Blueprint QA');
      if (calls === 2) assert.equal(turn.priorSuggestion.content, '独立练习后做同伴反馈');
      return { content: calls === 1 ? '独立练习后做同伴反馈' : '独立练习后做一分钟同伴反馈', method: '分组练习', reason: '保留学时，增加同伴观察' };
    }
  });
  const db = Db.fromTenant('blueprint-release-fixture');
  const course = await db.createNotebook({ name: 'Blueprint QA' });
  const other = await db.createNotebook({ name: 'Different course' });
  const saved = await db.createArtifact({ notebookId: course.id, type: 'schedule_table', stage: 'schedule', confirmed: true, status: 'confirmed',
    content: { schedule: [{ session: 1, hours: 1, content: '独立练习', method: '练习' }] } });
  const handlers = new Map();
  require('../src/main/ipc/v2/schedule.handlers').register({ handle: (name, handler) => handlers.set(name, handler) }, () => ({ db }));
  const invoke = (notebookId, instruction, priorSuggestion) => handlers.get('v2:generateSchedule')({}, {
    notebookId, blueprintRevision: { artifactId: saved.id, session: 1, instruction, priorSuggestion }
  });
  assert.equal((await invoke(course.id, '补充同伴反馈')).success, false);
  model = 'kimi-k3';
  assert.equal((await invoke(other.id, '补充同伴反馈')).success, false);
  assert.equal(calls, 0);
  const first = await invoke(course.id, '补充同伴反馈');
  assert(first.success, first.error);
  const second = await invoke(course.id, '限时一分钟', first.data.after);
  assert(second.success, second.error);
  assert.equal(second.data.after.content, '独立练习后做一分钟同伴反馈');
  assert.equal(second.data.before.hours, 1);
  assert.equal(calls, 2);
  const reread = await db.getArtifactById(saved.id);
  assert(reread.confirmed);
  assert.deepEqual(reread.content, saved.content);
  assert.equal((await db.getArtifactsByNotebook(course.id)).length, 1);
}
main().then(() => console.log('PASS blueprint: Kimi route guard, cross-course rejection, follow-up proposals, no confirmed schedule overwrite. Simulated model.'))
  .catch(err => { console.error(err); process.exitCode = 1; }).finally(() => pg.closeAll());
