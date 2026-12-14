/**
 * v2 教学进度表 handlers（Phase-9 阶段 C-1）
 *
 * 处理的 channel：
 *   v2:generateSchedule    生成进度表（AI 调用）
 *   v2:saveSchedule        保存进度表（老师手改后）
 *   v2:confirmSchedule     确认进度表（解锁下游 design 阶段）
 *   v2:getScheduleData     读取当前 notebookId 的进度表 artifact
 *
 * getDeps() 返回：{ db, ensureNotebookWorkspaceState }
 *
 * 数据持久化：
 *   - 不走 v2Runtime（按 .claude/notes/2026-05-09-phase9-runtime-strategy.md 决策）
 *   - 直接 db.createArtifact / db.updateArtifact，type='schedule_table'，stage='schedule'
 */

const path = require('path');
const { isDeepStrictEqual } = require('node:util');
const { dialog } = require('../../host/electron');
const scheduleSvc = require('../../services/schedule.service');
const teachingPlan = require('../../services/teaching-plan-contract.service');
const { withNotebookLock } = require('../../services/course-material-write.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
const { exportScheduleWord } = require('../../export/schedule-word');
const { renameInfo } = require('../../export/write-safe');
const { generateIllustration, readIllustration } = require('../../services/schedule-illustration.service');

function hasBlueprintModel(config) {
  return Boolean(config.apiKey && config.endpointId && (config.provider === 'ark' ||
    (config.provider === 'moma' && /^kimi(?:[-_]|$)/i.test(config.endpointId))));
}

function register(ipcMain, getDeps) {
  // ── 生成 ───────────────────────────────────────────────────────────────
  ipcMain.handle('v2:generateSchedule', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState, imageGeneratorService } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }

      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) {
        return { success: false, error: 'Notebook not found' };
      }

      if (payload.blueprintDraft) {
        const { instruction = '', previousOutline = '', screenshotText } = payload.blueprintDraft;
        if (typeof instruction !== 'string' || instruction.length > 1800) throw Error('请把排课要求写在 1800 字以内。');
        if (typeof previousOutline !== 'string' || previousOutline.length > 2400) throw Error('上一稿摘要超过长度，请重新读取蓝图。');
        const prep = require('../../services/preparation-handoff.service');
        const { version } = require('../../services/artifact-revision.service');
        const writes = require('../../services/course-material-write.service');
        const blueprintContext = async () => (await db.getArtifactsByNotebook(notebookId))
          .filter(item => item.type === 'course_context' && item.confirmed && !item.dirty && item.status !== 'deleted')
          .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt) || Number(b.id) - Number(a.id))[0];
        const approved = await blueprintContext();
        if (!approved) throw Error('请先在备课助手中确认用于排课的资料和目标。');
        const handoff = await prep.withConfirmedBody(db,notebookId,approved,prep.validateCurrent(approved, notebook));
        const config = await resolveProviderConfig({ db, purpose: 'schedule' });
        if (!hasBlueprintModel(config)) {
          throw Error('请在当前服务商配置课程蓝图模型。MoMA 蓝图使用 Kimi。');
        }
        const client = createAiClientByConfig(config);
        const artifacts = await db.getArtifactsByNotebook(notebookId);
        const audit = artifacts.filter(item => item.type === 'material_intake_audit' && item.status !== 'deleted' &&
          item.content?.state === 'complete').sort((a, b) => Number(b.id) - Number(a.id))[0];
        const job = require('../../jobs/worker').currentJob();
        const jobs = require('../../jobs/job-store');
        const checkpoint = job && (await jobs.get(job.id, job.tenant))?.checkpoint;
        let saved = checkpoint?.blueprintReading;
        if (job && !saved) {
          const turn = artifacts.find(item => item.metadata?.jobId === job.id && item.metadata?.tool === 'blueprint.draft');
          const priorId = turn?.metadata?.resumeJobId;
          if (priorId) {
            const previous = await jobs.get(priorId, job.tenant);
            if (previous?.channel === job.channel && Number(previous.scope?.notebookId) === notebookId &&
                previous.payload?.key === turn.content?.key && previous.checkpoint?.blueprintReading) {
              saved = previous.checkpoint.blueprintReading;
              await jobs.setCheckpoint(job.id, { blueprintReading: saved });
            }
          }
        }
        const reading = { model: [config.provider, config.endpointId], existing: audit?.content?.existing || [], cache: saved || {},
          progress: job && (progress => jobs.setProgress(job.id, progress)),
          save: job && (async (key, value) => {
            reading.cache[key] = value;
            await jobs.setCheckpoint(job.id, { blueprintReading: reading.cache });
          }) };
        const result = await require('../../services/blueprint-draft.service').draft({
          reading,
          notebook, handoff, instruction: instruction.trim(), previousOutline, screenshotText: require('../../services/conversation-screenshot.service').clean(screenshotText), client,
        });
        const latest = await db.getNotebookById(notebookId);
        const latestContext = await blueprintContext();
        if (!latest || !latestContext || version(approved) !== version(latestContext) ||
            writes.fingerprint(notebook.courseMaterials || []) !== writes.fingerprint(latest?.courseMaterials || []) ||
            ['totalHours', 'hoursPerSession', 'minutesPerHour'].some(field => notebook[field] !== latest?.[field])) {
          throw Error('起草时课程资料或课时已变化，请刷新并重新起草。');
        }
        return { success: true, data: { ...result, model: {
          provider: config.provider, requested: config.endpointId, returned: client?.lastMeta?.model || null,
        } } };
      }

      if (payload.blueprintRevision) {
        const { artifactId, session, instruction, priorSuggestion } = payload.blueprintRevision;
        if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 1800 || !Number.isSafeInteger(Number(session))) {
          return { success: false, error: '请选择课次并描述要调整的内容（最多 1800 字）。' };
        }
        const artifact = await db.getArtifactById(Number(artifactId));
        if (!artifact || artifact.type !== 'schedule_table' || Number(artifact.notebookId) !== notebookId || artifact.status === 'deleted') {
          return { success: false, error: '请先保存本课的进度表，再请蓝图助手调整。' };
        }
        const row = artifact.content?.schedule?.find(item => Number(item.session) === Number(session));
        if (!row) return { success: false, error: '进度表里找不到所选课次。' };
        const config = await resolveProviderConfig({ db, purpose: 'schedule' });
        if (!hasBlueprintModel(config)) {
          return { success: false, error: '请在当前服务商配置课程蓝图模型。MoMA 蓝图使用 Kimi。' };
        }
        const handoffService = require('../../services/preparation-handoff.service');
        const contexts = (await db.getArtifactsByNotebook(notebookId)).filter(a =>
          a.type === 'course_context' && a.confirmed && a.status !== 'deleted')
          .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
        const handoff = await handoffService.withConfirmedBody(db,notebookId,contexts[0],handoffService.validateCurrent(contexts[0], notebook));
        const plan = artifact.content.teachingPlan;
        const lessonBasis = plan && teachingPlan.basisForLesson(
          teachingPlan.bindToSchedule(notebook.courseMaterials || [], artifact.content, plan), session
        );
        const input = { course: notebook.name, approvedBasis: handoff ? handoffService.toReference(handoff) : {
          goal: contexts[0]?.content?.courseGoal || notebook.description || '',
          chapters: (contexts[0]?.content?.chapters || []).map(c => ({ title: c.title, hours: c.hours }))
        }, lessonBasis, current: { content: row.content, method: row.method, hours: row.hours },
          priorSuggestion: priorSuggestion ? {
            content: String(priorSuggestion.content || '').slice(0, 1200),
            method: String(priorSuggestion.method || '').slice(0, 1200)
          } : null, instruction: instruction.trim() };
        const guard=require('../../../shared/teaching-preservation');
        const proposal=await guard.repair(async feedback=>{
          const raw = await createAiClientByConfig(config).chatJson({
            systemPrompt: '为教师拟一节课的进度表修改。只调整所选课次的教学内容和授课方式。有 priorSuggestion 时按新意见修订这份未采用的建议，不把它当事实或已确认安排。保留时长、课次、已确认依据及知识边界。返回 JSON，只含 content、method、reason。若教师想改课时、课次或必学范围，保留原值并在 reason 解释需先核对方案。不得补造资料和结果。'+feedback,
            userPrompt: JSON.stringify(input), maxTokens: 2200, responseFormat: true
          });
          const proposal = typeof raw === 'string' ? JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '')) : raw;
          if (!proposal || !['content', 'method', 'reason'].every(key => typeof proposal[key] === 'string' && proposal[key].trim() && proposal[key].length <= 1200)) {
            guard.rejectEdit('助手没有给出完整的修改建议');
          }
          const after={content:proposal.content,method:proposal.method};
          if(after.content.trim()===row.content && after.method.trim()===row.method) guard.rejectEdit('本节没有实际改动');
          guard.protect(input.current,after,instruction);
          guard.checkRequest(instruction,after);
          return proposal;
        });
        const fresh = await db.getArtifactById(artifact.id);
        if (!isDeepStrictEqual(fresh?.content, artifact.content)) return { success: false, error: '课表刚发生变化，请基于最新版本重新提出要求。' };
        if (handoff || plan) {
          const latestBook = await db.getNotebookById(notebookId);
          if (handoff) handoffService.validateCurrent(contexts[0], latestBook);
          if (plan) teachingPlan.bindToSchedule(latestBook.courseMaterials || [], artifact.content, plan);
        }
        return { success: true, data: { session: Number(session), before: input.current,
          after: { content: proposal.content.trim(), method: proposal.method.trim() }, reason: proposal.reason.trim(),
          model: config.endpointId } };
      }

      // 同一任务恢复/手动补图仅处理已保存正文，不再次收费生成文字。
      const resumeId = payload.illustrationOnly ? payload.artifactId : event?.__job?.checkpoint?.scheduleArtifactId;
      if (resumeId) {
        const saved = await db.getArtifactById(Number(resumeId));
        if (!saved || String(saved.notebookId) !== String(notebookId) || saved.type !== 'schedule_table') {
          return { success: false, error: '找不到本课程的进度表，请刷新后重试' };
        }
        const illustration = await generateIllustration({ db, imageGeneratorService, artifact: saved, event });
        return { success: true, data: { notebookId, artifactId: saved.id, schedule: saved.content, illustration, illustrationOnly: true } };
      }
      if (payload.illustrationOnly) return { success: false, error: '请先保存进度表再生成配图' };
      await event?.__job?.setProgress?.({ step: 1, total: 2, text: '正在生成教学进度表正文' });
      // AI 客户端：MoMA 独立进度表用途；Ark 保留原有模型配置。
      const config = await resolveProviderConfig({ payload, db, purpose: 'schedule' });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) {
        return { success: false, error: '未配置有效的 AI 客户端（先在右上角"API 配置"里填）' };
      }

      const prepHandoff = require('../../services/preparation-handoff.service');
      const confirmedContext = (await db.getArtifactsByNotebook(notebookId))
        .filter(a => a.type === 'course_context' && a.confirmed && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      const handoff = await prepHandoff.withConfirmedBody(db,notebookId,confirmedContext,prepHandoff.validateCurrent(confirmedContext, notebook));

      // 课程上下文：从 notebook 字段 + payload 合并
      const courseContext = {
        teacher: payload.teacher || notebook.teacher || '',
        school: payload.school || notebook.school || '',   // H14/T7：删'广州纺校'硬编码兜底（缺失留空，由老师补）
        department: payload.department || notebook.department || '',
        semester: payload.semester || notebook.semester || '',
        className: payload.className || notebook.className || notebook.audience || '',
        textbook: payload.textbook || notebook.textbook || notebook.teachingMaterials || '',
        totalHours: Number(payload.totalHours || notebook.totalHours) || 0,   // T7：禁止硬编码兜底
        theoryHours: Number(payload.theoryHours || notebook.theoryHours) || undefined,
        practiceHours: Number(payload.practiceHours || notebook.practiceHours) || undefined,
        // 2026-05-15 v4.1.4：每次课学时（必须由老师在创建/编辑上文时提供）
        hoursPerSession: Number(payload.hoursPerSession || notebook.hoursPerSession) || 0,
        // T8 修复（2026-05-17）：1 学时分钟数（必须由老师按学校标准提供，无兜底）
        minutesPerHour: Number(payload.minutesPerHour || notebook.minutesPerHour) || 0,
        // 2026-08-07：学校预设带来的完整换算规则 → 渲染统一口径块（unit-system.service）
        units: {
          termsPerYear: Number(notebook.termsPerYear) || 0,
          weeksPerTerm: Number(notebook.weeksPerTerm) || 0,
          sessionsPerWeek: Number(notebook.sessionsPerWeek) || 0,
          hoursPerSession: Number(payload.hoursPerSession || notebook.hoursPerSession) || 0,
          minutesPerHour: Number(payload.minutesPerHour || notebook.minutesPerHour) || 0,
        },
        contentLevels: (() => {
          try {
            const u = require('../../services/unit-system.service');
            const preset = u.CONTENT_PRESETS.find((x) => x.key === notebook.contentLevelKey);
            return preset ? { levels: preset.levels } : null;
          } catch (_) { return null; }
        })(),
        courseGoal: payload.courseGoal || notebook.description || '',
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        industryScenarios: notebook.industryScenarios || '',
        // F6 根因修复（2026-08-04）：把老师上传的课标/人培方案/专业教学进程表原文传给 AI。
        //   来源：本次显式传入 > 建课时存入 notebook 的素材池 courseMaterials。
        //   courseMaterials 结构与 Phase-10「课程语境档案」sources 对齐，届时直接复用不重构。
        referenceText: payload.referenceText
          || await (async () => {
                // Phase-10：优先用**已确认的课程语境档案**——它是老师逐项校对过的结构化结果，
                //   比原始素材更权威、更省 token。原始素材作为回退（老师跳过第 0 阶段时）。
                try {
                  const arts = await db.getArtifactsByNotebook(notebookId);
                  // 2026-08-07：已确认的课程骨架是**最高锚**（老师看图逐篇核对过），
                  //   放在语境档案之前。它同样带逐课标题 → 锚定校验/重排都能直接受益。
                  const skArt = arts
                    .filter((a) => a.type === 'course_skeleton' && a.confirmed === true)
                    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
                  let _skBlock = '';
                  if (skArt && skArt.content && Array.isArray(skArt.content.phases)) {
                    const L = ['【课程骨架·老师已看图确认（最高权威）】'];
                    skArt.content.phases.forEach((ph) => {
                      L.push(ph.title + '（' + ph.count + '次课' + (ph.hours ? '·' + ph.hours + '学时' : '') + '）');
                      ph.lessons.forEach((l) => { if (l.title) L.push('第' + l.session + '次课 ' + l.title); });
                    });
                    _skBlock = L.join(String.fromCharCode(10));
                  }
                  const ctxArt = arts
                    .filter((a) => a.type === 'course_context' && a.confirmed === true)
                    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
                  const ctx = ctxArt && ctxArt.content;
                  if (ctx && Array.isArray(ctx.chapters) && ctx.chapters.length) {
                    const lines = ['【课程语境档案·老师已校对确认（最高权威，优先于原始素材）】'];
                    if (ctx.totalHours) lines.push('总学时：' + ctx.totalHours);
                    lines.push('章节骨架（章节名必须逐字采用，不得改写）：');
                    ctx.chapters.forEach((c) => {
                      lines.push('- ' + (c.no || '') + ' ' + (c.title || '（老师未填篇名）')
                        + (c.hours ? '（' + c.hours + ' 学时）' : ''));
                    });
                    const pc = ctx.programContext || {};
                    if (pc.majorName) lines.push('所属专业（**逐字使用，不许截短**）：' + pc.majorName);
                    if (pc.level) lines.push('学段：' + pc.level);
                    if (pc.prerequisiteCourses && pc.prerequisiteCourses.length) {
                      lines.push('先修课程：' + pc.prerequisiteCourses.join('、'));
                    }
                    if (pc.supportedJobRoles && pc.supportedJobRoles.length) {
                      lines.push('面向岗位：' + pc.supportedJobRoles.join('、'));
                    }
                    const res = ctx.courseResources || {};
                    if (res.softwareTools && res.softwareTools.length) lines.push('软件工具：' + res.softwareTools.join('、'));
                    if (res.industryScenarios && res.industryScenarios.length) lines.push('行业场景：' + res.industryScenarios.join('、'));
                    if (res.referencedStandard) lines.push('对标教学标准：' + res.referencedStandard);
                    if (res.textbook) lines.push('教材：' + res.textbook);

                    // 考核：档案有才给；没有就不给（下面的 unresolved 会明确告诉 AI 不许编）
                    const asm = ctx.assessment || {};
                    if (asm.weights && Object.keys(asm.weights).length) {
                      lines.push('考核权重（逐字采用）：' + Object.entries(asm.weights).map((e) => e[0] + ' ' + e[1] + '%').join('、'));
                    }
                    if (asm.passLine) lines.push('及格线：' + asm.passLine);
                    if (asm.excellentLine) lines.push('优秀线：' + asm.excellentLine);

                    // ── 关键：把「老师核对后确认缺失」的清单传下来 ──────────────
                    //   2026-08-05 事故：档案已把 assessment.weights 列进待补清单，
                    //   进度表阶段的 AI 却把 prompt 示例里的 10/30/40/20 原样抄进了产物。
                    //   系统"知道不知道"，却没告诉下游 → 下游便自由发挥。
                    const un = Array.isArray(ctx.unresolved) ? ctx.unresolved : [];
                    if (un.length) {
                      lines.push('');
                      lines.push('【待老师补充的字段 —— 已确认素材里没有，你必须留空，禁止填任何值】');
                      un.forEach((u) => lines.push('- ' + (u.field || '') + '：' + (u.askTeacher || u.reason || '')));
                      lines.push('⚠ 在以上字段编造，会让"缺失"看起来像"已确定"，是最严重的错误。');
                    }
                    return (_skBlock ? _skBlock + String.fromCharCode(10, 10) : '') + lines.join(String.fromCharCode(10));
                  }
                  // 骨架已确认但语境档案不存在/无章节 → 单独返回骨架。
                  // ⚠ _skBlock 声明在 try 内，这个 return 必须也在 try 内，
                  //   放到 catch 之后会因作用域拿不到（typeof 守卫只是不炸，值恒为 undefined）。
                  if (_skBlock) return _skBlock;
                } catch (_) { /* 读不到档案就回退原始素材 */ }
                return '';
              })()
          || '',
        // 2026-08-06 根因修复：原始素材**始终**拼在语境档案之后，不再是有档案就不读。
        //   老师第二轮实测：授课章节/教学内容/授课方式/作业次数全错——因为这四列写在
        //   《课程结构明细表.xlsx》里，而档案只存章节骨架。档案一旦存在就把 xlsx 挡在门外，
        //   AI 只能自己编。档案是老师校对过的结论，原始素材是逐行的事实，两者不是替代关系。
        rawMaterialsText: (Array.isArray(notebook.courseMaterials)
              ? (() => {
                  // 2026-08-05 审计修复（分心类）：截断按拼接顺序发生，若课标恰好排在后面会被切掉，
                  //   而章节名正来自课标 —— 上传顺序不该决定提取质量。按权威度排序，
                  //   最能定章节的排最前，保证 40000 字上限下课标必然完整进入。
                  const RANK = { '课程标准': 0, '国家专业教学标准': 1, '人才培养方案': 2, '专业教学进程表': 3, '教材目录': 4, '教材原文': 5, '其他': 6 };
                  return [...notebook.courseMaterials]
                    .sort((a, b) => (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9))
                    .map((m) => ['【' + (m.kind || '素材') + '·' + (m.fileName || '') + '】', m.text || ''].join(String.fromCharCode(10)))
                    .join(String.fromCharCode(10, 10));
                })()
              : ''),
      };
      // 语境档案（若有）+ 原始素材全文 → 一起交给 service。
      // service 里的确定性覆盖要靠原始素材里的结构表逐行对齐。
      courseContext.referenceText = [courseContext.referenceText, courseContext.rawMaterialsText]
        .filter((t) => String(t || '').trim())
        .join(String.fromCharCode(10, 10));

      if (handoff) {
        courseContext.className = handoff.audience;
        courseContext.courseGoal = handoff.goal;
        Object.assign(courseContext, { totalHours: 1, hoursPerSession: 1, minutesPerHour: handoff.minutes });
        Object.assign(courseContext.units, { hoursPerSession: 1, minutesPerHour: handoff.minutes });
        // Only the approved brief travels with this short-course draft. The
        // archived article remains available for later source checks.
        courseContext.referenceText = prepHandoff.toReference(handoff);
        courseContext.rawMaterialsText = '';
      }

      // 调用 service
      const result = await scheduleSvc.generate({
        aiClient,
        courseName: payload.courseName || notebook.name || '课程',
        courseContext,
      });

      if (!result.success) {
        return result;
      }

      // 写入 artifact（type='schedule_table'，stage='schedule'，confirmed=false）
      const artifact = await db.createArtifact({
        notebookId,
        type: 'schedule_table',
        stage: 'schedule',
        title: `${courseContext.totalHours} 学时教学进度表`,
        content: result.data.schedule,
        confirmed: false,
        status: 'draft',
        metadata: {
          generatedBy: 'schedule.service',
          phase: 'phase-9',
          rowCount: result.data.schedule.schedule.length,
        },
      });

      await event?.__job?.setCheckpoint?.({ scheduleArtifactId: artifact.id });
      const illustration = await generateIllustration({ db, imageGeneratorService, artifact, event });
      await event?.__job?.setProgress?.({ step: 2, total: 2, text: illustration?.status === 'ready' ? '正文和配图已生成，待老师审阅' : '正文已保存，配图失败，可单独补图' });
      return {
        success: true,
        data: {
          notebookId,
          artifactId: artifact?.id,
          illustration,
          schedule: result.data.schedule,
          // 2026-08-05：篇名溯源校验结果透到界面——让老师看见"哪个篇名不是从你的素材来的"
          anchorCheck: result.data.anchorCheck || null,
          // 2026-08-06 硬门槛：课次标题改写 + 表头反编造清洗结果一并透到界面。
          //   此前这些只走 console.warn，老师看不见 → 36/36 标题被改写却一路放行。
          contentCheck: result.data.contentCheck || null,
          headerWarnings: result.data.headerWarnings || [],
          anchorBlocking: !!result.data.anchorBlocking,
          anchorRepairable: !!result.data.anchorRepairable,
          materialTableApplied: result.data.materialTableApplied || null,
          noMaterials: !!result.data.noMaterials,
        },
      };
    } catch (error) {
      console.error('[v2:generateSchedule] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 按原标题重排（2026-08-06 硬门槛配套）──────────────────────────────
  //   老师点红条上的【按原标题重排】时走这里。**全程不调 AI**：
  //   直接用正则从老师上传的原始文件里取回「第N次课 → 标题」和「篇名（N次课）」，
  //   覆盖被改写的行。为什么读原始文件而不读课程语境档案：
  //   档案里只有章节骨架，没有 36 条课次标题——真相在老师的文件里。
  ipcMain.handle('v2:repairScheduleAnchoring', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: '请先保存进度表再重排' };

      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const arts = await db.getArtifactsByNotebook(notebookId);
      const art = arts.find((a) => Number(a.id) === artifactId);
      if (!art || !art.content) return { success: false, error: '找不到要重排的进度表' };

      // 原始素材全文（老师上传的每一份，不截断——重排靠的就是原文）
      const rawText = (Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [])
        .map((m) => String(m?.text || m?.content || ''))
        .filter(Boolean)
        .join(String.fromCharCode(10, 10));
      if (!rawText.trim()) {
        return { success: false, error: '这门课没有可用的原始素材（请回到⓪课程资料上传课标/课程结构表后再试）' };
      }

      const svc = require('../../services/schedule.service');
      const { schedule: fixed, report } = svc.repairScheduleAnchoring(art.content, rawText);
      if (!report.lessonsFixed && !report.chaptersFixed) {
        return { success: false, error: '素材里没找到「第N次课 …」或「XX篇（N次课）」格式的原始标题，无法自动重排——请手动改或重新生成' };
      }
      const saved = await db.updateArtifact(artifactId, { content: fixed, status: 'draft', confirmed: false });
      return {
        success: true,
        data: {
          schedule: saved?.content || fixed,
          report,
          // 重排后再跑一次校验，结果直接回给界面（不再自说自话"已修好"）
          contentCheck: svc.verifyContentAnchoring(fixed.schedule, rawText),
          anchorCheck: svc.verifyChapterTitleAnchoring(fixed.schedule, rawText),
        },
      };
    } catch (error) {
      console.error('[v2:repairScheduleAnchoring] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 保存（老师手改后写回） ────────────────────────────────────────────
  ipcMain.handle('v2:saveSchedule', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      const artifactId = payload.artifactId ? Number(payload.artifactId) : null;
      const schedule = payload.schedule;

      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      if (payload.lessonEdit) {
        const data = await require('../../services/schedule-lesson-edit.service').editLesson(db, { notebookId, artifactId, lessonEdit: payload.lessonEdit });
        return { success: true, data };
      }
      if (payload.sourceReview) {
        const data = await require('../../services/blueprint-source-review.service').reviewSources(db, { notebookId, artifactId, sourceReview: payload.sourceReview });
        return { success: true, data };
      }
      if (!schedule || typeof schedule !== 'object') {
        return { success: false, error: 'schedule 内容为空或非对象' };
      }

      // 2026-05-15 老师反馈 4.1 加固：手编后必须走 normalize，避免老师删了字段后下游崩
      // 取 notebook 中的 teacher/className/totalHours 作为反编造断言的 ctx 输入
      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      const ctx = {
        courseName: notebook?.name || schedule.header?.courseName || '课程',
        teacher: notebook?.teacher || '',
        className: notebook?.className || notebook?.audience || '',
        school: notebook?.school || '',   // H14/T7：删'广州纺校'硬编码兜底
        semester: notebook?.semester || '',
        department: notebook?.department || '',
        textbook: notebook?.textbook || notebook?.teachingMaterials || '',
        totalHours: Number(notebook?.totalHours) || Number(schedule.header?.totalHours) || 0,  // T7
        // 2026-05-15 v4.1.4：手动保存时也带 hoursPerSession（含老数据从已存进度表读）
        hoursPerSession: Number(notebook?.hoursPerSession)
          || Number(schedule.header?.hoursPerSession)
          || 0,
        // T8（2026-05-17）：1 学时分钟数（老师按学校标准配，无兜底）
        minutesPerHour: Number(notebook?.minutesPerHour)
          || Number(schedule.header?.minutesPerHour)
          || 0,
      };
      const normalized = scheduleSvc.normalizeFromUserEdit(schedule, ctx);

      // 如有 artifactId，更新；否则新建 draft
      let artifact;
      if (artifactId && db.updateArtifact) {
        const current = await db.getArtifactById(artifactId);
        if (!current || current.type !== 'schedule_table' || Number(current.notebookId) !== notebookId || current.status === 'deleted') {
          return { success: false, error: '找不到本课程的教学进度表。' };
        }
        const plan = schedule.teachingPlan ?? current.content?.teachingPlan;
        if (plan) normalized.teachingPlan = teachingPlan.bindToSchedule(notebook.courseMaterials || [], normalized, plan);
        const metadata = { ...current.metadata };
        if (current.status === 'confirmed') {
          try {
            metadata.scheduleBeforeEdit = scheduleSvc.normalizeFromUserEdit(current.content, ctx);
            if (current.content.teachingPlan) metadata.scheduleBeforeEdit.teachingPlan = current.content.teachingPlan;
          }
          catch (_) { delete metadata.scheduleBeforeEdit; }
        }
        const { version } = require('../../services/artifact-revision.service');
        artifact = await db.updateArtifact(artifactId, {
          content: normalized, status: 'draft', metadata, ...(plan ? { confirmed: false } : {}),
        }, { expectedRevision: version(current) });
      } else {
        if (schedule.teachingPlan) normalized.teachingPlan = teachingPlan.bindToSchedule(notebook.courseMaterials || [], normalized, schedule.teachingPlan);
        artifact = await db.createArtifact({
          notebookId,
          type: 'schedule_table',
          stage: 'schedule',
          title: `${normalized.header?.totalHours || '?'} 学时教学进度表`,   // T7
          content: normalized,
          confirmed: false,
          status: 'draft',
          metadata: { source: 'manual-save', phase: 'phase-9', normalized: true },
        });
      }

      // P6 修复（2026-05-18）：默认场景（AI 自家生成 / 老师手编辑保存）不返回 importAudit
      //   原因：normalize 内部的 detectScheduleFieldGaps 把"AI 没显式返回的字段（已用默认值兜底）"也当成"缺失警告"，
      //   对老师造成困惑（"我表格里 method 明明有值'讲授'啊？"）
      //   仅 v2:validateScheduleJson（老师手动粘贴外部 AI 生成的 JSON）路径才需要 alias 兼容报告

      // 2026-08-27 F37（老师实测死锁）：保存后重算标题溯源校验并回传。
      //   此前校验只在"生成/重排"时算——老师手改好标题再保存，红条永远不消、
      //   「保存并确认」永远禁用，死锁。现在保存即复检，以最新内容为准。
      let contentCheck = null; let anchorCheck = null;
      try {
        const rawText = (Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [])
          .map((m) => String(m?.text || m?.content || '')).filter(Boolean).join(String.fromCharCode(10, 10));
        if (rawText.trim()) {
          contentCheck = scheduleSvc.verifyContentAnchoring(normalized.schedule, rawText);
          anchorCheck = scheduleSvc.verifyChapterTitleAnchoring(normalized.schedule, rawText);
        }
      } catch (e) { console.warn('[v2:saveSchedule] 保存后复检失败（不阻断保存）：' + e.message); }
      return {
        success: true,
        data: {
          notebookId,
          artifactId: artifact?.id,
          schedule: normalized,
          contentCheck,
          anchorCheck,
          // importAudit 已下线（不再误报）
        },
      };
    } catch (error) {
      console.error('[v2:saveSchedule] 异常：', error);
      // D1 修复（2026-07-13）：学时冲突拒存——带结构化明细回前端（供标红对应行）
      if (error.code === 'HOURS_CONFLICT') {
        return { success: false, error: error.message, hoursConflict: error.detail };
      }
      return { success: false, error: error.message };
    }
  });

  // ── 宽容解析进度表 JSON（供 UI 端"JSON 编辑模式"保存前预校验） ───────
  // 2026-05-15 新增：把宽容解析 + 行列错误定位放到主进程，供 V2App.handleSaveSchedule 用
  ipcMain.handle('v2:validateScheduleJson', async (event, payload = {}) => {
    try {
      const rawText = String(payload.jsonText || '');
      const result = scheduleSvc.tolerantParseSchedule(rawText);
      if (result.error) {
        return { success: false, error: result.error, line: result.line, column: result.column };
      }
      // 2026-05-15 v4.1.3：把 alias 兼容审计带回前端供 UI 显示
      return {
        success: true,
        data: result.data,
        repaired: !!result.repaired,
        aliasesUsed: result.aliasesUsed || [],
        importWarnings: result.importWarnings || [],
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // ── 确认（触发 stage 解锁） ─────────────────────────────────────────
  ipcMain.handle('v2:confirmSchedule', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);

      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      if (!Number.isFinite(artifactId) || artifactId <= 0) {
        return { success: false, error: 'artifactId 无效（请先保存进度表再确认）' };
      }

      if (!db.updateArtifact) {
        return { success: false, error: 'db.updateArtifact 不存在（数据库版本不兼容）' };
      }

      const current = typeof db.getArtifactById === 'function' ? await db.getArtifactById(artifactId) : null;
      if (typeof db.getArtifactById === 'function' && (!current || current.type !== 'schedule_table' || Number(current.notebookId) !== notebookId || current.status === 'deleted')) {
        return { success: false, error: '找不到本课程的教学进度表。' };
      }
      const { scheduleBeforeEdit, lessonEditPending, ...metadata } = current?.metadata || {};
      const { version } = require('../../services/artifact-revision.service');
      if (payload.version && (!current || payload.version !== version(current))) throw Error('进度表已变化，请刷新并审核最新版本后确认。');
      // Normalization regenerates audit timestamps, independent of teacher edits.
      const scheduleForComparison = ({ _stats, _fabricationAudit, _importAudit, ...value }) => ({
        ...value,
        schedule: value.schedule.map(({ durationMinutes, ...row }) => row),
      });
      let scopedLessons = null;
      let homeworkLessons = [];
      if (Array.isArray(scheduleBeforeEdit?.schedule) && Array.isArray(current?.content?.schedule) &&
          isDeepStrictEqual(scheduleForComparison(scheduleBeforeEdit), scheduleForComparison(current.content))) {
        scopedLessons = current.content.schedule.filter((row, index) =>
          row.durationMinutes !== scheduleBeforeEdit.schedule[index].durationMinutes).map(row => Number(row.session));
      } else if (Array.isArray(scheduleBeforeEdit?.schedule) && Array.isArray(current?.content?.schedule)) {
        const withoutHomework = value => ({
          ...scheduleForComparison(value),
          schedule: value.schedule.map(({ homework, ...row }) => row),
        });
        if (isDeepStrictEqual(withoutHomework(scheduleBeforeEdit), withoutHomework(current.content))) {
          scopedLessons = [];
          homeworkLessons = current.content.schedule.filter((row, index) =>
            row.homework !== scheduleBeforeEdit.schedule[index].homework).map(row => Number(row.session));
        }
      }

      if (scopedLessons === null && lessonEditPending && scheduleBeforeEdit) {
        const { changedLessonNumbers } = require('../../services/schedule-lesson-edit.service');
        scopedLessons = changedLessonNumbers(scheduleBeforeEdit, current.content);
      }
      const markHomework = async () => {
        if (!homeworkLessons.length) return;
        const { getArtifactLessonNumber } = require('../../v2/artifact-lesson');
        const affected = (await db.listArtifacts({ notebookId })).filter(item =>
          item.status !== 'deleted' && (item.stage === 'report' ||
            (item.stage === 'homework' && homeworkLessons.includes(getArtifactLessonNumber(item)))));
        for (const item of affected) {
          await db.updateArtifact(item.id, {
            dirty: true, dirtyReason: 'schedule-homework-count-changed', dirtyAt: new Date().toISOString(),
          }, { expectedRevision: version(item) });
        }
      };
      const confirm = async () => {
        if (current?.content?.teachingPlan) {
          const notebook = await db.getNotebookById(notebookId);
          require('../../services/blueprint-source-review.service').validateCourse(current,notebook.courseMaterials || []);
        }
        await markHomework();
        if (lessonEditPending && (scopedLessons === null || scopedLessons.length)) {
          await db.markDownstreamDirty(notebookId, 'schedule', 'schedule-confirmed', scopedLessons);
        }
        return await db.updateArtifact(artifactId, {
          ...(scheduleBeforeEdit || lessonEditPending ? { metadata } : {}),
          confirmed: true,
          status: 'confirmed',
          confirmedAt: new Date().toISOString(),
        }, current ? { expectedRevision: version(current) } : undefined);
      };
      const artifact = current?.content?.teachingPlan || lessonEditPending
        ? await withNotebookLock(db, notebookId, confirm)
        : await confirm();

      // v4.3.3 Codex #5：上游 schedule 改 → 整条下游链全标 dirty
      if (!lessonEditPending && typeof db.markDownstreamDirty === 'function' && (scopedLessons === null || scopedLessons.length)) {
        try { await db.markDownstreamDirty(notebookId, 'schedule', 'schedule-confirmed', scopedLessons); } catch (_) {}
      }

      // ══════════════════════════════════════════════════════════════════
      // 2026-08-06 修复：老师反馈「教学进度表状态完成，但是没有自动切换到教学设计环节」。
      //   原来这里只有一句注释「contracts.computeUnlockedStages 会基于新 artifact
      //   自然解锁 design 阶段」——**但从来没有人调用它**。
      //   后果是界面上两个数据源打架：
      //     · 阶段卡的「已完成」按 artifacts 现算（新鲜）→ 显示 ✓ 已完成
      //     · 阶段卡的「未解锁」读持久化的 workflowState.unlockedStages（陈旧）→ 03 仍是锁的
      //   老师看到的就是"完成了却进不去下一步"。
      //   quiz/homework 在 2026-05-30 codex 复审时补过这个调用，但没推广到其他阶段。
      //   （已核查：ppt/lecture 在 v2/runtime.js 内部有调，design 与本处同病，一并修。）
      // ══════════════════════════════════════════════════════════════════
      // 2026-08-08 确认即归档：成品自动写进备课空间对应阶段文件夹（失败不阻断确认，
      //   老师可稍后手动导出；磁盘文件是单向副本，删了不影响系统内产物）。
      try {
        const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
        archiveConfirmedArtifact({ db, notebookId, stage: 'schedule', artifactId: artifactId })
          .catch((e) => console.warn('[auto-archive] schedule 异步失败：' + e.message));
      } catch (e) { console.warn('[auto-archive] schedule 触发失败：' + e.message); }
      let nextWorkflow = null;
      if (typeof syncWorkflowStageAvailability === 'function') {
        try {
          nextWorkflow = await syncWorkflowStageAvailability(notebookId, { preferredStage: 'design' });
        } catch (e) {
          console.warn('[v2:confirmSchedule] 解锁状态重算失败：' + e.message);
        }
      }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'schedule', artifactId, channel: 'v2:confirmSchedule' });
      return {
        success: true,
        data: {
          notebookId,
          artifactId,
          confirmed: true,
          // 回给前端，界面可据此立即跳到教学设计，不必等下一次轮询
          workflowState: nextWorkflow,
          unlockedStages: nextWorkflow?.unlockedStages || null,
        },
      };
    } catch (error) {
      console.error('[v2:confirmSchedule] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 读取当前进度表 ──────────────────────────────────────────────────────
  ipcMain.handle('v2:getScheduleData', async (event, notebookId) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const id = Number(notebookId?.notebookId ?? notebookId);
      if (!Number.isFinite(id) || id <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      if (notebookId?.knowledgeCandidates === true) {
        const notebook = await db.getNotebookById(id);
        if (!notebook) return { success: false, error: '找不到本课程。' };
        const materials = notebook.courseMaterials || [];
        const draftIds = [...new Set(materials.map(material => Number(material.materialUnderstanding?.draftId)).filter(Number.isSafeInteger))];
        const drafts = await Promise.all(draftIds.map(async draftId => await db.getArtifactById(draftId)));
        return { success: true, data: teachingPlan.knowledgeCandidates(materials, drafts.filter(draft => Number(draft?.notebookId) === id)) };
      }
      if (notebookId?.knowledgeDraft) {
        const notebook = await db.getNotebookById(id);
        const artifact = await db.getArtifactById(Number(notebookId.artifactId));
        if (!notebook || !artifact || artifact.type !== 'schedule_table' ||
            Number(artifact.notebookId) !== id || artifact.status === 'deleted') {
          return { success: false, error: '请先保存本课程的教学进度表。' };
        }
        return { success: true, data: teachingPlan.draftFromSelections(notebook.courseMaterials || [], artifact.content, notebookId.knowledgeDraft) };
      }

      // 取最新的 schedule_table artifact
      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      const scheduleArtifacts = allArtifacts
        .filter((a) => a.type === 'schedule_table' && a.stage === 'schedule')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

      const latest = scheduleArtifacts[0] || null;

      // T6 修复（2026-05-17）：老数据加载时过一次 idempotent normalize
      //   场景：v4.1 时代存的 schedule.chapter='一（续）'，新版下游按 chapter 聚合会拆错。
      //   normalize 会自动拆出 chapterSub/chapterDisplay/补 _stats 等新字段，新数据无害。
      let scheduleContent = latest?.content || null;
      if (scheduleContent && typeof scheduleContent === 'object' && Array.isArray(scheduleContent.schedule)) {
        try {
          const nb = ensureNotebookWorkspaceState
            ? await ensureNotebookWorkspaceState(await db.getNotebookById(id))
            : await db.getNotebookById(id);
          const ctx = {
            courseName: nb?.name || scheduleContent.header?.courseName || '课程',
            teacher: nb?.teacher || '',
            className: nb?.className || nb?.audience || '',
            school: nb?.school || '',                       // T7：删"广州纺校"硬编码
            semester: nb?.semester || '',
            department: nb?.department || '',
            textbook: nb?.textbook || nb?.teachingMaterials || '',
            totalHours: Number(nb?.totalHours) || Number(scheduleContent.header?.totalHours) || 0,  // T7
            hoursPerSession: Number(nb?.hoursPerSession) || Number(scheduleContent.header?.hoursPerSession) || 0,
            minutesPerHour: Number(nb?.minutesPerHour) || Number(scheduleContent.header?.minutesPerHour) || 0,  // T8
          };
          const plan = scheduleContent.teachingPlan;
          scheduleContent = scheduleSvc.normalizeFromUserEdit(scheduleContent, ctx);
          if (plan) scheduleContent.teachingPlan = plan;
        } catch (e) {
          console.warn('[v2:getScheduleData] T6 normalize 失败（回退原数据，不阻塞）:', e.message);
        }
      }

      return {
        success: true,
        data: {
          notebookId: id,
          artifactId: latest?.id || null,
          schedule: scheduleContent,
          illustration: await readIllustration(db, latest),
          confirmed: latest?.confirmed || false,
          status: latest?.status || null,
          history: scheduleArtifacts.map((a) => ({
            id: a.id,
            confirmed: a.confirmed,
            status: a.status,
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          })),
        },
      };
    } catch (error) {
      console.error('[v2:getScheduleData] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 导出 Word ──────────────────────────────────────────────────────────
  ipcMain.handle('v2:exportScheduleWord', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(payload.notebookId);
      if (!Number.isFinite(id) || id <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      const notebook = await db.getNotebookById(id);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      // 取最新 schedule_table artifact
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      const latest = items.find((a) => a.type === 'schedule_table' && a.stage === 'schedule');
      if (!latest || !latest.content) {
        return { success: false, error: '尚未生成进度表，无法导出' };
      }

      const win = mainWindow || null;
      const picked = await dialog.showSaveDialog(win, {
        title: '导出教学进度表 Word',
        defaultPath: `${notebook.name || '课程'}-教学进度表.docx`,
        filters: [{ name: 'Word Document', extensions: ['docx'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };

      const requestedPath = picked.filePath.endsWith('.docx') ? picked.filePath : `${picked.filePath}.docx`;
      // T6 修复（2026-05-17）：导出前过一次 idempotent normalize（保护老 artifact 导出仍正确）
      let exportSchedule = latest.content;
      if (exportSchedule && typeof exportSchedule === 'object' && Array.isArray(exportSchedule.schedule)) {
        try {
          const ctx = {
            courseName: notebook?.name || exportSchedule.header?.courseName || '课程',
            teacher: notebook?.teacher || '',
            className: notebook?.className || notebook?.audience || '',
            school: notebook?.school || '',                  // T7
            semester: notebook?.semester || '',
            department: notebook?.department || '',
            textbook: notebook?.textbook || notebook?.teachingMaterials || '',
            totalHours: Number(notebook?.totalHours) || Number(exportSchedule.header?.totalHours) || 0,  // T7
            hoursPerSession: Number(notebook?.hoursPerSession) || Number(exportSchedule.header?.hoursPerSession) || 0,
            minutesPerHour: Number(notebook?.minutesPerHour) || Number(exportSchedule.header?.minutesPerHour) || 0,  // T8
          };
          exportSchedule = scheduleSvc.normalizeFromUserEdit(exportSchedule, ctx);
        } catch (e) {
          console.warn('[v2:exportScheduleWord] T6 normalize 失败（回退原数据，不阻塞）:', e.message);
        }
      }
      // 2026-08-22 目标被 Word 占用时 exportScheduleWord 会改名另存并返回实际路径
      const illustration = await readIllustration(db, latest);
      const outputPath = await exportScheduleWord({ schedule: exportSchedule, outputPath: requestedPath, illustrationPath: illustration?.status === 'ready' ? illustration.imagePath : null });
      const renamed = renameInfo(outputPath);

      // 写一条 export artifact，便于 ArtifactPanel 显示
      if (typeof db.createArtifact === 'function') {
        await db.createArtifact({
          notebookId: id,
          type: 'schedule_export_word',
          stage: 'schedule',
          title: `${notebook.name || '课程'}-教学进度表 Word 导出`,
          content: { filePath: outputPath },
          format: 'docx',
          status: 'exported',
          confirmed: true,
          storagePath: outputPath,
          previewText: path.basename(outputPath),
          sourceArtifactIds: [latest.id],
        });
      }

      return { success: true, data: { filePath: outputPath, renamed: renamed ? renamed.reason : null } };
    } catch (error) {
      console.error('[v2:exportScheduleWord] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 产出清单（2026-08-07）────────────────────────────────────────────
  //   老师实测发现：「课后作业实际上是 2 个」——他从结构表「作业次数」列数出来的。
  //   而批量是"每节产一份"，跑 9 节会产 9 份作业、7 份是废的。
  //   → 点批量**之前**就把"将产出什么"算清楚给老师看，数量以老师的表为准。
  ipcMain.handle('v2:buildDeliverableManifest', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const items = await db.getArtifactsByNotebook(notebookId);
      const sch = items
        .filter((a) => a.type === 'schedule_table' && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      const rows = (sch && sch.content && Array.isArray(sch.content.schedule)) ? sch.content.schedule : [];
      if (!rows.length) return { success: false, error: '还没有教学进度表，无法核算产出数量' };
      const mf = require('../../services/deliverable-manifest.service');
      const manifest = mf.build(rows, payload.lessonNumbers || []);
      return { success: true, data: { manifest, summary: mf.summarize(manifest) } };
    } catch (e) {
      console.error('[v2:buildDeliverableManifest]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register };
