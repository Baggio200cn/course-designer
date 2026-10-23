const svc = require('../../services/artifact-revision.service');
const review = require('../../services/batch-review.service');
function register(ipcMain, getDeps) {
  const wrap = fn => async (_event, p = {}) => {
    try { return { success: true, data: await fn(getDeps(), p) }; }
    catch (e) { return { success: false, error: e.message }; }
  };
  ipcMain.handle('v2:revisionRead', wrap(async ({ db }, p) => {
    const { notebook, artifacts, artifact: a } = await svc.read(db, p);
    const scheduleRows = artifacts.filter(x => x.type === 'schedule_table').sort((x, y) => new Date(y.updatedAt || y.createdAt) - new Date(x.updatedAt || x.createdAt))[0]?.content?.schedule || [];
    const result = review.reviewStage({ stage: p.stage, artifacts, scheduleRows, notebook });
    const findings = result.items.find(x => x.artifactId === a.id)?.findings || [];
    return { artifactId: a.id, version: svc.version(a), fields: svc.fields(a.content), findings,
      checked: Boolean(review.STAGE_TYPE[p.stage]), history: a.metadata?.teacherRevisions || [] };
  }));
  ipcMain.handle('v2:revisionSuggest', wrap(async ({ db }, p) => {
    if (!p.version) throw new Error('缺少正文版本，请刷新');
    const { artifact: a } = await svc.read(db, p);
    svc.replace(a, p.path, ''); // validate path before a paid call
    const field = svc.fields(a.content).find(f => JSON.stringify(f.path) === JSON.stringify(p.path));
    const instruction = String(p.instruction || '').trim();
    if (!instruction || instruction.length > 4000) throw new Error('请填写一项明确的修改要求（最多4000字）');
    const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
    const config = await resolveProviderConfig({ payload: { notebookId: p.notebookId }, db });
    const client = createAiClientByConfig(config);
    if (!client) throw new Error('尚未配置生成模型');
    const fs = require('fs'); const path = require('path');
    const systemPrompt = require('../../agent/prompt-assembler').assemble([{ meta: { type: 'product_default', id: 'teacher-single-revision', priority: 50, source: 'prompts/teacher-single-revision.md', lifetime: 'task', scope: 'global' }, content: fs.readFileSync(path.join(__dirname, '../../../../prompts/teacher-single-revision.md'), 'utf8') }]);
    const raw = await client.chatJson({ systemPrompt, userPrompt: JSON.stringify({ instruction, location: field.label, original: field.text }), temperature: 0.2, maxTokens: 6000 });
    if (client.lastMeta?.finishReason === 'length') throw new Error('AI 候选稿被截断，请缩小修改范围');
    const parsed = typeof raw === 'string' ? JSON.parse(raw.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')) : raw;
    svc.replace(a, p.path, parsed?.text);
    const identifiers = [...new Set(field.text.match(/\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/g) || [])];
    if (identifiers.some(token => !parsed.text.includes(token))) throw new Error('候选稿遗漏了原文的代码或取数字段，已拦下；请手动修改或明确要求保留标识符后重试');
    await svc.read(db, p); // reject candidates whose source changed while AI was running
    return { text: parsed.text, version: p.version };
  }));
  ipcMain.handle('v2:revisionApply', wrap(async ({ db, syncWorkflowStageAvailability }, p) => {
    if (!p.version) throw new Error('缺少正文版本，请刷新');
    const { artifact: a } = await svc.read(db, p);
    const content = svc.replace(a, p.path, p.text);
    if (p.stage === 'ppt') for (const key of ['pages', 'pptPages']) {
      if (Array.isArray(content[key])) content[key].forEach((page, i) => require('../../services/ppt-page-writeback.service').applyCompositeStale(page, a.content[key][i]));
    }
    const before = svc.fields(a.content).find(f => JSON.stringify(f.path) === JSON.stringify(p.path)).text;
    if (before === p.text) throw new Error('正文没有变化');
    const record = { at: new Date().toISOString(), path: p.path, before, after: p.text, sourceVersion: p.version };
    // Mark dependencies first: failure must not leave changed content with clean downstreams.
    if (typeof db.markDownstreamDirty === 'function') await db.markDownstreamDirty(Number(p.notebookId), p.stage, 'teacher-single-revision');
    await db.updateArtifact(a.id, { content, confirmed: false, status: 'edited', metadata: { ...a.metadata, teacherRevisions: [...(a.metadata?.teacherRevisions || []), record] } }, { expectedRevision: p.version });
    try { if (typeof syncWorkflowStageAvailability === 'function') await syncWorkflowStageAvailability(Number(p.notebookId)); }
    catch (_) { return { saved: true, message: '修改已保存，下游已标记需重看；流程状态刷新失败，请刷新课程后再确认。' }; }
    return { saved: true, message: '修改已保存，需重新确认；下游已标记需重看。' };
  }));
}
module.exports = { register };
