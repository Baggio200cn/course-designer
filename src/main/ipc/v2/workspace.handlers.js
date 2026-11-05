/**
 * v2 工作目录 handlers（2026-08-05）
 *
 * channel：
 *   v2:getWorkspaceRoot    读当前工作根目录（含默认值）
 *   v2:setWorkspaceRoot    老师自选目录（解 C 盘压力；顺带绕开 MSIX AppData 虚拟化）
 *   v2:pickWorkspaceRoot   弹目录选择框
 *   v2:openCourseFolder    在文件管理器里打开课程目录
 *   v2:batchExportStage    **批量导出某阶段全部节课到工作目录**
 *
 * batchExportStage 是老师这条要求的落点：
 *   「每个阶段测试完，要把真实的内容下载，我们进行审核修改，没问题后再进行下一阶段」
 *   —— 一次导出 23 份，文件名带补零序号（第01次课-…），文件管理器里天然按课次排序。
 */
const path = require('path');
const fs = require('fs');
const { dialog, shell } = require('../../host/electron');
const ws = require('../../services/workspace-dir.service');
const { exportDesignWord } = require('../../export/design-word');

function register(ipcMain, getDeps) {
  const okNb = async (db, id) => {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    return await db.getNotebookById(n);
  };

  ipcMain.handle('v2:getWorkspaceRoot', async () => {
    const { db } = getDeps();
    try {
      const root = await ws.getRoot(db);
      // 2026-08-06：把数据库真实路径一并回给界面。
      //   本次排障里反复在"到底哪个库"上失真（开发版曾落到 %APPDATA%\Electron，
      //   安装版在 %APPDATA%\驭课 Agent），我按错的库下过好几次结论。
      //   路径显示在界面上 = 老师一眼可读、我一问就知道，不用再靠猜。
      let dbPath = '';
      try {
        const { app } = require('../../host/electron');
        dbPath = require('path').join(app.getPath('userData'), 'course-designer-data.json');
      } catch (_) { /* 拿不到就留空，不影响主功能 */ }
      return { success: true, data: { root, isDefault: root === ws.defaultRoot(), defaultRoot: ws.defaultRoot(), dbPath } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:setWorkspaceRoot', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const root = await ws.setRoot(db, payload.root);
      return { success: true, data: { root } };
    } catch (e) { return { success: false, error: `设置失败：${e.message}` }; }
  });

  ipcMain.handle('v2:pickWorkspaceRoot', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      const r = await dialog.showOpenDialog(mainWindow || null, {
        title: '选择课程文件存放位置（建议放 D 盘等非系统盘）',
        defaultPath: await ws.getRoot(db),
        properties: ['openDirectory', 'createDirectory'],
      });
      // 2026-08-27 F34（electron API 全仓排查）：Web 替身的 showOpenDialog 恒返回取消
      //   → 此前点了无声无息。给 Web 用户可读解释而不是静默（桌面真取消不受影响：
      //   Web 场景 dialog 是替身且立即返回，桌面用户取消至少经历了真实弹窗）。
      if ((r.canceled || !r.filePaths?.length) && typeof process.env.YUKE_DATA_ROOT === 'string' && process.env.YUKE_DATA_ROOT) {
        return { success: false, error: 'Web 版的课程文件固定存放在云端您的账号目录（用「📦 下载课程库」取回本机），无需也无法选择本机文件夹——此设置仅桌面版可用。' };
      }
      if (r.canceled || !r.filePaths?.length) return { cancelled: true };
      const root = await ws.setRoot(db, r.filePaths[0]);
      return { success: true, data: { root } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:openCourseFolder', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const nb = await okNb(db, payload.notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const dir = payload.stage
        ? await ws.ensureStageDir({ db, courseName: nb.name, stage: payload.stage })
        : await ws.courseDir({ db, courseName: nb.name });
      await shell.openPath(dir);
      return { success: true, data: { dir } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 课程库"档案柜"（2026-08-08 画布式备课空间右栏）────────────────────
  //
  // 老师拍板方案A：整页都是投放区、丢到哪都进素材池——课程库**没有任何上传入口**，
  // 只做浏览/打开/定位/删除。数据按磁盘实况显示并与已确认产物对账：
  //   ✓已归档 / 外部文件（可转入素材池）/ 已确认但文件缺失（可重新归档）。
  //
  // 删除走回收站（shell.trashItem），不做永久删除——老师"随时删除"是日常操作，
  // 误删要能捞回来。路径守卫：只允许操作工作根目录内的文件。
  const insideRoot = async (db, p) => {
    const root = path.resolve(await ws.getRoot(db));
    const target = path.resolve(String(p || ''));
    return target.startsWith(root + path.sep) ? target : null;
  };

  ipcMain.handle('v2:listCourseLibrary', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const nb = await okNb(db, payload.notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const { listCourseLibrary } = require('../../services/auto-archive.service');
      const data = await listCourseLibrary({ db, notebookId: nb.id });
      if (data.error) return { success: false, error: data.error };
      return { success: true, data };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // 2026-08-27 F38（六项任务②收尾）：老师「token消耗与各环节耗时都没有看到」——
  //   耗时此前只算进第8阶段报告 dossier，tokens 只躺在 trace 日志里，工作流 UI 无处可见。
  //   本端点把两者按 8 阶段聚合，课程库面板直接展示。确定性计算，零 AI。
  ipcMain.handle('v2:courseStageStats', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const nb = await okNb(db, payload.notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const { computeStageDurations } = require('../../services/stage-duration.service');
      const dur = computeStageDurations(await db.getArtifactsByNotebook(nb.id));
      const { aggregateByNotebook } = require('../../api/trace');
      const ai = aggregateByNotebook(nb.id);
      const stages = dur.stages.map((s) => ({
        ...s,
        ai: ai.byStage[s.stage] || { calls: 0, fails: 0, ms: 0, tokensIn: 0, tokensOut: 0 },
      }));
      return {
        success: true,
        data: {
          stages,
          totalSpanMs: dur.totalSpanMs,
          totalSpanText: dur.totalSpanText,
          aiTotal: ai.total,
          aiOther: ai.byStage.other || null,
          // 口径如实标注（0.3 节纪律：不装全量）——轮转出去的旧 trace 不计入
          note: '耗时=产物时间戳日历跨度（含休息/隔天）；AI 用量=当前调用日志聚合',
        },
      };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:openLibraryFile', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const p = await insideRoot(db, payload.path);
      if (!p) return { success: false, error: '只能打开课程工作目录内的文件' };
      const err = await shell.openPath(p);
      return err ? { success: false, error: err } : { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:revealLibraryFile', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const p = await insideRoot(db, payload.path);
      if (!p) return { success: false, error: '只能定位课程工作目录内的文件' };
      shell.showItemInFolder(p);
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:deleteLibraryFile', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const p = await insideRoot(db, payload.path);
      if (!p) return { success: false, error: '只能删除课程工作目录内的文件' };
      if (!fs.existsSync(p)) return { success: false, error: '文件已不存在' };
      await shell.trashItem(p);   // 进回收站，可恢复
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:rearchiveArtifact', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
      const r = await archiveConfirmedArtifact({
        db,
        notebookId: Number(payload.notebookId),
        stage: String(payload.stage || ''),
        artifactId: Number(payload.artifactId),
      });
      return r.ok ? { success: true, data: { filePath: r.filePath } } : { success: false, error: r.error };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // 外部文件"一键转入素材池"：主进程只负责读出 base64，解析仍走 renderer 的
  // file-ingest 唯一实现（docx/pdf/xlsx…分发逻辑不复制第二份）
  ipcMain.handle('v2:readLibraryFileBase64', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const p = await insideRoot(db, payload.path);
      if (!p) return { success: false, error: '只能读取课程工作目录内的文件' };
      const st = fs.statSync(p);
      if (!st.isFile()) return { success: false, error: '不是文件' };
      if (st.size > 20 * 1024 * 1024) return { success: false, error: '超过 20MB，请先压缩或拆分' };
      return { success: true, data: { fileName: path.basename(p), base64: fs.readFileSync(p).toString('base64') } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 批量导出某阶段 ──────────────────────────────────────────
  //
  // 2026-08-06 推广到全部按节阶段。此前**只支持 design**，其余阶段一律返回
  //   「尚未接入」——而老师的工作流是「每个阶段测试完，要把真实的内容下载，
  //   我们进行审核修改，没问题后再进行下一阶段」。只有一个阶段能下载，工作流就是断的。
  //
  // 每个阶段的差异只有三件事：产物类型、导出函数、文件扩展名。抽成表驱动，
  //   新增阶段只加一行，不再复制粘贴一份导出循环（Phase-9 经验：同名副本多处定义 = 改一处漏一处）。
  // 2026-08-08：STAGE_EXPORT 唯一定义移至 auto-archive.service（确认即归档与批量导出
  //   共用同一张表，改一处即全生效）。批量导出仍只收按节阶段——课程级产物（进度表等）
  //   整门课就一份，走"确认即归档"，进批量循环反而会按 lessonNumber=0 生成怪文件名。
  const { STAGE_EXPORT: ARCHIVE_EXPORT } = require('../../services/auto-archive.service');
  const STAGE_EXPORT = Object.fromEntries(
    Object.entries(ARCHIVE_EXPORT).filter(([, spec]) => !spec.courseLevel)
  );

  ipcMain.handle('v2:batchExportStage', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (Object.hasOwn(payload,'selection')) {
        const data=await require('../../services/stage-selected-delivery.service').exportSelected(db,payload);
        return {success:true,data};
      }
      const nb = await okNb(db, payload.notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const stage = String(payload.stage || 'design');
      const spec = STAGE_EXPORT[stage];
      if (!spec) {
        return {
          success: false,
          error: `阶段「${stage}」不是按节产出的阶段，无法批量导出（可批量的：${Object.values(STAGE_EXPORT).map((s) => s.label).join('、')}）`,
        };
      }

      const items = await db.getArtifactsByNotebook(nb.id);
      const { getArtifactLessonNumber } = require('../../v2/artifact-lesson');

      // 每节取最新一份主产物（软删除的不算）
      const byLesson = new Map();
      for (const a of items) {
        if (a.type !== spec.type || a.status === 'deleted') continue;
        const ln = getArtifactLessonNumber(a);
        if (!ln) continue;
        const prev = byLesson.get(ln);
        if (!prev || new Date(a.updatedAt || a.createdAt) > new Date(prev.updatedAt || prev.createdAt)) {
          byLesson.set(ln, a);
        }
      }
      if (!byLesson.size) return { success: false, error: `没有可导出的${spec.label}` };

      const dir = await ws.ensureStageDir({ db, courseName: nb.name, stage });
      const results = [];
      const { expectedArchiveName } = require('../../services/auto-archive.service');
      for (const [lessonNumber, artifact] of [...byLesson.entries()].sort((a, b) => a[0] - b[0])) {
        // 2026-08-20 老师反馈「同一节出现两份 PPT」根修：批量导出与确认归档共用同一套命名
        //   （expectedArchiveName 的 topic 链含 lessonContext.topic——旧本地拼名缺这一环，
        //   ppt_outline 取不到主题就回退 artifact.title，产出"第0N次课-课程名-第N节-PPT页级框架"怪名，
        //   与归档的"第0N次课-主题"并存成两份）。同名 = 两条路径互相覆盖，每节永远一份。
        const fileName = expectedArchiveName({ nb, artifact, spec, lessonNumber });
        const outputPath = path.join(dir, fileName);
        try {
          await spec.run({ nb, artifact, outputPath, items, lessonNumber, db });
          results.push({ lessonNumber, fileName, ok: true });
        } catch (e) {
          // 单节失败不中断整批——老师宁可拿到 22/23 份 + 明确的失败清单，
          // 也不要因为第 3 节炸了就一份都没有
          results.push({ lessonNumber, fileName, ok: false, error: e.message });
        }
      }

      const done = results.filter((r) => r.ok).length;
      console.log(`[batchExportStage] ${stage}：导出 ${done}/${results.length} 份 → ${dir}`);
      return { success: true, data: { dir, total: results.length, done, stageLabel: spec.label, results } };
    } catch (e) {
      console.error('[v2:batchExportStage]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register };
