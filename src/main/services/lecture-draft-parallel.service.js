'use strict';
/**
 * lecture-draft-parallel.service.js — 讲稿草稿并行版（C 类实验 · 2026-09-08 老师拍板「做成开关」）
 *
 * 现状：草稿一次调用吐 1.2 万 token（127–525 s，全站最慢单次）。讲稿的天然单元是 PPT 页（每页一段口播），
 * 于是把页切成 K 组（默认 2–4 组，每组 ≤6 页），每组一次调用并行生成，按页序拼接。
 *   · 每组都拿到**完整骨架**（知道前后讲什么），只写自己那几页；开场只在第一组，收尾只在最后一组；
 *   · 页号按骨架 P 号，不重新编号——拼接后与单次版格式一致（## 第 N 页 · 《…》）；
 *   · 每组回来先查页覆盖：缺页的组重试一次；仍缺则记 stats.missingPages，交给判官/老师看。
 * 默认关（YUKE_EXP_LECTURE_PARALLEL=1 或 payload.experimental.parallelDraft 才开）。
 * 改了生成口径，须走 prompt-experiment：全卷重考三数不劣化 + L3 判官 + 衔接专项人工看，采纳才能默认开。
 */

const PAGE_RE = /^##\s*第\s*(\d+)\s*页/gm;
const DEFAULT_MAX_PAGES_PER_GROUP = 6;

function pageNumbersIn(text) {
  const out = new Set(); let m;
  const re = new RegExp(PAGE_RE.source, 'gm');
  while ((m = re.exec(String(text || '')))) out.add(Number(m[1]));
  return out;
}

/** 连续分组：每组 ≤ maxPerGroup 页，尽量均匀 */
function splitPagesIntoGroups(pages, { maxPerGroup = DEFAULT_MAX_PAGES_PER_GROUP, groupCount = null } = {}) {
  const list = Array.isArray(pages) ? pages : [];
  if (!list.length) return [];
  const K = Math.max(1, groupCount || Math.ceil(list.length / maxPerGroup));
  const base = Math.floor(list.length / K); const extra = list.length % K;
  const groups = []; let i = 0;
  for (let g = 0; g < K; g += 1) {
    const n = base + (g < extra ? 1 : 0);
    const slice = list.slice(i, i + n); i += n;
    if (slice.length) groups.push({ pages: slice, from: Number(slice[0].pageNumber) || (i - n + 1), to: Number(slice[slice.length - 1].pageNumber) || i });
  }
  return groups;
}

function buildGroupUserPrompt({ skeletonText, group, groupIdx, groupCount, totalMinutes, pagesTotal, restParts = [] }) {
  const n = group.pages.length;
  const minutes = Math.round(totalMinutes * n / Math.max(1, pagesTotal));
  const words = minutes * 25;
  const lines = [
    skeletonText, '',
    `## 🔀 并行分工（本次只写其中一段）`,
    `- 全节共 ${pagesTotal} 页，分 ${groupCount} 组并行写作，你是第 ${groupIdx + 1} 组：**只写 P${group.from} 到 P${group.to} 这 ${n} 页**，其他页一个字都不要写。`,
    `- 本组约 ${minutes} 分钟、≈ ${words} 字（不少于 ${Math.round(words * 0.6)} 字）。`,
    `- 页号沿用骨架里的 P 号：标题写成「## 第 ${group.from} 页 · 《…》」，不要从第 1 页重新编号。`,
    groupIdx === 0 ? '- 你负责本节**开场**（问候、复习导入、本节目标）。' : `- **不写开场**：直接从 P${group.from} 开始，首句自然承接前一页的内容（骨架里能看到前一页讲什么）。`,
    groupIdx === groupCount - 1 ? '- 你负责本节**收尾**（小结、作业布置、下节预告）。' : '- **不写收尾**：写完 P' + group.to + ' 就停，最后一句自然过渡到下一页。',
    '- 第一行不要再写「# 课程名 · 第 N 节」大标题（由第一组写）。' + (groupIdx === 0 ? '——你是第一组，**要写**这一行。' : ''),
    '',
  ];
  for (const p of restParts) if (p) { lines.push(p); lines.push(''); }
  return lines.join('\n');
}

/**
 * 并行生成草稿。
 * @returns {{ script:string, stats:{ groups:number, pages:number, missingPages:number[], retries:number, msPerGroup:number[], totalMs:number } }}
 */
async function generateDraftParallel({ aiClient, systemPrompt, skeletonText, pages, totalMinutes, restParts = [], concurrency = 4, maxPerGroup = DEFAULT_MAX_PAGES_PER_GROUP, groupCount = null, temperature = 0.5, log = () => {}, skeletonForGroup = null }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') throw new Error('generateDraftParallel: 缺 aiClient');
  const list = Array.isArray(pages) ? pages : [];
  const groups = splitPagesIntoGroups(list, { maxPerGroup, groupCount });
  if (groups.length < 2) throw new Error('页数不足以分组（<2 组），走单次');
  const t0 = Date.now();
  const results = new Array(groups.length); const msPerGroup = new Array(groups.length).fill(0); let retries = 0;
  const callGroup = async (g, idx) => {
    const skel = typeof skeletonForGroup === 'function' ? (skeletonForGroup(g) || skeletonText) : skeletonText;   // 来源契约：本组只带自己页的证据
    const userPrompt = buildGroupUserPrompt({ skeletonText: skel, group: g, groupIdx: idx, groupCount: groups.length, totalMinutes, pagesTotal: list.length, restParts }).slice(0, 30000);
    const maxTokens = Math.min(12000, 2000 + g.pages.length * 900);
    return aiClient.chatJson({ systemPrompt, userPrompt, temperature, maxTokens, asText: true });
  };
  const wanted = (g) => g.pages.map((p, i) => Number(p.pageNumber) || (g.from + i));
  let cursor = 0;
  async function lane() {
    while (cursor < groups.length) {
      const idx = cursor++; const g = groups[idx]; const t = Date.now();
      let text = String(await callGroup(g, idx) || '');
      let have = pageNumbersIn(text);
      if (wanted(g).some((n) => !have.has(n))) {
        retries += 1; log(`[draft-parallel] 第 ${idx + 1} 组缺页，重试一次`);
        const again = String(await callGroup(g, idx) || '');
        if (wanted(g).filter((n) => !pageNumbersIn(again).has(n)).length < wanted(g).filter((n) => !have.has(n)).length) { text = again; have = pageNumbersIn(text); }
      }
      results[idx] = text; msPerGroup[idx] = Date.now() - t;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, groups.length) }, () => lane()));

  // 拼接：大标题只留第一组的；其他组若也写了 # 标题行，去掉
  const parts = results.map((txt, idx) => {
    let s = String(txt || '').trim();
    if (idx > 0) s = s.replace(/^#\s[^\n]*\n+/, '');
    return s;
  });
  const script = parts.join('\n\n');
  const all = pageNumbersIn(script);
  const missingPages = list.map((p, i) => Number(p.pageNumber) || (i + 1)).filter((n) => !all.has(n));
  return { script, stats: { groups: groups.length, pages: list.length, missingPages, retries, msPerGroup, totalMs: Date.now() - t0 } };
}

function isEnabled(payload) {
  return process.env.YUKE_EXP_LECTURE_PARALLEL === '1' || Boolean(payload && payload.experimental && payload.experimental.parallelDraft === true);
}

module.exports = { generateDraftParallel, splitPagesIntoGroups, buildGroupUserPrompt, pageNumbersIn, isEnabled, DEFAULT_MAX_PAGES_PER_GROUP };
