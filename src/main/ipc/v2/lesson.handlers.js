/**
 * v2 课堂讲稿（多节课）handlers — v4.3.0 重构版
 *
 * 工作流（P1.1 重构 2026-05-17，已删 A/B/C 三稿）：
 *   ① v2:lessonGenerateDraft   → AI 直接出 1 份完整草稿
 *   ② 老师在 LectureStage 右栏改 → 改成意中所想的版本
 *   ③ v2:lessonGenerateFormal  → 基于改后稿 + 9 维度质量审核 → 出正式稿
 *
 * 处理的 channel：
 *   v2:lessonGenerateDraft    生成本节课 1 份完整草稿（无 ABC）
 *   v2:lessonGenerateFormal   基于老师改后的 priorDraft 出正式稿（含 retry-loop + reviewAndRevise）
 *   v2:lessonList             列出该笔记本所有节课讲稿
 *   v2:lessonSave             保存本节讲稿（手改后）
 *   v2:lessonConfirm          确认本节讲稿
 *   v2:lessonGet              读取单节课
 *   v2:lessonExportWord       导出本节讲稿 Word
 *
 * Artifact 设计：
 *   type='lecture_final', stage='lecture'
 *   metadata: { lessonNumber, topic, chapter, theoryHours, practiceHours, weekRange }
 *   content: { draftScript, priorDraft, finalScript, referenceMaterials, audit, qualityMeta }
 */

const path = require('path');
const { dialog } = require('../../host/electron');
// P1.1（2026-05-17）：abc-generator 已删除，统一走新流程
const { exportLectureWord } = require('../../export/word');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
// v4.3.3 codex 复审（2026-05-31）：去重/显示节次都用多来源解析，兼容导入讲稿（无 metadata.lessonNumber）
const { getArtifactLessonNumber, pickLatestArtifactByLesson } = require('../../v2/artifact-lesson');

// 簇B-1（2026-06 吕老师批量bug）：讲稿生成的源 design/ppt **按本节取**，不再取最新。
//   修法：复用 quiz/homework 已用的 pickLatestArtifactByLesson（含三级兜底：精确匹配→
//   无任何节次标注则回退最新(向后兼容单节/老数据)→有标注但不匹配返回 null）。
//   根治"批量做36个PPT后，讲稿只拿到最新一节PPT、课1-35讲稿错位"。
function pickDesignForLesson(items, lessonNumber) {
  const confirmedOnly = (Array.isArray(items) ? items : []).filter((a) => a && a.confirmed);
  const a = pickLatestArtifactByLesson(confirmedOnly, 'design_doc', 'design', lessonNumber);
  return a ? a.content : null;
}
function pickPptForLesson(items, lessonNumber) {
  return pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', lessonNumber);
}
// Phase-9（2026-05-10）：接入 B 方案阶段 1 的完整质量链路
//   - generateWithRetry：3 次自动重试 + 质量反馈注入（formal.builder fragment 9/10：五段式 + 课时连贯）
//   - reviewAndRevise：9 维度审核（含 referenceFusionDepth / fiveStepTransform / timelineConsistency）+ 自动修订
const { generateWithRetry } = require('../../agent/retry-loop');
const { reviewAndRevise } = require('../../services/review.service');
// 2026-09-28：五段法只用于广纺织课程——判定的唯一权威
const { isFivePhaseCourse, phaseTerm } = require('../../../shared/teaching-mode');

async function pickAiClient(payload, db) {
  const config = await resolveProviderConfig({ payload, db });
  return createAiClientByConfig(config);
}

function arr(v) { return Array.isArray(v) ? v : []; }

/**
 * 把节课元信息（主题/学时/章节/上游教学设计/进度表/素材）拼成 referenceContext 文本
 *
 * Phase-9（2026-05-10）质量升级（基于 codex 58/100 review 反馈）：
 *   ① 反虚构数据硬约束：禁止编造销量/点赞/产品性能/达人数等具体数字
 *   ② 素材落地结构化：每个素材包装为「教师动作 + 学生提取项」
 *   ③ 5 段法时长约束：单段 ≤ 30 分钟（防止"144分钟堆一个模块"）
 *   ④ 评价标准 10 分制（与素材一致，不要 100 分）
 *   ⑤ 减少 AI 套话约束（不要"评价你们学得好不好不是 X 而是 Y"格式）
 */
// T8 修复（2026-05-17）：新增 minutesPerHour 参数，1 学时换算分钟数由老师配置传入，无兜底
// 2026-08-21 本体 v2 一期（INV8）：课程级事实块——讲稿 draft/formal 共用，考核/平台/身份/下节主题只许引用
function courseFactsTextFor(nb, lessonNumber, artifacts = []) {
  // 三期：带上其他节讲稿 → 注入"已用开场句禁复用"（审计：第4/8节开场相同）
  try { return require('../../services/knowledge-graph.service').contextInjectionText(nb, Number(lessonNumber) || 0, { artifacts, stage: 'lecture' }); } catch (_) { return ''; }
}

// 2026-09-28：fivePhase = 本课程是否用五段法（广纺织），由调用方用 shared/teaching-mode 判定后传入；
//   不传（undefined）按非五段处理——五段时长建议只给广纺织课程，不强加给别的学校。
function buildLessonContextText({ lessonMeta, scheduleData, designData, referenceMaterials, courseName, minutesPerHour, fivePhase = false }) {
  if (!minutesPerHour || minutesPerHour <= 0) {
    throw new Error('buildLessonContextText: 缺少 minutesPerHour（请到「⓪ 备课空间 → 课程基本信息」填学校的"1 学时分钟数"）');
  }
  const lines = [];

  // ═══ 本节范围 ═══
  lines.push('## 本节课范围（重要约束）');
  lines.push(`课程：${courseName}`);
  lines.push(`本节课次：第 ${lessonMeta.lessonNumber || 1} 节`);
  lines.push(`本节主题：${lessonMeta.topic || '（未指定）'}`);
  if (lessonMeta.chapter) lines.push(`对应章节：${lessonMeta.chapter}`);
  if (lessonMeta.weekRange) lines.push(`周次范围：${lessonMeta.weekRange}`);
  const totalLessonMinutes = ((lessonMeta.theoryHours || 0) + (lessonMeta.practiceHours || 0)) * minutesPerHour;  // T8
  lines.push(`本节学时：理论 ${lessonMeta.theoryHours || 0} + 实践 ${lessonMeta.practiceHours || 0} = ${(lessonMeta.theoryHours || 0) + (lessonMeta.practiceHours || 0)} 学时（约 ${totalLessonMinutes} 分钟）`);
  lines.push('⚠ 本讲稿仅覆盖本节课内容（≤4 学时），不要写整门课。');
  if ((lessonMeta.theoryHours || 0) > 0 && (lessonMeta.practiceHours || 0) > 0) {
    lines.push('⚠ 本节分为「理论 + 实践」两段，讲稿要明确区分理论讲授和实操演练。');
  }
  lines.push('');

  // ═══ 反虚构硬约束（codex review 反馈点 ① 关键修复） ═══
  lines.push('## 🚫 数据真实性硬约束（违反任意一条都视为不合格）');
  lines.push('');
  lines.push('**禁止编造以下任何"具体数字"——除非素材里有出处可核验**：');
  lines.push('  ❌ 销量数据（如"销量 18 万件""GMV 620 万"）');
  lines.push('  ❌ 社交平台互动数据（如"小红书 12W 赞""抖音播放量 50 万"）');
  lines.push('  ❌ 产品性能数据（如"保暖性提高 40%""重量减轻 1/3"）');
  lines.push('  ❌ KOL/达人数量（如"对接 50 个腰部达人""官方发 10 条笔记"）');
  lines.push('  ❌ 调研问卷比例（如"85% 学生认为..."这种没有出处的统计）');
  lines.push('  ❌ 软件版本号（如"XMind 2024"——AI 不知道当下确切版本）');
  lines.push('  ❌ 模板/页面具体名称（如"Canva 搜「服装传播思维导图」"——可能搜不到）');
  lines.push('');
  lines.push('**正确做法**：');
  lines.push('  ✅ 模拟品牌示例 → 标注"以下为教学样例数据"，不写具体数字');
  lines.push('  ✅ 真实品牌引用 → 必须明确"投影 [素材名] 引导学生提取以下项目"，不替学生编结论');
  lines.push('  ✅ 工具操作 → 写"打开 XMind / ProcessOn 等任一思维导图工具"，不绑死版本');
  lines.push('');
  lines.push('**矛盾禁止**：模拟品牌（UR 风格）配真实战绩数据（GMV 620 万）= 严重错误');
  lines.push('');
  // ═══ 2026-08-18 反编造第二战场（第4节真实产物审计立项 · 五步实验变量）═══
  lines.push('**事故代价/权重类数字同样禁编（2026-08-18 真实翻车句，严禁重演）**：');
  lines.push('  ❌ 事故损失金额：素材只写"查了两周才发现"，翻车稿却写"排查了整整2周才修好，损失几十万"——');
  lines.push('     "几十万"是编造的。素材没写损失金额，就只讲素材里真实的后果（原始证据没了、客户投诉），不许补金额。');
  lines.push('  ✅ 考核权重百分比：以【教学设计】assessment 里的权重为准（设计写了 30/45/25 就照写）；');
  lines.push('     设计没写权重时只讲考核维度，数字位置说"权重以老师课堂公布为准"，不许自己编一套百分比。');
  lines.push('  ❌ 提交平台名：只许用素材/教学设计里出现的平台名，且全文只用一个；上游没写就说"课程指定平台"。');
  lines.push('     （翻车稿同一份里一会儿"学习通"一会儿"课程实训平台"，后者是编的。）');
  lines.push('');
  lines.push('**引用忠实铁律（〔来源〕标注不是护身符）**：');
  lines.push('  ❌ 〔来源：文件·第N段〕后面的内容必须是**该段落本身的口语化转述**——严禁把素材里没有的数字/结论');
  lines.push('     挂在真实引用后面冒充有据（翻车稿把编造的"损失几十万"挂在〔来源：…第101段〕后，该段根本没提金额）。');
  lines.push('  ❌ 案例细节禁改写：素材案例的事实链必须原样保留，只做口语化。翻车稿把素材案例');
  lines.push('     "函数名只写测量，却偷偷把图裁掉存档→原始证据没了→客户投诉"改写成"偷偷触发报警"——细节漂移=编造。');
  lines.push('  ✅ 素材案例越原样越有力：保留原案例的函数名/现象/后果链（这些具体细节正是讲稿的价值所在）。');
  lines.push('');

  // ═══ 减少 AI 套话约束（codex review 反馈点 ④） ═══
  lines.push('## ✍ 表达自然度约束');
  lines.push('  ❌ 不要用"评价你们学得好不好，不是看 X 而是看 Y"这种 AI 模板对仗句式');
  lines.push('  ❌ 不要用"这一节课不是停留在概念识记上，而是要..."这种系统化套话');
  lines.push('  ✅ 开场用老师能直接说出口的口语：例如"今天我们做一件事——把脑子里关于服装传播的零散想法，画成一张能看懂的图"');
  lines.push('  ✅ 教师讲述要像现场真人讲课，可以有停顿/反问/具体例子');
  lines.push('');

  // ═══ 5 段法时长约束（codex review 反馈点 ③） ═══
  //   2026-09-28：五段时长建议只对广纺织（五段法课程）；其它课程按教学设计里各环节的时长展开
  lines.push('## ⏱ 课中模块时长约束');
  if (fivePhase) {
    lines.push(`本节总时长 ${totalLessonMinutes} 分钟，必须按 5 段法拆分（每段时长建议）：`);
    if (totalLessonMinutes >= 160) {
      lines.push('  - 导入新课：15-20 分钟');
      lines.push('  - 知识讲授：35-45 分钟（可拆 2 个子模块，每子模块 ≤ 25 分钟）');
      lines.push('  - 实操练习：60-80 分钟（可拆 2-3 轮，每轮 ≤ 30 分钟 + 中间穿插点评）');
      lines.push('  - 互查反馈：20-25 分钟');
      lines.push('  - 总结升华：10-15 分钟');
    } else {
      lines.push('  - 导入新课：10 分钟左右');
      lines.push('  - 知识讲授：20-25 分钟');
      lines.push('  - 实操练习：30-40 分钟');
      lines.push('  - 互查反馈：15 分钟');
      lines.push('  - 总结升华：5-10 分钟');
    }
  } else {
    lines.push(`本节总时长 ${totalLessonMinutes} 分钟，按教学设计里的各环节时长展开（环节名与顺序以教学设计为准，不要改成固定的分段模板）：`);
    const _flexPhases = arr(designData?.inClass?.phases);
    if (_flexPhases.length) {
      _flexPhases.forEach((p) => lines.push(`  - ${p.phase || '（未命名环节）'}：${p.duration || '—'}`));
    } else {
      lines.push('  - （教学设计暂无环节时长——请按本节内容合理分配，各段合计 = 本节总时长）');
    }
  }
  lines.push('  ⚠ 单段时长**绝对不能超过 30 分钟连续讲述**，超过必须拆分（学生注意力极限）');
  lines.push('');

  // ═══ 评价标准 10 分制约束（codex review 反馈点 ⑥） ═══
  lines.push('## 📊 评价标准格式约束');
  lines.push('  ✅ 互查/评分一律使用 **10 分制**（与教学设计的考核权重维度一致）');
  lines.push('  ❌ 不要写"满分 100""得 80 分"这种百分制');
  lines.push('  ✅ 评分维度建议 3-5 项，每项简短可观察（如"传播主体明确" "5W 完整性" "图层清晰" "评价依据具体"）');
  lines.push('');

  // ═══ 教学设计上下游 ═══
  if (designData) {
    lines.push('## 整门课教学设计要点（从教学设计阶段继承）');
    const obj = designData.teachingObjectives || {};
    if (arr(obj.knowledge).length) lines.push(`知识目标：${arr(obj.knowledge).join(' / ')}`);
    if (arr(obj.skill).length) lines.push(`技能目标：${arr(obj.skill).join(' / ')}`);
    if (arr(obj.emotion).length) lines.push(`素养目标：${arr(obj.emotion).join(' / ')}`);
    if (arr(designData.keyPoints).length) lines.push(`整门课重点：${arr(designData.keyPoints).join(' / ')}`);
    const phases = arr(designData.inClass?.phases);
    if (fivePhase && phases.length === 5) {
      lines.push(`5 段法参考：${phases.map((p) => `${p.phase}(${p.duration || '—'})`).join(' → ')}`);
    } else if (!fivePhase && phases.length) {
      lines.push(`教学环节参考：${phases.map((p) => `${p.phase}(${p.duration || '—'})`).join(' → ')}`);
    }
    lines.push('');
  }

  if (scheduleData?.schedule?.length) {
    const matchedRow = scheduleData.schedule.find(
      (r) => String(r.chapter || '').trim() === String(lessonMeta.chapter || '').trim()
    );
    if (matchedRow) {
      lines.push('## 教学进度表中本节内容定位');
      lines.push(`第 ${matchedRow.week} 周 / 第 ${matchedRow.session} 课次：${matchedRow.content || ''}`);
      // 2026-05-15：把进度表行的学时数也带入上下文（防讲稿用错时长）
      if (matchedRow.hours) lines.push(`本课次学时：${matchedRow.hours} 学时（约 ${matchedRow.hours * minutesPerHour} 分钟）`);  // T8
      if (matchedRow.method) lines.push(`授课方式：${matchedRow.method}`);
      lines.push('');
    }
  }

  // ═══ 素材结构化（codex review 反馈点 ② 关键修复） ═══
  if (arr(referenceMaterials).length) {
    lines.push('## 📂 老师提供的本节素材（必须每条都"落地"——给出教师动作 + 学生提取项）');
    lines.push('');
    lines.push('**落地标准**：素材不能只在文中"被提及名字"——必须明确告诉教师：');
    lines.push('  1. **投影哪个页面/段落**（不能写"打开 Canva 看看"，要写"投影 Canva 思维导图模板页面截图"）');
    lines.push('  2. **学生提取什么具体项目**（如"传播主体 / 内容 / 受众 / 渠道 / 效果" 5W 项）');
    lines.push('  3. **如何组织观察讨论**（如"两人一组对照填空 → 5 分钟"）');
    lines.push('');
    referenceMaterials.forEach((m, i) => {
      const head = m.kind === 'url' ? `🔗 URL：${m.url || ''}`
                : m.kind === 'file' ? `📎 文件：${m.filename || ''}`
                : '📝 老师粘贴文本';
      lines.push(`### 【素材 ${i + 1}】${head}`);
      const content = (m.content || '').slice(0, 2000);
      if (content) {
        lines.push('内容摘要：');
        lines.push(content);
      }
      // 给 AI 一个落地引导问句
      lines.push('');
      lines.push(`⚠ 在讲稿中必须明确：教师如何用这条素材？学生从中提取什么？`);
      lines.push('');
    });
    lines.push('**反例**（违反落地标准的写法，绝对禁止）：');
    lines.push('  ❌ "结合大英百科里的拉斯韦尔模型，我们来理解 5W 框架" ← 没说投影哪一页');
    lines.push('  ❌ "可以看一下 Canva 的模板" ← 没说看哪个模板/提取什么');
    lines.push('  ❌ "李宁年报里写得很详细" ← 没说翻到哪一页/提取哪些字段');
  }

  return lines.join('\n');
}

/** 取最新 confirmed 的 design / schedule / ppt 数据（v4.3.0 D6.1）*/
function pickConfirmedDesign(items) {
  return items
    .filter((a) => a.type === 'design_doc' && a.stage === 'design' && a.confirmed)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0]?.content || null;
}
function pickConfirmedSchedule(items) {
  return items
    .filter((a) => a.type === 'schedule_table' && a.stage === 'schedule' && a.confirmed)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0]?.content || null;
}
// 老师反馈(2026-06-01)：app 内生成的讲稿正文无"第N节·主题·课堂讲稿"标题，metadata.topic 解析为空
//   → 下拉/测验显示"第N节·未命名"。兜底：从进度表对应节次的教学内容取主题（每节进度表都有 content，最可靠）。
function pickLatestSchedule(items) {
  const list = items.filter((a) => a.type === 'schedule_table' && a.stage === 'schedule')
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  return (list.find((a) => a.confirmed) || list[0])?.content || null;
}
function resolveTopicFromSchedule(scheduleContent, lessonNumber) {
  const ln = Number(lessonNumber) || 0;
  if (!ln || !scheduleContent) return '';
  const rows = Array.isArray(scheduleContent.schedule) ? scheduleContent.schedule : [];
  if (!rows.length) return '';
  const row = rows.find((r) => Number(r.session) === ln) || rows[ln - 1];
  if (!row) return '';
  // 取教学内容当主题，去掉"实训N：""第N节·"等前缀，截断到合理标题长度
  let t = String(row.content || '').trim()
    .replace(/^实训\s*\d*\s*[:：]\s*/, '')
    .replace(/^第?\s*\d+\s*[节讲课]\s*[·:：]?\s*/, '')
    .trim();
  return t.slice(0, 30);
}
// D6.1 新增：取最新（可未 confirmed）的 ppt outline 作为讲稿的**主骨架**
function pickLatestPptOutline(items) {
  return items
    .filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt')
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0]?.content || null;
}
// D6.1 新增：把 PPT pages 序列化成讲稿可用的"页级骨架文本"
function serializePptPagesForLecture(pptOutline, minutesPerHour, lessonHours) {
  if (!pptOutline) return null;
  const pages = Array.isArray(pptOutline.pages) ? pptOutline.pages : [];
  if (pages.length === 0) return null;
  const totalMinutes = lessonHours * minutesPerHour;
  const avgMinutesPerPage = (totalMinutes / pages.length).toFixed(1);
  const lines = [
    `═══ PPT 主骨架（${pages.length} 页 · 每页 ≈ ${avgMinutesPerPage} 分钟 · 是讲稿口播的**核心节奏**）═══`,
    '',
    '⚠ 铁律：讲稿必须以每页 PPT 为口播段落骨架，依次展开。',
    '   - 每页 PPT 对应一段教师口播（开场词 → 要点讲解 → 过渡到下一页）',
    '   - 口播必须扣住页面 title / keyContent / 配图 / 数据点',
    '',
  ];
  pages.forEach((p) => {
    const keyContent = Array.isArray(p.keyContent) ? p.keyContent.filter(Boolean).join('  /  ')
      : String(p.keyContent || '').split('\n').filter(Boolean).join('  /  ');
    lines.push(`▶ P${p.pageNumber} · 【${p.pageType || '内容'}】《${p.title || '未命名'}》${p.subtitle ? '（' + p.subtitle + '）' : ''}`);
    if (keyContent) lines.push(`  要点：${keyContent.slice(0, 200)}`);
    if (p.speakerNotes) lines.push(`  演讲备注：${String(p.speakerNotes).slice(0, 150)}`);
    if (p.dataPoint) lines.push(`  数据点：${String(p.dataPoint).slice(0, 100)}`);
    if (p.interactionPrompt) lines.push(`  互动提示：${String(p.interactionPrompt).slice(0, 100)}`);
    lines.push('');
  });
  return lines.join('\n');
}

function register(ipcMain, getDeps) {
  // 2026-05-16 v4.1.4 新增：从 title 反推修复 metadata
  //   场景：早期 bug 导致 metadata.lessonNumber/topic/theoryHours 被空表单冲掉，
  //   但 artifact.title 保留了拼接字符串"第 N 节·主题（X学时）"，可以反向解析重建 metadata。
  //   仅用于"已存在 title 但 metadata 异常"的情况。
  ipcMain.handle('v2:lessonRepairMetaFromTitle', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      const lessonId = Number(payload.lessonId);
      if (!Number.isFinite(notebookId) || !Number.isFinite(lessonId)) {
        return { success: false, error: 'notebookId / lessonId 无效' };
      }
      const items = await db.listArtifacts({ notebookId });
      const target = items.find((a) => Number(a.id) === lessonId);
      if (!target) return { success: false, error: '未找到该 artifact' };

      const title = String(target.title || '');
      // 匹配 "第 N 节·主题（X学时）" 或 "第 N 节·主题（X 学时）"
      const m = title.match(/第\s*(\d+)\s*节·(.+?)（(\d+(?:\.\d+)?)\s*学时）/);
      if (!m) {
        return { success: false, error: `title 无法解析：${title}` };
      }
      const lessonNumber = Number(m[1]) || 1;
      const topic = m[2].trim();
      const totalHrs = Number(m[3]) || 0;
      // 学时拆分：现有 metadata 优先；否则均分理论/实践（向下取整 + 余数给理论）
      const oldMeta = target.metadata || {};
      const theoryHours = Number(oldMeta.theoryHours) > 0
        ? Number(oldMeta.theoryHours)
        : Math.ceil(totalHrs / 2);
      const practiceHours = Number(oldMeta.practiceHours) > 0
        ? Number(oldMeta.practiceHours)
        : Math.max(0, totalHrs - theoryHours);

      const merged = {
        ...oldMeta,
        lessonNumber: Number(oldMeta.lessonNumber) > 0 ? Number(oldMeta.lessonNumber) : lessonNumber,
        topic: String(oldMeta.topic || '').trim() || topic,
        theoryHours,
        practiceHours,
        chapter: String(oldMeta.chapter || '').trim(),
        weekRange: String(oldMeta.weekRange || '').trim(),
        phase: 'phase-9',
        source: 'v2:lessonRepairMetaFromTitle',
      };
      await db.updateArtifact(lessonId, { metadata: merged });
      return { success: true, data: { metadata: merged } };
    } catch (e) {
      console.error('[v2:lessonRepairMetaFromTitle] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 列出该笔记本的所有节课（按 lessonNumber 升序）─────────────────
  ipcMain.handle('v2:lessonList', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      const rawLessons = items
        // 老师反馈（2026-05-31 二轮）：软删除的讲稿不进列表（status='deleted'）
        .filter((a) => a.type === 'lecture_final' && a.stage === 'lecture' && a.status !== 'deleted')
        // 2026-05-15 v4.1.4 T1：多键排序，与 v2:listDesignLessons 对齐
        //   1) lessonNumber  2) subNumber  3) chapter  4) createdAt
        .sort((a, b) => {
          const lnDiff = (Number(a.metadata?.lessonNumber) || 0) - (Number(b.metadata?.lessonNumber) || 0);
          if (lnDiff !== 0) return lnDiff;
          const snDiff = (Number(a.metadata?.subNumber) || 0) - (Number(b.metadata?.subNumber) || 0);
          if (snDiff !== 0) return snDiff;
          const chDiff = String(a.metadata?.chapter || '').localeCompare(String(b.metadata?.chapter || ''), 'zh');
          if (chDiff !== 0) return chDiff;
          const ta = new Date(a.createdAt || 0).getTime() || 0;
          const tb = new Date(b.createdAt || 0).getTime() || 0;
          return ta - tb;
        });
      // v4.3.3 老师反馈（2026-05-31）：同一节次可能有多份讲稿（重复生成）→ 下拉去重，每组只保留最新一份。
      // v4.3.3 codex 复审（2026-05-31）：节次号用 getArtifactLessonNumber 多来源解析（兼容导入讲稿无
      //   metadata.lessonNumber、节次在 content.lessonMeta/lessonContext 的情况）；解析不到节次时**不合并**，
      //   用 artifact id 保底（每条独立），避免把不同导入讲稿全归到 0-0 误删。
      const resolvedLn = (a) => {
        const ln = getArtifactLessonNumber(a);
        return Number.isFinite(Number(ln)) && Number(ln) > 0 ? Number(ln) : null;
      };
      const byKey = new Map();
      for (const a of rawLessons) {
        const ln = resolvedLn(a);
        const key = ln != null ? `${ln}-${Number(a.metadata?.subNumber) || 0}` : `id:${a.id}`;
        const prev = byKey.get(key);
        const at = new Date(a.updatedAt || a.createdAt || 0).getTime() || 0;
        const pat = prev ? (new Date(prev.updatedAt || prev.createdAt || 0).getTime() || 0) : -1;
        if (!prev || at >= pat) byKey.set(key, a);
      }
      const lessons = Array.from(byKey.values()).sort((a, b) =>
        ((resolvedLn(a) || 0) - (resolvedLn(b) || 0)) ||
        ((Number(a.metadata?.subNumber) || 0) - (Number(b.metadata?.subNumber) || 0)));
      // 累计学时（已使用）
      const usedHours = lessons.reduce(
        (s, l) => s + (Number(l.metadata?.theoryHours) || 0) + (Number(l.metadata?.practiceHours) || 0),
        0
      );
      const notebook = await db.getNotebookById(id);
      const totalHours = Number(notebook?.totalHours) || 0;   // T7
      // 老师反馈(2026-06-01)：metadata.topic 空时从进度表对应节次取主题，杜绝"第N节·未命名"
      const _schedContent = pickLatestSchedule(items);
      return {
        success: true,
        data: {
          notebookId: id,
          lessons: lessons.map((a) => ({
            id: a.id,
            // v4.3.3 codex 复审：节次号多来源解析（兼容导入讲稿），解析不到才回退 metadata
            lessonNumber: resolvedLn(a) || a.metadata?.lessonNumber || 0,
            topic: String(a.metadata?.topic || '').trim() || resolveTopicFromSchedule(_schedContent, resolvedLn(a) || a.metadata?.lessonNumber) || '',
            chapter: a.metadata?.chapter || '',
            theoryHours: a.metadata?.theoryHours || 0,
            practiceHours: a.metadata?.practiceHours || 0,
            weekRange: a.metadata?.weekRange || '',
            confirmed: a.confirmed,
            updatedAt: a.updatedAt,
            createdAt: a.createdAt,
            // 不返回完整 content（节流量），用 v2:lessonGet 单独取
          })),
          usedHours,
          totalHours,
          remainingHours: Math.max(0, totalHours - usedHours),
        },
      };
    } catch (e) {
      console.error('[v2:lessonList] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 软删除一节讲稿（老师反馈 2026-05-31 二轮：课堂讲稿只能新建、不能删除）────────
  //   软删除（status='deleted'，可由数据恢复找回），同时撤销确认、软删其 drafts 兄弟、重算解锁。
  ipcMain.handle('v2:lessonDelete', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonId = Number(payload.lessonId);
      if (!Number.isFinite(lessonId) || lessonId <= 0) return { success: false, error: 'lessonId 无效' };
      const items = await db.listArtifacts(notebookId ? { notebookId } : {});
      const target = items.find((a) => Number(a.id) === lessonId && a.type === 'lecture_final' && a.stage === 'lecture');
      if (!target) return { success: false, error: '未找到该节讲稿' };
      await db.updateArtifact(lessonId, { status: 'deleted', confirmed: false });
      // 软删其 lecture_drafts 兄弟（sourceArtifactIds 指向）
      for (const did of (Array.isArray(target.sourceArtifactIds) ? target.sourceArtifactIds : [])) {
        const d = items.find((a) => Number(a.id) === Number(did) && a.type === 'lecture_drafts');
        if (d) await db.updateArtifact(Number(did), { status: 'deleted', confirmed: false });
      }
      if (typeof syncWorkflowStageAvailability === 'function' && Number(notebookId) > 0) {
        try { await syncWorkflowStageAvailability(Number(notebookId)); } catch (e) { /* 不阻断删除 */ }
      }
      return { success: true, data: { lessonId } };
    } catch (e) {
      console.error('[v2:lessonDelete] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── v4.3.0 D7（2026-05-18）：lecture 阶段启动数据 ─────────────────────────
  //   返回该笔记本下所有 PPT outline artifact（不限本节，老师可下拉切骨架）
  //   + 默认 PPT 的 lessonMeta（自动预填本节基础信息）
  //   触发：进 lecture 阶段时 / 老师手动切 PPT 下拉时
  ipcMain.handle('v2:getLectureBootstrap', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      // 列出所有现役 ppt_outline（不论 confirmed，排除软删）按 updatedAt 倒序
      const allPpts = items
        .filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt' && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

      // 把每份 PPT 的 lessonMeta 提取出来供前端展示+预填
      // 2026-08-18 烟囱测试修复：旧逻辑只认 metadata.topic 存在才用 metadata，且页数读
      //   content.pages——但页级课件实际存 metadata:{lessonNumber,lessonContext} +
      //   content.pptPages，导致下拉显示"第？节 · 0 页 · 0 学时"、预填全空、
      //   节次落回残留值（第11节事故）。改为多源合并，节次以 metadata.lessonNumber 为权威。
      // 同节 design_doc 是学时拆分/章节/周次的权威来源（节次=全系统主键，跨产物按节对齐）
      const designByLn = new Map();
      items
        .filter((a) => a.type === 'design_doc' && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) > 0)
        .forEach((a) => designByLn.set(Number(a.metadata.lessonNumber), a.metadata));

      const pptOptions = allPpts.map((a) => {
        const md = a.metadata || {};
        const ctx = md.lessonContext || a.content?.lessonContext || {};
        const cm = a.content?.lessonMeta || {};
        const pages = Array.isArray(a.content?.pptPages)
          ? a.content.pptPages
          : (Array.isArray(a.content?.pages) ? a.content.pages : []);
        const ln = Number(md.lessonNumber) || Number(ctx.lessonNumber) || Number(cm.lessonNumber) || 0;
        const dz = designByLn.get(ln) || {};   // 同节教学设计的元数据补缺口
        const theoryHours = Number(md.theoryHours) || Number(ctx.theoryHours) || Number(cm.theoryHours) || Number(dz.theoryHours) || 0;
        const practiceHours = Number(md.practiceHours) || Number(ctx.practiceHours) || Number(cm.practiceHours) || Number(dz.practiceHours) || 0;
        return {
          id: a.id,
          title: a.title || `PPT 课件 #${a.id}`,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
          confirmed: !!a.confirmed,
          pageCount: pages.length,
          lessonMeta: {
            lessonNumber: ln,
            topic: String(md.topic || ctx.topic || cm.topic || dz.topic || ''),
            chapter: String(md.chapter || ctx.chapter || cm.chapter || dz.chapter || ''),
            theoryHours,
            practiceHours,
            // 全部来源都没有拆分时透传课件语境的总学时做展示回退——不猜拆分（H14）
            totalHours: (theoryHours + practiceHours) || Number(ctx.totalHours) || 0,
            weekRange: String(md.weekRange || ctx.weekRange || cm.weekRange || dz.weekRange || ''),
          },
        };
      });

      const defaultPpt = pptOptions[0] || null;
      return {
        success: true,
        data: {
          notebookId,
          pptOptions,                              // 给下拉用
          defaultPptId: defaultPpt?.id || null,    // 默认选中
          lessonMeta: defaultPpt?.lessonMeta || null,  // 默认预填的本节基础信息
        },
      };
    } catch (e) {
      console.error('[v2:getLectureBootstrap] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 读取单节课 ──────────────────────────────────────────────
  ipcMain.handle('v2:lessonGet', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const lessonId = Number(payload.lessonId);
      if (!Number.isFinite(lessonId) || lessonId <= 0) return { success: false, error: 'lessonId 无效' };
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({}) : [];
      const lesson = items.find((a) => a.id === lessonId);
      if (!lesson) return { success: false, error: '节课不存在' };
      return { success: true, data: { lesson } };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ── 💬 v4.3.0 D6.5：辅助对话 patch 讲稿 ──────────────────────
  //   老师在右侧 ChatPanel 输入指令 + 上传素材 → AI 局部 patch 讲稿
  ipcMain.handle('v2:lessonChatPatch', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      if (!notebookId) return { success: false, error: 'notebookId 无效' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const currentScript = String(payload.currentScript || '').trim();
      if (currentScript.length < 100) return { success: false, error: '当前讲稿过短，请先生成正式稿' };
      const instruction = String(payload.instruction || '').trim();
      const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
      if (!instruction && attachments.length === 0) return { success: false, error: '请输入指令或上传素材' };

      const aiClient = await pickAiClient(payload, db);
      if (!aiClient) return { success: false, error: '未配置 AI 客户端' };

      const lessonMeta = payload.lessonMeta || {};

      const systemPrompt = [
        '你是讲稿协作助手。任务：按老师的指令 + 新素材，对当前讲稿做**局部 patch**，不要重写整篇。',
        '',
        '## 输入',
        '- 当前讲稿（完整文本）',
        '- 老师指令（明确改哪段、改成什么）',
        '- 新素材（老师上传的文件 / 图片 OCR 结果）',
        '',
        '## 输出',
        '- 返回**修改后的完整讲稿**（不是 diff）',
        '- 只改老师指令涉及的部分，**其他段落原样保留**',
        // 2026-10-04 专题讲义：不按页、正文零出处——对话改稿不许把它改回逐页 / 课堂指令格式
        '- 保持原 Markdown 结构：## 板块标题的层级与顺序不变；原稿有「教师讲述 / 课堂动作附栏」就保留，原稿是专题讲义（文末有「参考与出处」）就不要加页码和课堂指令，文末「参考与出处」原样保留',
        '- 用到新素材时，在那句话后面标 〔来源：素材文件名〕（专题讲义会自动归到文末）',
        '',
        '## 铁律',
        '- 如老师指令含"删 X" → 把 X 段删了',
        '- 如老师指令含"加 X 案例" → 在合适位置插入新段落（优先用素材里的真实数据 / 品牌）',
        '- 如老师指令含"改更 X 风格" → 仅改语气，不改事实数据',
        '- 严禁编造素材里没有的数字',
      ].join('\n');

      const userPromptParts = [
        `## 老师指令\n${instruction || '（仅提供素材，无具体指令 → 请把素材里的真实数据 / 案例融入讲稿合适位置）'}`,
        '',
      ];
      if (attachments.length > 0) {
        userPromptParts.push('## 老师新上传的素材');
        attachments.forEach((a, i) => {
          userPromptParts.push(`### 素材 ${i + 1}：${a.name}（类型：${a.kind || 'text'}）`);
          userPromptParts.push(String(a.content || '').slice(0, 4000));
          userPromptParts.push('');
        });
      }
      userPromptParts.push('## 当前讲稿（按上面指令 patch）');
      userPromptParts.push(currentScript.slice(0, 18000));   // 留 4k 给 prompt 框架 + 素材
      const userPrompt = userPromptParts.join('\n');

      let newScript = '';
      try {
        newScript = await aiClient.chatJson({
          systemPrompt, userPrompt,
          temperature: 0.3,   // patch 时低 temp，避免发挥过度
          maxTokens: 14000,
          asText: true,
        });
      } catch (e) {
        return { success: false, error: `AI patch 失败：${e.message}` };
      }
      newScript = String(newScript || '').trim();
      if (newScript.length < 200) return { success: false, error: 'AI 返回的 patch 过短' };
      { const lfx = require('../../../shared/lecture-format'); if (lfx.isTopicLecture(currentScript)) newScript = lfx.toReaderVersion(newScript); }   // 2026-10-04 新标注归文末

      return {
        success: true,
        data: {
          newScript,
          beforeLength: currentScript.length,
          afterLength: newScript.length,
          deltaChars: newScript.length - currentScript.length,
          patchedAt: new Date().toISOString(),
        },
      };
    } catch (e) {
      console.error('[v2:lessonChatPatch]', e);
      return { success: false, error: e.message };
    }
  });

  // ── ① 生成讲稿草稿（1 稿，无 A/B/C）──────────────────────
  // P1.1（2026-05-17）：新流程入口，AI 直接出 1 份完整讲稿，老师在右栏改后走 generateFormal
  ipcMain.handle('v2:lessonGenerateDraft', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    // 批 2（2026-09-07）：作为任务跑时，上一任 Worker 若已落库（崩在落库之后、回单之前），断点里带着 lessonId → 本次只更新那份，不再新建
    const jobCp = event && event.__job && event.__job.checkpoint;
    if (jobCp && jobCp.savedLessonId && !payload.lessonId) payload = { ...payload, lessonId: jobCp.savedLessonId };
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      // 2026-09-09：内容素材参考是事实源，与备课空间素材同池（形式源不并入）。只在内存中合并，不写回库
      try {
        const _wf = typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null;
        if (notebook && _wf) notebook.courseMaterials = require('../../services/source-contract.service').mergeCourseMaterials(notebook.courseMaterials, _wf);
      } catch (e) { console.warn('[v2] 并入内容素材参考失败（按备课空间素材继续）：' + e.message); }

      const lessonMeta = payload.lessonMeta || {};
      let referenceMaterials = arr(payload.referenceMaterials);
      const aiClient = await pickAiClient(payload, db);
      if (!aiClient) return { success: false, error: '未配置有效的 AI 客户端' };

      // 相关性过滤（同 generateFormal）
      let referenceFilterAudit = null;
      if (referenceMaterials.length >= 2) {
        try {
          const { filterByRelevance } = require('../../services/reference-filter.service');
          const filterResult = await filterByRelevance({
            aiClient,
            courseName: notebook.name || '课程',
            lessonTopic: lessonMeta.topic || '',
            references: referenceMaterials,
            threshold: 5,
          });
          referenceMaterials = filterResult.filtered;
          referenceFilterAudit = {
            kept: filterResult.filtered.length,
            dropped: filterResult.dropped.length,
            details: filterResult.audit,
            warning: filterResult.warning || null,
          };
        } catch (filterErr) {
          console.warn('[v2:lessonGenerateDraft] 相关性过滤异常，兜底全保留：', filterErr.message);
        }
      }

      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      // 簇B-1：按本节取 design/ppt（不再取最新），支持批量做多节 PPT 后逐节生成讲稿不错位
      const _ln = lessonMeta.lessonNumber;
      const designData = pickDesignForLesson(allArtifacts, _ln) || pickConfirmedDesign(allArtifacts);
      const scheduleData = pickConfirmedSchedule(allArtifacts);
      // D6.1（2026-05-18）：拉 PPT outline 作为讲稿主骨架（权重最高）。簇B-1：按本节取。
      // 2026-08-11 老师实测硬拦误报，挖出更深的旧雷：pickPptForLesson 返回 artifact 整对象，
      //   而 serializePptPagesForLecture 读 `.pages`——真实存储是 `content.pptPages`。
      //   字段名+层级双错位 → 骨架链自 D6.1 起从未真正读到课件，全靠旧静默兜底掩盖；
      //   昨天兜底改硬拦后当场暴露。此处解包适配成 { pages }（兼容历史 content.pages 写法）。
      const pptArtifact = pickPptForLesson(allArtifacts, _ln);
      const pptPagesArr = Array.isArray(pptArtifact?.content?.pptPages) && pptArtifact.content.pptPages.length
        ? pptArtifact.content.pptPages
        : (Array.isArray(pptArtifact?.content?.pages) ? pptArtifact.content.pages : []);
      const pptOutline = pptPagesArr.length ? { pages: pptPagesArr } : null;

      const lessonHours = (Number(lessonMeta.theoryHours) || 0) + (Number(lessonMeta.practiceHours) || 0);
      if (lessonHours <= 0) {
        return { success: false, error: 'lessonMeta 缺少 theoryHours + practiceHours（请确认本节课学时分配，不能为 0）' };
      }
      const lessonMinutesPerHour = Number(notebook?.minutesPerHour) || 0;
      if (lessonMinutesPerHour <= 0) {
        return { success: false, error: '笔记本未设置"1 学时分钟数"（minutesPerHour）。请在创建/编辑笔记本时填写学校标准（如 40 / 45 / 50）。' };
      }
      const lessonContextText = [buildLessonContextText({
        lessonMeta, scheduleData, designData, referenceMaterials,
        courseName: notebook.name || '课程',
        minutesPerHour: lessonMinutesPerHour,
        fivePhase: isFivePhaseCourse(notebook),   // 2026-09-28：五段时长建议仅广纺织
      }), courseFactsTextFor(notebook, lessonMeta.lessonNumber, (typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: Number(notebook.id) }) : []))].filter(Boolean).join('\n\n');

      // ══════════════════════════════════════════════════════════════════
      // 2026-10-04 老师拍板：讲稿 = 口播式专题讲义（极客时间式；不按页、正文零出处、文末按板块归集；全部课程含广纺织）。
      //   一键出稿：检索本节素材 → 写讲义 → 确定性体检（零 AI）→ 落库待确认。不再走「逐页骨架 / 按页证据包 / 来源返工 / 并行分组」。
      //   安全阀：YUKE_LECTURE_FORMAT=page → 走下面原样保留的逐页链路。
      // ══════════════════════════════════════════════════════════════════
      const lt = require('../../services/lecture-topic.service');
      if (lt.lectureFormatOf() === lt.FORMAT.TOPIC) {
        if (!designData) {
          return { success: false, error: `第 ${lessonMeta.lessonNumber || '?'} 节还没有教学设计——讲稿按本节教学设计的重难点展开，请先生成并确认本节教学设计。` };
        }
        const adultLearners = require('../../../shared/teaching-mode').isAdultLearners(notebook);
        let materialBlock = ''; let retrievalMeta = null;
        try {
          const cm = Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [];
          if (cm.length) {
            const tr = require('../../services/textbook-retrieval.service');
            const kp = [].concat(Array.isArray(designData.keyPoints) ? designData.keyPoints : [], Array.isArray(designData.difficulties) ? designData.difficulties : []).map((k) => String(k || '')).filter(Boolean);
            const hit = await tr.retrieveForLessonAsync(cm, { topic: String(lessonMeta.topic || ''), keyPoints: kp, lessonNumber: Number(lessonMeta.lessonNumber) || 0 },
              { purposes: ['content', 'example'], maxChars: 9000, minPassages: 18 });
            if (hit.ok && hit.passages.length) materialBlock = tr.renderTextbookBlock(hit, { usage: 'lecture' });
            retrievalMeta = { ok: Boolean(hit.ok), passages: hit.passages?.length || 0, chars: hit.chars || 0, reason: hit.reason || '', ...(hit.receipt || {}) };
            console.log(`[v2:lessonGenerateDraft] 专题讲义素材：${retrievalMeta.passages} 段 · ${retrievalMeta.chars} 字`);
          }
        } catch (e) { console.warn('[v2:lessonGenerateDraft] 专题讲义素材检索失败（不阻断）：' + e.message); }
        const title = lt.titleOf({ courseName: notebook.name, lessonNumber: lessonMeta.lessonNumber, topic: lessonMeta.topic });
        const systemPromptT = lt.systemPromptOf({ title, hours: lessonHours, adultLearners });
        const userPromptT = [lt.designBackboneText(designData), lt.pptDigestText(pptPagesArr), materialBlock, lessonContextText].filter(Boolean).join('\n\n').slice(0, 30000);
        let raw = '';
        try { raw = await aiClient.chatJson({ systemPrompt: systemPromptT, userPrompt: userPromptT, temperature: 0.5, maxTokens: 12000, asText: true }); }
        catch (e) { return { success: false, error: `AI 生成讲稿失败：${e.message}` }; }
        if (!raw || String(raw).trim().length < 200) return { success: false, error: 'AI 返回的讲稿过短，请检查本节教学设计与备课空间素材是否完整' };
        try {
          const r = require('../../services/lecture-threshold-sanitizer.service').sanitizeUnanchoredThresholds(String(raw), { materials: Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [], courseFacts: notebook?.courseFacts || null });
          if (r.changes.length) { console.log(`[v2:lessonGenerateDraft] 无据阈值清洗 ${r.changes.length} 处`); raw = r.text; }
        } catch (e) { console.warn('[v2:lessonGenerateDraft] 阈值清洗失败（不阻断）：' + e.message); }
        const { script, audit } = lt.finalize(raw, { adultLearners });
        const qualityMeta = lt.qualityMetaOf(audit);
        const sourceReceipt = { format: 'topic', chars: audit.chars, sections: audit.sections, endnotes: audit.endnotes, issues: audit.issues, retrieval: retrievalMeta, summary: `专题讲义 ${audit.chars} 字 · ${audit.sections} 个板块 · 出处 ${audit.endnotes} 条${audit.issues.length ? ` · 待看 ${audit.issues.length} 项` : ' · 自动核查通过'}` };
        console.log('[v2:lessonGenerateDraft] ' + sourceReceipt.summary);
        let savedId = Number(payload.lessonId) || 0;
        try {
          const meta = {
            lessonNumber: Number(lessonMeta.lessonNumber) || 1, topic: String(lessonMeta.topic || ''), chapter: String(lessonMeta.chapter || ''),
            theoryHours: Number(lessonMeta.theoryHours) || 0, practiceHours: Number(lessonMeta.practiceHours) || 0, weekRange: String(lessonMeta.weekRange || ''),
            phase: 'phase-9', source: 'v2:lessonGenerateDraft(topic)', lectureFormat: 'topic', sourceReceipt,
          };
          const artTitle = `第 ${meta.lessonNumber} 节·${meta.topic || '未命名'}（${meta.theoryHours + meta.practiceHours}学时）`;
          const contentPatch = { draftScript: script, finalScript: script, citedScript: String(raw).trim(), drafts: { a: script, b: '', c: '' }, selectedDraft: 'a', qualityMeta };
          if (savedId && typeof db.updateArtifact === 'function') {
            const cur = (await db.listArtifacts({ notebookId })).find((a) => Number(a.id) === savedId);
            await db.updateArtifact(savedId, { content: { ...(cur?.content || {}), ...contentPatch }, metadata: meta, status: 'draft', confirmed: false, title: artTitle });
          } else if (typeof db.createArtifact === 'function') {
            const created = await db.createArtifact({ notebookId, type: 'lecture_final', stage: 'lecture', title: artTitle, content: { ...contentPatch, referenceMaterials: [] }, confirmed: false, status: 'draft', metadata: meta });
            savedId = created?.id || 0;
          }
          if (savedId && event && event.__job && typeof event.__job.setCheckpoint === 'function') { try { await event.__job.setCheckpoint({ savedLessonId: savedId }); } catch (_) { /* ignore */ } }
        } catch (e) { console.warn('[v2:lessonGenerateDraft] 专题讲义落库失败（不阻断返回）：' + e.message); }
        return {
          success: true,
          data: { draftScript: script, finalScript: script, lectureFormat: 'topic', qualityMeta, sourceReceipt, lessonId: savedId || undefined, lessonMeta,
            pptPageCount: pptPagesArr.length, referenceCount: 0, designLoaded: true, textbookRetrieval: retrievalMeta },
        };
      }

      // D6.1（2026-05-18）：PPT 骨架文本（主权重）
      let pptSkeletonText = serializePptPagesForLecture(pptOutline, lessonMinutesPerHour, lessonHours);

      // 2026-08-20 九节审计靶3（课程级事实注入）：下节预告曾 9 节全缺——批量路径
      //   lessonMeta 不带课程骨架序列，AI 无从预告。从同库 design_doc 序列取下一节主题
      //   注入（节次主键跨产物对齐，本体 Link 思想）；最后一节明示"课程收官"。
      try {
        const nextDesign = allArtifacts
          .filter((a) => a.type === 'design_doc' && a.status !== 'deleted'
            && Number(a.metadata?.lessonNumber) === Number(_ln) + 1)
          .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
        const nextTopic = String(nextDesign?.metadata?.topic || '').trim();
        pptSkeletonText += nextTopic
          ? `\n\n【下节预告（末页总结时使用）】下一节课主题：「${nextTopic}」——末页收尾必须自然预告，并布置相应预习。`
          : `\n\n【下节预告】本节是当前已排课的最后一节（或下节设计未生成）——末页收尾按"课程阶段收官"处理，不要编造下节主题。`;
      } catch (_) { /* 预告注入失败不阻断生成 */ }

      // ══════════════════════════════════════════════════════════════════
      // 2026-08-10 老师反馈「讲稿和课件顺序完全不匹配，老师没法照课件讲」根治：
      //   旧行为：骨架 0 页时静默兜底"按教学设计5段法"→ 讲稿顺着设计文档口吻写，
      //   与课件页序彻底脱钩，还常漂成"说课稿"。静默兜底 = 把主键断裂藏起来。
      //   新行为：无骨架直接拦停，把断在哪（第几节、找没找到课件）亮给老师。
      // ══════════════════════════════════════════════════════════════════
      if (!pptSkeletonText || !(pptOutline?.pages?.length > 0)) {
        return {
          success: false,
          error: `第 ${lessonMeta.lessonNumber || '?'} 节还没有已确认的 PPT 课件骨架——讲稿必须按课件页序逐页展开，否则老师无法照着课件讲。`
            + `请先到「课件内容」阶段生成并确认第 ${lessonMeta.lessonNumber || '?'} 节课件；`
            + `若课件其实已存在，请检查本节的「节次」数字是否填对（节次错位会导致配不上对应课件）。`,
        };
      }

      // ══════════════════════════════════════════════════════════════════
      // 2026-08-10 C14（老师授权）：讲稿自动挂备课空间素材池。
      //   此前素材检索接了 ppt/design/quiz/homework/报告/微课 6 条管线，唯独讲稿
      //   只吃③面板手动素材；而①「检查本节素材支撑度」审计的恰恰是素材池——
      //   仪表量 A 油箱、发动机烧 B 油箱。本次把生成与审计接到同一油箱。
      //   检索复用 textbook-retrieval 单一实现（与 PPT 管线同款，不复制第二份）。
      // ══════════════════════════════════════════════════════════════════
      let textbookBlock = '';
      let textbookRetrievalMeta = null;
      try {
        const cm = Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [];
        if (cm.length) {
          const tr = require('../../services/textbook-retrieval.service');
          const kp = []
            .concat(Array.isArray(designData?.keyPoints) ? designData.keyPoints : [])
            .concat(Array.isArray(designData?.difficulties) ? designData.difficulties : [])
            .map((k) => String(k || '')).filter(Boolean);
          const hit = await tr.retrieveForLessonAsync(cm, {
            topic: String(lessonMeta.topic || ''),
            keyPoints: kp,
            lessonNumber: Number(lessonMeta.lessonNumber) || 0,   // Graph 直连：按课文件整篇入围
          }, { purposes: ['content', 'example'], maxChars: 6000, minPassages: 14 });   // F68：2500→6000 + 至少 14 段（原 356 段只用 5 段＝1.4%）
          if (hit.ok && hit.passages.length) {
            textbookBlock = tr.renderTextbookBlock(hit, { usage: 'lecture' });
            console.log(`[v2:lessonGenerateDraft] 素材池检索：命中 ${hit.passages.length} 段 · ${hit.chars} 字`);
          } else {
            console.log(`[v2:lessonGenerateDraft] 素材池检索：未命中（${hit.reason || '无对口素材'}）——仅用③补充素材`);
          }
          textbookRetrievalMeta = {
            ok: Boolean(hit.ok), passages: hit.passages?.length || 0,
            chars: hit.chars || 0, reason: hit.reason || '',
            ...(hit.receipt || {}),   // v4.8 第③批（P1-4）：统一回执字段
          };
        }
      } catch (e) { console.warn('[v2:lessonGenerateDraft] 素材池检索失败(不阻断)：' + e.message); }

      // 2026-09-08 来源契约（老师拍板）：证据贴着课件页装配——每页一查、跨页去重，整块素材节选让位。
      //   并行版每组只带自己那几页的证据（skeletonForGroup）。安全阀 YUKE_SOURCE_CONTRACT=0 回到整块。
      let evidencePacks = null;
      const pptSkeletonBase = pptSkeletonText;
      try {
        const sc = require('../../services/source-contract.service');
        const cmE = Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [];
        if (sc.enabled() && cmE.length && Array.isArray(pptOutline?.pages) && pptOutline.pages.length) {
          const minutesPerPage = (lessonHours * lessonMinutesPerHour) / pptOutline.pages.length;
          evidencePacks = await sc.buildLectureEvidencePacks({ materials: cmE, pages: pptOutline.pages, topic: lessonMeta.topic, lessonNumber: lessonMeta.lessonNumber, minutesPerPage });
          if (evidencePacks.stats.pagesWithEvidence > 0) { textbookBlock = ''; pptSkeletonText = sc.injectEvidenceIntoSkeleton(pptSkeletonBase, evidencePacks.byPage); }
          console.log(`[v2:lessonGenerateDraft] 证据包(按课件页)：${evidencePacks.stats.pagesWithEvidence}/${evidencePacks.stats.pages} 页有证据 · ${evidencePacks.stats.passages} 段 · ${evidencePacks.stats.chars} 字（${evidencePacks.stats.mode}）`);
        }
      } catch (e) { console.warn('[v2:lessonGenerateDraft] 证据包装配失败（退回整块素材）：' + e.message); evidencePacks = null; }

      // D6.1 系统提示词：彻底重排权重
      //   ❌ 老版：教学设计是主、PPT 没参与
      //   ✅ 新版：PPT 21 页是骨架；老师上传素材是肌肉（直接引用数据 / 案例 / 真实品牌）；设计 5 段法只对齐节奏
      const totalMinutes = lessonHours * lessonMinutesPerHour;
      // 2026-09-28：广纺织沿用「5 段法」原词（逐字不变），其它课程用中性词「教学环节」
      const _phaseTerm = phaseTerm(isFivePhaseCourse(notebook));
      const systemPrompt = [
        '你是资深的职业教育课堂讲稿专家。',
        '任务：把【PPT 21 页骨架】扩写成老师可直接照念的完整课堂讲稿，并把【教学辅助素材】里的真实案例 / 数据 / 观点深度融入。',
        '',
        '## 🎭 人设铁律（违反即废稿）',
        '- 说话人 = **任课教师**，听众 = **教室里的学生**。全文是老师上课时说出口的话。',
        '- ❌ 反例（真实翻车稿，严禁模仿）："各位职业院校的老师大家好，我是AI专业课程开发专家" /',
        '  "我们在设计这节课的导入时…" / "大家授课时可以…" / "职校专业课程设计报告" ——这些是对老师讲解',
        '  课程设计的"说课稿"视角，不是课堂讲稿。素材里若含设计说明口吻，只取其案例与知识，换成对学生说话。',
        '- ✅ 正例口吻："同学们，看这行代码…" / "现在给大家 2 分钟，小组讨论一下…"',
        '',
        '## 🔴 输入权重（必须按此优先级使用）',
        '1. **PPT 大纲（最高权重 · 100% 决定骨架）**：每页 PPT 对应讲稿的一段口播。',
        '   - 按页号顺序写，不可跳页 / 不可合并 / 不可添加 PPT 没有的话题。',
        '   - 每页口播必须扣住该页的 title / keyContent / dataPoint / interactionPrompt。',
        '2. **教学辅助素材（高权重 · 80% 决定内容深度）**：备课空间素材池自动检索的教材原文节选 + 老师在③补充上传的案例/数据/学情资料。',
        '   - 优先直接引用其中的具体数字 / 真实品牌名 / 学情数据 / 行业事实。',
        '   - **素材的质量和提炼深度直接决定讲稿是否打动人**。',
        // F67（2026-08-27 老师实测第4节讲稿）：老师已在课程级事实里填了 50/30/20，讲稿却整段
        //   写成"占一定权重/占比最高/占剩余权重"。根因＝反编造铁律未把【课程级事实】列为合法
        //   数据源，模型把老师确认过的真数据当成了编造风险。改在正面指令区补白名单（不动 H14 禁令区）。
        '3. **课程级事实（权威真数据 · 必须逐字引用，不是编造风险）**：userPrompt 里【课程级事实】块的考核权重 / 平台名 / 学生身份，是老师**已确认落库**的真数据。',
        '   - ✅ 正例：事实块写「过程性考核 50%；结果性考核 30%；平时表现 20%」→ 讲稿就说"过程性考核占 50%，结果性考核占 30%，平时表现占 20%"。',
        '   - ❌ 反例（2026-08-27 实测翻车稿）："课堂表现占一定权重…实操作品占比最高…第三个是课后作业，占剩余权重…具体我课后会发在学习通公告里" —— 把老师填好的真数据虚化成空话。',
        '   - 仅当事实块该字段**确实留空**时，才说"权重以老师课堂公布为准"。',
        `4. **教学设计 ${_phaseTerm}（中权重 · 30% 节奏对齐）**：仅用于确认讲稿不破坏 design.inClass.phases 的节奏。`,
        '5. **lessonMeta（低权重 · 仅校验）**：确认本节学时 / 主题范围。',
        '',
        '## 📐 结构（按 PPT 页序展开）',
        `不再按 ${_phaseTerm}机械拆分，而是按 PPT 21 页的真实节奏：`,
        '- 每页 PPT → 一段教师口播（含【教师讲述】 + 【课堂动作】）',
        '- 段首标注「## 第 N 页 · 《页标题》（约 X 分钟）」',
        '- 段内：教师讲述 ≥ 200 字（口语化、引用素材数据、有过渡到下一页的钩子）',
        '- 段内：课堂动作附栏（3-5 条具体动作：板书 / 展示 / 提问 / 演示 / 学生互动）',
        '',
        '## ⏱ 时长校准',
        `本节 ${lessonHours} 学时 × ${lessonMinutesPerHour} 分钟 = ${totalMinutes} 分钟。`,
        `PPT 共 ${pptOutline ? (pptOutline.pages?.length || '?') : '0'} 页 → 每页平均 ${pptOutline ? ((totalMinutes / Math.max(1, pptOutline.pages?.length || 1)).toFixed(1)) : '?'} 分钟。`,
        '',
        '## 🚫 反编造铁律（H14）',
        '- 严禁编造销量 / 点赞 / 达人数等具体数字（除非素材里有出处）',
        '- 软件版本号不写死（用"剪映/PR等任一视频剪辑工具"代替"剪映2024"）',
        '- 案例 / 品牌名优先用素材里给的真实名（无素材时用通用描述，不编造）',
        '',
        '## ✍ 表达自然度',
        '- 像老师真人讲课：可有停顿 / 反问 / 具体例子 / 师生互动设计',
        '- 避免 AI 套话（"评价你们学得好不好不是 X 而是 Y" 模板对仗）',
        '- 思政元素自然融入（不硬塞，找 1-2 个机会贴主题）',
        '',
        '## 📤 输出格式（严格 Markdown）',
        '# {课程名} · 第 N 节 · {主题} · 课堂讲稿',
        '## 第 1 页 · 《XXX》（约 X 分钟）',
        '**教师讲述：**',
        '[完整口语化文本 ≥ 200 字]',
        '**课堂动作附栏：**',
        '- 教师：...',
        '- 学生：...',
        '...（每页一段，按页号顺序）',
        '',
        `总字数 ≈ ${totalMinutes * 25}（按口语 25 字/分钟），不能短于 ${totalMinutes * 15} 字。`,
      ].join('\n');

      // 组装 user prompt：PPT 骨架（主） + lessonContextText（design + schedule + 素材）
      const userPromptParts = [];
      if (pptSkeletonText) {
        userPromptParts.push(pptSkeletonText);
        userPromptParts.push('');
      } else {
        userPromptParts.push('⚠ 当前没有已生成的 PPT 大纲。请回 PPT 阶段先生成 + 确认 PPT，再回来生成讲稿。');
        userPromptParts.push(`（无 PPT 时本次按教学设计 ${_phaseTerm}兜底，但讲稿质量会打折）`);
        userPromptParts.push('');
      }
      // C14：素材池节选紧跟 PPT 骨架（权重 2），排在设计/进度上下文之前
      if (textbookBlock) {
        userPromptParts.push(textbookBlock);
        userPromptParts.push('');
      }
      userPromptParts.push(lessonContextText);
      // C14：上限 14000→16000，给素材块留位（骨架 4-6k + 素材 2.5k + 上下文 6k）
      const userPrompt = userPromptParts.join('\n').slice(0, evidencePacks ? 30000 : 16000);   // 证据包按页装配后体量更大：上限放到 30000

      let draftScript = '';
      let parallelStats = null;
      // C 类实验（2026-09-08 老师拍板「做成开关」）：按 PPT 页分组并行写，默认关；开了但失败 → 退回单次
      try {
        const par = require('../../services/lecture-draft-parallel.service');
        if (par.isEnabled(payload) && pptSkeletonText && Array.isArray(pptOutline?.pages) && pptOutline.pages.length >= 4) {
          const scP = require('../../services/source-contract.service');
          const r = await par.generateDraftParallel({ aiClient, systemPrompt, skeletonText: pptSkeletonText, pages: pptOutline.pages, totalMinutes, restParts: [textbookBlock, lessonContextText], log: (m) => console.log(m),
            skeletonForGroup: evidencePacks ? (g) => scP.injectEvidenceIntoSkeleton(pptSkeletonBase, evidencePacks.byPage, new Set(g.pages.map((p) => Number(p.pageNumber)))) : null });
          draftScript = r.script; parallelStats = r.stats;
          console.log(`[v2:lessonGenerateDraft] 并行草稿：${r.stats.groups} 组 / ${r.stats.pages} 页 / ${r.stats.totalMs} ms / 缺页 ${r.stats.missingPages.length} / 重试 ${r.stats.retries}`);
        }
      } catch (e) { console.warn('[v2:lessonGenerateDraft] 并行草稿失败，退回单次：' + e.message); draftScript = ''; parallelStats = null; }
      if (!draftScript) {
        try {
          draftScript = await aiClient.chatJson({
            systemPrompt,
            userPrompt,
            temperature: 0.5,
            maxTokens: 12000,   // D6.1：扩 token，让 21 页讲稿一次出完
            asText: true,
          });
        } catch (e) {
          return { success: false, error: `AI 生成讲稿失败：${e.message}` };
        }
      }
      if (!draftScript || String(draftScript).trim().length < 200) {
        return { success: false, error: 'AI 返回的讲稿过短，请检查 PPT 骨架 + 辅助素材是否完整' };
      }

      // F73：draft 侧同样清洗（唯一实现，与 formal 同口径——避免草稿带着编造数字进精修）
      try {
        const sanitizer = require('../../services/lecture-threshold-sanitizer.service');
        const r = sanitizer.sanitizeUnanchoredThresholds(draftScript, {
          materials: Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [],
          courseFacts: notebook?.courseFacts || null,
        });
        if (r.changes.length) {
          console.log(`[v2:lessonGenerateDraft] 无据阈值清洗 ${r.changes.length} 处：${r.changes.slice(0, 4).join('；')}`);
          draftScript = r.text;
        }
      } catch (e) { console.warn('[v2:lessonGenerateDraft] 阈值清洗失败（不阻断）：' + e.message); }

      // F81（2026-08-29 老师实测「Unexpected end of JSON input」）：**服务端保底落库**。
      //   此前讲稿只在前端收到响应后由 autoSaveDraft 落库——生成要 130-180 秒，
      //   长请求常被网关掐断（前端报 Failed to fetch / JSON 截断），服务端明明生成成功
      //   （trace 实证 168s、7321 字）稿子却因为前端没收到而**彻底丢失**，白烧一次调用。
      //   现在：生成成功即写库（有 lessonId 就更新、没有就新建），前端那次保存变成幂等覆盖。
      // 2026-09-08 来源契约审计（确定性、零 AI）：页页对应 / 要点覆盖 / 引用率 / 无据数字标黄（老师拍板：标黄不删改）
      let sourceReceipt = null;
      try {
        const sc = require('../../services/source-contract.service');
        if (sc.enabled() && Array.isArray(pptOutline?.pages) && pptOutline.pages.length) {
          const wf = typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null;
          const cmText = (Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : []).map((m) => String((m && m.text) || '')).join('\n');
          const a = sc.auditLectureScript({ script: draftScript, pages: pptOutline.pages, byPage: evidencePacks ? evidencePacks.byPage : null, materialsText: cmText, extraText: lessonContextText, mode: sc.modeOf(wf), mark: true });
          draftScript = a.script; sourceReceipt = a.receipt;
          console.log('[v2:lessonGenerateDraft] ' + a.receipt.summary);
          // 第 3 步（老师拍板「全部开工」）：不达标只重写那几页（缺页 / 有证据没出处），一轮；以教材为本档仍无据则留白
          if (!a.receipt.pass) {
            const rw = await sc.reworkLectureScript({ script: draftScript, pages: pptOutline.pages, byPage: evidencePacks ? evidencePacks.byPage : null, audit: a.receipt, mode: sc.modeOf(wf), aiClient, systemPrompt, skeletonBase: pptSkeletonBase, restParts: [lessonContextText], totalMinutes, materialsText: cmText, extraText: lessonContextText, log: (m) => console.log(m) });
            draftScript = rw.script; sourceReceipt = rw.receipt;
            console.log('[v2:lessonGenerateDraft] 定点重写后 ' + rw.receipt.summary);
          }
        }
      } catch (e) { console.warn('[v2:lessonGenerateDraft] 来源审计失败（不阻断）：' + e.message); }

      let savedLessonId = Number(payload.lessonId) || 0;
      try {
        const draftText = String(draftScript).trim();
        const meta = {
          lessonNumber: Number(lessonMeta.lessonNumber) || 1,
          topic: String(lessonMeta.topic || ''),
          chapter: String(lessonMeta.chapter || ''),
          theoryHours: Number(lessonMeta.theoryHours) || 0,
          practiceHours: Number(lessonMeta.practiceHours) || 0,
          weekRange: String(lessonMeta.weekRange || ''),
          phase: 'phase-9',
          source: 'v2:lessonGenerateDraft(autosave)',
          sourceReceipt,   // 2026-09-08 来源账单随产物落库
        };
        const title = `第 ${meta.lessonNumber} 节·${meta.topic || '未命名'}（${meta.theoryHours + meta.practiceHours}学时）`;
        if (savedLessonId && typeof db.updateArtifact === 'function') {
          const cur = (await db.listArtifacts({ notebookId })).find((a) => Number(a.id) === savedLessonId);
          const content = { ...(cur?.content || {}), draftScript: draftText, finalScript: draftText };
          await db.updateArtifact(savedLessonId, { content, metadata: meta, status: 'draft', title });
        } else if (typeof db.createArtifact === 'function') {
          const created = await db.createArtifact({
            notebookId, type: 'lecture_final', stage: 'lecture', title,
            content: { draftScript: draftText, finalScript: draftText, referenceMaterials },
            confirmed: false, status: 'draft', metadata: meta,
          });
          savedLessonId = created?.id || 0;
        }
        if (savedLessonId && event && event.__job && typeof event.__job.setCheckpoint === 'function') { try { await event.__job.setCheckpoint({ savedLessonId }); } catch (_) { /* 断点记不上不阻断 */ } }
        if (savedLessonId) console.log(`[v2:lessonGenerateDraft] 服务端保底落库 lesson #${savedLessonId}（${draftText.length} 字）——前端断连也不丢`);
      } catch (e) { console.warn('[v2:lessonGenerateDraft] 保底落库失败（不阻断返回）：' + e.message); }

      return {
        success: true,
        data: {
          draftScript: String(draftScript).trim(),
          experiment: parallelStats,   // C 类实验：并行草稿的分组 / 耗时 / 缺页统计（默认 null）
          sourceReceipt,   // 2026-09-08 来源账单
          lessonId: savedLessonId || undefined,   // F81：回传 id，前端据此走幂等更新而非新建
          lessonMeta,
          // D6.1：返回元数据供 UI 显示
          pptPageCount: pptOutline?.pages?.length || 0,
          referenceCount: referenceMaterials.length,
          designLoaded: Boolean(designData),
          referenceFilterAudit,
          // C14 输入回执：素材池检索结果（老师能看到"机器到底吃了什么"）
          textbookRetrieval: textbookRetrievalMeta,
        },
      };
    } catch (e) {
      console.error('[v2:lessonGenerateDraft] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 生成正式稿 ──────────────────────────────────────────────
  ipcMain.handle('v2:lessonGenerateFormal', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      // 2026-09-09：内容素材参考是事实源，与备课空间素材同池（形式源不并入）。只在内存中合并，不写回库
      try {
        const _wf = typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null;
        if (notebook && _wf) notebook.courseMaterials = require('../../services/source-contract.service').mergeCourseMaterials(notebook.courseMaterials, _wf);
      } catch (e) { console.warn('[v2] 并入内容素材参考失败（按备课空间素材继续）：' + e.message); }

      const lessonMeta = payload.lessonMeta || {};
      // P1.1（2026-05-17）：新流程入参从 drafts/preferred 改为 priorDraft（老师改后的 1 稿）
      const priorDraft = String(payload.priorDraft || '').trim();
      if (!priorDraft || priorDraft.length < 200) {
        return { success: false, error: '缺少 priorDraft（老师改后的讲稿草稿），请先点「生成讲稿草稿」并在右栏编辑后再生成正式稿' };
      }
      // 2026-10-04 专题讲义：不走 9 维审改（它按「投影 / 学生操作 / 评价标准」五段式打分改稿，会把讲义改回课堂指令稿）；
      //   只做阈值清洗 + 读者版整理（幂等，老师改过的文末出处保留）+ 确定性体检，体检结果就是确认前的审核元数据
      {
        const lt = require('../../services/lecture-topic.service');
        if (lt.lectureFormatOf() === lt.FORMAT.TOPIC && require('../../../shared/lecture-format').isTopicLecture(priorDraft)) {
          let text = priorDraft;
          try {
            const r = require('../../services/lecture-threshold-sanitizer.service').sanitizeUnanchoredThresholds(text, { materials: Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [], courseFacts: notebook?.courseFacts || null });
            if (r.changes.length) text = r.text;
          } catch (_) { /* 清洗失败不阻断 */ }
          const { script, audit } = lt.finalize(text, { adultLearners: require('../../../shared/teaching-mode').isAdultLearners(notebook) });
          return { success: true, data: { finalScript: script, lectureFormat: 'topic', lessonMeta, audit: null, qualityMeta: lt.qualityMetaOf(audit) } };
        }
      }
      // 向后兼容：内部包装成 drafts/preferred 喂给现有 retry-loop / formal-generator
      const drafts = { a: priorDraft, b: '', c: '' };
      const preferred = 'a';
      let referenceMaterials = arr(payload.referenceMaterials);
      const aiClient = await pickAiClient({ ...payload, _stage: 'lecture_formal' }, db);
      if (!aiClient) return { success: false, error: '未配置有效的 AI 客户端' };

      // 2026-05-15 问题一 B 层：正式稿生成前也做相关性过滤（与 ABC 草稿同策略）
      let referenceFilterAudit = null;
      if (referenceMaterials.length >= 2) {
        try {
          const { filterByRelevance } = require('../../services/reference-filter.service');
          const filterResult = await filterByRelevance({
            aiClient,
            courseName: notebook.name || '课程',
            lessonTopic: lessonMeta.topic || '',
            references: referenceMaterials,
            threshold: 5,
          });
          referenceMaterials = filterResult.filtered;
          referenceFilterAudit = {
            kept: filterResult.filtered.length,
            dropped: filterResult.dropped.length,
            details: filterResult.audit,
            warning: filterResult.warning || null,
          };
          if (filterResult.dropped.length > 0) {
            console.log(`[v2:lessonGenerateFormal] 相关性过滤剔除 ${filterResult.dropped.length} 条离题素材`);
          }
        } catch (filterErr) {
          console.warn('[v2:lessonGenerateFormal] 相关性过滤异常，兜底全保留：', filterErr.message);
        }
      }

      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      // 簇B-1：正式稿也按本节取 design（批量多节不错位）
      const designData = pickDesignForLesson(allArtifacts, lessonMeta.lessonNumber) || pickConfirmedDesign(allArtifacts);
      const scheduleData = pickConfirmedSchedule(allArtifacts);

      const lessonHours = (Number(lessonMeta.theoryHours) || 0) + (Number(lessonMeta.practiceHours) || 0);
      // T7 修复（2026-05-17）：lessonHours 必须由 lessonMeta 提供，禁止兜底 4
      if (lessonHours <= 0) {
        return { success: false, error: 'lessonMeta 缺少 theoryHours + practiceHours（请确认本节课学时分配，不能为 0）' };
      }
      // T8 修复（2026-05-17）：从 notebook 读 minutesPerHour
      const lessonMinutesPerHour2 = Number(notebook?.minutesPerHour) || 0;
      if (lessonMinutesPerHour2 <= 0) {
        return { success: false, error: '笔记本未设置"1 学时分钟数"（minutesPerHour）。请在创建/编辑笔记本时填写学校标准（如 40 / 45 / 50）。' };
      }
      const lessonContextText = [buildLessonContextText({
        lessonMeta, scheduleData, designData, referenceMaterials,
        courseName: notebook.name || '课程',
        minutesPerHour: lessonMinutesPerHour2,
        fivePhase: isFivePhaseCourse(notebook),   // 2026-09-28：五段时长建议仅广纺织
      }), courseFactsTextFor(notebook, lessonMeta.lessonNumber, (typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: Number(notebook.id) }) : []))].filter(Boolean).join('\n\n');

      // C14（2026-08-10）：正式稿链路同样挂素材池——审核修订时也要看得到教材原文出处，
      //   否则 retry/修订会把 draft 里带出处的内容当"无依据"改掉。与 draft 同一检索实现。
      let formalTextbookBlock = '';
      let formalTextbookReceipt = null;   // v4.8 第③批（P1-4）：正式稿也回执
      try {
        const cm2 = Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [];
        if (cm2.length) {
          const tr2 = require('../../services/textbook-retrieval.service');
          const kp2 = []
            .concat(Array.isArray(designData?.keyPoints) ? designData.keyPoints : [])
            .concat(Array.isArray(designData?.difficulties) ? designData.difficulties : [])
            .map((k) => String(k || '')).filter(Boolean);
          const hit2 = await tr2.retrieveForLessonAsync(cm2, {
            topic: String(lessonMeta.topic || ''),
            keyPoints: kp2,
            lessonNumber: Number(lessonMeta.lessonNumber) || 0,   // Graph 直连：按课文件整篇入围
          }, { purposes: ['content', 'example'], maxChars: 6000, minPassages: 14 });   // F68：2500→6000 + 至少 14 段（原 356 段只用 5 段＝1.4%）
          formalTextbookReceipt = hit2.receipt || null;
          if (hit2.ok && hit2.passages.length) {
            formalTextbookBlock = tr2.renderTextbookBlock(hit2, { usage: 'lecture' });
            console.log(`[v2:lessonGenerateFormal] 素材池检索：命中 ${hit2.passages.length} 段 · ${hit2.chars} 字`);
          }
        }
      } catch (e) { console.warn('[v2:lessonGenerateFormal] 素材池检索失败(不阻断)：' + e.message); }

      const notebookContext = {
        // 2026-05-15 加固问题一 D：注入 courseName 给 review.service 用于"主题相关度"审核（维度 10）
        courseName: notebook.name || '课程',
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        industryScenarios: notebook.industryScenarios || '',
        learnerProfile: notebook.learnerProfile || '',
        frameworkObjectives: '',
        frameworkTeachingMethods: '',
        // C14：素材池节选并入参考上下文；上限 6000→9000 给素材块留位（块本身 ≤2500）
        referenceContext: [lessonContextText, formalTextbookBlock].filter(Boolean).join('\n\n').slice(0, 9000),
        // Phase-8.5：注入 totalHours 给 review.service 用于"课时连贯性"审核（维度 8）
        totalHours: lessonHours,                          // T7
        minutesPerHour: lessonMinutesPerHour2,            // T8
      };

      // ── ① 页级结构契约统一（2026-08-20 九节批量审计根治）─────────────────
      //   旧链路：generateWithRetry（formal-generator 五段时间轴重写）——把 draft 层
      //   "以每页 PPT 为口播骨架"铁律生成的页级结构整个打碎（9节实测页标题匹配 1-4/13），
      //   且 formal-generator 的 ensureSentence 硬插固定开场句造成跨节逐字雷同（3/9节同句）。
      //   新链路：**页级 draft 就是正式稿基底**（结构不重排），质量把关交给下方
      //   reviewAndRevise 9 维审核 + 修订。老师单节路径（draft 直接导出）与批量路径自此同源。
      console.log(`[v2:lessonGenerateFormal] 页级契约链路：draft 基底 → reviewAndRevise（9 维度审核）`);
      const result = { script: priorDraft, audit: null };
      const retryQuality = null;
      const attempts = 0;
      const exhausted = false;

      // ── ② reviewAndRevise：9 维度审核（referenceFusionDepth / fiveStepTransform / timelineConsistency）──
      let reviewMeta = null;
      let finalScript = result?.script || '';
      const hasRichContext = Boolean(notebookContext.softwareTools || notebookContext.jobTargets || notebookContext.referenceContext);
      const skipReview = payload.skipReview === true;

      if (hasRichContext && !skipReview && aiClient && finalScript) {
        try {
          reviewMeta = await reviewAndRevise({
            script: finalScript,
            notebookContext,
            aiClient,
            autoRevise: true,
          });
          if (reviewMeta?.revised_success && reviewMeta.revised) {
            console.log(`[v2:lessonGenerateFormal] AI 审核触发自动修订（原 ${finalScript.length} 字 → 修订后 ${reviewMeta.revised.length} 字）`);
            finalScript = reviewMeta.revised;
          } else if (reviewMeta && reviewMeta.reviewed === false) {
            // 2026-09-29 B2 遗留①：原来这里对"没审"也打「AI 审核通过：score=0」，日志把 REVIEW_SKIPPED 伪装成通过
            console.warn(`[v2:lessonGenerateFormal] AI 审核未完成（未经审核，确认前需老师知情）：${reviewMeta.skipReason}`);
          } else {
            console.log(`[v2:lessonGenerateFormal] AI 审核通过：score=${reviewMeta?.score} attempts=${reviewMeta?.attempts || 1} subscores=${JSON.stringify(reviewMeta?.subscores || {})}`);
          }
        } catch (e) {
          console.warn(`[v2:lessonGenerateFormal] reviewAndRevise 失败（不阻断）：${e.message}`);
        }
      }

      // F73（2026-08-27）：无据阈值确定性清洗。F71/F72 两轮 prompt 实验都压不住
      //   "准确率低于 92% 就回退"（老师三次实测该数字均在）→ 转代码层，零 AI 成本。
      try {
        const sanitizer = require('../../services/lecture-threshold-sanitizer.service');
        const r = sanitizer.sanitizeUnanchoredThresholds(finalScript, {
          materials: Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [],
          courseFacts: notebook?.courseFacts || null,
        });
        if (r.changes.length) {
          console.log(`[v2:lessonGenerateFormal] 无据阈值清洗 ${r.changes.length} 处：${r.changes.slice(0, 4).join('；')}`);
          finalScript = r.text;
        }
      } catch (e) { console.warn('[v2:lessonGenerateFormal] 阈值清洗失败（不阻断）：' + e.message); }

      return {
        success: true,
        data: {
          finalScript,
          audit: result?.audit || null,
          lessonMeta,
          referenceFilterAudit,   // 2026-05-15 加固问题一 B：相关性过滤审计明细
          textbookRetrieval: formalTextbookReceipt,   // v4.8 第③批（P1-4）：正式稿也给回执 {matchedFiles, matchedSegments, dropped, reason}
          // 质量元数据（前端可显示给老师）
          qualityMeta: {
            attempts,                              // 重试次数
            exhausted,                             // 是否耗尽重试仍不达标
            retryQuality,                          // 最后一次质量评分
            reviewScore: reviewMeta?.score || null,
            reviewSubscores: reviewMeta?.subscores || null,
            // 2026-08-07（审计 H-5）："没审"和"审过"必须可区分。
            //   reviewed=false 时 reviewSkipped=true + 原因，前端据此显示"⚠ 本稿未经 AI 审核"。
            reviewSkipped: reviewMeta ? reviewMeta.reviewed === false : true,
            reviewSkipReason: reviewMeta?.skipReason || (reviewMeta ? '' : '未启用审核'),
            // 2026-09-29 B2 遗留①：审核调用次数（解析失败重试一次）+ 每次失败的诊断（原因 / finish_reason / token / 回复首尾 200 字）
            reviewAttempts: reviewMeta?.attempts || 0,
            reviewParseFailures: Array.isArray(reviewMeta?.parseFailures) ? reviewMeta.parseFailures : [],
            reviewSuggestions: reviewMeta?.suggestions || [],
            // 2026-05-15 v4.1.4：把 review issues 也带给前端，否则老师看不到 AI 具体指出哪里有问题
            reviewIssues: Array.isArray(reviewMeta?.issues) ? reviewMeta.issues : [],
            reviewSummary: reviewMeta?.summary || '',
            revisedByReview: !!reviewMeta?.revised_success,
          },
        },
      };
    } catch (e) {
      console.error('[v2:lessonGenerateFormal] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 保存 ──────────────────────────────────────────────────
  ipcMain.handle('v2:lessonSave', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const lessonId = payload.lessonId ? Number(payload.lessonId) : null;
      const lessonMeta = payload.lessonMeta || {};
      const content = payload.content || {};

      // 2026-05-16 v4.1.4 老师反馈："已确认但进度 0/36"
      //   根因：原版用整体 metadata 替换，前端如果以"空表单"触发 save，
      //   metadata.lessonNumber/topic/theoryHours 全部归零，title 字段却保留旧值 → 数据不一致。
      //   修法：① 取出已存 metadata 做 base；② 用 payload 的字段做 patch；③ 空字符串 / 0 不覆盖非零原值。
      const existingArtifact = lessonId
        ? (typeof db.listArtifacts === 'function'
            ? (await db.listArtifacts({ notebookId })).find((a) => Number(a.id) === Number(lessonId))
            : null)
        : null;
      const existingMeta = existingArtifact?.metadata || {};
      // 2026-09-26 台账 B9（后端兜底）：调用方没带 qualityMeta / referenceFilterAudit 时沿用库里的，不许把审核元数据静默抹掉
      if (existingArtifact && existingArtifact.content) {
        if (content.qualityMeta === undefined && existingArtifact.content.qualityMeta) content.qualityMeta = existingArtifact.content.qualityMeta;
        if (content.referenceFilterAudit === undefined && existingArtifact.content.referenceFilterAudit) content.referenceFilterAudit = existingArtifact.content.referenceFilterAudit;
      }

      const pickNum = (next, prev) => {
        const n = Number(next);
        if (Number.isFinite(n) && n > 0) return n;
        return Number(prev) || 0;
      };
      const pickStr = (next, prev) => {
        const s = String(next || '').trim();
        return s || String(prev || '').trim();
      };

      const metadata = {
        lessonNumber: pickNum(lessonMeta.lessonNumber, existingMeta.lessonNumber) || 1,
        topic: pickStr(lessonMeta.topic, existingMeta.topic),
        chapter: pickStr(lessonMeta.chapter, existingMeta.chapter),
        theoryHours: pickNum(lessonMeta.theoryHours, existingMeta.theoryHours),
        practiceHours: pickNum(lessonMeta.practiceHours, existingMeta.practiceHours),
        weekRange: pickStr(lessonMeta.weekRange, existingMeta.weekRange),
        phase: 'phase-9',
        source: 'v2:lessonSave',
      };

      let artifact;
      if (lessonId && typeof db.updateArtifact === 'function') {
        artifact = await db.updateArtifact(lessonId, {
          content,
          metadata,
          status: 'draft',
          title: `第 ${metadata.lessonNumber} 节·${metadata.topic || '未命名'}（${metadata.theoryHours + metadata.practiceHours}学时）`,
        });
      } else {
        artifact = await db.createArtifact({
          notebookId,
          type: 'lecture_final',
          stage: 'lecture',
          title: `第 ${metadata.lessonNumber} 节·${metadata.topic || '未命名'}（${metadata.theoryHours + metadata.practiceHours}学时）`,
          content,
          confirmed: false,
          status: 'draft',
          metadata,
        });
      }

      return { success: true, data: { lessonId: artifact?.id, metadata } };
    } catch (e) {
      console.error('[v2:lessonSave] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 确认 ──────────────────────────────────────────────────
  ipcMain.handle('v2:lessonConfirm', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const lessonId = Number(payload.lessonId);
      if (!Number.isFinite(lessonId) || lessonId <= 0) return { success: false, error: 'lessonId 无效' };
      if (typeof db.updateArtifact !== 'function') return { success: false, error: 'db.updateArtifact 不存在' };
      // v4.8 第③批（Codex P0-3）：审核跳过/失败不能静默过。统一 gate：pass | acknowledge。
      //   acknowledge 时前端弹"仍要确认？"，老师点了才带 acknowledgeSkippedReview=true 再来；结果留痕在 metadata.reviewGate。
      const artBefore = await db.getArtifactById(lessonId);
      const gate = require('../../services/review.service').reviewGate(artBefore && artBefore.content ? artBefore.content.qualityMeta : null);
      if (gate.gate === 'acknowledge' && payload.acknowledgeSkippedReview !== true) {
        return { success: false, code: 'REVIEW_SKIPPED', gate, error: `本稿未经 AI 审核（${gate.skipReason}）。确认前请知情：先看一遍正文，再点「仍要确认」。` };
      }
      const updated = await db.updateArtifact(lessonId, {
        confirmed: true,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
        metadata: { ...((artBefore && artBefore.metadata) || {}), reviewGate: { ...gate, acknowledged: gate.gate === 'acknowledge', at: new Date().toISOString() } },
      });
      // D9.1（2026-05-18）：per-lesson confirm 后必须触发 stage 解锁重新计算
      //   旧 BUG：只翻 artifact.confirmed，但 workflowState.unlockedStages 不更新 → 下游永远等不到信号
      const notebookId = Number(updated?.notebookId || payload.notebookId);
      // 2026-08-20 补漏：讲稿是唯一没挂"确认即归档"的按节阶段（design/quiz/homework/video 都有）
      //   ——老师批量生成 9 节后 04-课堂讲稿 目录是空的。与 quiz 同款：失败不阻断确认。
      if (Number.isFinite(notebookId) && notebookId > 0) {
        try {
          const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
          archiveConfirmedArtifact({ db, notebookId, stage: 'lecture', artifactId: lessonId })
            .catch((e) => console.warn('[auto-archive] lecture 异步失败：' + e.message));
        } catch (e) { console.warn('[auto-archive] lecture 触发失败：' + e.message); }
      }
      if (Number.isFinite(notebookId) && notebookId > 0 && typeof syncWorkflowStageAvailability === 'function') {
        try {
          // 2026-08-18 老师反馈「确认后直接跳走，来不及导出 Word」：
          //   preferredStage 从 'quiz' 改回 'lecture'——确认只解锁下游，不代替老师翻页。
          //   与课件环节同款拍板：确认≠跳走，去下一环节由老师点「下一阶段」按钮。
          await syncWorkflowStageAvailability(notebookId, { preferredStage: 'lecture' });
          // v4.3.3 Codex #5：上游 lecture 改 → quiz/homework/video/report 标 dirty
          if (typeof db.markDownstreamDirty === 'function') {
            const r = await db.markDownstreamDirty(notebookId, 'lecture', 'lecture-confirmed');
            console.log(`[v2:lessonConfirm] 已标 ${r.affected} 个下游 artifact dirty`);
          }
          console.log(`[v2:lessonConfirm] 已触发 stage unlock 重算（notebookId=${notebookId}），preferredStage=quiz`);
        } catch (syncErr) {
          console.warn('[v2:lessonConfirm] syncWorkflowStageAvailability 失败:', syncErr.message);
        }
      }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'lecture', artifactId: lessonId, channel: 'v2:lessonConfirm' });
      return { success: true, data: { lessonId, confirmed: true } };
    } catch (e) {
      console.error('[v2:lessonConfirm] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 🔧 AI 自动修复（2026-08-21 老师拍板「AI先修老师批」）────────────────────
  //   ②复核发现的问题，机器能修的机器修：诊断(确定性) → 指令模板(确定性) → AI patch
  //   → 修后校验(页骨架不减/正文不缩水) → 落库(过本体闸门) → 重跑质检 → 返回修复报告。
  //   payload: { notebookId, lessonNumber }
  ipcMain.handle('v2:lectureAutoFix', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      if (!notebookId || !lessonNumber) return { success: false, error: '缺 notebookId / lessonNumber' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      const autofix = require('../../services/lecture-autofix.service');
      const reviewSvc = require('../../services/batch-review.service');
      const artifacts = await db.getArtifactsByNotebook(notebookId);
      const artifact = artifacts
        .filter((a) => a.type === 'lecture_final' && a.status !== 'deleted'
          && (Number(a.metadata?.lessonNumber) || Number(a.content?.lessonMeta?.lessonNumber)) === lessonNumber)
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (!artifact) return { success: false, error: `第 ${lessonNumber} 节没有讲稿产物` };

      const sch = artifacts.filter((a) => a.type === 'schedule_table')
        .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
      const scheduleRow = (sch?.content?.schedule || []).find((r) => Number(r.session) === lessonNumber);

      // ① 针对最新稿重新诊断（不吃前端传来的旧 findings）
      const before = reviewSvc.reviewLectureLesson(artifact, { scheduleRow, notebook });
      const meta = artifact.metadata || {};
      const hours = (Number(meta.theoryHours) || 0) + (Number(meta.practiceHours) || 0) || Number(meta.totalHours) || 2;
      const lfx = require('../../../shared/lecture-format');
      const topicLecture = lfx.isTopicLecture(String(artifact.content?.finalScript || artifact.content?.draftScript || ''));   // 2026-10-04 专题讲义换一套修复指令
      const { instruction, fixableCount, skipped } = autofix.buildCombinedInstruction(before.findings, { hours, topic: topicLecture });
      if (!fixableCount) {
        return { success: true, data: { nothingToFix: true, before: before.findings, skipped, lessonNumber } };
      }

      const aiClient = await pickAiClient(payload, db);
      if (!aiClient) return { success: false, error: '未配置 AI 客户端' };
      const script = String(artifact.content?.finalScript || artifact.content?.draftScript || '');
      let patched = '';
      try {
        patched = await aiClient.chatJson({
          systemPrompt: instruction,
          userPrompt: script.slice(0, 18000),
          temperature: 0.3,
          maxTokens: 14000,
          asText: true,
        });
      } catch (e) {
        return { success: false, error: `AI 修复失败：${e.message}` };
      }
      patched = String(patched || '').trim();
      if (topicLecture) patched = lfx.toReaderVersion(patched);   // AI 新加的〔来源〕归到文末，原有出处保留（幂等）

      // ② 修后校验：AI 把稿子改坏就拒收（页骨架不减、正文不缩水超10%）
      const check = autofix.validatePatchedScript(script, patched);
      if (!check.ok) return { success: false, error: `修复稿被拒收：${check.reason}——原稿未动，请重试或手改` };

      // ③ 落库（过本体闸门）：内容变了必须重新确认
      const updated = await db.updateArtifact(artifact.id, {
        content: { ...(artifact.content || {}), finalScript: patched },
        status: 'edited',
        confirmed: false,
      });

      // ④ 重跑质检出修复报告
      const after = reviewSvc.reviewLectureLesson(updated, { scheduleRow, notebook });
      console.log(`[v2:lectureAutoFix] 第${lessonNumber}节：修 ${fixableCount} 项，问题 ${before.findings.length}→${after.findings.length}，字数 ${script.length}→${patched.length}`);
      return {
        success: true,
        data: {
          lessonNumber,
          fixedTargets: fixableCount,
          before: before.findings,
          after: after.findings,
          afterStatus: after.status,
          skipped,                       // 需老师拍板的问题清单
          beforeChars: script.length,
          afterChars: patched.length,
          instruction,                   // 报告兜底：执行了什么指令
        },
      };
    } catch (e) {
      console.error('[v2:lectureAutoFix] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── D9.3（2026-05-18）：手动强制解锁下游 ─────────────────────────────────────
  //   场景：质量校验误报 / 老师确认通过但 unlockedStages 没刷新 / 老师明确想跳过门槛
  //   接受 reason 字段写日志，但不阻塞操作
  ipcMain.handle('v2:forceUnlockNextStage', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const fromStage = String(payload.fromStage || '').trim();
      const reason = String(payload.reason || '老师手动强制解锁').trim();
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!fromStage) return { success: false, error: 'fromStage 必填（如 lecture / ppt / quiz / homework）' };
      // v4.3.3 Codex #1：单一来源，引用 contracts.js（避免漂移）
      const { STAGE_ORDER, STAGE_PRIMARY_TYPE } = require('../../v2/contracts');
      const idx = STAGE_ORDER.indexOf(fromStage);
      if (idx < 0 || idx >= STAGE_ORDER.length - 1) {
        return { success: false, error: `fromStage 无效或已是末尾阶段：${fromStage}` };
      }
      const nextStage = STAGE_ORDER[idx + 1];
      const productType = STAGE_PRIMARY_TYPE[fromStage];
      if (!productType) return { success: false, error: `不支持强制解锁 from ${fromStage}` };

      // 2. 检查是否已有 confirmed 产物——如果有，无需写占位
      const items = await db.listArtifacts({ notebookId }) || [];
      const alreadyConfirmed = items.some((a) => a.type === productType && a.stage === fromStage && a.confirmed === true);

      if (!alreadyConfirmed) {
        // 写一个最小占位产物，明确标 forceUnlocked=true 以便审计
        await db.createArtifact({
          notebookId,
          type: productType,
          stage: fromStage,
          title: `[强制解锁占位] ${fromStage} → ${nextStage}`,
          content: { _forceUnlocked: true, reason, createdAt: new Date().toISOString() },
          confirmed: true,
          status: 'confirmed',
          metadata: { forceUnlocked: true, reason, fromStage, nextStage },
        });
        console.warn(`[v2:forceUnlockNextStage] 写占位 confirmed artifact（${productType}）解锁 ${nextStage}（reason: ${reason}）`);
      }

      // 3. 触发 stage availability 重算
      if (typeof syncWorkflowStageAvailability === 'function') {
        await syncWorkflowStageAvailability(notebookId, { preferredStage: nextStage });
      }

      return {
        success: true,
        data: {
          notebookId,
          fromStage,
          nextStage,
          alreadyConfirmed,
          message: alreadyConfirmed
            ? `${fromStage} 已有确认产物，已重新计算 stage unlock → ${nextStage} 应已解锁`
            : `已写占位产物 + 解锁 ${nextStage}（reason: ${reason}）`,
        },
      };
    } catch (e) {
      console.error('[v2:forceUnlockNextStage] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  // ── 导出本节 Word（沿用 export/word.js 的 exportLectureWord）──
  ipcMain.handle('v2:lessonExportWord', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const lessonId = Number(payload.lessonId);
      if (!Number.isFinite(lessonId) || lessonId <= 0) return { success: false, error: 'lessonId 无效' };
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({}) : [];
      const lesson = items.find((a) => a.id === lessonId);
      if (!lesson) return { success: false, error: '节课不存在' };
      const notebook = await db.getNotebookById(lesson.notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      const meta = lesson.metadata || {};
      const finalScript = lesson.content?.finalScript || '';
      const lectureTitle = `第 ${meta.lessonNumber || 1} 节·${meta.topic || '未命名'}`;

      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: '导出本节讲稿 Word',
        defaultPath: `${notebook.name || '课程'}-${lectureTitle}.docx`,
        filters: [{ name: 'Word Document', extensions: ['docx'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const outputPath = picked.filePath.endsWith('.docx') ? picked.filePath : `${picked.filePath}.docx`;

      const filePath = await exportLectureWord({
        // 2026-08-18 审计发现「本节学时 20（理论0/实践0）」：节课元数据从没传进信息表，
        //   课程总学时被当成本节学时。挂上 lessonMeta（节次/主题/理论/实践的权威来源）
        notebook: { ...notebook, lessonMeta: meta },
        lectureTitle,
        lectureScript: finalScript,
        mergeReport: null,
        outputPath,
      });

      return { success: true, data: { filePath } };
    } catch (e) {
      console.error('[v2:lessonExportWord] 异常：', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register, _internal: { resolveTopicFromSchedule, pickLatestSchedule, buildLessonContextText } };
