/**
 * auto-archive.service.js — 确认即归档（2026-08-08 新增）
 *
 * ── 立项（老师原话）────────────────────────────────────────────────────
 *   「在每个阶段，她确认合格文件，可以同时保存在建课空间里的对应的文件夹目录中吗？
 *     也可以随时删除，随时添加」
 *
 * 此前成品只在老师手动点「批量导出」时才落盘。现在：**每次点"确认"，
 * 该产物自动写进工作区对应阶段文件夹**（<root>/<课程名>/01-教学进度表…08-…）。
 *
 * ── 三条纪律 ──────────────────────────────────────────────────────────
 * 1. **归档失败绝不阻断确认**——确认是产物链上的关键动作，磁盘写入只是副本输出。
 *    失败记日志 + 回传 archiveError，界面提示"可稍后手动导出"。
 * 2. **归档是单向副本**：文件夹里的文件随便删随便加（普通 Windows 文件夹），
 *    删了不影响系统内产物，重新确认会再生成。**磁盘上的文件永远不会反向进产物链**
 *    ——外部文件走素材池或各阶段"导入"流程，不走这里（防 AI 吃自己生成的东西）。
 * 3. 导出规则与 workspace.handlers 的批量导出**同一张表**（本文件是唯一定义处，
 *    handlers 从这里 require）——Phase-9 经验 1：同名副本多处定义，改一处漏一处。
 */
const path = require('path');
const fs = require('fs');
const ws = require('./workspace-dir.service');

/** 各阶段的导出规则。新增阶段只加一行。 */
const STAGE_EXPORT = {
  design: {
    label: '教学设计',
    type: 'design_doc',
    ext: '.docx',
    run: async ({ nb, artifact, outputPath, items, lessonNumber }) => {
      const { exportDesignWord } = require('../export/design-word');
      const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
      const ig = items
        .filter((a) => a.type === 'design_infographic' && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
        .find((a) => getArtifactLessonNumber(a) === lessonNumber);
      await exportDesignWord({
        courseName: nb.name || '课程',
        design: artifact.content || {},
        outputPath,
        infographicPath: ig?.storagePath && fs.existsSync(ig.storagePath) ? ig.storagePath : null,
      });
    },
  },
  lecture: {
    label: '课堂讲稿',
    type: 'lecture_final',
    ext: '.docx',
    run: async ({ nb, artifact, outputPath, lessonNumber, db }) => {
      const { exportLectureWord } = require('../export/word');
      const c = artifact.content || {};
      // F92（2026-08-29 老师在交付包里发现「本节学时 8（理论 0 / 实践 0）」）：
      //   这条归档链路只传了 notebook，没挂节课元数据 → word.js 里 theoryH/practiceH
      //   全取 0，兜底逻辑把课程总学时（8）当成了本节学时，四份讲稿表头全错。
      //   同一个 bug 2026-08-18 在 v2:lessonExportWord 上修过一次，但没推广到本链路
      //   与 export.handlers.js —— 修一处不搜同类模式的老毛病（参见 F88）。
      //   节课学时的权威来源是产物 metadata（theoryHours/practiceHours 由进度表带下来）。
      await exportLectureWord({
        notebook: { ...nb, lessonMeta: { ...artifact.metadata, durationMinutes: await require('./lecture-cover.service').durationMinutes(db, artifact.notebookId || nb.id, lessonNumber) } },
        lectureTitle: c.title || c.topic || `第${lessonNumber}节课堂讲稿`,
        sourceArtifact: artifact,
        lectureScript: c.script || c.lectureScript || c.finalScript || c.content || c,
        coverImagePath: await require('./lecture-cover.service').resolve(db, artifact.notebookId || nb.id, lessonNumber, artifact),
        outputPath,
      });
    },
  },
  homework: {
    label: '课后作业',
    type: 'homework_set',
    ext: '.docx',
    run: async ({ nb, artifact, outputPath, lessonNumber }) => {
      const { exportHomeworkWord } = require('../export/homework-word');
      await exportHomeworkWord({
        homeworkSet: artifact.content || {},
        meta: { courseName: nb.name || '课程', lessonNumber },
        version: 'student',
        outputPath,
      });
    },
  },
  video: {
    label: '微课脚本',
    type: 'video_prompt',
    ext: '.docx',
    run: async ({ nb, artifact, outputPath, lessonNumber }) => {
      const { exportMicroVideoWord } = require('../export/micro-video-word');
      const c = artifact.content || {};
      await exportMicroVideoWord({
        microVideo: c.microVideo || c,
        outputPath,
        courseName: nb.name || '课程',
        lessonNumber,
        videoTopic: c.topic || c.videoTopic || '',
      });
    },
  },
  // 2026-08-22 老师「在线测验输出应该是 html 互动页面，现在输出的是 .md」：
  //   旧路走 exportQuiz(format:'md')，而它读的是 v1 的 coursePipeline.scenes 结构 —— v2 的
  //   quiz_set 内容是 { metadata, questions }，取不到任何题 → 每份归档都是 185 字节空壳
  //   （文件名还写着"N 题"）。改走单节手动导出同一个「课堂互动 HTML」导出器，唯一实现。
  quiz: {
    label: '在线测验',
    type: 'quiz_set',
    ext: '.html',
    run: async ({ nb, artifact, outputPath, lessonNumber }) => {
      const { exportQuizClassroomHtml } = require('../export/quiz-classroom-html');
      const content = artifact.content || {};
      const ln = Number(lessonNumber) || Number(artifact.metadata?.lessonNumber) || Number(content.metadata?.lessonNumber) || '';
      const topic = artifact.metadata?.topic || content.metadata?.topic || '';
      exportQuizClassroomHtml({
        quizSet: content,
        meta: { courseName: nb.name || '课程', lessonNumber: ln, topic },
        outputPath,
      });
    },
  },
  // 2026-08-08 教学课件归档（老师问「9个课件逐一确认后如何批量输出到指定目录」——
  //   接上本表后：单节确认自动落 03-教学课件；复核面板「全部导出」也可批量出全部节；
  //   存放根目录在「⚙ 存放位置」可改）
  ppt: {
    label: '教学课件',
    type: 'ppt_outline',
    ext: '.pptx',
    run: async ({ nb, artifact, outputPath, lessonNumber, db }) => {
      const { exportCoursePpt } = require('../export/ppt');
      const c = artifact.content || {};
      // 2026-08-20 老师反馈「输出了纯文本课件」根修：配图存在独立 ppt_page_image 产物里，
      //   outline 裸数据的 imagePath 可能为空——归档/批量导出必须先做读侧 join
      //   （与 app 预览/单节导出同一实现，2026-06-10 断链家族第 3 处接通）。
      const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');
      let pages = Array.isArray(c.pptPages) ? c.pptPages : [];
      if (db) pages = await attachPptPageImages(db, nb.id, pages, Number(lessonNumber) || 0);
      const ectx = require('./ppt-export-context.service');
      const lessonContext = ectx.lessonContextOf(artifact);
      const confirmedMedia=require('../export/ppt-media-readback').confirmed(artifact);
      await exportCoursePpt({
        confirmedReceipts:confirmedMedia?[confirmedMedia]:[],confirmedLesson:confirmedMedia?.lesson,
        courseTheme: require('../../shared/reference-theme').resolveReferenceTheme((await db.getWorkflowState(nb.id))?.pptExternalReferences),
        notebook: nb,
        lessonContext,
        pptOutline: c.pptOutline || '',
        pptPages: pages,
        templateKey: c.templateKey || 'reference',
        mainAccentColor: c.mainAccentColor || '',
        templateBackground: null,
        outputPath,
      });
    },
  },
  // 课程级（整门课一份）
  schedule: {
    label: '教学进度表',
    type: 'schedule_table',
    ext: '.docx',
    courseLevel: true,
    run: async ({ nb, artifact, outputPath, db }) => {
      const illustration = await require('./schedule-illustration.service').readIllustration(db, artifact);
      const { exportScheduleWord } = require('../export/schedule-word');
      await exportScheduleWord({
        courseName: nb.name || '课程',
        schedule: artifact.content || {},
        illustrationPath: illustration?.status === 'ready' ? illustration.imagePath : null,
        outputPath,
      });
    },
  },
};

/**
 * expectedArchiveName — 某产物归档时**应当**叫什么文件名。
 * 抽成独立函数，归档写盘与课程库对账（磁盘文件 ↔ 系统产物）共用同一套命名，
 * 否则改一处命名规则，对账立刻全错。
 */
function expectedArchiveName({ nb, artifact, spec, lessonNumber }) {
  if (spec.courseLevel) return `${nb.name || '课程'}-${spec.label}${spec.ext}`;
  const content = artifact.content || {};
  const topic = String(content?.lessonMeta?.topic || content?.lessonContext?.topic || content?.topic || content?.title || artifact.title || '').trim();
  const base = ws.lessonFileName({ lessonNumber, topic });
  return spec.ext === '.docx' ? base : base.replace(/\.docx$/i, spec.ext);
}

/**
 * archiveConfirmedArtifact — 老师确认某产物后，把成品写进工作区对应阶段文件夹。
 * 失败不抛（纪律 1），返回 { ok, filePath?, error? }。
 */
async function archiveConfirmedArtifact({ db, notebookId, stage, artifactId }) {
  try {
    const spec = STAGE_EXPORT[stage];
    if (!spec) return { ok: false, error: `阶段「${stage}」暂无归档规则` };
    const nb = await db.getNotebookById(Number(notebookId));
    if (!nb) return { ok: false, error: 'Notebook not found' };
    const items = await db.getArtifactsByNotebook(Number(notebookId));
    const artifact = items.find((a) => Number(a.id) === Number(artifactId));
    if (!artifact || !artifact.content) return { ok: false, error: '找不到要归档的产物' };

    const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
    const lessonNumber = spec.courseLevel ? 0 : (getArtifactLessonNumber(artifact) || 0);
    const dir = await ws.ensureStageDir({ db, courseName: nb.name, stage });
    const fileName = expectedArchiveName({ nb, artifact, spec, lessonNumber });
    const outputPath = path.join(dir, fileName);
    const newFile = !fs.existsSync(outputPath);
    await spec.run({ nb, artifact, outputPath, items, lessonNumber, db });
    if (db.kind === 'pg') {
      await require('../database/pg/client').transaction(async q => {
        await q(`
        INSERT INTO course_archive_files (tenant, notebook_id, storage_path, artifact_id, first_stored_at)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (tenant, notebook_id, storage_path) DO UPDATE SET artifact_id=EXCLUDED.artifact_id
      `, [db.tenant, Number(notebookId), outputPath, Number(artifactId), newFile ? new Date().toISOString() : null]);
        await q('DELETE FROM course_archive_download_receipts WHERE tenant=$1 AND storage_path=$2',
          [db.tenant, outputPath]);
      });
    }
    console.log(`[auto-archive] ${spec.label} 已归档 → ${outputPath}`);
    return { ok: true, filePath: outputPath };
  } catch (e) {
    console.warn(`[auto-archive] ${stage} 归档失败（不影响确认）：${e.message}`);
    return { ok: false, error: e.message };
  }
}

/** 课程库里各阶段目录的中文标签（与 ws.STAGE_DIR 序号一致，只是去掉序号前缀给界面用） */
const STAGE_LABELS = {
  material: '课程资料', schedule: '教学进度表', design: '教学设计', ppt: '教学课件',
  lecture: '课堂讲稿', quiz: '在线测验', homework: '课后作业', video: '微课视频', report: '教学实施报告',
};

/**
 * listCourseLibrary — 课程库"档案柜"视图的数据源：**按磁盘实况**逐阶段列文件，
 * 并与系统内已确认产物对账。
 *
 * 三种状态（对账结果）：
 *   · archived  ✓已确认归档 —— 文件名与某个已确认产物的预期归档名一致
 *   · external  外部文件 —— 目录里有、但不是系统归档出来的（老师自己放的），
 *                可"一键转入素材池"（走正常 ingest，不直接进产物链——纪律 2）
 *   · missing   已确认但文件缺失 —— 产物确认过、磁盘上却没有（老师删了/改名了），
 *                可"重新归档"再生成，删除不视为事故
 */
async function listCourseLibrary({ db, notebookId }) {
  const nb = await db.getNotebookById(Number(notebookId));
  if (!nb) return { error: 'Notebook not found' };
  const items = await db.getArtifactsByNotebook(Number(notebookId));
  const { getArtifactLessonNumber } = require('../v2/artifact-lesson');

  const downloadReceipts = new Map(), registered = new Map();
  if (db.kind === 'pg') {
    const { rows } = await require('../database/pg/client').query(`
      SELECT f.storage_path, f.artifact_id, r.last_sent_at FROM course_archive_files f
      LEFT JOIN course_archive_download_receipts r USING (tenant, notebook_id, storage_path)
      WHERE f.tenant=$1 AND f.notebook_id=$2
    `, [db.tenant, Number(notebookId)]);
    for (const row of rows) {
      registered.set(row.storage_path, Number(row.artifact_id));
      if(row.last_sent_at)downloadReceipts.set(row.storage_path, row.last_sent_at);
    }
  }

  const stages = [];
  for (const stage of Object.keys(ws.STAGE_DIR)) {
    const files = await ws.listStageFiles({ db, courseName: nb.name, stage });
    const spec = STAGE_EXPORT[stage];
    // A filename is a slot, not a revision. Old courses can have more than
    // one confirmed artifact with the same name. Resolve the registered owner.
    const expected = new Map();
    if (spec) {
      items
        .filter((a) => a.type === spec.type && a.confirmed && a.status !== 'deleted' && a.content)
        .forEach((a) => {
          const lessonNumber = spec.courseLevel ? 0 : (getArtifactLessonNumber(a) || 0);
          const name=expectedArchiveName({nb,artifact:a,spec,lessonNumber});
          if(!expected.has(name))expected.set(name,[]);
          expected.get(name).push(a);
        });
    }
    const fileRows=files.map(f=>{
      const matches=expected.get(f.name)||[];
      const id=registered.get(f.path);
      const owner=id!=null?matches.find(a=>Number(a.id)===id):matches.length===1?matches[0]:null;
      // Ambiguous legacy registrations stay visible. Never silently attach an
      // unverified old file to the current draft or reimport it as a new source.
      const stale=!owner&&(id!=null||matches.length>1);
      return {...f,archived:!!owner,versionPending:stale,
        lastSentAt:downloadReceipts.get(f.path)||null,artifactId:owner?.id||null,
        external:stage!=='material'&&!owner&&!stale};
    });
    const onDisk=new Set(fileRows.filter(f=>f.archived).map(f=>f.name));
    const uncertain=new Set(fileRows.filter(f=>f.versionPending).map(f=>f.name));
    const missing=[...expected.entries()].filter(([name])=>!onDisk.has(name))
      .map(([name,rows])=>({fileName:name,artifactId:rows[0].id,versionPending:uncertain.has(name)}));
    stages.push({
      stage,
      label: STAGE_LABELS[stage] || stage,
      dirName: ws.STAGE_DIR[stage],
      dir: path.join(await ws.getRoot(db), ws.safeName(nb.name, '未命名课程'), ws.STAGE_DIR[stage]),
      files: fileRows,
      missing,
    });
  }
  return { courseName: nb.name, stages };
}

module.exports = { STAGE_EXPORT, archiveConfirmedArtifact, expectedArchiveName, listCourseLibrary, STAGE_LABELS };
