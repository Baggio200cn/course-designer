/**
 * course-skeleton.service.js — 课程骨架（2026-08-07 新增，老师拍板的一等产物）
 *
 * ── 立项 ──────────────────────────────────────────────────────────────
 *   老师上传的《36次课标题总览.html》其实是一张 SVG 确认单，把四层信息一次说清：
 *   篇名 → 每篇次课数 → 每篇学时 → 篇章主题词 → 逐次课标题。
 *   老师拍板：把它做成正式产物「课程骨架」，并支持**反向生成确认图**——
 *   系统按抽到的骨架画出同款图，老师看一眼就知道对不对，比逐字段核对快十倍。
 *
 * ── 纪律 ──────────────────────────────────────────────────────────────
 *   · 提取全程确定性（复用 schedule.service 的三个抽取器），零 AI 调用；
 *   · 抽不到就如实报缺，不猜（H14）；
 *   · 确认图版式复刻老师那份 SVG（老师已经习惯它，还能直接贴进建设报告）。
 */

const scheduleSvc = require('./schedule.service');

/** 老师原图的六篇配色（band 底色 / 卡片底 / 卡片描边）。超过 6 篇则循环。 */
const PALETTE = [
  { band: '#AFA9EC', card: '#EEEDFE', stroke: '#CECBF6' },
  { band: '#5DCAA5', card: '#E1F5EE', stroke: '#9FE1CB' },
  { band: '#EF9F27', card: '#FAEEDA', stroke: '#FAC775' },
  { band: '#85B7EB', card: '#E6F1FB', stroke: '#B5D4F4' },
  { band: '#D85A30', card: '#FAECE7', stroke: '#F5C4B3' },
  { band: '#7F77DD', card: '#EEEDFE', stroke: '#CECBF6' },
];

/**
 * extractSkeleton — 从素材文本确定性提取课程骨架。
 *
 * 三级来源（有高优先级就不用低的，来源写进结果供老师核对）：
 *   ① 结构明细表（extractScheduleTableFromMaterials）——最完整，含篇名+标题+学时
 *   ② 篇章计划 + 逐课标题（extractChapterPlanFromMaterials + extractLessonTitlesFromMaterials）
 *
 * @param {string} refText 素材合并文本
 * @param {object} [opts]  { hoursPerSession } 用于无学时列时按次课数推学时
 * @returns {{ ok, source, phases:[{title,count,hours,motto,lessons:[{session,title}]}], totalLessons, totalHours, gaps:[] }}
 */
/**
 * extractMarkdownLessonTable — 从素材文本里找 Markdown 管道表形式的课次清单。
 * 确定性、零 AI。返回 { rows:[{session,title,phase}], hasPhaseColumn } 或 null。
 */
function extractMarkdownLessonTable(refText) {
  const lines = String(refText || '').split(/\r?\n/);
  const SESSION_RE = /^(课时|课次|次课|讲次|序号|第几[课讲节])$/;
  const TITLE_RE = /^(主题|标题|课题|课程主题|本讲主题)$/;
  const PHASE_RE = /^(篇|篇章|章|章节|模块|单元)$/;
  const splitRow = (l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());

  for (let i = 0; i < lines.length - 2; i += 1) {
    const l = lines[i];
    if (!/^\s*\|.+\|\s*$/.test(l)) continue;
    const header = splitRow(l);
    const sep = lines[i + 1] || '';
    if (!/^\s*\|[\s:|-]+\|\s*$/.test(sep)) continue;   // 必须紧跟分隔行才是表
    const sessionIdx = header.findIndex((h) => SESSION_RE.test(h));
    const titleIdx = header.findIndex((h) => TITLE_RE.test(h));
    const phaseIdx = header.findIndex((h) => PHASE_RE.test(h));
    if (sessionIdx < 0 || titleIdx < 0) continue;
    const rows = [];
    for (let k = i + 2; k < lines.length; k += 1) {
      if (!/^\s*\|.+\|\s*$/.test(lines[k])) break;
      const cells = splitRow(lines[k]);
      const session = parseInt(String(cells[sessionIdx] || '').replace(/[^\d]/g, ''), 10);
      const title = String(cells[titleIdx] || '').trim();
      if (!Number.isFinite(session) || session <= 0 || !title) continue;
      rows.push({ session, title, phase: phaseIdx >= 0 ? String(cells[phaseIdx] || '').trim() : '' });
    }
    if (rows.length >= 3) {
      rows.sort((a, b) => a.session - b.session);
      return { rows, hasPhaseColumn: phaseIdx >= 0 };
    }
  }
  return null;
}

function extractSkeleton(refText, opts = {}) {
  const hoursPerSession = Number(opts.hoursPerSession) || 0;
  const gaps = [];

  // ① 结构明细表
  const table = scheduleSvc.extractScheduleTableFromMaterials(refText);
  if (table && table.rows.length >= 3) {
    const byPhase = new Map();
    table.rows.forEach((r) => {
      const key = String(r.chapterTitle || '').trim() || '（未命名篇章）';
      if (!byPhase.has(key)) byPhase.set(key, []);
      byPhase.get(key).push(r);
    });
    const phases = [...byPhase.entries()].map(([title, rows]) => ({
      title,
      count: rows.length,
      hours: rows.reduce((a, r) => a + (Number(r.hours) || 0), 0),
      motto: '',
      lessons: rows.map((r) => ({ session: r.session, title: String(r.content || '').trim() })),
    }));
    const noTitle = table.rows.filter((r) => !String(r.content || '').trim()).map((r) => r.session);
    if (noTitle.length) gaps.push(`第 ${noTitle.join('/')} 次课缺标题`);
    return finish('结构明细表', phases, gaps);
  }

  // ② 篇章计划 + 逐课标题
  //   2026-08-07 实测调整：只有篇章计划、没有逐课标题时也要出图——
  //   标题位置在确认图上标红"缺"，老师**看见缺口**远好于系统直接拒绝
  //   （建设报告单独上传时就是这个形态：有「使命篇（3次课）」，无「第N次课」明文）。
  const plan = scheduleSvc.extractChapterPlanFromMaterials(refText);
  const titles = scheduleSvc.extractLessonTitlesFromMaterials(refText);
  if (plan.length) {
    let session = 1;
    const phases = plan.map((p) => {
      const lessons = [];
      for (let k = 0; k < p.count; k += 1, session += 1) {
        const t = titles.get(session) || '';
        if (!t) gaps.push(`第 ${session} 次课在素材里找不到标题`);
        lessons.push({ session, title: t });
      }
      return {
        title: p.title,
        count: p.count,
        hours: hoursPerSession ? p.count * hoursPerSession : 0,
        motto: '',
        lessons,
      };
    });
    if (!hoursPerSession) gaps.push('素材无学时列且未提供每次课学时，各篇学时留空');
    return finish('篇章计划+逐课标题', phases, gaps);
  }

  // ③ Markdown 课次表（2026-08-10 Sprint C4 · 老师反馈 bug01「md 不能读取基本特征」）
  //   老师用 md 写课程总览是常态（如《整洁代码之道》：`| 课时 | 主题 | … |` 管道表）。
  //   识别规则：表头含 课次列（课时/课次/次课/讲次/序号）+ 标题列（主题/标题/课题）；
  //   有 篇/章/模块/单元 列则按其分篇，没有则归入单篇并如实报缺（H14：不猜）。
  const mdTable = extractMarkdownLessonTable(refText);
  if (mdTable && mdTable.rows.length >= 3) {
    const byPhase = new Map();
    mdTable.rows.forEach((r) => {
      const key = String(r.phase || '').trim() || '（素材未分篇）';
      if (!byPhase.has(key)) byPhase.set(key, []);
      byPhase.get(key).push(r);
    });
    const phases = [...byPhase.entries()].map(([title, rows]) => ({
      title,
      count: rows.length,
      hours: hoursPerSession ? rows.length * hoursPerSession : 0,
      motto: '',
      lessons: rows.map((r) => ({ session: r.session, title: r.title })),
    }));
    if (!mdTable.hasPhaseColumn) gaps.push('素材表格没有篇章列，全部次课归入单篇展示（需要分篇请在表里加「篇/模块」列）');
    if (!hoursPerSession) gaps.push('素材表格无学时列且未提供每次课学时，各篇学时留空');
    return finish('Markdown 课次表', phases, gaps);
  }

  return {
    ok: false,
    source: '',
    phases: [],
    totalLessons: 0,
    totalHours: 0,
    gaps: ['素材里既没有结构明细表、Markdown 课次表，也没有「XX篇（N次课）+ 第N次课 标题」的明文——无法提取骨架，请补充课程结构类素材'],
  };

  function finish(source, phases, gapList) {
    return {
      ok: true,
      source,
      phases,
      totalLessons: phases.reduce((a, p) => a + p.count, 0),
      totalHours: phases.reduce((a, p) => a + (p.hours || 0), 0),
      gaps: gapList,
    };
  }
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * renderSkeletonSvg — 按骨架反向生成确认图（复刻老师原图版式）。
 * 纯字符串拼接，零依赖；高度按内容自适应。
 */
function renderSkeletonSvg(skeleton, { courseName = '课程', weeks = 0 } = {}) {
  const phases = Array.isArray(skeleton && skeleton.phases) ? skeleton.phases : [];
  const COLS = 3;
  const CARD_W = 200;
  const CARD_H = 32;
  const GAP_X = 20;
  const ROW_H = 40;
  const BAND_H = 28;
  const PHASE_GAP = 16;
  const W = 680;

  let y = 62;
  const parts = [];
  phases.forEach((p, pi) => {
    const c = PALETTE[pi % PALETTE.length];
    const rows = Math.max(1, Math.ceil(p.lessons.length / COLS));
    parts.push(`<g transform="translate(0,${y})">`);
    parts.push(`<rect x="20" y="0" width="640" height="${BAND_H}" rx="4" fill="${c.band}"/>`);
    parts.push(`<text x="35" y="18" class="phase">${esc(p.title)}</text>`);
    const meta = [`${p.count}次课`, p.hours ? `${p.hours}学时` : '', esc(p.motto)].filter(Boolean).join(' · ');
    parts.push(`<text x="100" y="18" class="hours">${meta}</text>`);
    p.lessons.forEach((l, li) => {
      const col = li % COLS;
      const row = Math.floor(li / COLS);
      const cx = col * (CARD_W + GAP_X);
      const cy = BAND_H + 8 + row * ROW_H;
      parts.push(`<g transform="translate(${20 + cx},${cy})">`);
      parts.push(`<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" rx="4" fill="${c.card}" stroke="${c.stroke}" stroke-width="0.5"/>`);
      parts.push(`<text x="10" y="13" class="num">第${l.session}次课</text>`);
      // 标题缺失 = 红字提示，老师一眼看到缺口在哪
      parts.push(l.title
        ? `<text x="10" y="27" class="lesson">${esc(l.title)}</text>`
        : '<text x="10" y="27" class="lesson" fill="#E24B4A">（缺标题，请补）</text>');
      parts.push('</g>');
    });
    y += BAND_H + 8 + rows * ROW_H + PHASE_GAP;
    parts.push('</g>');
  });

  const H = y + 40;
  const sub = [
    `${phases.length ? `${cnNum(phases.length)}大篇章` : ''}`,
    skeleton.totalHours ? `${skeleton.totalHours}学时` : '',
    weeks ? `${weeks}周` : '',
    `${skeleton.totalLessons}次课`,
  ].filter(Boolean).join(' · ');

  return [
    `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(courseName)}课程骨架确认图">`,
    `<title>${esc(courseName)} 课程骨架</title>`,
    '<defs><style>',
    '.title{font-size:15px;font-weight:500;fill:#2C2C2A;font-family:sans-serif}',
    '.sub{font-size:12px;fill:#5F5E5A;font-family:sans-serif}',
    '.lesson{font-size:11px;fill:#444441;font-family:sans-serif}',
    '.num{font-size:10px;fill:#888780;font-family:sans-serif}',
    '.phase{font-size:13px;font-weight:500;fill:#fff;font-family:sans-serif}',
    '.hours{font-size:10px;fill:#fff;font-family:sans-serif}',
    '</style></defs>',
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`,
    `<text x="${W / 2}" y="22" text-anchor="middle" class="title">${esc(courseName)} · ${skeleton.totalLessons}次课标题总览</text>`,
    `<text x="${W / 2}" y="40" text-anchor="middle" class="sub">${sub}</text>`,
    `<line x1="20" y1="52" x2="660" y2="52" stroke="#D3D1C7" stroke-width="0.5"/>`,
    ...parts,
    `<line x1="20" y1="${H - 22}" x2="660" y2="${H - 22}" stroke="#D3D1C7" stroke-width="0.5"/>`,
    `<text x="${W / 2}" y="${H - 8}" text-anchor="middle" class="sub">由备课空间素材自动生成（来源：${esc(skeleton.source || '—')}）· 请核对后确认</text>`,
    '</svg>',
  ].join('\n');
}

function cnNum(n) {
  const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  return CN[n] || String(n);
}

module.exports = { extractSkeleton, renderSkeletonSvg, _internal: { PALETTE } };
