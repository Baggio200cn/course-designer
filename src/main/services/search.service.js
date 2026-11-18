/**
 * search.service.js — 联网检索候选清单（2026-08-07 新增）
 *
 * ── 定位（老师拍板的方案 A）──────────────────────────────────────────────
 *   「机器可以找，但不能自己决定用」。本服务**只产出候选清单**交给老师勾选，
 *   绝不把抓来的内容直接写进讲稿。采纳仍走 v2:adoptWebMaterial（web-extractor，H13）。
 *
 * ── 为什么不用模型给的总结正文 ────────────────────────────────────────────
 *   方舟返回里 message.content[0].text 是一段 2600 字的 AI 总结。**我们丢弃它**：
 *   要的是"有哪些来源可选"，不是"AI 读完的结论"。用总结＝又回到老师没看过来源
 *   却把内容写进产物——正是本方案否决的路子。
 *
 * ── 接口事实（2026-08-07 用真实请求探明，非文档推测）──────────────────────
 *   POST https://ark.cn-beijing.volces.com/api/v3/responses
 *   Authorization: Bearer <现有 ARK_API_KEY>        ← 不需要新 key / 不需要 bot_id
 *   body: { model, stream:false, tools:[{type:'web_search'}], input:[{role,content}] }
 *   返回：output[] 里混着 reasoning / web_search_call / message，
 *        引用来源在 message.content[0].annotations[]：
 *        { type:'url_citation', title, url, site_name, publish_time, summary, logo_url }
 *   实测单次 usage ≈ 25.9k tokens（input 23.1k，搜索结果会全量入上下文），
 *   账号维度 5 QPS。文档注明：开启此插件时 Function Calling 不生效 → 必须独立成一次请求。
 */
const https = require('https');

const ARK_HOST = 'ark.cn-beijing.volces.com';
const ARK_PATH = '/api/v3/responses';
// 文档示例模型。与生成侧端点完全隔离——本服务不碰 ark-course-client，
// 因此不触发 H15 的"换端点必须全卷重考"（生成路径一个字没动）。
const DEFAULT_MODEL = 'doubao-seed-2-1-pro-260628';

/**
 * 站点质量加权。实测第一条真实查询返回的 4 个独立来源里，
 * 有 2 个是垃圾：book118「vip 文档」付费农场、孔夫子旧书网的**卖书商品页**。
 * 教学素材要的是能读到正文的内容页，不是付费墙和商品页。
 */
const SITE_RULES = [
  // 加分：能拿到正文、且内容可信
  { re: /\.edu\.cn(\/|$)/i, score: 40, tag: '高校' },
  { re: /\.gov\.cn(\/|$)/i, score: 35, tag: '政府' },
  { re: /\.org\.cn(\/|$)/i, score: 25, tag: '行业协会' },
  { re: /cnki\.net|wanfangdata|cqvip|sciencedirect/i, score: 30, tag: '期刊' },
  { re: /\.ac\.cn(\/|$)/i, score: 25, tag: '科研' },
  { re: /icve\.com\.cn|zhihuishu|xueyinonline|icourses/i, score: 25, tag: '职教平台' },
  // 减分：付费墙 / 商品页 / 与教学无关
  { re: /book118|doc88|docin|wenku\.baidu|renrendoc|mbalib/i, score: -45, tag: '付费文档站' },
  { re: /kongfz|taobao|jd\.com|dangdang|amazon\.cn|1688/i, score: -50, tag: '商品页' },
  { re: /zhihu\.com\/question|tieba|weibo/i, score: -20, tag: '问答/社交' },
  { re: /csdn|cnblogs/i, score: -15, tag: '技术博客' },
];

function scoreSite(url, siteName) {
  const s = String(url || '') + ' ' + String(siteName || '');
  let score = 0;
  const tags = [];
  for (const r of SITE_RULES) {
    if (r.re.test(s)) { score += r.score; tags.push(r.tag); }
  }
  return { score, tags };
}

async function postJson(apiKey, body, timeoutMs) {
  await require('../api/provider-boundary').assertDestination(`https://${ARK_HOST}${ARK_PATH}`, 'ark');
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = https.request({
      hostname: ARK_HOST,
      path: ARK_PATH,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey,
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: timeoutMs || 90000,
    }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`搜索接口 HTTP ${res.statusCode}：${buf.slice(0, 200)}`));
          return;
        }
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('搜索返回不是 JSON：' + buf.slice(0, 200))); }
      });
    });
    req.on('error', (e) => reject(e));
    req.on('timeout', () => { req.destroy(); reject(new Error('搜索超时（90 秒）')); });
    req.write(payload);
    req.end();
  });
}

/** 从方舟 Responses 返回里挖出引用来源。结构按真实返回写，不按文档猜。 */
function extractAnnotations(resp) {
  const out = [];
  const outputs = Array.isArray(resp && resp.output) ? resp.output : [];
  for (const o of outputs) {
    if (o.type !== 'message' || !Array.isArray(o.content)) continue;
    for (const c of o.content) {
      const anns = Array.isArray(c.annotations) ? c.annotations : [];
      for (const a of anns) {
        if (a && a.type === 'url_citation' && a.url) out.push(a);
      }
    }
  }
  return out;
}

// 同一检索词 24h 内不重复搜——36 节 × 3 缺口会把钱烧在重复查询上
const _cache = new Map();
const CACHE_TTL = 24 * 3600 * 1000;

/**
 * searchCandidates — 给一个检索词，返回可供老师勾选的候选清单。
 *
 * @param {object} p
 * @param {string} p.apiKey    现有 ARK key
 * @param {string} p.query     检索词（由 auditCoverage 的缺口给出）
 * @param {string} [p.model]
 * @param {number} [p.limit=8]
 * @param {number} [p.now]     供测试注入时间
 * @returns {Promise<{ok:boolean, query:string, candidates:Array, usage:object, cached:boolean, reason?:string}>}
 */
async function searchCandidates(p = {}) {
  const query = String(p.query || '').trim();
  if (!query) return { ok: false, query: '', candidates: [], usage: null, cached: false, reason: '检索词为空' };
  if (!p.apiKey) return { ok: false, query, candidates: [], usage: null, cached: false, reason: '未配置 ARK API Key' };

  const now = Number(p.now) || Date.now();
  const hit = _cache.get(query);
  if (hit && (now - hit.at) < CACHE_TTL) {
    return { ...hit.value, cached: true };
  }

  const resp = await postJson(p.apiKey, {
    model: p.model || DEFAULT_MODEL,
    stream: false,
    tools: [{ type: 'web_search' }],
    // 明确只要来源，不要长篇总结——省 token，也避免老师被 AI 的结论带跑
    input: [{
      role: 'user',
      content: `请检索：${query}。只需列出可参考的来源，不要展开论述。`,
    }],
    max_output_tokens: 1024,
  }, p.timeoutMs);

  const anns = extractAnnotations(resp);
  const byUrl = new Map();
  for (const a of anns) {
    if (byUrl.has(a.url)) continue;
    const { score, tags } = scoreSite(a.url, a.site_name);
    byUrl.set(a.url, {
      title: String(a.title || '').replace(/^vip\s*文档名称[:：]?/i, '').trim(),
      url: a.url,
      siteName: String(a.site_name || ''),
      summary: String(a.summary || '').slice(0, 160),
      publishTime: String(a.publish_time || ''),
      score,
      tags,
      // 负分来源默认不勾选，但仍然列出来——由老师决定，我们只标注理由
      recommended: score >= 0,
      warn: score < 0 ? `不建议：${tags.join('/') || '来源质量存疑'}（多为付费墙或商品页，抓不到正文）` : '',
    });
  }
  const candidates = [...byUrl.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, Number(p.limit) || 8);

  const value = {
    ok: true,
    query,
    candidates,
    usage: (resp && resp.usage) || null,
    cached: false,
  };
  _cache.set(query, { at: now, value });
  return value;
}

function _clearCache() { _cache.clear(); }

module.exports = {
  searchCandidates,
  extractAnnotations,
  scoreSite,
  DEFAULT_MODEL,
  _internal: { SITE_RULES, _clearCache },
};
