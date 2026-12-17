/**
 * v2 教学实施报告 handlers（Phase-9 阶段 C-4 · v4.3.3 Codex Round 14 P1.1 升级 8 阶段对齐）
 *
 * 处理的 channel：
 *   v2:generateReport      生成教学实施报告（AI 汇总上游 7 阶段产物 · schedule/design/ppt/lecture/quiz/homework/video）
 *   v2:saveReport          保存（老师手填实施成效 / 反思改进后）
 *   v2:confirmReport       确认（最终阶段，无下游解锁）
 *   v2:getReportData       读取当前 notebookId 的实施报告
 *
 * artifact_type='implementation_report'，stage='report'
 *
 * 注意：
 *   - report 是 STAGE_ORDER 的最后阶段，confirm 后无下游可解锁，仅做归档标记
 *   - 生成时 AI 只填"自动汇总区"；老师手填实施成效 / 反思改进
 *   - 上游 7 阶段中任何一个 artifact 缺失都允许，AI 不得编造缺失阶段的内容
 */

const path = require('path');
const reportVersion=require('../../services/report-version.service');
const { dialog } = require('../../host/electron');
const reportSvc = require('../../services/report.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
const {
  exportReportWord,
  exportReportMarkdown,
  exportReportHtml,
  exportReportPdf,
} = require('../../export/report-export');
// v4.3.3 Codex Round 17：上游血缘 helper 抽到独立纯模块（脱 electron 依赖，行为可单测）
const {
  pickLatestConfirmed,
  collectReportUpstream,
  inferReportSourceArtifactIds,
} = require('./report-upstream.helper');

function register(ipcMain, getDeps) {
  // ── 生成 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:generateReport', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      // v4.8 第②批（目标直达）：自动铺路的产物未经老师复核 → 报告不能生成。
      //   契约（H1）不动：解锁仍按"已确认"算，这道闸只拦"确认了但没人看过"的那一类。
      try {
        const { hasUnreviewedAutoPath } = require('./autopath.handlers');
        const { STAGE_TITLE } = require('../../v2/contracts');
        const un = await hasUnreviewedAutoPath(db, notebookId);
        if (un.length) {
          return { success: false, error: `以下环节的产物是 AI 自动铺路生成、还没经你复核：${un.map((s) => STAGE_TITLE[s] || s).join('、')}。到对应环节看一眼：已自动确认的点右下角「我看过了」，复核有提醒的点「确认」，再回来生成报告。` };
        }
      } catch (e) { console.warn('[v2:generateReport] 自动铺路复核检查失败（放行）：' + e.message); }

      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      // v4.3.3 Codex Round 16：用 collectReportUpstream 统一收集 7 阶段上游
      // schedule / design / ppt / lecture / quiz / homework / video
      // v4.3.3 Codex 审计第1轮（问题5）：payload.lessonNumber 传入 → 单节报告（按节过滤上游，防串课）；
      //   不传 → 整门课汇总（取最新 confirmed）。UI 默认传当前节 = 默认单节。
      // 簇B-2（2026-06 吕老师批量）：老师勾选多节子集 → lessonNumbers 数组 → 逐节按节收上游
      //   组 lessonArtifacts[] 交 report.service 聚合（多节合并报告）。不传/传1节 → 原单节/整门课逻辑。
      const selectedLessonNumbers = Array.isArray(payload.lessonNumbers)
        ? payload.lessonNumbers.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
      let lessonArtifacts = null;
      const reportLessonNumber = selectedLessonNumbers.length === 1 ? selectedLessonNumbers[0]
        : Number(payload.lessonNumber) > 0 ? Number(payload.lessonNumber) : undefined;
      const blueprintService = require('../../services/teaching-plan-contract.service');
      const scheduleArtifacts = await db.listArtifacts({ notebookId, type: 'schedule_table', stage: 'schedule' });
      const blueprint = blueprintService.readCourseBlueprint(scheduleArtifacts, notebook.courseMaterials || []);
      const reportSessions = selectedLessonNumbers.length ? [...new Set(selectedLessonNumbers)]
        : reportLessonNumber ? [reportLessonNumber] : blueprint?.plan.lessons.map(lesson => lesson.session) || [];
      const plannedLessons = blueprint ? reportSessions.map(session => {
        const lesson = blueprintService.basisForLesson(blueprint.plan, session);
        if (!lesson) throw new Error('课程蓝图未安排第 ' + session + ' 节，请重新选择报告课次。');
        return { session, ...lesson, points: lesson.points.map(({ source, ...point }) => ({
          ...point, source: source && { materialId: source.materialId, locator: source.locator, usage: source.usage },
        })) };
      }) : null;

      let scheduleData = null, designData = null, pptData = null, lectureData = null,
          quizData = null, homeworkData = null, microVideoData = null;
      let upstreamArtifactIds = [];

      // 2026-06-13 修真 bug：多节分支没有定义 upstream，但 154 行 metadata 里引用 upstream.map
      //   → 勾选 ≥2 节生成合并报告必崩 "upstream is not defined"（吕老师2节真测命中）。
      //   统一先声明，两分支各自填充。
      let upstreamTypeMap = null;
      if (selectedLessonNumbers.length >= 2) {
        // 多节子集：逐节按节收齐
        const idSet = new Set();
        lessonArtifacts = [];
        for (const ln of selectedLessonNumbers) {
          const u = await collectReportUpstream(db, notebookId, { lessonNumber: ln });
          (u.ids || []).forEach((id) => idSet.add(id));
          if (!scheduleData && u.objs.schedule?.content) scheduleData = u.objs.schedule.content; // schedule 课级，取一次
          lessonArtifacts.push({
            lessonNumber: ln,
            designData: u.objs.design?.content || null,
            pptData: u.objs.ppt?.content || null,
            lectureData: u.objs.lecture?.content || null,
            quizData: u.objs.quiz?.content || null,
            homeworkData: u.objs.homework?.content || null,
            videoData: u.objs.video?.content || null,
          });
        }
        upstreamArtifactIds = [...idSet];
        upstreamTypeMap = { multiLesson: selectedLessonNumbers };
      } else {
        // 单节 / 整门课（原逻辑）
        const upstream = await collectReportUpstream(db, notebookId, { lessonNumber: reportLessonNumber });
        upstreamTypeMap = upstream.map;
        const { schedule: scheduleArt, design: designArt, ppt: pptArt, lecture: lectureArt,
                quiz: quizArt, homework: homeworkArt, video: microVideoArt } = upstream.objs;
        scheduleData = scheduleArt?.content || null;
        designData = designArt?.content || null;
        pptData = pptArt?.content || null;
        lectureData = lectureArt?.content || null;
        quizData = quizArt?.content || null;
        homeworkData = homeworkArt?.content || null;
        microVideoData = microVideoArt?.content || null;
        upstreamArtifactIds = upstream.ids;
      }

      if (blueprint) {
        scheduleData = blueprint.artifact.content;
        upstreamArtifactIds = [...new Set([...upstreamArtifactIds, blueprint.artifact.id])];
      }
      const config = await resolveProviderConfig({ payload, db });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) {
        return { success: false, error: '未配置有效的 AI 客户端' };
      }

      // v4.3.3 Codex Round 14 P1.1：H14 反模板化 · 不再硬编码"广州纺校"兜底
      //   缺失时留空，让 report.service 内部的"（未填，AI 请勿编造，从产物中查找）"提示生效
      const courseContext = {
        confirmedPlatform: notebook.courseFacts?.confirmed === true ? notebook.courseFacts.platform : '',
        school: payload.school || notebook.school || '',
        academicYear: payload.academicYear || notebook.academicYear || '',
        term: payload.term || notebook.term || '',
        teacher: payload.teacher || notebook.teacher || '',
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        industryScenarios: notebook.industryScenarios || '',
        normPack: notebook.normPack || null,   // C2（2026-09-30）：课程规范包快照 → 报告五段 / 自拟环节判定可达（不进 prompt）
      };

      // 2026-08-21 报告 2.0：课程成果档案（零 AI 真实指标）——特色章数字来源 + 矩阵/示例/附录渲染数据
      let dossier = null;
      try {
        const { buildCourseDossier } = require('../../services/report-dossier.service');
        dossier = await buildCourseDossier({ db, notebookId, notebook });
      } catch (e) { console.warn('[v2:generateReport] dossier 构建失败(不阻断)：' + e.message); }

      const result = await reportSvc.generate({
        aiClient,
        courseName: payload.courseName || notebook.name || '课程',
        scheduleData,
        designData,
        pptData,
        lectureData,
        // v4.3.3 Codex Round 14 P1.1：传入 quiz / homework 数据
        quizData,
        homeworkData,
        microVideoData,
        // 2026-08-07：实施数据（老师手填）+ 备课空间素材，一起交给报告生成
        implementationData: notebook.implementationData || null,
        courseMaterials: Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [],
        // 簇B-2：多节子集 → lessonArtifacts[]（report.service 内部 aggregateLessonArtifacts 聚合）
        lessonArtifacts,
        courseContext,
        dossier,
        plannedLessons,
      });

      if (!result.success) return result;
      await blueprintService.assertBlueprintUnchanged(db, notebookId, null, blueprint);
      // dossier 随报告落库（导出三格式据此渲染矩阵/示例/附录；AI patch 不许改它）
      if (dossier) result.data.report.dossier = dossier;

      const artifact = await db.createArtifact({
        notebookId,
        type: 'implementation_report',
        stage: 'report',
        title: `教学实施报告：${result.data.report.courseName || notebook.name || '本课程'}`,
        content: result.data.report,
        confirmed: false,
        status: 'draft',
        // v4.3.3 Codex Round 15 P1.1：写血缘 · 让 implementation_report validator 通过
        sourceArtifactIds: upstreamArtifactIds,
        metadata: {
          generatedBy: 'report.service',
          phase: 'phase-9',
          upstreamCount: result.data.report._stats?.upstreamCount,
          upstreamSummary: result.data.report._stats?.upstreamSummary,
          // 留存详细血缘类型映射，便于未来诊断
          upstreamArtifactIds,
          upstreamArtifactTypes: upstreamTypeMap,
          ...(blueprint ? { blueprintBinding: { artifactId: blueprint.artifact.id, version: blueprint.version, sessions: reportSessions } } : {}),
        },
      });

      return {
        success: true,
        data: {
          notebookId,
          ...await reportVersion.readBack(db,notebookId,artifact?.id,result.data.report,false),
          report: result.data.report,
        },
      };
    } catch (error) {
      console.error('[v2:generateReport] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 保存（老师手填后） ──────────────────────────────────────────
  // ── 💬 AI 讨论修改（2026-08-21 报告 2.0·精修）────────────────────────────
  //   payload: { notebookId, instruction, currentReport }；返回 patched report（dossier 原样带回）
  ipcMain.handle('v2:reportChatPatch', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      require('../../services/discussion-safety.service').draftOnly(payload);
      const instruction = String(payload.instruction || '').trim();
      if (!instruction) return { success: false, error: '请输入修改指令（例如：特色部分突出素材直连；第四章再精炼一点）' };
      const current = payload.currentReport;
      if(payload.artifactId)reportVersion.check(await pickReportArtifact(notebookId),payload);
      if (!current || typeof current !== 'object' || !current.courseName) return { success: false, error: '当前没有可修改的报告——请先生成' };
      const config = await resolveProviderConfig({ payload, db });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) return { success: false, error: '未配置有效的 AI 客户端' };
      const fs2 = require('fs');
      const path2 = require('path');
      const systemPrompt = fs2.readFileSync(path2.join(__dirname, '../../../prompts/report-chat-patch.md'), 'utf8');
      const { dossier, ...editable } = current;   // dossier 不进 AI 输入（体积大且不许改）
      if(JSON.stringify(editable).length>18000)throw Error('当前正文超出整稿修订容量，请按章节核对。未截断原稿。');
      const userPrompt = [`## 老师指令\n${instruction}`, '', '## 当前报告 JSON（按指令局部修改，返回完整 JSON）', JSON.stringify(editable)].join('\n');
      let parsed;
      try {
        const raw = await aiClient.chatJson({ systemPrompt, userPrompt, temperature: 0.3, maxTokens: 9000 });
        parsed = (raw && typeof raw === 'object') ? raw : JSON.parse(String(raw || '').replace(/^```(?:json)?/m, '').replace(/```$/m, ''));
      } catch (e) {
        return { success: false, error: `AI 修改失败：${e.message}（请换个说法再试）` };
      }
      // 规整保 schema，手填区/档案原样带回（AI 不许动）
      const normalizeFn = (reportSvc._internal && reportSvc._internal.normalizeReport) || reportSvc.normalizeReport;
      // 2026-09-28：广纺织仍补齐 5 段（原行为）；其它课程保留实际环节——判定走 shared/teaching-mode
      let _nbForMode = null;
      try { _nbForMode = await db.getNotebookById(notebookId); } catch (_) { _nbForMode = null; }
      const { isFivePhaseCourse } = require('../../../shared/teaching-mode');
      const _fivePhase = isFivePhaseCourse(_nbForMode || { school: current.school, courseName: current.courseName });
      const confirmedPlatform = _nbForMode?.courseFacts?.confirmed === true ? _nbForMode.courseFacts.platform : '';
      const normalized = typeof normalizeFn === 'function' ? normalizeFn(parsed, { fivePhase: _fivePhase, confirmedPlatform }) : parsed;
      const patched = {
        ...normalized,
        implementationOutcomes: current.implementationOutcomes,
        reflectionAndImprovement: current.reflectionAndImprovement,
        ...(dossier ? { dossier } : {}),
      };
      if(payload.artifactId)reportVersion.check(await pickReportArtifact(notebookId),payload);
      if(require('node:util').isDeepStrictEqual(patched,current))throw Error('没有检测到报告改动，原稿已保留。');
      return { success: true, data: { report: patched, patchedAt: new Date().toISOString() } };
    } catch (error) {
      console.error('[v2:reportChatPatch] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('v2:saveReport', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const artifactId = payload.artifactId ? Number(payload.artifactId) : null;
      const report = payload.report;

      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!report || typeof report !== 'object') return { success: false, error: 'report 内容无效' };

      let artifact;
      if (artifactId && db.updateArtifact) {
        const current=await pickReportArtifact(notebookId);
        reportVersion.check(current,payload);
        artifact = await db.updateArtifact(artifactId, { content: report, status: 'draft', confirmed:false },
          { expectedRevision:payload.expectedRevision });
      } else {
        // v4.3.3 Codex Round 16：新建路径必须写血缘——否则会产生 sourceArtifactIds=[] 的 invalid
        // implementation_report，触发 artifact-validator 的非空必检（之前的边界 bug）
        // 推断顺序：① 复用最近一份 implementation_report 的 sourceArtifactIds；② 从当前 7 个上游 artifact 重建
        const inferred = await inferReportSourceArtifactIds(db, notebookId);
        artifact = await db.createArtifact({
          notebookId,
          type: 'implementation_report',
          stage: 'report',
          title: `教学实施报告：${report.courseName || '手动保存'}`,
          content: report,
          confirmed: false,
          status: 'draft',
          sourceArtifactIds: inferred.ids,
          metadata: {
            source: 'manual-save',
            phase: 'phase-9',
            // 记录血缘来源（便于诊断空血缘的真实原因）
            upstreamArtifactIds: inferred.ids,
            upstreamSource: inferred.source,
            upstreamCount: inferred.ids.length,
            upstreamWarning: inferred.ids.length === 0
              ? 'saveReport 新建分支未能恢复血缘（7 阶段上游均不存在）· validator 会标 invalid'
              : null,
          },
        });
      }

      return { success: true, data: { notebookId, ...await reportVersion.readBack(db,notebookId,artifact?.id,report,false), report } };
    } catch (error) {
      console.error('[v2:saveReport] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 确认（最终阶段，仅归档标记） ─────────────────────────────
  ipcMain.handle('v2:confirmReport', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };
      if (!db.updateArtifact) return { success: false, error: 'db.updateArtifact 不存在' };

      const reviewed=await pickReportArtifact(notebookId);
      reportVersion.check(reviewed,payload);
      if(reviewed.dirty)throw Error('报告所用资料已更新，请核对最新内容后再确认。');
      await db.updateArtifact(artifactId, {
        confirmed: true,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
      }, {expectedRevision:payload.expectedRevision});
      const checked=await reportVersion.readBack(db,notebookId,artifactId,reviewed.content,true);

      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'report', artifactId, channel: 'v2:confirmReport' });
      return { success: true, data: { notebookId, ...checked } };
    } catch (error) {
      console.error('[v2:confirmReport] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 读取 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:getReportData', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };

      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      const reportArtifacts = allArtifacts
        .filter((a) => a.type === 'implementation_report' && a.stage === 'report' && a.status!=='deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt) || Number(b.id)-Number(a.id));

      const latest = reportArtifacts[0] || null;
      return {
        success: true,
        data: {
          notebookId: id,
          artifactId: latest?.id || null,
          version: reportVersion.reference(latest).version,
          report: latest?.content || null,
          confirmed: latest?.confirmed || false,
          status: latest?.status || null,
          history: reportArtifacts.map((a) => ({
            id: a.id, confirmed: a.confirmed, status: a.status, createdAt: a.createdAt, updatedAt: a.updatedAt,
          })),
        },
      };
    } catch (error) {
      console.error('[v2:getReportData] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 导出 4 格式：Word / Markdown / HTML / PDF ──────────────────────────
  // 老师可选任一格式输出最终报告
  async function pickReportArtifact(notebookId) {
    const { db } = getDeps();
    const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
    const reports = items
      .filter((a) => a.type === 'implementation_report' && a.stage === 'report' && a.status!=='deleted')
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt) || Number(b.id)-Number(a.id));
    return reports[0] || null;
  }

  async function exportFlow({ payload, ext, label, exportFn }) {
    const { db, mainWindow } = getDeps();
    if (!db) throw new Error('Database not initialized');
    const id = Number(payload.notebookId);
    if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
    const notebook = await db.getNotebookById(id);
    if (!notebook) return { success: false, error: 'Notebook not found' };
    const reportArtifact = await pickReportArtifact(id);
    if(payload.expectedRevision||payload.artifactId)reportVersion.check(reportArtifact,payload);
    if (!reportArtifact) return { success: false, error: '尚未生成实施报告' };

    // 2026-08-21 老师「不是应该自动保存在之前存储的目录中吗」：与其他环节一致——
    //   默认直接落到课程库 08-教学实施报告（确认即归档同一目录），不弹对话框；
    //   传 payload.saveAs=true 才弹"另存为"。
    let outputPath;
    if (payload.saveAs === true) {
      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: `导出实施报告 ${label}`,
        defaultPath: `${notebook.name || '课程'}-教学实施报告.${ext}`,
        filters: [{ name: label, extensions: [ext] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      outputPath = picked.filePath.endsWith(`.${ext}`) ? picked.filePath : `${picked.filePath}.${ext}`;
    } else {
      const ws = require('../../services/workspace-dir.service');
      const dir = await ws.ensureStageDir({ db, courseName: notebook.name || '课程', stage: 'report' });
      const safe = String(notebook.name || '课程').replace(/[\\/:*?"<>|\r\n]/g, '_');
      outputPath = path.join(dir, `${safe}-教学实施报告.${ext}`);
    }
    const reviewed=reportVersion.reference(reportArtifact);
    const scope={...reviewed,expectedRevision:reviewed.version,notebookId:id};
    reportVersion.check(await pickReportArtifact(id),scope);
    await exportFn({ report: reportArtifact.content, outputPath });
    reportVersion.check(await pickReportArtifact(id),scope);

    if (typeof db.createArtifact === 'function') {
      await db.createArtifact({
        notebookId: id,
        type: `report_export_${ext}`,
        stage: 'report',
        title: `${notebook.name || '课程'}-教学实施报告 ${label} 导出`,
        content: { filePath: outputPath },
        format: ext,
        status: 'exported',
        confirmed: true,
        storagePath: outputPath,
        previewText: path.basename(outputPath),
        sourceArtifactIds: [reportArtifact.id],metadata:{sourceReportVersion:reviewed.version},
      });
    }
    return { success: true, data: { filePath: outputPath } };
  }

  /**
   * 2026-08-22 报告「版式预览·就地编辑」：返回可编辑版 HTML 给应用内 iframe。
   *   用前端传来的 content（含未保存改动）优先，回退 DB；dossier 每次现算，保证矩阵/图谱是最新的。
   *   注意：只有这里才 editable=true；导出到磁盘的 HTML 永远是干净版。
   */
  // 2026-08-26 F28：在线报告页（/report-live 独立标签）就地编辑的保存端。
  //   edits = { "<data-field 路径>": { kind: 'text'|'list', value } }——与 editable 版
  //   postMessage 的字段语义一致。路径白名单校验，list 存数组、text 存字符串。
  ipcMain.handle('v2:reportApplyEdits', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(payload.notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
      const edits = (payload.edits && typeof payload.edits === 'object') ? payload.edits : {};
      const fields = Object.keys(edits);
      if (!fields.length) return { success: false, error: '没有可保存的修改' };
      const a = await pickReportArtifact(id);
      if (!a) return { success: false, error: '尚未生成实施报告' };
      reportVersion.check(a,payload);
      const content = JSON.parse(JSON.stringify(a.content || {}));
      const SAFE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/;
      const BAD = /(^|\.)(__proto__|constructor|prototype)(\.|$)/;
      let applied = 0;
      for (const field of fields) {
        if (!SAFE.test(field) || BAD.test(field)) continue;
        const e = edits[field] || {};
        const value = e.kind === 'list'
          ? (Array.isArray(e.value) ? e.value.map((x) => String(x)) : [])
          : String(e.value == null ? '' : e.value);
        const parts = field.split('.');
        let cur = content;
        for (let i = 0; i < parts.length - 1; i += 1) {
          if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
          cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = value;
        applied += 1;
      }
      if (!applied) return { success: false, error: '字段路径均未通过校验' };
      if(applied!==fields.length)throw Error('部分内容无法识别，原报告未改动。');
      await db.updateArtifact(a.id, { content, status: 'edited', confirmed:false },{expectedRevision:payload.expectedRevision});
      const checked=await reportVersion.readBack(db,id,a.id,content,false);
      console.log(`[v2:reportApplyEdits] 报告在线编辑保存：${applied} 个字段`);
      return { success: true, data: { applied, ...checked } };
    } catch (e) {
      console.error('[v2:reportApplyEdits]', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('v2:reportPreviewHtml', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(payload.notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = await db.getNotebookById(id);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      let content = (payload.content && typeof payload.content === 'object') ? payload.content : null;
      let reference={};
      if (!content) {
        const a = await pickReportArtifact(id);
        reference=reportVersion.reference(a);
        if (!a) return { success: false, error: '尚未生成实施报告' };
        content = a.content || {};
      }
      let dossier = content._dossier || content.dossier || null;
      try {
        const ws = require('../../services/workspace-dir.service');
        const root = typeof ws.getCourseRoot === 'function' ? ws.getCourseRoot({ db, courseName: notebook.name || '课程' }) : '';
        dossier = require('../../services/report-dossier.service').buildCourseDossier({ db, notebookId: id, notebook, workspaceRoot: root });
      } catch (e) { console.warn('[v2:reportPreviewHtml] dossier 现算失败，用已存快照：' + e.message); }
      const { buildReportHtml2 } = require('../../export/report-html2');
      // F89：Web 版必须传 mediaMode:'http' + filesBase，否则图片会用 Electron 专用的
      //   local-img:// 协议，浏览器不认识 → 整页图片全裂（老师实测 9 张全裂）。
      //   桌面版不传，仍走 local-img://（预览 HTML 才几百 KB，内嵌会涨到 26MB）。
      const html = buildReportHtml2({ ...content, _dossier: dossier, dossier }, {
        editable: payload.editable !== false,
        mediaMode: payload.mediaMode || undefined,
        filesBase: payload.filesBase || '',
      });
      return { success: true, data: { html, ...reference } };
    } catch (e) {
      console.error('[v2:reportPreviewHtml]', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('v2:reportExportWord', async (event, payload = {}) => {
    try { return await exportFlow({ payload, ext: 'docx', label: 'Word', exportFn: exportReportWord }); }
    catch (e) { console.error('[v2:reportExportWord]', e); return { success: false, error: e.message }; }
  });
  ipcMain.handle('v2:reportExportMarkdown', async (event, payload = {}) => {
    try { return await exportFlow({ payload, ext: 'md', label: 'Markdown', exportFn: exportReportMarkdown }); }
    catch (e) { console.error('[v2:reportExportMarkdown]', e); return { success: false, error: e.message }; }
  });
  ipcMain.handle('v2:reportExportHtml', async (event, payload = {}) => {
    try { return await exportFlow({ payload, ext: 'html', label: 'HTML', exportFn: exportReportHtml }); }
    catch (e) { console.error('[v2:reportExportHtml]', e); return { success: false, error: e.message }; }
  });
  ipcMain.handle('v2:reportExportPdf', async (event, payload = {}) => {
    try { return await exportFlow({ payload, ext: 'pdf', label: 'PDF', exportFn: exportReportPdf }); }
    catch (e) { console.error('[v2:reportExportPdf]', e); return { success: false, error: e.message }; }
  });

  // ── 实施数据录入（2026-08-07 · D 项）────────────────────────────────
  //   报告"教学效果"的唯一合法来源。8 个字段全部自由文本、全部可空——
  //   空 = 还没实施/没统计，报告相应留空并标注，绝不让 AI 编（获奖报告
  //   常见失分点第一条就是"教学效果无具体数据对比"，编的数据比没有更糟）。
  ipcMain.handle('v2:saveImplementationData', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const KEYS = ['attendanceRate', 'homeworkRate', 'quizAvg', 'passRate', 'excellentRate', 'practiceCompletion', 'preToPost', 'typicalCase'];
      const data = {};
      KEYS.forEach((k) => { data[k] = String((payload.data && payload.data[k]) || '').trim(); });
      // 2026-08-21 证据附件（截图/文本）随实施数据保存，保存 8 项字段时不许把附件冲掉
      const prev = (await db.getNotebookById(notebookId) || {}).implementationData || {};
      data.attachments = Array.isArray(payload.data?.attachments) ? payload.data.attachments : (Array.isArray(prev.attachments) ? prev.attachments : []);
      await db.updateNotebook(notebookId, { implementationData: data });
      return { success: true, data: { implementationData: data } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 📎 实施证据附件（2026-08-21 老师建议：数据框可上传截图/文本文件，汇总进报告）──
  //   payload: { notebookId, name, kind:'image'|'text', base64?, text?, note? }
  //   图片落盘到课程库 08-教学实施报告/证据/；文本类保存提取出的正文（≤6000字）供 AI 逐字引用。
  ipcMain.handle('v2:reportAttachEvidence', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const name = String(payload.name || '').trim() || `附件-${Date.now()}`;
      const kind = payload.kind === 'image' ? 'image' : 'text';
      const fs3 = require('fs'); const path3 = require('path');
      const ws = require('../../services/workspace-dir.service');
      const dir = path3.join(await ws.ensureStageDir({ db, courseName: nb.name, stage: 'report' }), '证据');
      fs3.mkdirSync(dir, { recursive: true });
      const safe = name.replace(/[\\/:*?"<>|\r\n]/g, '_');
      const id = `ev-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
      let filePath = '';
      if (kind === 'image') {
        const b64 = String(payload.base64 || '').replace(/^data:[^;]+;base64,/, '');
        if (!b64) return { success: false, error: '图片内容为空' };
        filePath = path3.join(dir, `${id}-${safe}`);
        fs3.writeFileSync(filePath, Buffer.from(b64, 'base64'));
      } else {
        const text = String(payload.text || '');
        if (!text.trim()) return { success: false, error: '文本内容为空（解析不到正文）' };
        filePath = path3.join(dir, `${id}-${safe.replace(/\.\w+$/, '')}.txt`);
        fs3.writeFileSync(filePath, text, 'utf8');
      }
      const rec = {
        id, name, kind, filePath, note: String(payload.note || '').slice(0, 200),
        // 文本类=正文摘录；截图类=OCR 识别文字（前端尽力识别，可能为空）——都只供 AI 逐字引用
        excerpt: String(payload.text || '').replace(/\s+/g, ' ').slice(0, 6000),
        addedAt: new Date().toISOString(),
      };
      const impl = { ...(nb.implementationData || {}) };
      impl.attachments = [...(Array.isArray(impl.attachments) ? impl.attachments : []), rec];
      await db.updateNotebook(notebookId, { implementationData: impl });
      return { success: true, data: { attachment: rec, implementationData: impl } };
    } catch (e) {
      console.error('[v2:reportAttachEvidence]', e);
      return { success: false, error: e.message };
    }
  });
  ipcMain.handle('v2:reportRemoveEvidence', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const impl = { ...(nb.implementationData || {}) };
      const list = Array.isArray(impl.attachments) ? impl.attachments : [];
      const target = list.find((a) => a.id === payload.id);
      impl.attachments = list.filter((a) => a.id !== payload.id);
      await db.updateNotebook(notebookId, { implementationData: impl });
      // 文件移到证据目录下的 _removed（不硬删，可找回）
      try {
        if (target?.filePath) {
          const fs3 = require('fs'); const path3 = require('path');
          const bin = path3.join(path3.dirname(target.filePath), '_removed');
          fs3.mkdirSync(bin, { recursive: true });
          fs3.renameSync(target.filePath, path3.join(bin, path3.basename(target.filePath)));
        }
      } catch (_) { /* 文件搬移失败不阻断 */ }
      return { success: true, data: { implementationData: impl } };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { register };
