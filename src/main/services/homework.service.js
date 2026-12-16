/**
 * homework.service.js — Step 6 课后作业生成（v4.3.3）
 *
 * 与 quiz.service 的差异：
 *   - quiz 是课中即时检测（每页 PPT 1-2 道，多选/判断为主）
 *   - homework 是课后练习（综合应用，少量但深度，简答/实操/调研为主）
 *
 * 输出：HomeworkSet
 *   {
 *     metadata: { lessonNumber, topic, totalTasks, estimatedHours, generatedAt },
 *     tasks: [
 *       {
 *         id, type,                   // 'reading' | 'short_answer' | 'practice' | 'project' | 'research'
 *         title,                      // 作业标题
 *         description,                // 详细说明
 *         deliverables,               // 老师要收什么（PDF/Word/演示等）
 *         estimatedMinutes,           // 预计耗时
 *         knowledgePoints,            // 检验哪些知识点（数组）
 *         evaluationCriteria,         // 评分要点
 *         referenceMaterials,         // 推荐参考资料（不强制）
 *       }
 *     ]
 *   }
 */

'use strict';

function buildHomeworkContext(pptPages = [], lectureScript = '') {
  const lines = ['═══ PPT 骨架 + 讲稿要点（作业基于此设计）═══', ''];
  pptPages.forEach((p) => {
    const keyContent = Array.isArray(p.keyContent)
      ? p.keyContent.filter(Boolean).join(' · ')
      : String(p.keyContent || '').split('\n').filter(Boolean).join(' · ');
    lines.push(`▶ P${p.pageNumber} 《${p.title || '未命名'}》`);
    if (keyContent) lines.push(`  要点：${keyContent.slice(0, 200)}`);
    lines.push('');
  });
  if (lectureScript) {
    lines.push('═══ 讲稿正文 ═══');
    const script = String(lectureScript);
    const body = script.split(/\n##\s+参考与出处\s*(?:\r?\n|$)/u, 1)[0];
    lines.push(body.length <= 5000 ? body
      : [body.slice(0, 3500), '〔中段节选省略〕', body.slice(-1500)].join('\n\n'));
  }
  return lines.join('\n');
}

async function generateHomeworkFromLecture({ aiClient, lessonMeta = {}, pptPages = [], lectureScript = '', options = {} , courseMaterials = [], courseFactsText = '' }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: 'aiClient 未配置或缺 chatJson 方法' };
  }
  if ((!Array.isArray(pptPages) || pptPages.length === 0) && !lectureScript) {
    return { success: false, error: 'pptPages 和 lectureScript 都为空，无素材出作业' };
  }

  // 老师拍板 ⑦（2026-09-29）：不再 `|| 4` 兜底（H14）——题数由 v2:homeworkGenerate 从进度表「作业次数」读好传进来
  if (!(Number(options.taskCount) > 0)) return { success: false, code: 'HOMEWORK_COUNT_MISSING', error: '缺作业题数（应从进度表「作业次数」读）' };
  // B3 拍板②（2026-09-29）：放宽到 1–6 道，严格按进度表「作业次数」出题（原下限 2 取消：进度表写 1 次就出 1 道）
  const taskCount = Math.max(1, Math.min(6, Math.floor(Number(options.taskCount))));
  const lessonHours = (Number(lessonMeta.theoryHours) || 0) + (Number(lessonMeta.practiceHours) || 0);
  // 作业总耗时建议 = 课堂学时 × 30-60 分钟（每学时课后 30-60 分钟练习是合理量）
  const targetMinutesMin = Math.round(lessonHours * 30);
  const targetMinutesMax = Math.round(lessonHours * 60);

  const systemPrompt = [
    '你是职业教育课后作业设计专家。',
    '设计原则（必须严格遵守）：',
    `1. 共出 ${taskCount} 道作业，覆盖本节核心知识点。`,
    `2. 总耗时建议 ${targetMinutesMin}-${targetMinutesMax} 分钟（本节 ${lessonHours} 学时，每学时课后 30-60 分钟练习）。`,
    taskCount >= 3 ? '3. 题型组合（必须包含 ≥ 3 种）：' : `3. 题型（共 ${taskCount} 道，从下列题型中选最贴合本节的${taskCount > 1 ? '，两道题型不同' : ''}）：`,
    '   - reading（阅读延伸）',
    '   - short_answer（简答 / 思考题）',
    '   - practice（实操 · 软件操作 / 案例分析）',
    '   - project（小组项目 / 实地调研）',
    '   - research（资料搜集 / 行业研究）',
    '4. 必须给出 deliverables（要求老师收到的产物形式）。',
    '5. 必须给出 evaluationCriteria（评分要点 ≥ 3 条）。',
    '6. ❌ 严禁编造 PPT 和讲稿没出现的事实。',
    '7. ❌ 严禁出"广州纺校 / 周老师"等专属信息（除非 PPT 出现）。',
    '',
    '有本节已确认蓝图时，knowledgePoints 逐条填本项实际检测的蓝图知识点原名。实操目标要在 description 和 deliverables 中明确学生动手任务、作品或过程记录，并在 evaluationCriteria 中列出对应标准。无法核实归属时留空。',
    '输出格式（严格 JSON）：',
    '{',
    '  "tasks": [',
    '    {',
    '      "id": "hw1",',
    '      "type": "reading",',
    '      "title": "阅读最新行业报告并撰写要点摘要",',
    '      "description": "详细说明",',
    '      "deliverables": "Word 文档 · 300-500 字摘要 + 3 条个人启发",',
    '      "estimatedMinutes": 60,',
    '      "knowledgePoints": ["服装产品传播的传播媒介演变"],',
    '      "evaluationCriteria": ["要点是否完整", "个人见解深度", "格式规范"],',
    '      "referenceMaterials": ["《服装产业蓝皮书 2026》", "巨量算数行业报告"]',
    '    }',
    '  ]',
    '}',
  ].filter(Boolean).join('\n');

  // ══ 2026-08-07（B 项）：接教师备课空间。作业的任务情境优先用老师素材里的真实案例/数据，不用 AI 编的品牌。
  //   确定性检索（零 AI 筛选），逐段带出处；检索不到 → 不注入、不阻断（H14：不硬凑）。
  let _materialBlock = '';
  let supplied = [];
  try {
    const _retrieval = require('./textbook-retrieval.service');
    const _hit = await _retrieval.retrieveForLessonAsync(courseMaterials, {
      topic: String(lessonMeta.topic || ''),
      keyPoints: [], difficulties: [], phaseName: '',
      lessonNumber: Number(lessonMeta.lessonNumber) || 0,   // 2026-10-03 老师拍板 A：别节编号素材不参与
    }, { maxChars: 1800, purposes: ["content","example"] });
    if (_hit.ok && _hit.passages.length) {
      const NL = String.fromCharCode(10);
      _materialBlock = [
        '## 备课空间素材节选（本节相关，来自老师上传的资料）',
        ..._hit.passages.map((x) => '【' + x.source + ' · 第' + x.index + '段】' + x.text),
        '',
        '使用规则：具体数据/案例/知识点**优先从上面取**，用到即标注〔来源：文件名·第N段〕；',
        '上面没有的**不许自己补**——编出来的会带着"有依据"的假象混进产物。',
      ].join(NL);
      supplied = require('./product-lineage.service').suppliedPassages(courseMaterials, _hit.passages, { lessonNumber: Number(lessonMeta.lessonNumber) || 0 });
    }
  } catch (e) { if (require('./material-use-projection.service').isDecisionError(e)) throw e; console.warn('[homework.service.js] 素材检索失败，按无素材继续：' + e.message); }

  const userPrompt = [
    _materialBlock,
    courseFactsText,   // 2026-08-21 INV8 课程级事实（平台/考核/身份只许引用）
    `【课程信息】`,
    `课程：${lessonMeta.topic || '未命名'} · 第 ${lessonMeta.lessonNumber || '?'} 节 · ${lessonHours} 学时`,
    lessonMeta.chapter ? `章节：${lessonMeta.chapter}` : '',
    '',
    buildHomeworkContext(pptPages, lectureScript),
  ].filter(Boolean).join('\n');

  try {
    const raw = await aiClient.chatJson({
      systemPrompt,
      userPrompt,
      temperature: 0.5,
      maxTokens: 8000,
      responseFormat: true,
    });
    let parsed;
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      const match = String(raw).match(/\{[\s\S]*\}/);
      if (!match) throw new Error('AI 返回不是有效 JSON');
      parsed = JSON.parse(match[0]);
    }
    const tasks = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
    if (tasks.length === 0) {
      return { success: false, error: 'AI 返回 0 道作业' };
    }
    const normalized = tasks.map((t, idx) => ({
      id: String(t.id || `hw${idx + 1}`),
      type: ['reading', 'short_answer', 'practice', 'project', 'research'].includes(t.type) ? t.type : 'short_answer',
      title: String(t.title || '').trim(),
      description: String(t.description || '').trim(),
      deliverables: String(t.deliverables || '').trim(),
      estimatedMinutes: Math.max(5, Math.min(240, Number(t.estimatedMinutes) || 30)),
      knowledgePoints: Array.isArray(t.knowledgePoints) ? t.knowledgePoints.filter(Boolean).map(String) : [],
      evaluationCriteria: Array.isArray(t.evaluationCriteria) ? t.evaluationCriteria.filter(Boolean).map(String) : [],
      referenceMaterials: Array.isArray(t.referenceMaterials) ? t.referenceMaterials.filter(Boolean).map(String) : [],
    })).filter((t) => t.title.length > 0).slice(0, taskCount);   // B3 拍板②：严格按作业次数，AI 多出的题不收
    if (normalized.length < taskCount) {
      return { success: false, code: 'HOMEWORK_COUNT_MISMATCH', error: `本节需要 ${taskCount} 项作业，AI 只返回了 ${normalized.length} 项，请重新生成后审阅。` };
    }

    const totalMinutes = normalized.reduce((s, t) => s + t.estimatedMinutes, 0);
    const homeworkSet = {
      metadata: {
        lessonNumber: lessonMeta.lessonNumber,
        topic: lessonMeta.topic,
        chapter: lessonMeta.chapter,
        totalTasks: normalized.length,
        totalEstimatedMinutes: totalMinutes,
        estimatedHours: Math.round(totalMinutes / 60 * 10) / 10,
        generatedAt: new Date().toISOString(),
      },
      tasks: normalized,
    };
    // v4.3.3 Codex Round 10 P1.2：统一返回结构 { success, data: { product } }
    return {
      success: true,
      data: { product: homeworkSet, homeworkSet, raw: '' },
      homeworkSet, supplied,
    };
  } catch (err) {
    return { success: false, error: `AI 出作业失败：${err.message}` };
  }
}

module.exports = {
  generateHomeworkFromLecture,
  buildHomeworkContext,
};
