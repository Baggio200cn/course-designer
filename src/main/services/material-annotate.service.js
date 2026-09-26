/**
 * material-annotate.service.js — 素材库标注（本体 v2 一期 · 2026-08-21 老师拍板）
 *
 * 三层标注：文件级（kind/authority/lessonScope）→ 段落级（稳定 id/类型）→ 锚点级（概念/数字/案例）。
 * 本文件 **零 AI**：切段、稳定 id、类型启发式、数字抽取、术语表候选、概念命中全部确定性；
 * AI 只在 handler 层做"一次性提名/判同"，结果落库后不再重跑。
 *
 * 颗粒规则（老师拍板 1）：一个知识点 = 一道题能单独考的最小单位，复合句拆 1-3 条。
 * 权威等级（老师拍板 3）：课标 5 > 进程表 4 > 建设报告 3 > 参考课件 2 > 案例库/行业报告 1。
 */
const crypto = require('crypto');

const AUTHORITY = { '课程标准': 5, '课标': 5, '专业教学进程表': 4, '进程表': 4, '课程建设报告': 3, '建设报告': 3, '参考课件': 2, '其他': 2, '案例库': 1, '行业报告': 1, '老师实测数据': 3 };
function authorityOf(material) {
  const k = String(material?.kind || '');
  const name = String(material?.fileName || '');
  if (/课标|课程标准/.test(k + name)) return 5;
  if (/进程表|结构明细表|进度表/.test(k + name)) return 4;
  if (/建设报告/.test(k + name)) return 3;
  if (/\.pptx?$/i.test(name) || /参考课件/.test(k)) return 2;
  if (/案例|行业报告|资源库/.test(k + name)) return 1;
  return AUTHORITY[k] || 2;
}

/** 文件名里的"第03课"→ 节次绑定（老师拍板：参考课件按文件名自动绑）*/
function lessonScopeOf(material) {
  const m = String(material?.fileName || '').match(/第\s*0?(\d{1,2})\s*[课次节]/);
  return m ? [Number(m[1])] : [];
}

const segId = (fileName, text) => crypto.createHash('sha1').update(`${fileName}|${String(text).slice(0, 64)}`).digest('hex').slice(0, 12);

const NUM_RE = [
  /(\d+(?:\.\d+)?)\s*(万元|亿元|万|亿|元|美元)/g,
  /(\d+(?:\.\d+)?)\s*(%|％)/g,
  /(\d+)\s*(周|年|天|学时|分钟|人|件|次|届|期|家|万人|万件)/g,
];
function extractNumbers(text) {
  const out = [];
  const s = String(text || '');
  for (const re of NUM_RE) {
    for (const m of [...s.matchAll(re)]) {
      const i = m.index || 0;
      out.push({ value: m[1], unit: m[2] === '％' ? '%' : m[2], context: s.slice(Math.max(0, i - 15), i + m[0].length + 15).replace(/\s+/g, ' ') });
    }
  }
  return out;
}

function classifySegment(text, isTable) {
  const t = String(text || '');
  if (isTable) return 'table-row';
  if (/第[一二三四五六七八九十\d]+步|步骤|操作流程|首先[^。]{0,40}然后|先[^。]{0,20}再/.test(t)) return 'procedure';
  if (/禁止|不得|必须|底线|规范|要求是|严禁|不允许/.test(t)) return 'rule';
  if (/是指|所谓|定义为|指的是|即为|称为/.test(t)) return 'definition';
  if ((/案例|某品牌|某公司|例如|比如|以.+为例/.test(t) && t.length > 30) || /https?:\/\//.test(t)) return 'case';
  if (extractNumbers(t).length >= 2) return 'data';
  return 'narrative';
}

/** 切段：md/docx 按非空行；xlsx 文本（含 " | "）每行一段；pptx 文本每非空行一段 */
function segmentMaterial(material) {
  const fileName = String(material?.fileName || '');
  const text = String(material?.text || '');
  const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const isXlsx = /\.xlsx?$/i.test(fileName) || /【工作表/.test(text);
  const segments = [];
  lines.forEach((line, idx) => {
    if (/^【工作表/.test(line)) return;
    const isTable = isXlsx && line.includes(' | ');
    segments.push({
      id: segId(fileName, line),
      idx: idx + 1,            // 兼容旧〔第N段〕：与 parseCitations 的非空行序号同源
      text: line,
      type: classifySegment(line, isTable),
      numbers: extractNumbers(line),
      concepts: [],            // 由 annotateConcepts 填
      cases: [],               // AI 一次性提名（handler 层）
    });
  });
  return segments;
}

// ── 术语表候选 ──────────────────────────────────────────────────────────
const MODIFIERS = /^(掌握|理解|了解|熟悉|学会|能够|能|会|认识|明确|核心|主要|基本|关键|重点|常用|具体|相关|正确|有效|规范)/;
const TAIL = /(的)?(内容|要求|方法|要点|逻辑|特点|类型|规范|标准|框架|构成要素|判定标准|核心内容|核心逻辑|核心方法|实际应用|撰写要点|操作规范)$/;
function normalizeTerm(s) {
  let t = String(s || '').replace(/〔[^〕]*〕/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/[\s·:：,，。、;；!！?？"“”'‘’《》]/g, '').trim();
  t = t.replace(MODIFIERS, '');
  return t;
}
function bigrams(s) { const o = new Set(); for (let i = 0; i < s.length - 1; i++) o.add(s.slice(i, i + 2)); return o; }
function similarity(a, b) {
  a = normalizeTerm(a); b = normalizeTerm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.85;
  const A = bigrams(a), B = bigrams(b);
  let hit = 0; for (const g of A) if (B.has(g)) hit++;
  return (2 * hit) / (A.size + B.size || 1);
}

/** 复合句原子化（老师拍板 1）：按 顿号/与/和/及/斜杠 拆，拆出来的每段 ≥4 字才算 */
// 注意："能力图谱"的"能"不是动词前缀（干跑抓到"力图谱"）→ 能(?!力)；"会展"同理 → 会(?!展|议)
const LEAD_VERBS = /^(掌握|理解|了解|熟悉|学会|认识|明确|确立|能够|能(?!力)|会(?!展|议)|运用|应用|建立|培养|形成|具备|树立|熟记|识别|分析|完成|独立|准确|正确)+/;   // 2026-09-26 C2：+确立
/** 去掉目标句的动词前缀："掌握服装历史文化的核心传播载体类型" → "服装历史文化的核心传播载体类型" */
function stripLeadVerb(s) {
  let t = String(s || '').replace(/〔[^〕]*〕/g, '').trim();
  for (let i = 0; i < 3; i++) { const n = t.replace(LEAD_VERBS, ''); if (n === t) break; t = n; }
  return t.replace(/^(的|对|与)/, '').trim();
}
/** 技能句（"能结合案例分析…"、"能独立搭建…"）不是知识点，是能力描述——术语候选排除 */
function isSkillSentence(s) { return /^(能|会|能够|可以|独立|准确)/.test(String(s || '').trim()) && String(s).length > 8; }

function atomize(phrase) {
  const base = stripLeadVerb(phrase);
  if (!base) return [];
  // 共同宾语尾巴："非遗、历代服饰复原的传播逻辑" → 尾="的传播逻辑"
  const tailM = base.match(/(的[^、/／与和及]{2,12})$/);
  const tail = tailM ? tailM[1] : '';
  const head = tail ? base.slice(0, base.length - tail.length) : base;
  const parts = head.split(/[、/／]|与|和|及|以及/).map((x) => x.trim()).filter((x) => x.length >= 2);
  if (parts.length <= 1) return [base];
  return parts.slice(0, 3).map((p) => (tail ? p + tail : p));
}

/** 2026-08-25 F5 冷启动停用词：这些是文档结构词，不是学科术语 */
const TERM_STOP = /^(学习目标|教学目标|教学重点|教学难点|课程标准|培养方案|课程性质|重点|难点|目标|内容|要求|方法|课程|本课|本节|本章|学生|教师|老师|同学|作业|测验|考试|课堂|课时|学时|如下|注意|例如|总结|思考|练习|案例|任务|活动|评价|说明|参考|附录|目录|前言|简介|概述|备注)$/;

/**
 * 素材正文规则挖掘（2026-08-25 F5 冷启动来源，零 AI）——全新课程在 ⓪ 备课空间标注时，
 * 教学设计与进度表尚不存在，术语候选必须能从素材本身长出来。五类线索按可信度加权：
 *   定义句(3) > 中文术语带英文对照(2) > 引号强调(1) = markdown 加粗(1) = 标题名词短语(1)
 */
function mineSegmentTerms(segments = []) {
  const out = [];
  const push = (text, weight) => {
    // 2026-09-26 台账 C2：带英文对照 / 定义句的术语先去动词前缀（"确立戏剧节拍" → "戏剧节拍"）；有强证据（weight≥2）时 2–3 字也收（效价 / 立场 / 视位）
    const t = (weight >= 2 ? stripLeadVerb(text) : String(text || '')).replace(/^[\s·、。：:，,*#-]+|[\s·、。：:，,*#-]+$/g, '');
    if (t.length < (weight >= 2 ? 2 : 4) || t.length > 16) return;   // 与聚类的 key≥4 过滤保持一致（强证据例外）
    if (TERM_STOP.test(t) || isSkillSentence(t)) return;
    if (/^[\d一二三四五六七八九十第（(]/.test(t)) return;      // 序号开头=结构行不是术语
    if (!/[\u4e00-\u9fa5]/.test(t) && !/^[A-Za-z][A-Za-z\s-]{2,15}$/.test(t)) return;
    out.push({ text: t, kind: 'material-term', lessonNumber: 0, weight });
  };
  for (const seg of segments) {
    const txt = String(seg.text || '');
    // ① 定义句（classifySegment 已标 definition 的段落权重最高）
    for (const m of txt.matchAll(/([\u4e00-\u9fa5A-Za-z0-9]{2,14})(?:是指|指的是|的定义是|定义为|称为|即为)/g)) push(m[1], 3);
    for (const m of txt.matchAll(/所谓[「"“]?([\u4e00-\u9fa5A-Za-z0-9]{2,14})/g)) push(m[1], 3);
    // ② 中文术语（英文对照）："传播矩阵（Communication Matrix）"
    for (const m of txt.matchAll(/([\u4e00-\u9fa5]{2,14})[（(][A-Za-z][^）)]{1,40}[）)]/g)) push(m[1], 2);
    // ③ 引号强调
    for (const m of txt.matchAll(/[「"“]([\u4e00-\u9fa5A-Za-z0-9·\s]{3,14})["”」]/g)) push(m[1], 1);
    // ④ markdown 加粗
    for (const m of txt.matchAll(/\*\*([^*\n]{3,14})\*\*/g)) push(m[1], 1);
    // ⑤ markdown 标题（去编号后的名词短语）
    const hm = txt.match(/^#{1,4}\s*(.{2,30})$/m);
    if (hm) push(hm[1].replace(/^[第]?[0-9一二三四五六七八九十]+[、.．:：章节课讲部分单元\s]*/, ''), 1);
    // ⑥ 2026-09-26 C2：纯文本大纲的结构行——「第 N 课时：剧本节拍拆解与时空场次划分」「模块二 · 步骤三：…」，按 与/和/、 拆成原子
    for (const m of txt.matchAll(/^(?:第\s*[0-9一二三四五六七八九十]+\s*(?:课时|次课|讲|节|单元)|模块[^：:\n]{0,12})\s*[：:]\s*(.{4,40})$/gm)) {
      for (const part of String(m[1]).split(/[、与和及\/／]/)) push(part.replace(/[（(][^）)]*[）)]/g, ''), 1);
    }
  }
  return out;
}

/**
 * 生成术语表候选：设计重点/目标（原子化）∪ 进程表内容列名词短语 ∪ 素材段高频命中
 * @returns [{ prefLabel, altLabels[], sources[{kind,lessonNumber?,text}], firstLesson, score }]
 */
function buildGlossaryCandidates({ designs = [], scheduleRows = [], segments = [] } = {}) {
  const raw = [];
  for (const d of designs) {
    const ln = Number(d?.metadata?.lessonNumber) || 0;
    const c = d?.content || {};
    const kps = [].concat(c.keyPoints || c.keyPointsAndDifficulties?.keyPoints || [], c.difficulties || c.keyPointsAndDifficulties?.difficulties || []);
    // 老师拍板 1：知识点=可考最小单位。只收"知识目标"，技能/素养目标是能力描述不是术语
    const objs = [].concat(c.teachingObjectives?.knowledge || []);
    kps.forEach((k) => atomize(k).forEach((a) => { if (!isSkillSentence(a)) raw.push({ text: a, kind: 'design-keypoint', lessonNumber: ln, weight: 3 }); }));
    objs.forEach((k) => atomize(k).forEach((a) => { if (!isSkillSentence(a)) raw.push({ text: a, kind: 'design-objective', lessonNumber: ln, weight: 2 }); }));
  }
  for (const r of scheduleRows) {
    const ln = Number(r?.session) || 0;
    String(r?.content || '').split(/[；;。]/).map((x) => x.trim()).filter((x) => x.length >= 6)
      .forEach((x) => { const t = stripLeadVerb(x.replace(/^(讲解|熟悉|建立|掌握|理解|了解|学习|介绍|梳理|解读)/, '')); if (t.length >= 4 && t.length <= 24 && !isSkillSentence(t)) raw.push({ text: t, kind: 'schedule-content', lessonNumber: ln, weight: 1 }); });
  }
  // 2026-08-25 F5 冷启动来源：素材正文规则挖掘（设计/进度表不存在时，这是唯一来源）
  mineSegmentTerms(segments).forEach((x) => raw.push(x));
  // 聚类（相似度≥0.75 合并；prefLabel 取权重最高/最短者）
  const clusters = [];
  for (const item of raw) {
    const key = normalizeTerm(item.text);
    if (key.length < 4) continue;
    let hit = null;
    for (const cl of clusters) { if (similarity(cl.key, key) >= 0.75) { hit = cl; break; } }
    if (!hit) { hit = { key, items: [] }; clusters.push(hit); }
    hit.items.push(item);
  }
  const cands = clusters.map((cl) => {
    const sorted = cl.items.slice().sort((a, b) => (b.weight - a.weight) || (a.text.length - b.text.length));
    let pref = sorted[0].text;
    // 2026-08-22 三期（审计 INV13：正式名选成「DRY原则的设计要求」、别名才是「DRY原则」）：
    //   同簇里更短且是其子串的说法优先当正式名——术语该是名词短语，不是带要求的整句
    const shorter = cl.items.map((i) => i.text).filter((t) => t.length >= 4 && t.length <= pref.length - 3 && normalizeTerm(pref).includes(normalizeTerm(t))).sort((x, y) => x.length - y.length)[0];
    if (shorter) pref = shorter;   // 更短且为子串者优先
    const alts = [...new Set(cl.items.map((i) => i.text).filter((t) => t !== pref))];
    const lessons = cl.items.map((i) => i.lessonNumber).filter(Boolean);
    // 素材段命中次数作为证据分
    const hits = segments.filter((s) => [pref, ...alts].some((t) => String(s.text).includes(normalizeTerm(t).slice(0, 6)))).length;
    return {
      id: 'kp-' + segId('glossary', normalizeTerm(pref)),
      prefLabel: pref,
      altLabels: alts,
      sources: cl.items.map((i) => ({ kind: i.kind, lessonNumber: i.lessonNumber, text: i.text })),
      firstLesson: lessons.length ? Math.min(...lessons) : 0,
      segmentHits: hits,
      score: cl.items.reduce((s, i) => s + i.weight, 0) + Math.min(hits, 5),
      status: 'candidate',
    };
  });
  // 收敛到 30-60 条：每节最多 6 条（按分数），prefLabel 5-20 字（"传播特点/赋能路径"类碎片降为备选）；
  //   多余的标 status=extra，不进确认页默认视图但可展开
  const byLesson = new Map();
  // 2026-09-26 C2：4 字术语若有定义句 / 英文对照（weight≥2）的证据，进主候选（原 5 字线把 构图重构 / 单帧微动 这类真术语全压成备选）
  cands.forEach((c) => {
    const strong = (c.items || []).some((i) => Number(i.weight) >= 2);
    if (c.prefLabel.length < (strong ? 4 : 5) || c.prefLabel.length > 20) c.status = 'extra';
  });
  const sorted = cands.filter((c) => c.status !== 'extra').sort((a, b) => b.score - a.score);
  // 2026-08-25 F5：lesson=0 桶（素材冷启动候选没有节次归属）放宽到 30——原来"每节≤6"会把
  //   冷启动挖出的几十条压到只剩 6 条主候选；有节次归属的仍维持每节 ≤6。
  for (const c of sorted) { const k = c.firstLesson || 0; const cap = k === 0 ? 30 : 6; const arr = byLesson.get(k) || []; if (arr.length < cap) { arr.push(c); byLesson.set(k, arr); } else { c.status = 'extra'; } }
  return cands.sort((a, b) => (a.firstLesson || 99) - (b.firstLesson || 99) || b.score - a.score);
}

/** 概念命中：术语表（正式名+别名）在段文本里的子串命中 → segment.concepts */
function annotateConcepts(segments, glossary = []) {
  const terms = [];
  for (const g of glossary) {
    if (g.status === 'rejected') continue;
    [g.prefLabel, ...(g.altLabels || [])].forEach((t) => { const n = normalizeTerm(t); if (n.length >= 4) terms.push({ kpId: g.id, surface: t, norm: n }); });
  }
  for (const s of segments) {
    const textN = normalizeTerm(s.text);
    const hits = [];
    for (const t of terms) {
      if (textN.includes(t.norm) || textN.includes(t.norm.slice(0, Math.max(6, Math.floor(t.norm.length * 0.7))))) {
        if (!hits.some((h) => h.kpId === t.kpId)) hits.push({ kpId: t.kpId, surface: t.surface });
      }
    }
    s.concepts = hits;
  }
  return segments;
}

/** 旧〔来源：文件·第N段〕→ 段 id 映射（老师拍板 5：可见格式不变，内部升级）*/
function resolveCitation(materialsAnnotated, file, idx) {
  const mat = materialsAnnotated.find((m) => String(m.fileName || '') === file || String(m.fileName || '').includes(file) || file.includes(String(m.fileName || '').replace(/\.\w+$/, '')));
  if (!mat) return null;
  const seg = (mat.segments || []).find((s) => s.idx === Number(idx));
  return seg ? { materialFile: mat.fileName, segmentId: seg.id, idx: seg.idx, type: seg.type, concepts: seg.concepts } : null;
}

module.exports = {
  mineSegmentTerms,
  authorityOf, lessonScopeOf, segmentMaterial, classifySegment, extractNumbers,
  normalizeTerm, similarity, atomize, stripLeadVerb, isSkillSentence, buildGlossaryCandidates, annotateConcepts, resolveCitation,
};
