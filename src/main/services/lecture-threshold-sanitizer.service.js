/**
 * sanitizeUnanchoredThresholds — 讲稿无据阈值数字确定性清洗（F73 · 2026-08-27）
 *
 * 立项背景：F71（具体反例式）与 F72（替代写法式）两轮 prompt 实验都压不住
 *   "准确率低于 92% 就回退" 这类编造阈值——老师三次实测该数字均在。
 *   prompt 路径已证伪，转确定性代码层：**生成后扫描 + 原地替换**，零 AI 调用、零成本。
 *
 * 口径（保守，宁可漏改不可错改）：
 *   1. 只处理"阈值语境"的百分比：前面紧邻 低于/高于/超过/不足/达到/不低于/不超过；
 *   2. 数字必须**无据**——素材原文、课程级事实（含 criteria）里都查不到才动；
 *   3. 替换成"设定阈值"（保留原句式），并把同页出现的裸数字一并抹掉（如板书行"低于92%"）；
 *   4. 返回改动清单供 console 留痕——不静默改老师的稿子。
 */
function sanitizeUnanchoredThresholds(script, { materials = [], courseFacts = null } = {}) {
  const text = String(script || '');
  if (!text) return { text, changes: [] };
  const anchor = [
    materials.map((m) => String(m && m.text || '')).join('\n'),
    courseFacts ? JSON.stringify(courseFacts) : '',
  ].join('\n');
  const hasAnchor = (n) => new RegExp(`${n}\s*%`).test(anchor);
  const changes = [];
  // 阈值语境：低于/高于/超过/不足/达到/不低于/不超过 + 数字%
  let out = text.replace(/(低于|高于|超过|不足|达到|不低于|不超过)\s*(\d{1,3})\s*%/g, (whole, verb, num) => {
    if (hasAnchor(num)) return whole;              // 有据 → 不动
    changes.push(`${verb}${num}% → ${verb}设定阈值`);
    return `${verb}设定阈值`;
  });
  // F73b（2026-08-27 老师 v5 实测漏网）：板书行常用数学符号写阈值——
  //   "连续30分钟准确率<92%→自动切人工"，中文动词正则抓不到。补符号形式。
  out = out.replace(/([<>≤≥]=?)\s*(\d{1,3})\s*%/g, (whole, op, num) => {
    if (hasAnchor(num)) return whole;
    changes.push(`${op}${num}% → ${op}设定阈值`);
    return `${op}设定阈值`;
  });
  return { text: out, changes };
}

module.exports = { sanitizeUnanchoredThresholds };
