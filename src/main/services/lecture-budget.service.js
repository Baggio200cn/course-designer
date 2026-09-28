/**
 * lecture-budget.service.js — 讲稿字数预算（2026-08-06 新增）
 *
 * ── 立项原因（老师原话）────────────────────────────────────────────────
 *   「教学讲稿，根据 1 节课是 2 个课时、80 分钟，那么讲课稿的字数根据老师的讲课速度
 *     也是有字数要求的，在不得拼凑讲课内容的原则基础上，这些文字稿的生成的逻辑在哪里，
 *     仅仅依靠 PPT 就会实现吗」
 *
 * 老师的质疑成立。审计发现当时有**两套互不相干**且都不看课堂结构的规则：
 *   · prompts/lecture-from-ppt.md ：每页 120–250 字，总上限 8000 字   ← 由 PPT 页数决定
 *   · src/main/v2/quality.js      ：2200–3000 字/学时                ← 全局常数
 * 前者意味着「PPT 多做几页，讲稿就自动变长」——长度由一个与课堂无关的变量决定；
 * 后者对实训课偏长、对理论课严重偏短（2 学时纯理论课主讲近 60 分钟，
 * 按 220 字/分需 ≈13000 字，而上限只有 8000）。
 *
 * ── 正确的推导链 ──────────────────────────────────────────────────────
 *   80 分钟 ≠ 80 分钟口播。教学设计的 5 段法里每段都有 duration，
 *   而各段的"教师主讲占比"差别极大（讲授 vs 实操）。所以：
 *
 *     口播分钟 = Σ(各段时长 × 该段教师主讲占比)
 *     目标字数 = 口播分钟 × 语速
 *
 *   数据全部来自老师自己的教学设计，不是我们拍脑袋定的常数——这也是 H14 的要求
 *   （讲稿字数属于"教学参数"，禁止硬编码默认值）。
 *   唯一的自由参数是**语速**，因为不同老师差异可达 30%，所以它必须是老师可调的，
 *   而不是写死在代码里。默认值只作为"老师没设定时的起点"，并在界面上标明来源。
 */

// 2026-09-28：五段法只用于广纺织——提示文案按设计产物标记选（广纺织/存量设计逐字不变）
const { designUsesFivePhase, phaseTerm } = require('../../shared/teaching-mode');

/** 中文教学语速默认值（字/分钟）。课堂比日常慢：要留停顿、板书、目光交流、随口提问。 */
const DEFAULT_SPEAKING_RATE = 220;

/**
 * 各类教学环节的「教师主讲占比」。
 * 不是教学参数，是**环节性质的建模系数**——描述"这段时间里老师嘴上在说话的比例"。
 * 取值刻意保守可解释，老师看得懂也能反驳：
 *   实操 0.25 = 30 分钟实操里老师巡回讲解约 7-8 分钟。
 */
const TALK_RATIO = [
  { re: /导入|引入|新课导入|情境|复习旧知/, ratio: 0.9, why: '教师主导的开场' },
  { re: /讲授|新授|讲解|演示|示范|知识/, ratio: 0.9, why: '教师主讲' },
  { re: /实操|操作|练习|实训|训练|任务实施|动手/, ratio: 0.25, why: '学生动手，教师巡回指导' },
  { re: /展示|汇报|路演|互评|点评|反馈|检查/, ratio: 0.5, why: '学生展示与教师点评各半' },
  { re: /讨论|探究|合作|小组/, ratio: 0.35, why: '学生讨论为主，教师引导' },
  { re: /总结|小结|升华|拓展|作业|布置/, ratio: 0.9, why: '教师收束' },
];
const FALLBACK_RATIO = 0.6;

/** 从 "5分钟" / "5'" / "约 5 min" / "5" 里取出分钟数；取不到返回 0（不猜）。 */
function parseMinutes(raw) {
  const s = String(raw == null ? '' : raw);
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function ratioFor(phaseName) {
  const name = String(phaseName || '');
  for (const r of TALK_RATIO) if (r.re.test(name)) return r;
  return { ratio: FALLBACK_RATIO, why: '未识别环节类型，按中性占比估算' };
}

/**
 * computeNarrationBudget — 由教学设计推导本节讲稿的目标字数。
 *
 * @param {object}  design          design_doc 内容（需含 inClass.phases[].duration）
 * @param {object}  opts
 * @param {number} [opts.speakingRate]   语速（字/分钟），老师可调
 * @param {number} [opts.lessonMinutes]  本节总时长（分钟）。仅在 phases 缺时长时兜底用
 * @returns {{
 *   ok: boolean, reason: string,
 *   talkMinutes: number, totalMinutes: number, speakingRate: number,
 *   target: number, min: number, max: number,
 *   breakdown: Array<{phase:string, minutes:number, ratio:number, talkMinutes:number, chars:number, why:string}>
 * }}
 */
function computeNarrationBudget(design = {}, opts = {}) {
  const rate = Number(opts.speakingRate) > 0 ? Number(opts.speakingRate) : DEFAULT_SPEAKING_RATE;
  const phases = Array.isArray(design?.inClass?.phases) ? design.inClass.phases : [];

  const breakdown = [];
  let totalMinutes = 0;
  let talkMinutes = 0;
  for (const p of phases) {
    const name = String(p?.phase || p?.name || '').trim();
    const minutes = parseMinutes(p?.duration);
    if (!minutes) continue;               // 没写时长的段不参与——不猜
    const r = ratioFor(name);
    const t = minutes * r.ratio;
    totalMinutes += minutes;
    talkMinutes += t;
    breakdown.push({
      phase: name || '（未命名环节）',
      minutes,
      ratio: r.ratio,
      talkMinutes: Math.round(t * 10) / 10,
      chars: Math.round(t * rate),
      why: r.why,
    });
  }

  // 教学设计里没有可用时长 → 明确说不知道，让上层决定（绝不用常数顶上）
  if (!breakdown.length) {
    const fallbackMin = Number(opts.lessonMinutes) || 0;
    const _term = phaseTerm(designUsesFivePhase(design));
    return {
      ok: false,
      reason: fallbackMin
        ? `教学设计的 ${_term}没有填写各环节时长，无法推导字数预算（本节共 ${fallbackMin} 分钟）。请先在教学设计里补齐每段时长。`
        : `教学设计缺少 ${_term}环节时长，无法推导讲稿字数预算。请先补齐教学设计。`,
      talkMinutes: 0, totalMinutes: 0, speakingRate: rate,
      target: 0, min: 0, max: 0, breakdown: [],
    };
  }

  const target = Math.round(talkMinutes * rate);
  return {
    ok: true,
    reason: '',
    talkMinutes: Math.round(talkMinutes * 10) / 10,
    totalMinutes: Math.round(totalMinutes * 10) / 10,
    speakingRate: rate,
    target,
    // ±15%：口播稿本来就有伸缩空间，卡太死会逼 AI 拼凑或砍内容——这正是老师要避免的
    min: Math.round(target * 0.85),
    max: Math.round(target * 1.15),
    breakdown,
  };
}

/** 把预算渲染成给 AI 看的约束块（放在 prompt 最前，优先级高于按页字数建议）。 */
function renderBudgetBlock(budget) {
  if (!budget || !budget.ok) return '';
  const NL = String.fromCharCode(10);
  const lines = [
    '## ⚠ 本节讲稿字数预算（**最高优先级，压过下文任何按页字数建议**）',
    '',
    `本节课堂总时长 ${budget.totalMinutes} 分钟，其中**教师口播约 ${budget.talkMinutes} 分钟**`
      + `（其余是学生动手/讨论/展示时间，不需要逐字稿）。`,
    `按老师语速 ${budget.speakingRate} 字/分钟计算：`,
    '',
    `**目标总字数 ${budget.target} 字（可接受区间 ${budget.min} – ${budget.max} 字）**`,
    '',
    '各环节字数分配（教师口播部分）：',
    ...budget.breakdown.map(
      (b) => `- ${b.phase}：${b.minutes} 分钟 × 主讲占比 ${b.ratio} = 口播 ${b.talkMinutes} 分钟 ≈ **${b.chars} 字**（${b.why}）`
    ),
    '',
    '铁律：',
    '1. 字数不足**不许用套话灌水**（"接下来我们来学习…""大家有没有听懂"这类）。',
    '   写不够说明内容深度不够——去教学设计的重难点和教材原文里找实质内容展开。',
    '2. 字数超出**不许砍掉教学内容**，应压缩重复表述。',
    '3. 学生动手/讨论环节只写**指令与巡回指导要点**，不要为它编满字数。',
  ];
  return lines.join(NL);
}

module.exports = {
  computeNarrationBudget,
  renderBudgetBlock,
  parseMinutes,
  DEFAULT_SPEAKING_RATE,
  _internal: { TALK_RATIO, FALLBACK_RATIO, ratioFor },
};
