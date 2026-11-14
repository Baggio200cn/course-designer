/**
 * IPC Handler 注册中心
 *
 * 使用方式：
 *   const { registerAll } = require('./ipc/_registry');
 *   registerAll(ipcMain, getDeps);
 *
 * getDeps 是一个惰性求值函数：() => { db, app, ...services, ...helpers }
 * 在 handler 实际被调用时（而非注册时）执行，确保 db 等资源已初始化。
 *
 * 迁移进度（Phase-5A）：
 *   [x] notebook.handlers.js  — 6 handlers（+notebook:update, notebook:generateResearch）
 *   [x] module.handlers.js    — 7 handlers
 *   [删] framework.handlers.js — v3 framework 已于 P1.3(2026-05-17) 整套下线，文件不存在（2026-08-07 更正：此前标 [x] 与事实不符）
 *   [x] course.handlers.js    — 6 handlers
 *   [x] lecture.handlers.js   — 4 handlers（含 script:generate* + quality:audit*）
 *   [删] v2/framework.handlers.js — 已随 v3 framework 下线，文件不存在
 *   [x] v2/lecture.handlers.js  — 3 handlers
 *   [x] v2/ppt.handlers.js      — 4 handlers
 *   [x] v2/video.handlers.js    — 7 handlers（含 workflow/artifact/event）
 *   [x] export.handlers.js    — 9 handlers（word/ppt/quiz/html/pbl/zip + knowledge-cards）
 *   [x] resource.handlers.js  — 11 handlers
 *   [x] media.handlers.js     — 9 handlers（含 v2:generateFrameworkInfographic + v2:generateDiagram + v2:getInfographicOptions）
 *   [x] prompt.handlers.js    — 8 handlers（legacy disabled，保留完整逻辑）
 *   [x] system.handlers.js    — 7 handlers（schedule/settings/util/workspace）
 *   [x] agent.handlers.js    — 2 handlers（agent:run, agent:getStatus）Phase-5C
 */

const notebookHandlers = require('./notebook.handlers');
const moduleHandlers = require('./module.handlers');
// P1.3 删除（2026-05-17）：v3 framework + 旧 lecture + Agent 自动模式整套下线
// const frameworkHandlers = require('./framework.handlers');     // v3 framework，已删
// const lectureHandlers = require('./lecture.handlers');         // 旧 script:* + quality:*，已删
// const v2FrameworkHandlers = require('./v2/framework.handlers'); // v2 framework，已删
// const agentHandlers = require('./agent.handlers');             // Agent 自动模式，已删
const courseHandlers = require('./course.handlers');
const v2WorkspaceHandlers = require('./v2/workspace.handlers');  // 2026-08-05：工作目录+批量导出
const v2ReviewHandlers = require('./v2/review.handlers');   // 2026-08-05：批量复核 + 否决台账
const v2RevisionHandlers = require('./v2/revision.handlers');
const v2MicroPlannerHandlers = require('./v2/micro-planner.handlers');
const v2MaterialHandlers = require('./v2/material.handlers'); // Phase-10：⓪ 课程资料（第 0 阶段）
const v2ScheduleHandlers = require('./v2/schedule.handlers'); // Phase-9 C-1：教学进度表
const v2DesignHandlers = require('./v2/design.handlers');     // Phase-9 C-2：教学设计
const v2LectureHandlers = require('./v2/lecture.handlers');
const v2PptHandlers = require('./v2/ppt.handlers');
const v2SlideGifHandlers = require('./v2/slide-gif.handlers');
const v2LecturePreparationHandlers = require('./v2/lecture-preparation.handlers');
const v2VideoHandlers = require('./v2/video.handlers');
const v2MicroVideoHandlers = require('./v2/micro-video.handlers'); // Phase-9 C-3：微课视频整套方案
const v2ReportHandlers = require('./v2/report.handlers');         // Phase-9 C-4：教学实施报告
const v2KnowledgeHandlers = require('./v2/knowledge.handlers');   // 2026-08-21 本体 v2 一期：知识层（素材标注/术语表/课程级事实）
const v2LessonHandlers = require('./v2/lesson.handlers');         // Phase-9 课堂讲稿（多节课）
const v2QuizHandlers = require('./v2/quiz.handlers');             // v4.3.3 Step 5 在线测验
const v2HomeworkHandlers = require('./v2/homework.handlers');     // v4.3.3 Step 6 课后作业
const v2SessionHandlers = require('./v2/session.handlers');       // 2026-05-16 v4.2.0 Phase A：会话上下文
const v2ReferenceHandlers = require('./v2/reference.handlers');
const v2BatchStepHandlers = require('./v2/batch-step.handlers');   // 2026-09-08：按节批量一节一张单（生成+落库+确认在服务器端）
const v2AutoPathHandlers = require('./v2/autopath.handlers');
const v2BatchRunHandlers = require('./v2/batch-run.handlers');
const v2LibraryCleanupHandlers = require('./v2/library-cleanup.handlers');   // 2026-10-04 课程库历史文件清理（老师选 A）
const v2ImageBatchRunHandlers = require('./v2/image-batch-run.handlers');   // 2026-09-27 服务端托管化第二块：配图运行单   // 2026-09-27 服务端托管化第一块：批量运行单   // v4.8 第②批：目标直达 · AI 自动铺路   // 2026-06：外部参考素材 AI 解读（人在环确认）
const v2ImportReplaceHandlers = require('./v2/import-replace.handlers');   // v4.8 第④批：导入替代生成（课件）
const v2CourseFlowHandlers = require('./v2/course-flow.handlers');        // 2026-09-29 课程会话重构 B1：会话账本 + 状态机
const v2NormPackHandlers = require('./v2/norm-pack.handlers');            // 2026-09-30 课程会话重构 C3：学校规范包选包 / 升级
const v2CourseBasisHandlers = require('./v2/course-basis.handlers');
const v2SchoolAssetsHandlers = require('./v2/school-assets.handlers');
const v2TeacherPrefsHandlers = require('./v2/teacher-prefs.handlers');    // 2026-09-30 课程会话重构 D1：老师偏好记忆（列表 / 增改停删）
const exportHandlers = require('./export.handlers');
const resourceHandlers = require('./resource.handlers');
const mediaHandlers = require('./media.handlers');
const promptHandlers = require('./prompt.handlers');
const systemHandlers = require('./system.handlers');
const workbenchHandlers = require('./workbench.handlers'); // Phase-7.7 A3: 教师日志

/**
 * 注册所有已迁移的 IPC handlers
 * @param {Electron.IpcMain} ipcMain
 * @param {Function} getDeps - 惰性依赖获取函数
 */
function registerAll(rawIpcMain, getDeps) {
  // v4.8：包一层把 channel→fn 记进 _invoke.HANDLERS，自动铺路在进程内按顺序调同一批 handler（不复制逻辑）
  const ipcMain = require('./_invoke').wrapIpcMain(rawIpcMain);
  notebookHandlers.register(ipcMain, getDeps);
  moduleHandlers.register(ipcMain, getDeps);
  courseHandlers.register(ipcMain, getDeps);
  // P1.3 删除（2026-05-17）：frameworkHandlers / lectureHandlers / v2FrameworkHandlers / agentHandlers 已下线
  v2WorkspaceHandlers.register(ipcMain, getDeps);  // 工作目录（老师本地成品归档）
  v2ReviewHandlers.register(ipcMain, getDeps);    // 批量复核（跨阶段）
  v2RevisionHandlers.register(ipcMain, getDeps);
  v2MicroPlannerHandlers.register(ipcMain, getDeps);
  v2MaterialHandlers.register(ipcMain, getDeps);  // ⓪ 课程资料（Phase-10 新起点）
  v2ScheduleHandlers.register(ipcMain, getDeps);  // ① 教学进度表
  v2DesignHandlers.register(ipcMain, getDeps);    // ② 教学设计
  v2PptHandlers.register(ipcMain, getDeps);       // ③ 课件生成
  v2SlideGifHandlers.register(ipcMain, getDeps);
  v2LecturePreparationHandlers.register(ipcMain, getDeps);
  v2LessonHandlers.register(ipcMain, getDeps);    // ④ 讲稿生成（多节课模型）
  v2LectureHandlers.register(ipcMain, getDeps);   // ④ 讲稿辅助（导入 / 基于 ppt 生成）
  v2QuizHandlers.register(ipcMain, getDeps);      // ⑤ 在线测验（v4.3.3 新增）
  v2HomeworkHandlers.register(ipcMain, getDeps);  // ⑥ 课后作业（v4.3.3 新增）
  v2MicroVideoHandlers.register(ipcMain, getDeps); // ⑦ 视频提示词
  v2VideoHandlers.register(ipcMain, getDeps);     // ⑦ 视频 seedance 实调
  v2ReportHandlers.register(ipcMain, getDeps);    // ⑧ 教学实施报告
  v2KnowledgeHandlers.register(ipcMain, getDeps); // 知识层（本体 v2 一期）
  v2SessionHandlers.register(ipcMain, getDeps);   // 会话上下文（跨 stage 实体绑定）
  v2ReferenceHandlers.register(ipcMain, getDeps); // 外部参考素材 AI 解读（人在环确认）
  v2AutoPathHandlers.register(ipcMain, getDeps);  // 目标直达 · AI 自动铺路（v4.8 第②批）
  v2BatchStepHandlers.register(ipcMain, getDeps);
  v2BatchRunHandlers.register(ipcMain, getDeps);
  v2LibraryCleanupHandlers.register(ipcMain, getDeps);   // 课程库历史文件 → 回收站 7 天 → 到期清空
  v2ImageBatchRunHandlers.register(ipcMain, getDeps);  // 配图批量 + 写回 + 合成 + 归档在服务器  // 批量整批登记到服务端（运行单在 Worker 里按节跑，断点续跑）  // 按节批量一节一张单（课件 / 讲稿 / 测验 / 作业）
  v2ImportReplaceHandlers.register(ipcMain, getDeps);  // 导入替代生成（v4.8 第④批）
  v2CourseFlowHandlers.register(ipcMain, getDeps);     // 课程会话（一门课 = 一个托管会话）
  v2NormPackHandlers.register(ipcMain, getDeps);       // 学校规范包（开课选包 / 升级）
  v2CourseBasisHandlers.register(ipcMain, getDeps);
  v2SchoolAssetsHandlers.register(ipcMain, getDeps);
  v2TeacherPrefsHandlers.register(ipcMain, getDeps);   // 老师偏好记忆（D1）
  exportHandlers.register(ipcMain, getDeps);
  resourceHandlers.register(ipcMain, getDeps);
  mediaHandlers.register(ipcMain, getDeps);
  promptHandlers.register(ipcMain, getDeps);
  systemHandlers.register(ipcMain, getDeps);
  workbenchHandlers.register(ipcMain, getDeps);   // 教师日志
}

module.exports = { registerAll };
