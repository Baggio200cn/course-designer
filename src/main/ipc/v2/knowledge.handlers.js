/**
 * v2 知识层 handlers（本体 v2 一期 · 2026-08-21 老师六设定点拍板）
 *
 *   v2:knowledgeAnnotate    素材库标注：切段（稳定 id）/类型/数字锚点/权威/绑节 + 术语表候选 + 概念命中 → 落库
 *   v2:knowledgeGet         读取：术语表 / 课程级事实 / 标注统计
 *   v2:glossarySave         老师确认术语表（接受/改名/合并/删除）→ 版本+1 → 重新命中概念
 *   v2:courseFactsDraft     课程级事实草稿：进程表解析（确定性）+ 建设报告/课标 AI 抽取（考核框架/平台/身份，一次性）
 *   v2:courseFactsSave      老师改定 → 确认落库（此后所有生成 prompt 单点注入）
 *
 * 纪律：标注/解析零 AI 在 services；AI 只做一次性草稿提名，结果落库不重跑；全部 soft 提示不拦（拍板 6）。
 */
const annotate = require('../../services/material-annotate.service');
const facts = require('../../services/course-facts.service');
const kg = require('../../services/knowledge-graph.service');   // 二期：知识图谱/覆盖矩阵
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');

function latestByLesson(artifacts, type) {
  const m = new Map();
  for (const a of artifacts) {
    if (a?.type !== type || a?.status === 'deleted') continue;
    const ln = Number(a.metadata?.lessonNumber) || 0;
    if (!ln) continue;
    const p = m.get(ln);
    if (!p || new Date(a.updatedAt || 0) > new Date(p.updatedAt || 0)) m.set(ln, a);
  }
  return [...m.values()];
}

function register(ipcMain, getDeps) {
  // ── 标注素材库 ───────────────────────────────────────────────────────
  ipcMain.handle('v2:knowledgeAnnotate', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const mats = Array.isArray(nb.courseMaterials) ? nb.courseMaterials : [];
      if (!mats.length) return { success: false, error: '素材池为空——请先在「素材池」上传课程文件' };
      const arts = await db.listArtifacts({ notebookId }) || [];
      const designs = latestByLesson(arts, 'design_doc');
      const sch = arts.filter((a) => a.type === 'schedule_table' && a.status !== 'deleted').sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
      // ① 文件级 + 段落级 + 数字锚点
      const annotated = mats.map((m) => ({
        ...m,
        authority: annotate.authorityOf(m),
        lessonScope: Array.isArray(m.lessonScope) && m.lessonScope.length ? m.lessonScope : annotate.lessonScopeOf(m),
        segments: annotate.segmentMaterial(m),
      }));
      const segments = annotated.flatMap((m) => m.segments);
      // ② 术语表候选（已确认条目保留，不被候选覆盖）
      const prevGlossary = nb.glossary && Array.isArray(nb.glossary.items) ? nb.glossary.items : [];
      const confirmedPrev = prevGlossary.filter((g) => g.status === 'confirmed' || g.status === 'rejected');
      const cands = annotate.buildGlossaryCandidates({ designs, scheduleRows: sch?.content?.schedule || [], segments });
      const prevById = new Map(confirmedPrev.map((g) => [g.id, g]));
      const merged = [...confirmedPrev, ...cands.filter((c) => !prevById.has(c.id))];
      // ③ 概念命中（用确认+候选全部条目；rejected 排除）
      annotate.annotateConcepts(segments, merged);
      const glossary = { version: Number(nb.glossary?.version) || 0, items: merged, updatedAt: new Date().toISOString() };
      const stats = {
        materials: annotated.length,
        segments: segments.length,
        segmentsWithConcepts: segments.filter((s) => s.concepts.length).length,
        numbers: segments.reduce((s, x) => s + x.numbers.length, 0),
        glossaryMain: merged.filter((g) => g.status !== 'extra' && g.status !== 'rejected').length,
        glossaryExtra: merged.filter((g) => g.status === 'extra').length,
        annotatedAt: new Date().toISOString(),
      };
      await db.updateNotebook(notebookId, { courseMaterials: annotated, glossary, knowledgeStats: stats });
      console.log(`[v2:knowledgeAnnotate] ${stats.materials} 文件 · ${stats.segments} 段 · 概念命中 ${stats.segmentsWithConcepts} · 数字 ${stats.numbers} · 术语主候选 ${stats.glossaryMain}`);
      return { success: true, data: { stats, glossary } };
    } catch (e) {
      console.error('[v2:knowledgeAnnotate]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 读取 ─────────────────────────────────────────────────────────────
  ipcMain.handle('v2:knowledgeGet', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      const nb = await db.getNotebookById(Number(notebookId));
      if (!nb) return { success: false, error: 'Notebook not found' };
      return { success: true, data: { glossary: nb.glossary || { version: 0, items: [] }, courseFacts: nb.courseFacts || null, stats: nb.knowledgeStats || null, materialsAnnotated: (nb.courseMaterials || []).filter((m) => Array.isArray(m.segments)).length } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 老师确认术语表 ───────────────────────────────────────────────────
  ipcMain.handle('v2:glossarySave', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const items = Array.isArray(payload.items) ? payload.items : [];
      const cleaned = items.map((g) => ({
        id: String(g.id || ''), prefLabel: String(g.prefLabel || '').trim(), altLabels: [...new Set((g.altLabels || []).map((x) => String(x).trim()).filter(Boolean))],
        firstLesson: Number(g.firstLesson) || 0, status: ['confirmed', 'rejected', 'candidate', 'extra'].includes(g.status) ? g.status : 'candidate',
        sources: g.sources || [], segmentHits: Number(g.segmentHits) || 0, score: Number(g.score) || 0,
      })).filter((g) => g.id && g.prefLabel);
      const glossary = { version: (Number(nb.glossary?.version) || 0) + 1, items: cleaned, updatedAt: new Date().toISOString(), confirmedAt: new Date().toISOString() };
      // 重新命中概念（只用 confirmed + candidate，排除 rejected）
      const mats = (nb.courseMaterials || []).map((m) => ({ ...m, segments: Array.isArray(m.segments) ? m.segments : annotate.segmentMaterial(m) }));
      const segs = mats.flatMap((m) => m.segments);
      annotate.annotateConcepts(segs, cleaned);
      await db.updateNotebook(notebookId, { glossary, courseMaterials: mats });
      const confirmed = cleaned.filter((g) => g.status === 'confirmed').length;
      // 2026-08-27 老师反馈「完成此阶段，课程资料显示还是空」：术语表是本阶段成品之一，
      //   确认时写一份 md 进 00-课程资料（失败不阻断保存——auto-archive 纪律 1）
      try {
        const ws = require('../../services/workspace-dir.service');
        const dir = await ws.ensureStageDir({ db, courseName: nb.name, stage: 'material' });
        const main = cleaned.filter((g) => g.status !== 'rejected' && g.status !== 'extra');
        const lines = [
          `# ${nb.name || '课程'} · 术语表（v${glossary.version}）`, '',
          `> 共 ${main.length} 条（已确认 ${confirmed}）· 保存于 ${new Date().toLocaleString('zh-CN')}`, '',
          '| 术语 | 别名 | 首次出现（第N节） | 状态 |', '| --- | --- | --- | --- |',
          ...main.map((g) => `| ${g.prefLabel} | ${(g.altLabels || []).join('、') || '-'} | ${g.firstLesson || '-'} | ${g.status === 'confirmed' ? '已确认' : '候选'} |`),
        ];
        require('fs').writeFileSync(require('path').join(dir, '术语表.md'), lines.join('\n'), 'utf8');
      } catch (e) { console.warn('[v2:glossarySave] 术语表落盘失败（不阻断保存）：' + e.message); }
      console.log(`[v2:glossarySave] v${glossary.version}：确认 ${confirmed} / 共 ${cleaned.length}`);
      return { success: true, data: { glossary, confirmedCount: confirmed } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 课程级事实草稿（A+B 混合：确定性解析 + AI 一次性抽取）──────────────
  ipcMain.handle('v2:courseFactsDraft', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const draft = facts.buildCourseFactsDraft(nb, { existing: nb.courseFacts || null, glossaryVersion: Number(nb.glossary?.version) || 0 });
      // AI 一次性：从权威 ≥3 的素材（课标/建设报告/进程表）抽考核框架/平台/身份——老师改定前只是草稿
      let aiNote = '';
      if (payload.withAi !== false && !(draft.assessment.components || []).length) {
        try {
          const aiClient = createAiClientByConfig(await resolveProviderConfig({ payload, db }));
          if (aiClient) {
            const mats = (nb.courseMaterials || []).filter((m) => annotate.authorityOf(m) >= 3);
            const corpus = mats.map((m) => `《${m.fileName}》\n${String(m.text || '').slice(0, 6000)}`).join('\n\n').slice(0, 14000);
            const systemPrompt = [
              '你是课程级事实抽取器。从下面的课程文件（课标/建设报告/进程表）里，只抽取**原文明确写出的**三类信息，输出 JSON：',
              '{ "assessment": { "approach": "", "components": [{"name":"","weight":数字或null,"criteria":""}] }, "platform": "", "identity": { "roleLine": "" } }',
              '铁律：找不到就留空/空数组，禁止推测或编造；weight 只有原文写了百分比才填；platform 只填原文出现的平台名；roleLine 用原文对学生/岗位的表述。只输出 JSON。',
            ].join('\n');
            const raw = await aiClient.chatJson({ systemPrompt, userPrompt: corpus, temperature: 0.1, maxTokens: 1200 });
            const parsed = (raw && typeof raw === 'object') ? raw : JSON.parse(String(raw || '{}').replace(/^```(?:json)?/m, '').replace(/```$/m, ''));
            if (parsed?.assessment?.components?.length) draft.assessment = { approach: String(parsed.assessment.approach || ''), components: parsed.assessment.components.map((c) => ({ name: String(c.name || ''), weight: c.weight == null || c.weight === '' ? '' : Number(c.weight), criteria: String(c.criteria || '') })).filter((c) => c.name) };
            if (parsed?.platform && !draft.platform) draft.platform = String(parsed.platform);
            if (parsed?.identity?.roleLine && !draft.identity.roleLine) draft.identity.roleLine = String(parsed.identity.roleLine);
            aiNote = 'AI 已从课标/建设报告/进程表抽取草稿（只抽原文明确写出的；请逐项核对改定）';
          }
        } catch (e) { aiNote = `AI 草稿抽取失败（不影响手填）：${e.message}`; }
      }
      return { success: true, data: { draft, aiNote, factsText: facts.courseFactsText(draft, 1) } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 老师改定 → 确认落库 ──────────────────────────────────────────────
  ipcMain.handle('v2:courseFactsSave', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const f = payload.facts && typeof payload.facts === 'object' ? payload.facts : null;
      if (!f) return { success: false, error: '缺 facts' };
      const saved = { ...f, confirmed: true, confirmedAt: new Date().toISOString(), version: (Number(nb.courseFacts?.version) || 0) + 1 };
      await db.updateNotebook(notebookId, { courseFacts: saved });
      // 2026-08-27 同术语表：课程级事实确认后写 md 进 00-课程资料（复用 courseFactsText 唯一实现）
      try {
        const ws = require('../../services/workspace-dir.service');
        const dir = await ws.ensureStageDir({ db, courseName: nb.name, stage: 'material' });
        const body = [
          `# ${nb.name || '课程'} · 课程级事实（v${saved.version}）`, '',
          `> 确认于 ${new Date().toLocaleString('zh-CN')}——此后各环节生成时"只许引用"本表内容`, '',
          facts.courseFactsText(saved, 1) || '（空）',
        ].join('\n');
        require('fs').writeFileSync(require('path').join(dir, '课程级事实.md'), body, 'utf8');
      } catch (e) { console.warn('[v2:courseFactsSave] 课程级事实落盘失败（不阻断保存）：' + e.message); }
      console.log(`[v2:courseFactsSave] v${saved.version} 考核 ${saved.assessment?.components?.length || 0} 项 · 平台 ${saved.platform || '-'} · 篇章 ${saved.parts?.length || 0}`);
      return { success: true, data: { courseFacts: saved, factsText: facts.courseFactsText(saved, 1) } };
    } catch (e) { return { success: false, error: e.message }; }
  });
  // ── 二期：知识图谱（路 B：从已确认设计确定性抽取，老师过目）────────────
  ipcMain.handle('v2:knowledgeGraphBuild', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const arts = await db.listArtifacts({ notebookId }) || [];
      const designs = [...kg.latestByLesson(arts, 'design_doc').values()];
      if (!designs.length) return { success: false, error: '还没有教学设计——知识点从已确认的教学设计里抽取，请先完成设计阶段' };
      const graph = kg.buildKnowledgeGraph({ designs, glossary: nb.glossary || null, courseFacts: nb.courseFacts || null, existing: nb.knowledgeGraph || null });
      await db.updateNotebook(notebookId, { knowledgeGraph: graph });
      console.log(`[v2:knowledgeGraphBuild] v${graph.version} 节点 ${graph.stats.nodes}（提议 ${graph.stats.proposed} / 已确认 ${graph.stats.confirmed}）· 前置边 ${graph.stats.prereqEdges} · ${graph.stats.lessons} 节`);
      return { success: true, data: { graph } };
    } catch (e) { console.error('[v2:knowledgeGraphBuild]', e); return { success: false, error: e.message }; }
  });
  ipcMain.handle('v2:knowledgeGraphSave', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      if (!nb.knowledgeGraph) return { success: false, error: '还没有知识图谱，请先点「提议知识点」' };
      const graph = kg.applyTeacherEdits(nb.knowledgeGraph, Array.isArray(payload.edits) ? payload.edits : []);
      await db.updateNotebook(notebookId, { knowledgeGraph: graph });
      console.log(`[v2:knowledgeGraphSave] 已确认 ${graph.stats.confirmed} / 否决 ${graph.stats.rejected} / 待过目 ${graph.stats.proposed}`);
      return { success: true, data: { graph } };
    } catch (e) { return { success: false, error: e.message }; }
  });
  // 覆盖矩阵：现算现看（零 AI），并存一份快照给报告用
  ipcMain.handle('v2:knowledgeCoverage', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      if (!nb.knowledgeGraph) return { success: false, error: '还没有知识图谱' };
      const arts = await db.listArtifacts({ notebookId }) || [];
      const coverage = kg.buildCoverageMatrix({ graph: nb.knowledgeGraph, glossary: nb.glossary || null, artifacts: arts });
      if (payload.persist !== false) await db.updateNotebook(notebookId, { knowledgeCoverage: { builtAt: coverage.builtAt, stats: coverage.stats, perLesson: coverage.perLesson, gaps: coverage.gaps.slice(0, 60) } });
      return { success: true, data: { coverage, graph: nb.knowledgeGraph } };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { register };
