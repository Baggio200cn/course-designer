/*
 * image-candidate-selector.service.js — PPT 配图候选选优（2026-06 Codex审计⑤）
 *
 * 旧逻辑：runtime 生成 3 候选后直接 successResults[length-1] 选最后一张，无评分/乱码/水印筛。
 * 新逻辑：
 *   - selectBestCandidate(candidates, scores)：纯函数，按评分选优（乱码直接淘汰，分高者胜，
 *     同分取首个/构图A）。可单测、可生产复用。
 *   - garbleScoreCandidates(candidates, { db, ArkClient })：best-effort 用 Vision 给每个候选打分
 *     （hasGarble / hasWatermark）。失败/无API → 返回中性分，绝不阻断生成。
 */

/** 把一条 Vision 评分折算成可比较的优先级分（越高越好） */
function scoreToPriority(s = {}) {
  let p = 100;
  if (s.hasGarble) p -= 1000;        // 乱码：一票否决（负分，永远排最后）
  if (s.hasWatermark) p -= 20;       // 水印：扣分但不否决
  if (typeof s.relevance === 'number') p += Math.max(0, Math.min(20, s.relevance)); // 0-20 相关性加分
  return p;
}

/**
 * 纯选择：从候选里选最优。
 * @param {Array} candidates  - [{...generated}]
 * @param {Array} [scores]    - 与 candidates 等长的评分数组（缺省=全中性，退化为"取第一张/构图A"）
 * @returns {{ index:number, candidate:any, allGarbled:boolean }}
 */
function selectBestCandidate(candidates, scores) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) return { index: -1, candidate: null, allGarbled: false };
  const sc = Array.isArray(scores) && scores.length === list.length ? scores : list.map(() => ({}));
  let bestIdx = 0;
  let bestP = -Infinity;
  for (let i = 0; i < list.length; i += 1) {
    const p = scoreToPriority(sc[i]);
    if (p > bestP) { bestP = p; bestIdx = i; }   // 严格大于 → 同分取靠前(构图A)
  }
  const allGarbled = sc.every((s) => s && s.hasGarble);
  return { index: bestIdx, candidate: list[bestIdx], allGarbled };
}

const GARBLE_SYS = '你是PPT配图审核员。只输出JSON：{"hasGarble":true/false,"hasWatermark":true/false,"relevance":0-20}。' +
  'hasGarble=画面里有乱码中文/似字非字/扭曲汉字；hasWatermark=有"AI生成"等水印；relevance=与教学配图主题相关度(0最低,20最高)。清晰的合规水印算 hasWatermark=true 但不算 hasGarble。';

/**
 * best-effort：用 Vision 给候选打分。任何失败都返回 {} 中性分（不阻断生成）。
 * @param {Array} candidates
 * @param {Object} deps - { db, ArkClient, fs }（注入便于测试；生产由 runtime 传）
 */
async function garbleScoreCandidates(candidates, deps = {}) {
  const { db, ArkClient, fs } = deps;
  const list = Array.isArray(candidates) ? candidates : [];
  const neutral = list.map(() => ({}));
  try {
    if (!db || !ArkClient || !fs) return neutral;
    let ai;
    if (await require('../api/provider-selection').selectedProvider(db) === 'moma') {
      const { resolveProviderConfig, createAiClientByConfig } = require('../api/provider-config');
      ai = createAiClientByConfig(await resolveProviderConfig({ db, purpose: 'vision' }));
    } else {
      const apiKey = db.getApiKey && await db.getApiKey('ark');
      const endpoint = db.getApiKey && (await db.getApiKey('ark_endpoint_purpose_vision') || await db.getApiKey('ark_endpoint_text') || await db.getApiKey('ark_endpoint'));
      if (!apiKey || !endpoint) return neutral;
      ai = new ArkClient({ apiKey, endpointId: endpoint });
    }
    if (typeof ai.chatVision !== 'function') return neutral;
    const out = [];
    for (const c of list) {
      try {
        const p = c && (c.imagePath || c.localPath);
        if (!p || !fs.existsSync(p)) { out.push({}); continue; }
        const b64 = fs.readFileSync(p).toString('base64');
        const t = await ai.chatVision({ systemPrompt: GARBLE_SYS, userPrompt: '审核这张配图。', imageData: b64, imageFormat: 'png', temperature: 0, maxTokens: 200 });
        let r; try { r = JSON.parse(String(t).slice(String(t).indexOf('{'), String(t).lastIndexOf('}') + 1)); } catch { r = {}; }
        out.push(r || {});
      } catch { out.push({}); }
    }
    return out.length === list.length ? out : neutral;
  } catch {
    return neutral;
  }
}

function selfCheck() {
  const checks = [];
  // 乱码候选被否决，选无乱码的
  const r1 = selectBestCandidate([{ id: 'a' }, { id: 'b' }, { id: 'c' }], [{ hasGarble: true }, {}, { hasGarble: true }]);
  checks.push({ name: '乱码候选被淘汰，选中无乱码的', pass: r1.candidate && r1.candidate.id === 'b' });
  // 全无评分 → 取构图A(第一张)
  const r2 = selectBestCandidate([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  checks.push({ name: '无评分退化为取第一张(构图A)', pass: r2.candidate && r2.candidate.id === 'a' });
  // 水印扣分但不否决：无水印者优先
  const r3 = selectBestCandidate([{ id: 'a' }, { id: 'b' }], [{ hasWatermark: true }, {}]);
  checks.push({ name: '无水印优先于有水印', pass: r3.candidate && r3.candidate.id === 'b' });
  // 全乱码 → allGarbled=true（上层据此重试/标人工）
  const r4 = selectBestCandidate([{ id: 'a' }], [{ hasGarble: true }]);
  checks.push({ name: '全乱码 allGarbled=true', pass: r4.allGarbled === true });
  const passed = checks.filter((c) => c.pass).length;
  return { service: 'image-candidate-selector', passed, total: checks.length, checks };
}

module.exports = { selectBestCandidate, scoreToPriority, garbleScoreCandidates, selfCheck };
