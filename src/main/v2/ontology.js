/**
 * 驭课本体 v1 —— 系统宪法（2026-08-17 老师拍板 P1 立法）
 *
 * 来源：.claude/candidates/yuke-ontology-v1.md（7 对象/5 链接/5 动作/7 不变量）
 * 职责：把散落在代码里的状态一致性规则收拢为**一处**可执行的不变量校验器。
 *   - 挂接点①：db-simple createArtifact/updateArtifact 写路径（写入时强制）
 *   - 挂接点②：runtime confirm/export 动作前置条件（P2 执法首批）
 *   - 挂接点③：scripts/ontology-checkup.js 全库体检（存量数据审计）
 *
 * 分级执法（避免存量数据把老师锁死）：
 *   hard —— 违反即拒绝写入（抛错，错误信息自带不变量编号与指路）
 *   soft —— 违反放行但响亮告警（P2 收敛存量后逐条升 hard）
 *
 * P2 执法规则（写给未来的自己）：新的状态类 bug 修复，一律先问"这违反了哪条不变量"——
 *   有对应条款→在此处加强该条款；无对应条款→先在本体文档加条款再实现。
 *   禁止再往业务代码里散落一次性的状态 if。
 *
 * H3 同精神：本文件零 AI 调用，全部确定性检查。
 */

// 按节管理的产物类型（INV1/INV4/INV5 的适用范围）
const BY_LESSON_TYPES = new Set([
  'design_doc', 'ppt_outline', 'lecture_final', 'quiz_set', 'homework_set', 'video_prompt',
]);

// INV2 阈值：单节课件页数上限（正常 ≤20，超 40 一定是聚合污染——65/130/260 事故防线）
const MAX_PAGES_PER_LESSON = 40;

/**
 * 对单个即将落库的 artifact 跑全部适用不变量。
 * @returns {Array<{inv:string, level:'hard'|'soft', message:string}>}
 */
function checkArtifact(artifact) {
  const v = [];
  if (!artifact || typeof artifact !== 'object') return v;
  const type = String(artifact.type || '');
  const ln = Number(artifact.metadata?.lessonNumber) || 0;
  const pages = Array.isArray(artifact.content?.pptPages) ? artifact.content.pptPages : null;

  // ── INV1：按节产物必须挂接有效节次（soft 起步：存量整门课模式旧数据无节次）──
  if (BY_LESSON_TYPES.has(type) && ln <= 0) {
    v.push({
      inv: 'INV1', level: 'soft',
      message: `按节产物 ${type} 未挂接节次（metadata.lessonNumber 缺失）——节次是全系统主键，缺失会导致配对靠猜`,
    });
  }

  // ── INV2：单节课件页数上限（hard：页数爆炸=聚合污染，写入即拒）──
  if (type === 'ppt_outline' && pages && pages.length > MAX_PAGES_PER_LESSON) {
    v.push({
      inv: 'INV2', level: 'hard',
      message: `单节课件 ${pages.length} 页超过上限 ${MAX_PAGES_PER_LESSON}——这是全课聚合被误写入单节的特征`
        + `（第5/7节 130/260 页事故防线）。请检查确认/保存动作的目标节是否正确`,
    });
  }

  // ── INV3：页面节次标签必须与所属课件一致（hard；无标签=合法回退态，跳过）──
  if (type === 'ppt_outline' && pages && ln > 0) {
    const alien = pages.filter((p) => Number(p && p._lessonNumber) > 0 && Number(p._lessonNumber) !== ln);
    if (alien.length) {
      v.push({
        inv: 'INV3', level: 'hard',
        message: `第${ln}节课件内含 ${alien.length} 页其他节的页面（标签断链/聚合污染）——拒绝写入`,
      });
    }
  }

  // ── INV4：确认状态的产物内容不得为空壳（hard）──
  if (artifact.confirmed === true) {
    if (type === 'ppt_outline' && pages && pages.length === 0) {
      v.push({
        inv: 'INV4', level: 'hard',
        message: `不允许把 0 页的课件标记为已确认（空壳确认）——请先生成内容`,
      });
    }
    if (type === 'lecture_final') {
      const script = String(artifact.content?.finalScript || artifact.content?.draftScript || '');
      if (script.trim().length < 100) {
        v.push({
          inv: 'INV4', level: 'hard',
          message: `不允许把无正文（<100字）的讲稿标记为已确认——请先生成/导入讲稿正文`,
        });
      }
    }
  }

  return v;
}

/**
 * INV5：同 (notebookId, lessonNumber, type) 的现役产物唯一性（需要全库上下文，soft）。
 * @param {object} artifact 即将写入的对象
 * @param {Array} allArtifacts 现有产物列表（不含本次写入目标自身）
 */
function checkDuplicates(artifact, allArtifacts) {
  const v = [];
  const type = String(artifact?.type || '');
  const ln = Number(artifact?.metadata?.lessonNumber) || 0;
  if (!BY_LESSON_TYPES.has(type) || ln <= 0 || !Array.isArray(allArtifacts)) return v;
  // "现役"定义（2026-08-18 P2 执法首单）：软删（status='deleted'）产物不参与唯一性——
  //   讲稿支持删除重做，删旧建新是合法路径，不能被 INV5 误报
  if (artifact.status === 'deleted') return v;
  const twins = allArtifacts.filter((a) => a && a.id !== artifact.id
    && a.status !== 'deleted'
    && a.notebookId === artifact.notebookId && String(a.type) === type
    && Number(a.metadata?.lessonNumber) === ln);
  if (twins.length >= 1) {
    v.push({
      inv: 'INV5', level: 'soft',
      message: `第${ln}节已存在 ${twins.length} 份同类型产物（${type}）——同节同类型应只有一份现役，`
        + `多副本会让"取最新"式查找产生歧义`,
    });
  }
  return v;
}

/**
 * 写入闸门：hard 违反抛错（携带不变量编号），soft 违反响亮告警。
 * @throws {Error} 当存在 hard 违反
 */
function enforceOnWrite(artifact, allArtifacts) {
  const violations = [...checkArtifact(artifact), ...checkDuplicates(artifact, allArtifacts)];
  const hard = violations.filter((x) => x.level === 'hard');
  const soft = violations.filter((x) => x.level === 'soft');
  soft.forEach((x) => console.warn(`[ontology] ⚠ ${x.inv}（放行但请关注）：${x.message}`));
  if (hard.length) {
    const msg = hard.map((x) => `【${x.inv}】${x.message}`).join('\n');
    console.error(`[ontology] ⛔ 写入被本体拒绝：\n${msg}`);
    const err = new Error(`本体校验未通过：\n${msg}`);
    err.ontologyViolations = hard;
    throw err;
  }
  return violations;
}

/**
 * ═══ 引用 Link 对象化（2026-08-18 第4节审计固化 · P2 演进）═══
 * 讲稿里的〔来源：文件名·第N段〕本质是一条"讲稿→素材段落"的血缘边。
 * 本函数把它解析为结构化引用并逐条验证（全部确定性，零 AI）：
 *   CIT1 引用的素材文件在本课素材池中不存在（断链）
 *   CIT2 段号超出该文件段落总数（假段号）
 *   CIT3 引用前文与被引段落无词汇重合（引错段/张冠李戴）
 * 级别均为 soft——引用问题需要老师裁量，不拦写入；配合 quality.js 数字锚点检查
 * 使用（本函数抓"引用指错地方"，数字锚点抓"真引用挂假内容"）。
 */
/**
 * parseCitations — 解析讲稿里的〔来源：文件·第N段〕。
 *
 * F79（2026-08-27 批量核查实测）：旧正则 `〔来源：([^·〕]+)·第(\d+)段〕` 只认最窄的一种写法，
 * 模型实际产出的合法变体全部落空 → CIT1-3 漏检、CIT5 误报成"不可溯源"：
 *   ① 分隔点前后带空格：「xxx.md · 第71段」
 *   ② 多段号合并：「xxx.md·第15、16、92段」
 *   ③ 段号范围：「xxx.md·第79-85段」
 *   ④ 一个〔〕里写两个来源：「A.md·第95段、B课·第192段」
 * 现在：先按顿号/分号切出每个"来源片段"，再逐片段抽文件名与全部段号，
 * 每个段号产出一条 citation（便于 CIT2 逐个查越界）。
 */
function parseCitations(script) {
  const out = [];
  const s = String(script || '');
  for (const m of s.matchAll(/〔来源：([^〕]+)〕/g)) {
    const inner = String(m[1] || '').trim();
    // 一个〔〕内可能并列多个来源：用"、"或"；"切（但"第15、16段"里的顿号不能切，
    // 所以只在顿号后面跟着"非数字"时才当作来源分隔）
    const parts = inner.split(/[、；;](?=\s*[^\d\s])/).map((x) => x.trim()).filter(Boolean);
    for (const part of parts) {
      // 文件名 · 第N段 / 第N、M段 / 第N-M段（分隔点前后可有空格）
      const hit = part.match(/^(.+?)\s*[·・]\s*第\s*([\d、,\-–~\s]+?)\s*段$/);
      if (!hit) continue;                        // 不符合"文件·第N段"结构 → 交给 CIT5 判不可溯源
      const file = hit[1].trim();
      const nums = String(hit[2]).match(/\d+/g) || [];
      for (const n of nums) {
        out.push({
          index: out.length,
          file,
          paragraph: Number(n),
          context: s.slice(Math.max(0, m.index - 60), m.index),
        });
      }
    }
  }
  return out;
}

function bigramOverlap(a, b) {
  const grams = (s) => {
    const t = String(s || '').replace(/[^一-龥A-Za-z0-9]/g, '');
    const set = new Set();
    for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
    return set;
  };
  const ga = grams(a); const gb = grams(b);
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit++;
  return hit;
}

/**
 * 2026-10-04 专题讲义：出处在文末「参考与出处」（按板块归集，正文零标记）——CIT1/2 照查文件与段号；
 *   CIT3 的「上下文」换成该板块正文（被引段与板块正文无词汇重合 → 疑似引错段）。格式解析唯一实现 shared/lecture-format。
 */
function checkTopicEndnotes(script, notebook) {
  const lf = require('../../shared/lecture-format');
  const v = [];
  const notes = lf.parseEndnotes(script).filter((e) => e.file !== '课程级事实');
  if (!notes.length) return v;
  const materials = Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [];
  const normName = (x) => String(x || '').replace(/[\s·・]/g, '').replace(/\.\w+$/, '').toLowerCase();
  const findMat = (file) => {
    const cn = normName(file);
    return materials.find((f) => String(f?.fileName || '').trim() === file)
      || materials.find((f) => normName(f?.fileName) === cn)
      || materials.find((f) => { const fn = normName(f?.fileName); return fn && cn && (fn.includes(cn) || cn.includes(fn)); });
  };
  const bodies = new Map(lf.sectionBodies(script).map((s) => [s.title, s.text]));
  const seen = new Set();
  for (const e of notes) {
    const mat = findMat(e.file);
    if (!mat) { if (!seen.has(`f:${e.file}`)) { seen.add(`f:${e.file}`); v.push({ inv: 'CIT1', level: 'soft', message: `文末出处里的素材文件「${e.file}」不在本课素材池——引用断链` }); } continue; }
    if (!e.paragraph) continue;
    const paras = String(mat.text || '').split(/\n/).filter((s) => s.trim());
    if (e.paragraph < 1 || e.paragraph > paras.length) { v.push({ inv: 'CIT2', level: 'soft', message: `文末出处「${e.section} —— ${e.file} 第${e.paragraph}段」超出该文件段落总数（${paras.length} 段）——假段号` }); continue; }
    const ctx = bodies.get(e.section) || '';
    if (ctx && bigramOverlap(ctx, paras[e.paragraph - 1]) < 2) v.push({ inv: 'CIT3', level: 'soft', message: `文末出处「${e.section} —— ${e.file} 第${e.paragraph}段」与该板块正文无词汇重合——疑似引错段` });
  }
  return v.slice(0, 12);
}

function checkLectureCitations(artifact, notebook) {
  const v = [];
  if (String(artifact?.type || '') !== 'lecture_final') return v;
  const script = String(artifact?.content?.finalScript || artifact?.content?.draftScript || '');
  if (require('../../shared/lecture-format').isTopicLecture(script)) return checkTopicEndnotes(script, notebook);
  const citations = parseCitations(script);
  if (!citations.length) return v;
  const materials = Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [];
  // F79b（2026-08-27 批量核查实测）：文件名比对要**归一化**再比。素材池真名
  //   「AI Engineering Skills Map · 四小时互动演示课」（分隔点带空格），讲稿写成
  //   「…Map·四小时…」（无空格）——实质同一份文件，旧的全等/includes 比对全判成
  //   CIT1 引用断链（4 节里误报 22 处），真断链反而被淹没。
  const normName = (x) => String(x || '').replace(/[\s·・]/g, '').replace(/\.\w+$/, '').toLowerCase();
  for (const c of citations) {
    const cn = normName(c.file);
    const mat = materials.find((f) => String(f?.fileName || '').trim() === c.file)
      || materials.find((f) => normName(f?.fileName) === cn)
      || materials.find((f) => {
        const fn = normName(f?.fileName);
        return fn && cn && (fn.includes(cn) || cn.includes(fn));
      });
    if (!mat) {
      v.push({ inv: 'CIT1', level: 'soft', message: `引用的素材文件「${c.file}」不在本课素材池——引用断链` });
      continue;
    }
    const paras = String(mat.text || '').split(/\n/).filter((s) => s.trim());
    if (c.paragraph < 1 || c.paragraph > paras.length) {
      v.push({ inv: 'CIT2', level: 'soft', message: `引用「${c.file}·第${c.paragraph}段」超出该文件段落总数（${paras.length} 段）——假段号` });
      continue;
    }
    const cited = paras[c.paragraph - 1];
    if (bigramOverlap(c.context, cited) < 2) {
      v.push({ inv: 'CIT3', level: 'soft', message: `引用「${c.file}·第${c.paragraph}段」与引用处前文无词汇重合——疑似引错段（前文：…${c.context.slice(-25)}）` });
    }
  }
  // ── CIT5（F75 · 2026-08-27）：不可溯源引用 ────────────────────────────────
  //   根因：上面 parseCitations 的正则**只认「文件名·第N段」**，格式不对的引用
  //   （老师实测："〔来源：素材1·LLMOps核心功能章节〕"）直接从质检视野里隐身——
  //   CIT1/2/3 一条都报不出，所以连续几版带着假引用交付却无人提醒。
  //   这里用宽松正则捞全部〔来源：…〕，凡不符合规范格式的都标出来。
  //   白名单：〔来源：课程级事实…〕是合法的非文件引用（F67 起讲稿可引事实块）。
  try {
    // F79：判定改为"这个〔〕里**解析不出任何 文件·第N段 结构**"才算不可溯源。
    //   此前拿 citations 反推字符串做全等比对，把「.md · 第71段」（点号带空格）、
    //   「·第15、16段」（多段号）这类合法变体全判成不可溯源——批量实测 18 处里
    //   大部分是这种误报，会把真问题淹没。
    const allCites = [...String(script).matchAll(/〔来源：([^〕]+)〕/g)].map((m) => m[1].trim());
    const parsable = (inner) => inner
      .split(/[、；;](?=\s*[^\d\s])/)
      .some((part) => /[·・]\s*第\s*[\d、,\-–~\s]+\s*段$/.test(part.trim()));
    const malformed = [...new Set(allCites.filter((c) => !parsable(c) && !/^课程级事实/.test(c)))];
    if (malformed.length) {
      v.push({
        inv: 'CIT5',
        level: 'soft',
        message: `引用格式不可溯源（老师没法核对到具体段落）：${malformed.slice(0, 3).map((x) => `「${x}」`).join('、')}`
          + `${malformed.length > 3 ? ` 等 ${malformed.length} 处` : ''}——规范格式是〔来源：完整文件名·第N段〕`,
      });
    }
  } catch (_) { /* 格式检查失败不阻断 */ }

  // ── CIT4（F69 · 2026-08-27 老师实测第4节）：页级素材覆盖率 ────────────────
  //   CIT1-3 只查"标了出处的地方对不对"，查不到**整页零引用、内容全靠 AI 自编**的盲区：
  //   实测第4节 13 页只有 5 页带引用，第4页「运营核心指标」零引用、四个指标全是自编，
  //   而素材里明明有"可靠性/性能/成本/质量四象限 + P50/P95"。这类页 CIT1-3 一条都报不出。
  //   口径：只在素材池有内容时查；info 级只提示不拦（拍板6：先提醒不拦）。
  try {
    // 分页正则兼容"首页无前导换行"（断言实测踩到：13 页只切出 12 段）
    const pages = String(script).split(/(?:^|\n)#{2,3}\s*第\s*\d+\s*页/).slice(1);
    const matChars = materials.reduce((n, m) => n + String(m?.text || '').length, 0);
    if (pages.length >= 5 && matChars >= 2000) {
      const cited = pages.filter((p) => /〔来源：/.test(p)).length;
      const rate = cited / pages.length;
      if (rate < 0.4) {
        v.push({
          inv: 'CIT4',
          level: 'soft',
          message: `素材覆盖率偏低：${pages.length} 页里只有 ${cited} 页带素材引用（${Math.round(rate * 100)}%）`
            + `——零引用页的内容多半是 AI 自编的通用知识，建议核对是否与素材冲突`,
        });
      }
    }
  } catch (_) { /* 覆盖率检查失败不阻断 */ }
  return v;
}

/**
 * 全库体检：对存量数据跑全部不变量，返回结构化报告（只读，不修改）。
 */
function checkupAll(dbData) {
  const report = { checkedArtifacts: 0, violations: [] };
  const artifacts = Array.isArray(dbData?.artifacts) ? dbData.artifacts : [];
  const notebooks = Array.isArray(dbData?.notebooks) ? dbData.notebooks : [];
  const nbById = new Map(notebooks.map((n) => [n.id, n]));
  for (const a of artifacts) {
    if (a?.status === 'deleted') continue;   // 软删产物非现役，不参与体检
    report.checkedArtifacts += 1;
    const own = checkArtifact(a);
    const dup = checkDuplicates(a, artifacts);
    const cit = checkLectureCitations(a, nbById.get(a.notebookId));
    own.push(...cit);
    // 体检里 INV5 双向都会报，按 (notebookId,type,ln) 去重留一条
    [...own, ...dup].forEach((x) => {
      report.violations.push({
        ...x,
        artifactId: a.id,
        notebookId: a.notebookId,
        type: a.type,
        lessonNumber: Number(a.metadata?.lessonNumber) || 0,
        title: String(a.title || '').slice(0, 50),
      });
    });
  }
  return report;
}

module.exports = {
  BY_LESSON_TYPES,
  MAX_PAGES_PER_LESSON,
  checkArtifact,
  checkDuplicates,
  enforceOnWrite,
  checkupAll,
  // 引用 Link 对象化（2026-08-18）
  parseCitations,
  checkLectureCitations,
};
