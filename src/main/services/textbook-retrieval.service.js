/**
 * textbook-retrieval.service.js — 教材原文按需检索（2026-08-06 新增）
 *
 * ── 立项原因（老师原话）────────────────────────────────────────────────
 *   「在不得拼凑讲课内容的原则基础上，这些文字稿的生成的逻辑在哪里，
 *     仅仅依靠 PPT 就会实现吗……需要什么辅助素材或者辅助功能的添加吗」
 *
 * 诊断：PPT 只有骨架（每页几个要点）。让 AI 只看 PPT 写 12000 字讲稿，
 *   它只能把同样的要点换着说法重复——**这就是"拼凑感"的机械来源**，
 *   不是 prompt 措辞问题，是**信息量不够**：输入 800 字要产出 12000 字，
 *   多出来的 11000 字只能是水。
 *
 * 解法：把教材原文/参考书接进来，作为"讲深"的内容来源。
 *
 * ── 为什么用确定性检索而不是把整本教材塞进 prompt ──────────────────────
 *   整本塞会同时触发两种失败模式（老师给的上下文工程材料里点名的）：
 *     · 分心：真正该用的那一节被几万字稀释
 *     · 混淆：AI 把别的章节的内容写进本节
 *   所以按"本节主题 + 重难点 + 当前环节"做关键词打分，只取相关段落。
 *   **不用向量检索**：中文教材的章节标题和课次标题高度重合，
 *   关键词命中已经足够准，而且可解释、可验证、零额外依赖（H8）。
 *
 * ── 反拼凑的关键设计 ──────────────────────────────────────────────────
 *   每段检索结果都带 source（文件名 + 段落序号）。讲稿生成时要求 AI 标注引用来源，
 *   老师复核时能一眼查到"这段话教材原文在哪"。没有出处的展开 = 可疑。
 */

// ── 2026-09-08 向量检索（老师拍板）：文件头「不用向量检索」的前提是"章节标题和课次标题高度重合"，
//   实测并非总成立（老师反馈"教材零命中"常见）。现在是**混合**：关键词打分照旧 + 段落向量与查询的余弦按名次加分
//   （top-12：第 1 名 +10 … 第 12 名 +1），纯语义命中的段也能入围。向量来自 doubao-embedding-vision，
//   段落按 sha1 存 passage_vectors（material-index.service）。没有向量 / 接口出错 → 与从前逐字一致。
const crypto = require('crypto');
const VEC_TOP_K = 12;
const VEC_MIN_COS = 0.3;
const hashPassage = (t) => crypto.createHash('sha1').update(String(t || '').trim()).digest('hex');
const _cfg = { getDb: null, getEmbedder: null };
/**
 * 2026-10-03 老师拍板 A（FDE 第 1 节 S12 写进了第 2 节素材里的 tau2-bench，备注引「02-rightmodel.md·第9段」）：
 *   素材按文件名编号对应节次——文件名开头写了节次（01- / 1_ / 06. / 第6课 / 第06讲 / 第 6 节）→ 只给那一节用；
 *   没写节次的文件 = 全课通用，每节都能用。原来同节文件只是 +8 分，别节的编号文件照样参与竞争（考核 / 验收这类话题每节都写，最容易串）。
 *   唯一实现：所有检索（设计 / 课件 / 讲稿 / 测验 / 作业 / 微课 / 报告）都经 retrieveForLessonRaw / retrieveForLessonAsync。
 * 2026-10-04 广纺织第 4 节课件备注引了「服装产品传播 - 第03课-….pptx」：节次写在文件名中间（课程名 + 分隔符 + 第N课），
 *   旧规则只认开头，当成全课通用 → 每节都能检索到别节课件。中间的「第N课 / 讲 / 节」前面是空格 / 连字符 / 下划线 / 间隔号时也算。
 */
const LESSON_FILE_RE = /^\s*第\s*0*(\d{1,2})\s*[课节讲]|^\s*0*(\d{1,2})[_.\-\s]|[\s_\-—·]第\s*0*(\d{1,2})\s*[课节讲]/;
function lessonOfFileName(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const m = base.match(LESSON_FILE_RE);
  const n = m ? Number(m[1] || m[2] || m[3]) : 0;
  return n > 0 && n < 100 ? n : 0;
}
/** 本节可用的素材：同节编号文件 + 无编号的通用文件；lessonNumber 缺省 → 原样 */
function materialsForLesson(list, lessonNumber) {
  const ln = Number(lessonNumber) || 0;
  if (!ln || !Array.isArray(list)) return Array.isArray(list) ? list : [];
  return list.filter((m) => { const f = lessonOfFileName(m && m.fileName); return !f || f === ln; });
}
/**
 * 产物文本里〔来源：文件·第N段〕引用了别节编号文件的文件名（2026-10-04 复核用；与 materialsForLesson 同一个 lessonOfFileName）。
 * 老师批量验收：第 2–9 节设计是素材按节限定之前生成的旧版，第 3 节引了 02-rightmodel.md 第 520 段。
 */
function crossLessonCitations(text, lessonNumber) {
  const ln = Number(lessonNumber) || 0;
  if (!ln) return [];
  const out = new Set();
  for (const m of String(text || '').matchAll(/〔来源：([^〕]+)〕/g)) {
    for (const part of m[1].split(/[；;]/)) {
      const f = part.split('·')[0].trim();
      const n = lessonOfFileName(f);
      if (n && n !== ln) out.add(f);
    }
  }
  return [...out];
}

/**
 * 别节专有名词（2026-10-04 第三轮验收：第 8、9 节设计写了 tau2-bench——它只在第 2 节素材里出现，第 8、9 节素材与原始仓库都没有；
 *   prompt 里「只写本节用到的工具」拦不住，改成数据判定）。
 * 专有名词 = 带数字或连字符 / 下划线 / 点的英文标识（tau2-bench、gpt-4o、ant-cli、claude_code 等）；
 * 「别节专有」= 在别的编号素材里出现 ≥ minCount 次、在本节编号素材里 0 次。没有本节编号素材 → 不判（无据可判）。
 * @returns {string[]} 按出现次数降序，最多 limit 个
 */
const TERM_RE = /[A-Za-z][A-Za-z0-9]*(?:[-_.][A-Za-z0-9]+)+|[A-Za-z]+\d[A-Za-z0-9]*/g;
function foreignTermsOf(materials, lessonNumber, { minCount = 3, limit = 20 } = {}) {
  const ln = Number(lessonNumber) || 0;
  const list = Array.isArray(materials) ? materials : [];
  const own = list.filter((m) => lessonOfFileName(m && m.fileName) === ln);
  if (!ln || !own.length) return [];
  const ownText = own.map((m) => String((m && m.text) || '')).join('\n').toLowerCase();
  const counts = new Map();
  for (const m of list) {
    const n = lessonOfFileName(m && m.fileName);
    if (!n || n === ln || Math.abs(n - ln) === 1) continue;   // 相邻节放行：开场回顾上一节、小结预告下一节会正当提到（第 2 节回顾第 1 节的 data-verify）
    for (const t of String((m && m.text) || '').match(TERM_RE) || []) {
      const k = t.toLowerCase();
      if (/^\d|\.(md|js|ts|tsx|py|json|txt)$/.test(k) || k.length < 4) continue;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  // 只认「工具 / 项目名」形态：带连字符、不含下划线和点（tau2-bench / phase-3-verify / claude-opus-4-7）；
  //   session_id、user.message 这类代码标识是别节的实现细节，拿来「禁写」会误伤，不收
  return [...counts.entries()].filter(([k, c]) => c >= minCount && k.includes('-') && !/[._]/.test(k) && !ownText.includes(k))
    .sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
}
/** 产物文本里出现的别节专有名词（复核用，与 foreignTermsOf 同一判定） */
function crossLessonTerms(text, materials, lessonNumber) {
  const t = String(text || '').toLowerCase();
  return foreignTermsOf(materials, lessonNumber, { limit: 200 }).filter((k) => t.includes(k));
}

/** 由 index.js 在 db 就绪后注入：检索服务不自己造 db */
function configure({ getDb = null, getEmbedder = null } = {}) { _cfg.getDb = getDb; _cfg.getEmbedder = getEmbedder; }

/** 归一化：只留中文/字母/数字，用于关键词命中判断 */
function norm(s) {
  return String(s || '').replace(/[^一-龥a-zA-Z0-9]/g, '').toLowerCase();
}

/**
 * 把长文本切成带序号的段落窗口。
 * 优先按空行/换行切；过长的段再按句号硬切，避免单段吃掉整个预算。
 */
function splitPassages(text, { maxPassageChars = 600 } = {}) {
  const raw = String(text || '').split(/\r?\n\s*\r?\n|\r?\n/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of raw) {
    if (p.length <= maxPassageChars) { out.push(p); continue; }
    let buf = '';
    for (const sentence of p.split(/(?<=[。！？；])/)) {
      if ((buf + sentence).length > maxPassageChars && buf) { out.push(buf); buf = ''; }
      buf += sentence;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  return out;
}

/**
 * 抽取查询词。分三档权重：
 *   课次标题 3 分 —— 最能定位章节
 *   重难点   2 分 —— 决定要讲深的地方
 *   环节名   1 分 —— 微调（"实操"更该命中操作步骤类段落）
 */
function buildQueryTerms({ topic = '', keyPoints = [], difficulties = [], phaseName = '' } = {}) {
  const terms = [];
  const push = (s, w) => {
    const t = String(s || '').trim();
    if (!t) return;
    // ══════════════════════════════════════════════════════════════════════
    // 2026-08-07 老师实测事故：支撑度恒为 0%，但素材确实在、链路也通。
    //   真因在这里——旧写法只保留 2–12 字的片段，而**中文教学重难点普遍 14–17 字**：
    //     「门店陈列传播核心逻辑链路的构成节点」17 字
    //     「链路各节点之间的传导关联原理」    14 字
    //   四条重难点被整条丢掉，检索词数组为空 → 必然 0 命中。
    //   老师会误判成"前后模块没打通"，其实是分词把输入全过滤了。
    //   → 教训：给中文写长度阈值前，先拿真实教学用语量一量，别用英文分词的直觉。
    // ══════════════════════════════════════════════════════════════════════
    const add = (x, weight) => {
      const v = String(x || '').trim();
      if (v.length >= 2) terms.push({ term: v, weight });
    };

    // ① 整条原文：命中即强匹配（长度不设上限）
    add(t, w);

    // ② 按标点切
    const pieces = t.split(/[，,、；;。：:（）()「」【】\s]+/).filter(Boolean);
    pieces.forEach((p) => {
      add(p, w);
      // ③ 再按中文虚词切——"…链路的构成节点" → ["…链路", "构成节点"]，两段都能独立命中
      p.split(/[的与和及或者]|之间|以及/).forEach((c) => {
        const v = c.trim();
        if (v.length >= 2 && v.length <= 12) add(v, w * 0.8);
      });
    });

    // ④ 长片段再取 3–4 字滑窗兜底（低权重）。
    //    不用 2 字窗：中文 2 字太泛（"传播""陈列"在本课到处都是），会把无关段落全捞进来。
    pieces.filter((p) => p.length > 6).forEach((p) => {
      for (let n = 4; n >= 3; n -= 1) {
        for (let i = 0; i + n <= p.length; i += 1) add(p.slice(i, i + n), w * 0.35);
      }
    });
  };
  push(topic, 3);
  (Array.isArray(keyPoints) ? keyPoints : []).forEach((k) => push(k, 2));
  (Array.isArray(difficulties) ? difficulties : []).forEach((k) => push(k, 2));
  push(phaseName, 1);
  // 去重保最高权重
  const best = new Map();
  terms.forEach(({ term, weight }) => {
    const k = norm(term);
    if (!k) return;
    if (!best.has(k) || best.get(k).weight < weight) best.set(k, { term, weight });
  });
  return [...best.values()];
}

/**
 * retrieveForLesson — 从教材类素材里检索与本节/本环节相关的原文段落。
 *
 * @param {Array}  materials  notebook.courseMaterials 形状：[{kind, fileName, text}]
 * @param {object} q          { topic, keyPoints, difficulties, phaseName, lessonNumber }
 *                            lessonNumber（2026-08-10 Graph 直连边）：素材池里存在按课命名的文件
 *                            （如"第06课_xxx.md"）时，该文件全部段落获得基础加分——整篇成为候选，
 *                            不再只靠关键词命中（惨案叙事段关键词密度低曾被挤出，数字锚点全丢）。
 * @param {object} opts       { maxChars=2500, kinds=['教材原文','教材目录','其他'] }
 * @returns {{ ok:boolean, chars:number, passages:Array<{source:string, index:number, text:string, score:number, hits:string[]}> }}
 */
function retrieveForLessonRaw(materials, q = {}, opts = {}) {
  const maxChars = Number(opts.maxChars) > 0 ? Number(opts.maxChars) : 2500;
  // ══════════════════════════════════════════════════════════════════════
  // 2026-08-07：从"按 kind 硬过滤"改为"按用途标签选取"（教师备课空间）。
  //   老师原话：「每个环节除了调用上一个环节确认的内容外，还可以去自动调用老师们准备的
  //   素材库资料，不至于说在讲课稿阶段，你没有上传历史教材，它审计你的相关性为 0%」。
  //   旧写法只认 kind ∈ {教材原文, 教材目录}，老师把教材传成"其他"就直接 0%——
  //   分类是面向进度表设计的，却拿来卡讲稿，必然误伤。
  //   现在：优先取标了「讲内容」的；老师没标的由 kind/文件名推导；
  //   strict=false 时未命中标签的素材仍作为兜底参与检索（排在后面），
  //   避免"明明传了教材只是没标签"就判 0。
  // ══════════════════════════════════════════════════════════════════════
  const lib = require('./material-library.service');
  const purposes = opts.purposes || ['content'];
  const list = materialsForLesson(lib.selectForPurpose(materials, purposes, { strict: !!opts.strict, lessonNumber: q.lessonNumber })
    .filter((m) => String(m.text || '').trim()), q.lessonNumber);   // 2026-10-03 别节编号文件不参与（老师拍板 A）
  if (!list.length) {
    return {
      ok: false, chars: 0, passages: [], _stats: { files: 0, totalPassages: 0, candidates: 0 },
      reason: '备课空间里没有可用于"讲内容"的素材（请在备课对话中提供教材原文或参考资料，核对助手建议并确认用于教学）',
    };
  }

  const terms = buildQueryTerms(q);
  if (!terms.length) return { ok: false, chars: 0, passages: [], _stats: { files: list.length, totalPassages: 0, candidates: 0 }, reason: '缺少可用于检索的主题/重难点' };

  // Graph 直连边：按课命名的文件（第06课_ / 第6讲 / 06_ 前缀等）直连对应节。
  //   命中文件的每个段落 +8 基础分：关键词零命中的叙事段（案例故事/数字）也能入围，
  //   同时课内关键词段仍排最前。无按课文件时行为与旧版完全一致。
  const qLn = Number(q.lessonNumber) || 0;
  const lnRe = qLn > 0
    ? new RegExp(`第\\s*0?${qLn}\\s*[课节讲]|^0?${qLn}[_.\\-]`)
    : null;
  const isLessonFile = (m) => Boolean(lnRe && lnRe.test(String(m.fileName || '')));

  // 跨页去重（2026-08-10 老师审计：惨案案例重复出现在 3 页）：调用方可传 excludeKeys
  //   （`${source}#${index}` 集合），已被其他页用过的段落不再入围——同一素材段只喂
  //   第一个命中它的页，页面各有各的血肉，不再同质。
  const excludeKeys = opts.excludeKeys instanceof Set ? opts.excludeKeys : null;
  // 向量分：{ 段落哈希 → 余弦 }，只取 ≥ VEC_MIN_COS 的前 VEC_TOP_K 名按名次加分
  const vectorScores = opts.vectorScores instanceof Map ? opts.vectorScores : null;
  let vecRank = null; let vectorHits = 0;
  if (vectorScores) {
    // 2026-09-19 并列排名：短段合并成嵌入窗口后，同一窗口的成员段余弦相同——按条目取前 K 会让一个 8 行的窗口
    //   独占 8 个名额、把别的内容挤出去。改为相同余弦并列同一名次，取前 K **个名次**（未合并的段余弦各不相同，行为与从前一致）。
    const sorted = [...vectorScores.entries()].filter(([, c]) => typeof c === 'number' && c >= VEC_MIN_COS).sort((a, b) => b[1] - a[1]);
    vecRank = new Map(); let rank = -1; let last = null;
    for (const [h, c] of sorted) { if (c !== last) { rank += 1; last = c; } if (rank >= VEC_TOP_K) break; vecRank.set(h, rank); }
  }

  const scored = [];
  let totalPassages = 0;   // v4.8 第③批（P1-4）回执用
  for (const m of list) {
    const lessonBonus = isLessonFile(m) ? 8 : 0;
    const passages = splitPassages(m.text);
    totalPassages += passages.length;
    passages.forEach((text, index) => {
      const source = String(m.fileName || m.kind || '教材');
      if (excludeKeys && excludeKeys.has(`${source}#${index + 1}`)) return;
      const n = norm(text);
      let score = lessonBonus;
      const hits = lessonBonus ? ['本节直连文件'] : [];
      for (const { term, weight } of terms) {
        const k = norm(term);
        if (k && n.includes(k)) { score += weight; hits.push(term); }
      }
      if (vecRank) {
        const h = hashPassage(text);
        if (vecRank.has(h)) {
          const boost = Math.round(10 * (1 - vecRank.get(h) / VEC_TOP_K));
          if (boost > 0) { score += boost; hits.push('语义相近 ' + Number(vectorScores.get(h)).toFixed(2)); vectorHits += 1; }
        }
      }
      if (score > 0) {
        scored.push({
          source, index: index + 1, text, score, hits,
          _direct: lessonBonus > 0,
        });
      }
    });
  }
  if (!scored.length) {
    return { ok: false, chars: 0, passages: [], _stats: { files: list.length, totalPassages, candidates: 0, vectorHits }, reason: '教材里没有与本节主题/重难点匹配的段落（可能是教材与本课不对应）' };
  }

  // 高分优先；同分保持原文顺序（讲课要顺着教材的叙述走，不要打乱）
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const picked = [];
  let chars = 0;
  const take = (p) => {
    if (picked.includes(p)) return;
    if (chars + p.text.length > maxChars) return;
    picked.push(p);
    chars += p.text.length;
  };
  // 直连长叙事段保底（2026-08-10）：按段打分天然偏爱关键词密集的短句，
  //   案例故事/讲授话术这类"素材灵魂"是长叙事段、关键词稀，永远排最后——
  //   直连文件里 ≥200 字的段保 3 个名额，先于全局高分段占预算
  //   （真实教材实测：长叙事段一个文件通常仅 2-4 个，3 个名额 ≈700 字，2500 预算装得下）。
  if (lnRe) {
    scored.filter((p) => p._direct && p.text.length >= 200)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 3)
      .forEach(take);
  }
  for (const p of scored) {
    take(p);
    if (chars >= maxChars * 0.9) break;
  }
  // F68（2026-08-27 老师实测：356 段素材讲稿只用了 5 段＝1.4%）：章节邻域扩展。
  //   实测根因（不是预算不够——2500 预算实际只用掉 512 字）：纯字面匹配下，
  //   markdown 素材里命中的往往是**标题段**（如"## 五、Operating in Production（生产运营）"），
  //   而标题下面真正要讲的内容段（监控四象限/金丝雀发布/漂移）因不含查询词全部落选。
  //   修法：命中标题段 → 把它到下一个同级标题之间的内容段一并纳入（语义连贯，讲稿才有肉）。
  //   minPassages 作为通用兜底：仍不足 N 段时按短段优先补齐。两者预算上限 1.5×maxChars。
  const minPassages = Number(opts.minPassages) > 0 ? Number(opts.minPassages) : 0;
  const hardCap = maxChars * 1.5;
  //   ⚠ 实测坑（2026-08-27）：命中的 `## 五、生产运营` 下一段就是 `### 监控四象限`——
  //   若"遇任何标题即停"，子小节标题会让扩展一段都吃不到。必须按**级别**判断：
  //   只有同级或更高级标题（#数 ≤ 命中段级别）才是本节结束。
  const headingLevel = (t) => { const m = String(t || '').trim().match(/^(#{1,6})\s/); return m ? m[1].length : 0; };
  const isHeading = (t) => headingLevel(t) > 0;
  const pickedKey = new Set(picked.map((p) => `${p.source}#${p.index}`));
  const addPassage = (p) => {
    const k = `${p.source}#${p.index}`;
    if (pickedKey.has(k)) return false;
    if (chars + p.text.length > hardCap) return false;
    picked.push(p); pickedKey.add(k); chars += p.text.length;
    return true;
  };
  // ① 章节邻域：对每个命中的标题段，纳入其后续内容段（遇下一个标题即止）
  const headingHits = picked.filter((p) => isHeading(p.text));
  if (headingHits.length) {
    const byFile = new Map();
    for (const m of list) byFile.set(String(m.fileName || m.kind || '教材'), splitPassages(m.text));
    for (const h of headingHits) {
      const arr = byFile.get(h.source) || [];
      const myLevel = headingLevel(h.text);
      for (let i = h.index; i < arr.length; i += 1) {          // h.index 是 1-based，故从 h.index 起即下一段
        const t = arr[i];
        const lv = headingLevel(t);
        if (lv > 0 && lv <= myLevel) break;                      // 同级/更高级标题＝本节结束（子小节继续吃）
        if (excludeKeys && excludeKeys.has(`${h.source}#${i + 1}`)) continue;
        if (!addPassage({ source: h.source, index: i + 1, text: t, score: h.score, hits: ['章节邻域'], _direct: false })) break;
      }
    }
  }
  // ② 通用兜底：仍不足 minPassages 时，短段优先补齐
  if (minPassages && picked.length < minPassages) {
    const rest = scored
      .filter((p) => !pickedKey.has(`${p.source}#${p.index}`))
      .sort((a, b) => a.text.length - b.text.length || b.score - a.score);
    for (const p of rest) {
      if (picked.length >= minPassages) break;
      addPassage(p);
    }
  }
  // 选完再按原文顺序还原，读起来才是连贯的
  picked.sort((a, b) => (a.source === b.source ? a.index - b.index : a.source.localeCompare(b.source)));
  return { ok: true, chars, passages: picked, reason: '', _stats: { files: list.length, totalPassages, candidates: scored.length, vectorHits } };
}

/**
 * v4.8 第③批（Codex P1-4）：统一回执。调用方（讲稿草稿/正式稿、课件大纲）把 receipt 原样带给前端，
 * 老师能看到"机器到底吃了什么"：几份素材入围、命中几个文件几段、丢了几段、没命中的原因。
 * 单一实现：所有检索都经这里，别在各调用方各拼一份。
 */
function retrieveForLesson(materials, q = {}, opts = {}) {
  const r = retrieveForLessonRaw(materials, q, opts);
  const st = r._stats || { files: 0, totalPassages: 0, candidates: 0 };
  const files = new Set((r.passages || []).map((p) => p.source));
  r.receipt = {
    materials: Array.isArray(materials) ? materials.length : 0,
    eligibleFiles: st.files,
    matchedFiles: files.size,
    matchedSegments: (r.passages || []).length,
    chars: r.chars || 0,
    candidates: st.candidates,
    dropped: Math.max(0, st.candidates - (r.passages || []).length),
    reason: r.ok ? '' : String(r.reason || ''),
    mode: opts.vectorScores instanceof Map ? 'hybrid' : 'keyword',
    vectorHits: Number(st.vectorHits) || 0,
  };
  return r;
}

/**
 * 混合检索（2026-09-08）：先算候选段落的向量分，再走同一套关键词打分。
 * 任何一步不可用（没配向量端点 / 接口出错 / JSON 账本）→ 退回关键词，返回形状不变，receipt.mode 说明走了哪条。
 */
async function retrieveForLessonAsync(materials, q = {}, opts = {}) {
  let vectorScores = null; let vecStat = null;
  try {
    const db = typeof _cfg.getDb === 'function' ? _cfg.getDb() : null;
    if (db && typeof db.listPassageVectors === 'function' && process.env.YUKE_VECTOR_RETRIEVAL !== '0') {
      const embed = typeof _cfg.getEmbedder === 'function' ? await _cfg.getEmbedder(db) : await require('../api/ark-embedding-client').createEmbeddingClient(db);
      if (embed) {
        const mi = require('./material-index.service');
        const lib = require('./material-library.service');
        const list = materialsForLesson(lib.selectForPurpose(materials, opts.purposes || ['content'], { strict: !!opts.strict, lessonNumber: q.lessonNumber }).filter((m) => String(m.text || '').trim()), q.lessonNumber);
        const passages = mi.passagesOf(list, splitPassages);
        const queryText = [q.topic].concat(q.keyPoints || [], q.difficulties || [], [q.phaseName]).map((s) => String(s || '').trim()).filter(Boolean).join('；');
        const r = await mi.vectorScores({ db, embed, passages, queryText });
        vectorScores = r.scores; vecStat = r.stat;
      }
    }
  } catch (e) { if (require('./material-use-projection.service').isDecisionError(e)) throw e; console.warn('[textbook-retrieval] 向量检索不可用，退回关键词：' + (e && e.message)); vectorScores = null; vecStat = null; }
  const out = retrieveForLesson(materials, q, vectorScores ? { ...opts, vectorScores } : opts);
  if (out.receipt && vecStat) out.receipt.vector = vecStat;
  return out;
}

/** 渲染成给 AI 看的块。强制要求标注出处——没出处的展开就是可疑的拼凑。 */
/**
 * 2026-08-09 Sprint C1：新增 usage 分支——PPT 管线与讲稿共用同一个素材块渲染器
 * （单一实现，规则措辞按消费方定制），不复制第二份。
 */
function renderTextbookBlock(result, { phaseName = '', usage = 'lecture' } = {}) {
  if (!result || !result.ok || !result.passages.length) return '';
  const NL = String.fromCharCode(10);
  const header = usage === 'ppt'
    ? `## 备课空间素材节选${phaseName ? `（供「${phaseName}」使用）` : ''} —— 本页案例与数据的唯一可用来源`
    : `## 教材原文节选${phaseName ? `（供「${phaseName}」环节展开）` : ''} —— 讲深内容的唯一依据`;
  const rules = usage === 'ppt'
    ? [
        '使用规则：',
        '1. 本页的**案例、数据、品牌、事实必须出自上面段落**——提炼成页面语言，不是照抄整段。',
        '2. 如果本页用了下方原文，在 sourceNumbers 中填写对应的片段编号，方便老师复核。',
        '3. 上面没有的案例/数据**宁可不写，也不要编造**——编出来的正是老师批评的"模板空话"。',
        '4. 素材与本节教学设计冲突时，以教学设计为准。',
      ]
    : [
        '使用规则：',
        '1. 讲稿里的**知识性内容必须出自上面这些段落**，用你自己的口语重新讲，不是照读。',
        '2. 引用了哪一段，就在该处标注 `〔来源：文件名·第N段〕`，方便老师复核。',
        '3. 上面没有的知识点**宁可不讲，也不要自己补**——补出来的正是老师说的"拼凑"。',
        '4. 教材原文与 PPT 冲突时，以**本节教学设计**为准，并在讲稿里提示老师核对。',
      ];
  return [
    header,
    '',
    ...result.passages.map((p) => `【${p.source} · 第${p.index}段】${p.text}`),
    '',
    ...rules,
  ].join(NL);
}


/**
 * auditCoverage — 教材支撑度审计（2026-08-06，老师方案 A 的 L0）
 *
 * 老师原话：「老师们上传了相关的素材文件，机器要做一个审核动作，即这些素材和我要生成的
 *   讲稿的相关性有多大？是不是满足完成讲稿的素材来源支持」
 *
 * 做成**确定性**的：零 AI 调用、秒出、逐条可核查。
 * 判定逻辑就是检索逻辑翻过来——检索得到什么，就说明有什么支撑；检索不到，就是缺口。
 *
 * 为什么这一步比"自动联网补料"更重要：
 *   相关性 0% 时最有价值的信息恰恰是**"你可能传错文件了"**（传了隔壁课程的教材）。
 *   直接去网上搜会掩盖这个信号。所以先审计、先告诉老师，再谈补料。
 *
 * @param {Array}  materials   notebook.courseMaterials
 * @param {Object} design      design_doc 内容
 * @param {Object} budget      computeNarrationBudget 的结果（用于按环节核算字数缺口）
 * @returns {{
 *   hasTextbook:boolean, score:number, level:'none'|'weak'|'partial'|'good',
 *   summary:string,
 *   keyPointCoverage:Array<{item:string, kind:'重点'|'难点', supported:boolean, sources:string[]}>,
 *   phaseCoverage:Array<{phase:string, targetChars:number, passages:number, supportedChars:number, status:'ok'|'thin'|'none'}>,
 *   gaps:Array<{where:string, why:string, queries:string[], sourceHint:string}>
 * }}
 */
function auditCoverage(materials, design = {}, budget = null) {
  // 2026-08-07：审计口径与检索口径必须一致——都走用途标签，不再按 kind 硬过滤。
  //   两边口径不一致会出现"审计说有、检索说没有"（或反过来），老师无法理解。
  const lib = require('./material-library.service');
  const books = lib.selectForPurpose(materials, ['content'], { strict: true })
    .filter((m) => String(m.text || '').trim());
  const lm = (design && design.lessonMeta) || {};
  const topic = String(lm.topic || '').trim();
  const keyPoints = Array.isArray(design.keyPoints) ? design.keyPoints : [];
  const difficulties = Array.isArray(design.difficulties) ? design.difficulties : [];

  const mkQueries = (item) => {
    const t = String(item || '').trim();
    if (!t) return [];
    // t 里可能已经含课次标题（环节缺口传的是 "主题 环节名"），再拼一次会重复
    const withTopic = (topic && t.indexOf(topic) < 0) ? `${topic} ${t}` : t;
    const out = [withTopic, t, `${t} 教学 案例`];
    return [...new Set(out.map((x) => x.trim()).filter(Boolean))].slice(0, 3);
  };

  if (!books.length) {
    return {
      hasTextbook: false,
      score: 0,
      level: 'none',
      summary: '没有上传「教材原文」类素材 —— 讲稿的知识内容将没有任何原文依据，'
        + 'AI 只能围绕 PPT 的几个要点反复换说法，这就是"拼凑感"的来源。',
      keyPointCoverage: [],
      phaseCoverage: [],
      gaps: [{
        where: '整节',
        why: '素材池里没有教材原文',
        queries: mkQueries(topic),
        sourceHint: '本课教材对应章节 / 专业教材节选 / 行业标准或白皮书',
      }],
    };
  }

  // ── 重难点逐条查有没有原文支撑 ──
  const items = []
    .concat(keyPoints.map((k) => ({ item: k, kind: '重点' })))
    .concat(difficulties.map((k) => ({ item: k, kind: '难点' })));
  const keyPointCoverage = items.map(({ item, kind }) => {
    const hit = retrieveForLesson(books, { topic, keyPoints: [item] }, { maxChars: 1500 });
    return {
      item: String(item),
      kind,
      supported: hit.ok && hit.passages.length > 0,
      sources: hit.ok ? [...new Set(hit.passages.map((p) => `${p.source}·第${p.index}段`))].slice(0, 3) : [],
    };
  });

  // ── 逐环节查支撑量够不够（按该环节的目标字数核算）──
  const phaseCoverage = [];
  const bd = (budget && Array.isArray(budget.breakdown)) ? budget.breakdown : [];
  for (const b of bd) {
    const hit = retrieveForLesson(books, { topic, keyPoints, difficulties, phaseName: b.phase },
      { maxChars: Math.max(1200, Math.min(3000, b.chars)) });
    const supportedChars = hit.ok ? hit.chars : 0;
    // 经验判据：口播字数约为原文字数的 2-4 倍（老师会展开、举例、口语化）。
    //   支撑字数 < 目标字数的 1/4 → 这一段基本要靠 AI 自由发挥，标 thin。
    let status = 'ok';
    if (!hit.ok || !hit.passages.length) status = 'none';
    else if (supportedChars * 4 < b.chars) status = 'thin';
    phaseCoverage.push({
      phase: b.phase,
      targetChars: b.chars,
      passages: hit.ok ? hit.passages.length : 0,
      supportedChars,
      status,
    });
  }

  // ── 缺口 + 检索建议（L1）──
  const gaps = [];
  keyPointCoverage.filter((k) => !k.supported).forEach((k) => {
    gaps.push({
      where: `${k.kind}「${k.item}」`,
      why: '教材原文里找不到对应段落',
      queries: mkQueries(k.item),
      sourceHint: k.kind === '难点'
        ? '难点通常需要案例或图解 → 优先找行业案例、教学实录、专业期刊'
        : '优先找本课教材对应章节 / 同专业其他教材的对应小节',
    });
  });
  phaseCoverage.filter((p) => p.status !== 'ok').forEach((p) => {
    gaps.push({
      where: `环节「${p.phase}」`,
      why: p.status === 'none'
        ? `该环节需 ${p.targetChars} 字，但没检索到任何原文`
        : `该环节需 ${p.targetChars} 字，仅有 ${p.supportedChars} 字原文支撑（偏薄，AI 会自由发挥）`,
      queries: mkQueries(`${topic} ${p.phase}`),
      sourceHint: /实操|练习|实训|操作/.test(p.phase)
        ? '实操类缺的通常是**步骤与规范** → 找操作手册、行业标准、实训指导书'
        : '找教材对应章节的展开论述',
    });
  });

  const total = keyPointCoverage.length + phaseCoverage.length;
  const good = keyPointCoverage.filter((k) => k.supported).length
    + phaseCoverage.filter((p) => p.status === 'ok').length;
  const score = total ? Math.round((good / total) * 100) : 0;
  const level = score >= 80 ? 'good' : score >= 50 ? 'partial' : score > 0 ? 'weak' : 'none';
  const summary = level === 'good'
    ? `教材支撑充分（${score}%），可以直接生成讲稿。`
    : level === 'partial'
      ? `教材支撑 ${score}%，有 ${gaps.length} 处缺口。缺口处 AI 会自由发挥，建议先补料或生成后重点复核这几段。`
      : `教材支撑仅 ${score}% —— 请先确认上传的教材是不是**本课**的教材（传错文件是最常见原因），再考虑补充素材。`;

  return { hasTextbook: true, score, level, summary, keyPointCoverage, phaseCoverage, gaps };
}

/** 把检索词拼成可直接打开的搜索链接（老师在浏览器里挑，挑完把链接贴回来） */
function buildSearchUrls(query) {
  const q = encodeURIComponent(String(query || '').trim());
  if (!q) return [];
  return [
    { engine: '必应', url: `https://cn.bing.com/search?q=${q}` },
    { engine: '百度学术', url: `https://xueshu.baidu.com/s?wd=${q}` },
    { engine: '中国知网', url: `https://kns.cnki.net/kns8s/search?q=${q}` },
  ];
}

module.exports = {
  lessonOfFileName,
  crossLessonCitations,
  foreignTermsOf,
  crossLessonTerms,
  materialsForLesson,
  retrieveForLesson,
  retrieveForLessonAsync,
  configure,
  splitPassages,
  hashPassage,
  renderTextbookBlock,
  auditCoverage,
  buildSearchUrls,
  splitPassages,
  buildQueryTerms,
};
