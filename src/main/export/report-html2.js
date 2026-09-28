/**
 * report-html2.js — 教学实施报告 2.0 · HTML 互动版（2026-08-21 老师拍板）
 *
 * 定位：不是汇总，是"课程成果总览 + 可信度自证"。
 * 风格：封面/章节页=编辑杂志风（与课件同源 navy+cyan），矩阵/指标=数据看板风。
 * 互动（老师强调）：左侧章节导航随滚动高亮 · 章节滚动渐入 · 课程血缘矩阵格子 hover 放大/点击弹示例
 *   · 指标数字滚动计数 · 开发流水线箭头流动 · 课件示例横向画廊 · 附录折叠 · Ctrl+P 即 PDF 版式。
 * 自包含：零外链（CSP/离线可开）；课件 PNG base64 内嵌（总量上限 20MB，超出降级为路径引用）。
 * 数据：report（AI 章节 + 老师手填）+ report.dossier（零 AI 真实指标；没有 dossier 时仍可渲染基础章节）。
 */
const fs = require('fs');
const path = require('path');

const NAVY = '#1B2E6B', CYAN = '#06B6D4', INK = '#0F172A', MUTED = '#64748B', PAPER = '#FFFFFF', TINT = '#F1F5F9';
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const arr = (v) => (Array.isArray(v) ? v : []);
const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };

const STAGE_TITLE = { schedule: '教学进度表', design: '教学设计', ppt: '教学课件', lecture: '课堂讲稿', quiz: '在线测验', homework: '课后作业', video: '微课视频' };
const OUTCOME_LABELS = { studentEngagement: '学生参与度', workCompletion: '作品完成度', skillTransfer: '技能迁移', industryAlignment: '行业对接', ideologicalImpact: '思政浸润' };
const REFLECTION_LABELS = { achievements: '成效亮点', issues: '存在问题', improvements: '改进措施', futurePlans: '后续计划' };
const IMPL_LABELS = { attendanceRate: '出勤率', homeworkRate: '作业提交率', quizAvg: '测验平均分', passRate: '及格率', excellentRate: '优秀率', practiceCompletion: '实训作品完成度', preToPost: '前测→后测对比', typicalCase: '典型学生案例' };

/** 图片 base64 内嵌（带总量上限）*/
/**
 * @param {number} limitBytes base64 内嵌总量上限
 * @param {'embed'|'local'|'http'} mediaMode 2026-08-22：'embed'=导出（base64 自包含、离线可看）；
 *   'local'=应用内版式预览，改用 local-img:// 协议引用本地文件——内嵌会让预览 HTML 涨到 26MB，
 *   iframe 塞不下也拖慢；引用版几百 KB，排版与导出版完全一致。
 *
 *   F89（2026-08-29 老师「图片类为什么不能正常显示」）：'http'=Web 版预览。
 *   local-img:// 是 Electron 用 protocol 注册的桌面专用协议，浏览器根本不认识，
 *   于是 Web 版报告里 9 张图全部裂开。这是双运行时的漏洞——桌面协议泄漏到了 Web。
 *   Web 版改走服务器已有的 /files?p=<绝对路径> 端点（带 inside() 越权校验，
 *   不带 dl=1 即 inline 显示），既不撑大 HTML，也不依赖任何桌面协议。
 * @param {string} filesBase 'http' 模式下的文件端点前缀，如 '/yuke/files'
 */
function makeImageEmbedder(limitBytes = 20 * 1024 * 1024, mediaMode = 'embed', filesBase = '') {
  let used = 0;
  return (p) => {
    try {
      if (!p || !fs.existsSync(p)) return '';
      if (mediaMode === 'http' && filesBase) {
        return String(filesBase) + '?p=' + encodeURIComponent(String(p).replace(/\\/g, '/'));
      }
      if (mediaMode === 'local') {
        const norm = String(p).replace(/\\/g, '/');
        const dm = norm.match(/^([A-Za-z]):\/(.*)$/);
        if (dm) return 'local-img://' + dm[1].toLowerCase() + '/' + String(dm[2] || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
        return 'local-img:///' + norm.split('/').filter(Boolean).map(encodeURIComponent).join('/');
      }
      const st = fs.statSync(p);
      if (used + st.size > limitBytes) return `file:///${String(p).replace(/\\/g, '/')}`;
      used += st.size;
      const ext = path.extname(p).toLowerCase().replace('.', '') || 'png';
      const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
    } catch (_) { return ''; }
  };
}

const ul = (items, empty = '（未填）') => arr(items).length ? `<ul>${arr(items).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="hint">${empty}</p>`;

/**
 * @param {object} report 报告内容（含 _dossier）
 * @param {object} [opts] { editable } —— 2026-08-22 老师「先输出 html，在上面编辑，确认后刷新，再出 word/pdf」：
 *   editable 只用于**应用内版式预览**（iframe），导出到磁盘的 HTML 永远是 editable=false 的干净版。
 *   理由：磁盘上的静态 HTML 改了回不到数据库，之后导 Word/PDF 仍从库里出 → 三格式对不上、改动白丢。
 *   可编辑=老师写的话；血缘矩阵/KPI/知识图谱/覆盖矩阵/产物清单/证据画廊等**系统汇编的真实数字一律锁定**，
 *   守住"报告每个数字都可追溯"（H14 精神）。
 */
// 2026-09-28：五段法只用于广纺织——文案按报告产物标记选（广纺织沿用原词）
const { reportUsesFivePhase } = require('../../shared/teaching-mode');

function buildReportHtml2(report, opts = {}) {
  const _five = reportUsesFivePhase(report);
  const EDIT = Boolean(opts && opts.editable);
  const MEDIA = (opts && opts.mediaMode) || (EDIT ? 'local' : 'embed');   // 预览默认引用，导出默认内嵌
  // 单值文本：失焦回传 { field, kind:'text', value }
  const edText = (value, field, empty = '（未填）') => (EDIT
    ? `<span class="yk-ed" data-field="${field}" data-kind="text" contenteditable="true" data-empty="${esc(empty)}">${esc(value || '')}</span>`
    : esc(value || ''));
  // 列表：整段回传数组（updatePath 只认点号路径，不认下标）
  const edList = (items, field, empty = '（未填）') => {
    const list = arr(items);
    if (!EDIT) return ul(list, empty);
    const lis = (list.length ? list : ['']).map((x) => `<li contenteditable="true">${esc(x)}</li>`).join('');
    return `<ul class="yk-ed-list" data-field="${field}" data-kind="list" data-empty="${esc(empty)}">${lis}</ul>`;
  };

  if (!report) return '';
  const d = report.dossier || null;
  const embed = makeImageEmbedder(20 * 1024 * 1024, MEDIA, (opts && opts.filesBase) || '');
  const course = d?.course || {};
  const courseName = report.courseName || course.name || '课程';
  const obj = report.teachingObjectives || {};
  const kd = report.keyPointsAndDifficulties || {};
  const flow = report.preInClassPostFlow || {};
  const info = report.informatization || {};
  const fr = report.featuresAndReflection || {};
  const outcomes = report.implementationOutcomes || {};
  const refl = report.reflectionAndImprovement || {};
  const ss = d?.stageStats || {};
  const comp = d?.completeness || { total: 0, generated: 0, confirmed: 0, reviewOk: 0 };
  const impl = d?.implementation || {};
  const implRows = Object.entries(IMPL_LABELS).map(([k, label]) => [label, String(impl[k] || '').trim()]);
  const implFilled = implRows.filter(([, v]) => v).length;

  // ── 课程血缘矩阵 ──
  const stages = arr(d?.matrix?.stages);
  const rows = arr(d?.matrix?.rows);
  const samplesByKey = {};
  for (const s of arr(d?.samples?.ppt)) samplesByKey[`ppt:${s.lessonNumber}`] = s;
  for (const s of arr(d?.samples?.design)) samplesByKey[`design:${s.lessonNumber}`] = s;
  for (const s of arr(d?.samples?.lecture)) samplesByKey[`lecture:${s.lessonNumber}`] = s;
  for (const s of arr(d?.samples?.quiz)) samplesByKey[`quiz:${s.lessonNumber}`] = s;
  for (const s of arr(d?.samples?.homework)) samplesByKey[`homework:${s.lessonNumber}`] = s;
  for (const s of arr(d?.samples?.video)) samplesByKey[`video:${s.lessonNumber}`] = s;

  const cellSampleHtml = (stage, ln) => {
    const s = samplesByKey[`${stage}:${ln}`];
    if (!s) return '<p class="hint">该格暂无示例</p>';
    switch (stage) {
      case 'ppt': {
        const src = embed(s.imagePath);
        return `${src ? `<img src="${src}" alt="课件页" style="width:100%;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.18)">` : ''}<p class="cap">第${ln}节 · P${s.pageNumber}《${esc(s.title)}》${s.pageType ? ` · ${esc(s.pageType)}` : ''}</p>`;
      }
      case 'design': return `<p><b>《${esc(s.topic)}》</b></p>${arr(s.knowledge).length ? `<p class="cap">知识目标</p>${ul(s.knowledge)}` : ''}${arr(s.phases).length ? `<p class="cap">${_five ? '五段法环节' : '教学环节'}：${s.phases.map(esc).join(' → ')}</p>` : ''}`;
      case 'lecture': return `<p class="quote">${esc(s.excerpt)}</p><p class="cap">口播约 ${num(s.narrationChars)} 字 · 逐页对齐课件</p>`;
      case 'quiz': return `<p><b>共 ${num(s.count)} 题</b> · 示例：${esc(s.stem)}</p>${arr(s.options).length ? `<ul class="opts">${s.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}`;
      case 'homework': return `<p><b>共 ${num(s.count)} 项 · 约 ${num(s.minutes)} 分钟</b></p><p>示例：《${esc(s.title)}》</p><p class="cap">交付：${esc(s.deliverables)}</p>`;
      case 'video': return `<p><b>《${esc(s.topic)}》 · ${num(s.duration)} 秒</b></p><ol class="shots">${arr(s.shots).map((x) => `<li><span class="tag">${esc(x.type)}</span> ${num(x.duration)}s · ${esc(x.desc)}</li>`).join('')}</ol>`;
      default: return '';
    }
  };

  const matrixHtml = rows.length ? `
  <div class="matrix-wrap">
    <table class="matrix">
      <thead><tr><th class="corner">节次 ＼ 产物</th>${stages.map((s) => `<th>${esc(s.title)}</th>`).join('')}</tr></thead>
      <tbody>
        ${rows.map((r) => `<tr>
          <th class="rowh"><span class="ln">第${r.lessonNumber}节</span><span class="tp">${esc(r.topic)}</span></th>
          ${stages.map((s) => {
            const c = r.cells?.[s.stage] || { state: 'missing' };
            const cls = c.state === 'missing' ? 'm' : (c.state === 'confirmed' ? 'c' : 'g');
            const rv = c.review === 'ok' ? '✓' : (c.review === 'warn' ? '⚠' : (c.review === 'bad' ? '✗' : ''));
            const label = c.state === 'missing' ? '—' : (c.state === 'confirmed' ? '已确认' : '已生成');
            return `<td><button class="cell ${cls}" data-stage="${s.stage}" data-ln="${r.lessonNumber}" title="${esc(s.title)} · 第${r.lessonNumber}节 · ${label}${rv ? ' · 质检' + rv : ''}"><span class="st">${label}</span><span class="rv">${rv}</span></button></td>`;
          }).join('')}
        </tr>`).join('')}
      </tbody>
    </table>
    <div class="legend"><span><i class="sw c"></i>已确认</span><span><i class="sw g"></i>已生成未确认</span><span><i class="sw m"></i>缺失</span><span>✓ 质检通过 · ⚠ 待看 · ✗ 有问题 · <b>点任意格子看示例</b></span></div>
  </div>
  <template id="cell-samples">${rows.map((r) => stages.map((s) => `<div data-key="${s.stage}:${r.lessonNumber}">${cellSampleHtml(s.stage, r.lessonNumber)}</div>`).join('')).join('')}</template>` : '<p class="hint">（本报告未附课程成果档案，矩阵不可用）</p>';

  // ── 知识图谱与覆盖矩阵（2026-08-22 二期）──
  const kn = d?.knowledge || null;
  const knowledgeHtml = kn ? (() => {
    const cs = kn.coverage?.stats || {}; const stages = arr(kn.coverage?.stages);
    const chain = arr(kn.chain);
    const chainHtml = `<div class="chain">${chain.map((l, i) => `<div class="cnode reveal"><div class="ln">第${l.lessonNumber}节</div><div class="tt">${esc(l.title)}</div><ul>${arr(l.kps).slice(0, 5).map((k) => `<li>${esc(k)}</li>`).join('')}${arr(l.kps).length > 5 ? `<li class="more">…共 ${l.kps.length} 条</li>` : ''}</ul></div>${i < chain.length - 1 ? '<div class="carrow">→</div>' : ''}`).join('')}</div>`;
    const heat = `<table class="heat"><thead><tr><th>节</th><th>知识点</th>${stages.map((s) => `<th>${esc(s.title)}</th>`).join('')}</tr></thead><tbody>${arr(kn.coverage?.rows).map((r) => `<tr><td>${r.lessonNumber}</td><td class="kp">${esc(r.label)}</td>${stages.map((s) => { const c = r.cells?.[s.key] || { state: 'na' }; return `<td class="h ${c.state}" title="${c.state === 'hit' ? '命中 ' + c.count : c.state === 'miss' ? '缺口' : '无产物'}">${c.state === 'hit' ? '✓' : c.state === 'miss' ? '✗' : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
    return `<h3 class="reveal" style="margin-top:22px">知识图谱：${num(kn.stats?.nodes)} 个知识点 · 老师已确认 ${num(kn.stats?.confirmed)} · 前置关系 ${num(kn.prereqEdges)} 条 · 术语表 ${num(kn.glossary?.confirmed)} 条</h3>
    <p class="cap reveal">知识点来自老师已确认的教学设计（系统原子化提议、老师过目），是课件/讲稿/测验/作业/微课的共同锚点；衔接链 = 上一节知识点回顾 → 本节 → 下一节预告。</p>
    <div class="reveal">${chainHtml}</div>
    <h3 class="reveal" style="margin-top:18px">覆盖矩阵：五类产物全覆盖 ${num(cs.fullyCovered)} / ${num(cs.kpTotal)}，有缺口 ${num(cs.gaps)}（${stages.map((s) => `${esc(s.title)} ${num(cs.covered?.[s.key]?.hit)}/${num(cs.covered?.[s.key]?.applicable)}`).join(' · ')}）</h3>
    <div class="reveal heatwrap">${heat}</div>
    <p class="cap reveal">✓ 该知识点在该类产物里出现 · ✗ 缺口（复核里以提示级 INV9 呈现，不拦）· — 该节无此类产物。</p>`;
  })() : '';

  // ── 开发流水线 ──
  const pipeline = ['课标/素材', '教学进度表', '教学设计', '教学课件', '课堂讲稿', '测验·作业', '微课视频', '实施报告'];
  const pipelineNotes = ['老师上传', '学时总账', (_five ? '按节目标/五段法' : '按节目标/教学环节'), '页序=骨架', '逐页口播+引用锚点', '据讲稿出题', '据课件分镜', '成果自证'];
  const pipelineHtml = `<div class="pipe">${pipeline.map((p, i) => `<div class="node"><div class="dot">${i + 1}</div><div class="nm">${esc(p)}</div><div class="nt">${esc(pipelineNotes[i])}</div></div>${i < pipeline.length - 1 ? '<div class="arrow"><span></span></div>' : ''}`).join('')}</div>`;

  // ── 指标看板 ──
  const kpis = d ? [
    ['节次', num(arr(d.lessons).length), '节'],
    ['产物矩阵完成', comp.generated, `/${comp.total} 格`],
    ['已确认', comp.confirmed, `/${comp.total} 格`],
    ['质检通过', comp.reviewOk, `/${comp.total} 格`],
    ['课件页数', num(ss.ppt?.pages), `页 · 配图 ${num(ss.ppt?.imageRate)}%`],
    ['讲稿口播', num(ss.lecture?.narrationCharsTotal), `字 · 均 ${num(ss.lecture?.narrationCharsAvg)}/节`],
    ['素材引用锚点', num(ss.lecture?.citations), '处'],
    ['测验题', num(ss.quiz?.questions), '题'],
    ['作业任务', num(ss.homework?.tasks), `项 · ${num(ss.homework?.minutesTotal)} 分钟`],
    ['微课分镜', num(ss.video?.shots), `个 · 均 ${num(ss.video?.durationAvg)}s`],
  ] : [];
  const kpiHtml = kpis.length ? `<div class="kpis">${kpis.map(([l, v, u]) => `<div class="kpi"><div class="v" data-count="${v}">0</div><div class="u">${esc(u)}</div><div class="l">${esc(l)}</div></div>`).join('')}</div>` : '';

  // ── 各环节交付展示 ──
  // F89b（2026-08-29 老师「为什么不是全的 4 节课在各个环节展示」）：
  //   原本五个环节都写死 .slice(0, 3)，4 节课只显示 3 节，第 4 节被静默砍掉；
  //   又因为 samples 数组本身没按节次排序，砍掉的是哪一节全看上游顺序——
  //   老师看到的"教学设计缺第4、讲稿缺第2、测验缺第1"就是这么来的（库里 4 节全都在）。
  //   改为：按节次升序排全列；只有节数确实很多时才截断，且必须把丢掉的说出来。
  const SAMPLE_CAP = 12;   // 36 学时的课也就 18 次课，12 张卡片足够一屏读完
  const pickSamples = (list) => {
    const a = arr(list).slice().sort((x, y) => (Number(x && x.lessonNumber) || 0) - (Number(y && y.lessonNumber) || 0));
    return { shown: a.slice(0, SAMPLE_CAP), hidden: Math.max(0, a.length - SAMPLE_CAP) };
  };
  const moreNote = (n) => (n > 0 ? `<p class="cap">另有 ${n} 节未在此展开——完整清单见附录「产物清单」。</p>` : '');
  const stageCards = d ? [
    { key: 'schedule', title: '教学进度表', stat: ss.schedule?.present ? `${num(ss.schedule.rows)} 行课次安排${ss.schedule.confirmed ? ' · 已确认' : ''}` : '未生成', body: '' },
    { key: 'design', title: '教学设计', stat: `${num(ss.design?.lessons)} 节 · 已确认 ${num(ss.design?.confirmed)} · 质检 ✓${num(ss.design?.review?.ok)}/⚠${num(ss.design?.review?.warn)}/✗${num(ss.design?.review?.bad)}`, body: `<div class="cards3">${pickSamples(d.samples?.design).shown.map((s) => `<div class="card"><b>第${s.lessonNumber}节 ${esc(s.topic)}</b>${ul(s.knowledge, '')}<p class="cap">${s.phases.map(esc).join(' → ')}</p></div>${moreNote(pickSamples(d.samples?.design).hidden)}`).join('')}</div>` },
    { key: 'ppt', title: '教学课件', stat: `${num(ss.ppt?.lessons)} 节 · ${num(ss.ppt?.pages)} 页 · 配图 ${num(ss.ppt?.imagePages)} 页（${num(ss.ppt?.imageRate)}%）`, body: `<div class="gallery" id="gallery">${arr(d.samples?.ppt).map((s) => { const src = embed(s.imagePath); return src ? `<figure><img src="${src}" loading="lazy" alt="第${s.lessonNumber}节课件"><figcaption>第${s.lessonNumber}节 · P${s.pageNumber} ${esc(s.title)}</figcaption></figure>` : ''; }).join('')}</div><p class="cap">← 横向滑动查看各节代表页（每节取 1 张知识页）</p>` },
    { key: 'lecture', title: '课堂讲稿', stat: `${num(ss.lecture?.lessons)} 节 · 口播合计 ${num(ss.lecture?.narrationCharsTotal)} 字 · 逐页对齐课件 ${num(ss.lecture?.pageAlignedLessons)} 节 · 引用锚点 ${num(ss.lecture?.citations)} 处`, body: `<div class="cards3">${pickSamples(d.samples?.lecture).shown.map((s) => `<div class="card"><b>第${s.lessonNumber}节 · ${num(s.narrationChars)} 字</b><p class="quote">${esc(s.excerpt)}</p></div>${moreNote(pickSamples(d.samples?.lecture).hidden)}`).join('')}</div>` },
    { key: 'quiz', title: '在线测验', stat: `${num(ss.quiz?.lessons)} 节 · ${num(ss.quiz?.questions)} 题`, body: `<div class="cards3">${pickSamples(d.samples?.quiz).shown.map((s) => `<div class="card"><b>第${s.lessonNumber}节 · ${num(s.count)} 题</b><p>${esc(s.stem)}</p>${arr(s.options).length ? `<ul class="opts">${s.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}</div>${moreNote(pickSamples(d.samples?.quiz).hidden)}`).join('')}</div>` },
    { key: 'homework', title: '课后作业', stat: `${num(ss.homework?.lessons)} 节 · ${num(ss.homework?.tasks)} 项 · 练习量 ${num(ss.homework?.minutesTotal)} 分钟`, body: `<div class="cards3">${pickSamples(d.samples?.homework).shown.map((s) => `<div class="card"><b>第${s.lessonNumber}节 · ${num(s.count)} 项</b><p>《${esc(s.title)}》</p><p class="cap">交付：${esc(s.deliverables)}</p></div>${moreNote(pickSamples(d.samples?.homework).hidden)}`).join('')}</div>` },
    { key: 'video', title: '微课视频', stat: `${num(ss.video?.lessons)} 节 · ${num(ss.video?.shots)} 分镜 · 均 ${num(ss.video?.durationAvg)} 秒（${num(ss.video?.inRange)} 节在 60-90s）`, body: `<div class="cards3">${pickSamples(d.samples?.video).shown.map((s) => `<div class="card"><b>第${s.lessonNumber}节 · ${num(s.duration)}s</b><p>《${esc(s.topic)}》</p><ol class="shots">${arr(s.shots).map((x) => `<li><span class="tag">${esc(x.type)}</span> ${num(x.duration)}s · ${esc(x.desc)}</li>`).join('')}</ol></div>${moreNote(pickSamples(d.samples?.video).hidden)}`).join('')}</div>` },
  ] : [];
  const stagesHtml = stageCards.map((c) => `<section class="stage reveal" id="stage-${c.key}"><div class="stage-head"><h3>${esc(c.title)}</h3><span class="stat">${esc(c.stat)}</span></div>${c.body}</section>`).join('');

  // ── 附录 ──
  const appendixRows = arr(d?.artifactsIndex);
  // F97（2026-08-29 老师要把报告 HTML 转成手册插图时发现）：附录「产物清单」的
  //   「归档目录」列此前直接吐绝对路径 /opt/yuke/data/users/<账号>/documents/...，
  //   一份报告里出现 23 处，**同时暴露教师账号与服务器目录结构**。
  //   这份 HTML 是要发给评审、进交付包的，属于对外材料。
  //   评审需要知道的是"归到了课程库哪个子目录"，不是服务器绝对路径 —— 只保留课程名之后的部分。
  const relDir = (p) => {
    const str = String(p || '').replace(/\\/g, '/');
    if (!str) return '';
    const m = str.match(/\/documents\/[^/]*\/[^/]*\/(.*)$/);   // .../documents/<工作区>/<课程名>/<这里>
    if (m && m[1]) return '课程库 / ' + m[1];
    const tail = str.split('/').filter(Boolean).slice(-1)[0];
    return tail ? '课程库 / ' + tail : '';
  };
  const appendixHtml = appendixRows.length ? `<details class="appendix"><summary>产物清单（${appendixRows.length} 份）· 点击展开</summary><table class="plain"><thead><tr><th>环节</th><th>节次</th><th>文件名</th><th>状态</th><th>归档目录</th></tr></thead><tbody>${appendixRows.map((r) => `<tr><td>${esc(r.stageTitle)}</td><td>${r.lessonNumber ? `第${r.lessonNumber}节` : '课程级'}</td><td>${esc(r.fileName)}</td><td>${r.confirmed ? '已确认' : '草稿'}</td><td class="path">${esc(relDir(r.dir))}</td></tr>`).join('')}</tbody></table></details>` : '';
  const qualityHtml = d ? `<div class="cards3"><div class="card"><b>各环节质检</b><ul>${Object.entries(d.quality?.perStage || {}).map(([k, v]) => `<li>${esc(STAGE_TITLE[k] || k)}：✓${num(v.ok)} ⚠${num(v.warn)} ✗${num(v.bad)} / ${num(v.total)}</li>`).join('')}</ul></div><div class="card"><b>本体体检</b><p>检查产物 ${num(d.quality?.ontology?.checked)} 份 · hard ${num(d.quality?.ontology?.hard)} · soft ${num(d.quality?.ontology?.soft)}</p><p class="cap">hard=0 表示无结构性违规（节次错位/页数爆炸/空壳确认）</p></div><div class="card"><b>过程留痕</b><p>老师忽略误报 ${num(d.quality?.ledgers?.ignored)} 条 · 标记不满意 ${num(d.quality?.ledgers?.rejected)} 条</p><p class="cap">机器先修、老师审批的每次判断都有记录</p></div></div>` : '';

  const navItems = [['cover', '封面'], ['framework', '课程框架'], ['stages', '环节交付'], ['impl', '实施数据'], ['features', '特色与反思'], ['reflection', '反思改进'], ['appendix', '附录']];

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(courseName)} · 教学实施报告</title>
<style>
  :root { --navy:${NAVY}; --cyan:${CYAN}; --ink:${INK}; --muted:${MUTED}; --tint:${TINT}; }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body { margin:0; font-family: "Microsoft YaHei","PingFang SC",-apple-system,sans-serif; color: var(--ink); background: ${PAPER}; line-height: 1.7; }
  a { color: var(--cyan); }
  .layout { display: grid; grid-template-columns: 200px 1fr; min-height: 100vh; }
  nav.toc { position: sticky; top: 0; height: 100vh; padding: 28px 14px; background: var(--navy); color: #CBD5E1; }
  nav.toc .brand { font-size: 12px; letter-spacing: .2em; color: #93C5FD; margin-bottom: 14px; }
  nav.toc a { display:block; color:#CBD5E1; text-decoration:none; padding:8px 10px; border-radius:8px; font-size:13px; transition: all .25s; }
  nav.toc a.active, nav.toc a:hover { background: rgba(255,255,255,.12); color:#fff; transform: translateX(4px); }
  main { padding: 0 48px 80px; max-width: 1120px; }
  .cover { min-height: 92vh; display:flex; flex-direction:column; justify-content:center; padding: 60px 0 40px; border-bottom: 1px solid #E2E8F0; position: relative; }
  .cover .kicker { color: var(--cyan); letter-spacing:.35em; font-size:12px; font-weight:700; }
  .cover h1 { font-size: 52px; line-height:1.15; margin: 16px 0 8px; font-weight: 900; letter-spacing: -.01em; }
  .cover h1 small { display:block; font-size: 22px; color: var(--muted); font-weight: 500; margin-top: 10px; }
  .cover .meta { margin-top: 28px; display:grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 14px 28px; font-size: 14px; }
  .cover .meta b { display:block; color: var(--muted); font-weight:600; font-size:12px; letter-spacing:.1em; }
  .cover .stamp { position:absolute; right:0; top:64px; width:140px; height:140px; border:3px solid var(--cyan); border-radius:50%; display:flex; align-items:center; justify-content:center; text-align:center; color:var(--cyan); font-weight:800; font-size:13px; transform: rotate(-12deg); opacity:.85; }
  h2.sec { font-size: 30px; margin: 64px 0 8px; font-weight: 900; position: relative; padding-left: 18px; }
  h2.sec::before { content:""; position:absolute; left:0; top:10px; width:6px; height:28px; background: linear-gradient(var(--cyan), var(--navy)); border-radius: 3px; }
  h2.sec + .lede { color: var(--muted); margin: 0 0 20px; font-size: 15px; }
  .reveal { opacity:0; transform: translateY(18px); transition: opacity .6s ease, transform .6s ease; }
  .reveal.in { opacity:1; transform:none; }
  .kpis { display:grid; grid-template-columns: repeat(5, minmax(0,1fr)); gap: 12px; margin: 12px 0 28px; }
  .kpi { background: var(--tint); border-radius: 12px; padding: 14px 12px; }
  .kpi .v { font-size: 30px; font-weight: 900; color: var(--navy); line-height:1; }
  .kpi .u { font-size: 11px; color: var(--muted); margin-top: 6px; }
  .kpi .l { font-size: 12px; font-weight: 600; margin-top: 4px; }
  .pipe { display:flex; align-items:stretch; gap: 0; overflow-x:auto; padding: 18px 4px; }
  .pipe .node { min-width: 118px; text-align:center; }
  .pipe .dot { width:34px; height:34px; border-radius:50%; margin: 0 auto 8px; background: var(--navy); color:#fff; display:flex; align-items:center; justify-content:center; font-weight:800; box-shadow: 0 0 0 6px rgba(6,182,212,.15); }
  .pipe .nm { font-weight:700; font-size:13px; }
  .pipe .nt { font-size:11px; color: var(--muted); }
  .pipe .arrow { flex: 0 0 42px; position: relative; height: 34px; }
  .pipe .arrow::before { content:""; position:absolute; left:0; right:0; top:16px; height:2px; background: #CBD5E1; }
  .pipe .arrow span { position:absolute; top:12px; left:0; width:10px; height:10px; border-radius:50%; background: var(--cyan); animation: flow 1.6s linear infinite; }
  @keyframes flow { from { left:0; opacity:1 } to { left: calc(100% - 10px); opacity:.2 } }
  .matrix-wrap { overflow-x:auto; margin-top: 8px; }
  table.matrix { border-collapse: separate; border-spacing: 4px; font-size: 12px; }
  table.matrix th { font-weight:700; color: var(--muted); padding: 6px; text-align:left; }
  table.matrix th.corner { color:#94A3B8; font-weight:500; }
  table.matrix th.rowh .ln { display:block; color: var(--navy); font-weight:800; }
  table.matrix th.rowh .tp { display:block; font-weight:500; font-size:11px; max-width: 150px; white-space:nowrap; overflow:hidden; text-overflow: ellipsis; }
  .cell { width: 104px; height: 44px; border:0; border-radius:10px; cursor:pointer; display:flex; align-items:center; justify-content:space-between; padding: 0 10px; font-size:12px; transition: transform .18s, box-shadow .18s; color: #0F172A; }
  .cell:hover { transform: scale(1.08); box-shadow: 0 8px 22px rgba(2,6,23,.18); z-index:2; position:relative; }
  .cell.c { background:#DCFCE7; } .cell.g { background:#FEF3C7; } .cell.m { background:#F1F5F9; color:#94A3B8; cursor: default; }
  .cell .rv { font-weight: 900; color: #16A34A; }
  .legend { display:flex; gap: 18px; font-size:12px; color: var(--muted); margin-top: 6px; align-items:center; flex-wrap: wrap; }
  .legend .sw { display:inline-block; width:12px; height:12px; border-radius:3px; margin-right:4px; vertical-align:-1px; }
  .sw.c{background:#DCFCE7}.sw.g{background:#FEF3C7}.sw.m{background:#F1F5F9;border:1px solid #E2E8F0}
  .stage { margin: 22px 0; padding: 18px 20px; border: 1px solid #E2E8F0; border-radius: 14px; }
  .stage-head { display:flex; align-items:baseline; gap: 14px; flex-wrap: wrap; }
  .stage-head h3 { margin:0; font-size: 20px; }
  .stage-head .stat { color: var(--muted); font-size: 13px; }
  .cards3 { display:grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 12px; margin-top: 12px; }
  .card { background: var(--tint); border-radius: 12px; padding: 12px 14px; font-size: 13px; }
  .card b { display:block; margin-bottom: 6px; color: var(--navy); }
  .quote { font-style: italic; color:#334155; border-left: 3px solid var(--cyan); padding-left: 10px; margin: 6px 0; }
  .cap { font-size: 12px; color: var(--muted); margin: 6px 0 0; }
  .opts, .shots { padding-left: 18px; margin: 6px 0; }
  .tag { display:inline-block; background: var(--navy); color:#fff; font-size:10px; padding: 1px 6px; border-radius: 4px; margin-right: 4px; }
  .gallery { display:flex; gap: 14px; overflow-x:auto; padding: 10px 2px 14px; scroll-snap-type: x mandatory; }
  .gallery figure { flex: 0 0 360px; margin:0; scroll-snap-align:start; }
  .gallery img { width:100%; border-radius: 10px; box-shadow: 0 8px 26px rgba(2,6,23,.16); transition: transform .25s; }
  .gallery img:hover { transform: translateY(-4px) scale(1.02); }
  .gallery figcaption { font-size: 12px; color: var(--muted); margin-top: 6px; }
  .impl { display:grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; }
  .impl .row { background: var(--tint); border-radius: 10px; padding: 10px 12px; display:flex; justify-content:space-between; font-size:13px; }
  .impl .row.empty { color:#94A3B8; }
  .feat { display:grid; grid-template-columns: 1.2fr 1fr; gap: 18px; }
  .feat .hl li { margin-bottom: 8px; }
  .feat .box { background: var(--navy); color:#E2E8F0; border-radius: 14px; padding: 16px 18px; font-size: 13px; }
  .feat .box b { color:#67E8F9; }
  .outcome-card { border:1px solid #E2E8F0; border-radius: 10px; padding: 12px; margin-bottom: 10px; }
  .outcome-card h4 { margin: 0 0 6px; color: var(--navy); }
  .hint { color:#94A3B8; font-style: italic; font-size: 13px; }
  table.plain { width:100%; border-collapse: collapse; font-size: 12px; }
  table.plain th, table.plain td { border-bottom: 1px solid #E2E8F0; padding: 6px 8px; text-align:left; }
  table.plain td.path { color: var(--muted); font-size: 11px; }
  details.appendix summary { cursor:pointer; font-weight:700; padding: 10px 0; }
  .modal { position: fixed; inset:0; background: rgba(2,6,23,.55); display:none; align-items:center; justify-content:center; z-index: 50; }
  .modal.open { display:flex; }
  .modal .box { background:#fff; border-radius: 16px; width: min(720px, 92vw); max-height: 86vh; overflow:auto; padding: 20px 22px; animation: pop .25s ease; }
  @keyframes pop { from { transform: scale(.96); opacity:0 } to { transform:none; opacity:1 } }
  .modal h4 { margin: 0 0 10px; color: var(--navy); }
  .modal .close { float:right; border:0; background: var(--tint); border-radius: 8px; padding: 4px 10px; cursor:pointer; }
  footer { margin-top: 60px; color: var(--muted); font-size: 12px; border-top: 1px solid #E2E8F0; padding-top: 14px; }
  .printbar { position: fixed; right: 18px; bottom: 18px; background: var(--cyan); color:#fff; border:0; border-radius: 999px; padding: 10px 16px; font-weight:700; cursor:pointer; box-shadow: 0 10px 30px rgba(6,182,212,.35); }
  .chain { display:flex; gap:6px; overflow-x:auto; padding: 8px 2px 14px; align-items:stretch; }
  .chain .cnode { min-width: 180px; max-width: 220px; background:#fff; border:1px solid #E2E8F0; border-radius:12px; padding:10px 12px; box-shadow: 0 4px 14px rgba(2,6,23,.06); transition: transform .25s; }
  .chain .cnode:hover { transform: translateY(-4px); }
  .chain .cnode .ln { font-size:11px; color: var(--cyan); letter-spacing:.1em; }
  .chain .cnode .tt { font-weight:800; color: var(--navy); margin: 2px 0 6px; font-size:13px; }
  .chain .cnode ul { margin:0; padding-left: 16px; font-size: 11.5px; color: var(--ink); }
  .chain .cnode li.more { color: var(--muted); list-style:none; margin-left:-16px; }
  .chain .carrow { align-self:center; color: var(--muted); font-size:18px; }
  .heatwrap { overflow:auto; max-height: 520px; border:1px solid #E2E8F0; border-radius:12px; }
  table.heat { border-collapse: collapse; width:100%; font-size:12px; }
  table.heat th { position: sticky; top:0; background: var(--navy); color:#fff; padding:6px 8px; font-weight:600; }
  table.heat td { padding:5px 8px; border-bottom:1px solid #F1F5F9; }
  table.heat td.kp { min-width: 220px; }
  table.heat td.h { text-align:center; font-weight:800; width:54px; }
  table.heat td.hit { background:#ECFDF5; color:#166534; } table.heat td.miss { background:#FEF2F2; color:#B91C1C; } table.heat td.na { color:#CBD5E1; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } nav.toc { position: static; height:auto; } .kpis { grid-template-columns: repeat(2,1fr); } .cards3, .feat, .impl { grid-template-columns: 1fr; } .cover h1 { font-size: 36px; } }
  ${EDIT ? `
  .yk-ed, .yk-ed-list li { outline: 1px dashed #C7D2FE; outline-offset: 2px; border-radius: 3px; transition: background .15s; cursor: text; }
  .yk-ed:hover, .yk-ed-list li:hover { background: #EEF2FF; }
  .yk-ed:focus, .yk-ed-list li:focus { outline: 2px solid var(--cyan); background: #fff; }
  .yk-ed:empty::before { content: attr(data-empty); color: #94A3B8; font-style: italic; }
  .yk-ed-list li:empty::before { content: "（点此填写，回车加一条，清空即删除）"; color: #94A3B8; font-style: italic; }
  .yk-editbar { position: fixed; right: 16px; bottom: 16px; z-index: 99; background: var(--navy); color: #fff; padding: 8px 14px; border-radius: 999px; font-size: 12px; box-shadow: 0 6px 20px rgba(2,6,23,.28); }
  .yk-editbar b { color: #7DD3FC; }
  ` : ''}
  @media print {
    nav.toc, .printbar, .modal { display:none !important; }
    .layout { grid-template-columns: 1fr; } main { padding: 0; max-width: none; }
    .reveal { opacity:1 !important; transform:none !important; }
    .cover { min-height: auto; page-break-after: always; }
    h2.sec { page-break-before: always; margin-top: 0; }
    .stage, .card, .outcome-card { page-break-inside: avoid; }
    details.appendix { display:block; } details.appendix summary { display:none; } details.appendix[open] table, details.appendix table { display: table; }
    .gallery { flex-wrap: wrap; overflow: visible; } .gallery figure { flex: 0 0 48%; }
    .pipe .arrow span { animation: none; }
  }
</style>
</head>
<body>
<div class="layout">
  <nav class="toc" id="toc">
    <div class="brand">驭课 · 教学实施报告</div>
    ${navItems.map(([id, t]) => `<a href="#${id}" data-for="${id}">${t}</a>`).join('')}
  </nav>
  <main>
    <section class="cover" id="cover">
      <div class="kicker">TEACHING IMPLEMENTATION REPORT · 课程成果总览</div>
      <h1>${esc(courseName)}<small>教学实施报告</small></h1>
      <div class="meta">
        <div><b>学校</b>${edText(report.school || course.school || '', 'school', '—')}</div>
        <div><b>授课教师</b>${edText(report.teacher || course.teacher || '', 'teacher', '—')}</div>
        <div><b>授课对象</b>${esc(course.className || '—')}</div>
        <div><b>学年 / 学期</b>${esc(report.academicYear || '—')} / ${esc(report.term || course.semester || '—')}</div>
        <div><b>总学时</b>${num(course.totalHours) || '—'}</div>
        <div><b>面向岗位</b>${esc(course.jobTargets || '—')}</div>
      </div>
      ${d ? `<div class="stamp">${comp.generated}/${comp.total}<br>产物矩阵<br>已生成</div>` : ''}
      <p class="lede" style="margin-top:26px">本报告由课程全部真实产物与质检指标自动汇编：每一个数字都可在附录产物清单中追溯；教学效果一栏只引用老师实测数据，未实施处如实标"待补"。</p>
    </section>

    <h2 class="sec reveal" id="framework">一、课程逻辑框架</h2>
    <p class="lede reveal">左：开发流水线（每一环承接上一环的事实）；下：课程血缘矩阵（${rows.length} 节 × ${stages.length} 类产物，点格子看示例）。</p>
    <div class="reveal">${pipelineHtml}</div>
    ${(fr.frameworkNarrative || EDIT) ? `<p class="reveal">${edText(fr.frameworkNarrative, 'featuresAndReflection.frameworkNarrative', '（课程逻辑框架解读：点此填写）')}</p>` : ''}
    <div class="reveal">${matrixHtml}</div>
    <div class="reveal">${kpiHtml}</div>
    ${knowledgeHtml}

    <h2 class="sec reveal" id="goals">二、教学目标与整体安排</h2>
    <div class="cards3 reveal">
      <div class="card"><b>知识目标</b>${edList(obj.knowledge, 'teachingObjectives.knowledge')}</div>
      <div class="card"><b>技能目标</b>${edList(obj.skill, 'teachingObjectives.skill')}</div>
      <div class="card"><b>素养目标</b>${edList(obj.emotion, 'teachingObjectives.emotion')}</div>
    </div>
    <div class="cards3 reveal" style="grid-template-columns:1fr 1fr">
      <div class="card"><b>教学重点</b>${edList(kd.keyPoints, 'keyPointsAndDifficulties.keyPoints')}</div>
      <div class="card"><b>教学难点</b>${edList(kd.difficulties, 'keyPointsAndDifficulties.difficulties')}</div>
    </div>
    ${(report.overallArrangement || EDIT) ? `<p class="reveal">${edText(report.overallArrangement, 'overallArrangement', '（总体教学安排：点此填写）')}</p>` : ''}
    ${arr(report.teachingMethods).length ? `<div class="reveal"><table class="plain"><thead><tr><th>教学方法</th><th>适用环节</th></tr></thead><tbody>${arr(report.teachingMethods).map((m) => `<tr><td>${esc(m.name || '')}</td><td>${esc(m.applicable || '通用')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${arr(flow.inClassPhases).length ? `<div class="reveal"><p class="cap">${_five ? '课中五段法' : '课中教学环节'}</p><div class="pipe">${flow.inClassPhases.map((ph, i) => `<div class="node"><div class="dot">${i + 1}</div><div class="nm">${esc(ph.phase)}</div><div class="nt">${esc(ph.highlight || ph.duration || '')}</div></div>${i < flow.inClassPhases.length - 1 ? '<div class="arrow"><span></span></div>' : ''}`).join('')}</div></div>` : ''}
    ${info.platform || arr(info.tools).length ? `<p class="reveal cap">信息化：${esc(info.platform || '')}${arr(info.tools).length ? ' · ' + info.tools.map(esc).join('、') : ''}${info.purpose ? ' · ' + esc(info.purpose) : ''}</p>` : ''}

    <h2 class="sec reveal" id="stages">三、各环节交付展示</h2>
    <p class="lede reveal">每个环节：真实数量与质量指标 + 代表性示例。课件示例为系统合成的真实页面图。</p>
    ${stagesHtml || '<p class="hint">（未附课程成果档案）</p>'}
    ${(report.microVideoUsage || EDIT) ? `<p class="reveal"><b>微课视频应用：</b>${edText(report.microVideoUsage, 'microVideoUsage', '（微课在教学中的位置与作用：点此填写）')}</p>` : ''}

    <h2 class="sec reveal" id="impl">四、教学实施数据</h2>
    ${(() => {   /* B1：环节耗时表（日历跨度：首次产出→全部确认，含中途休息，非纯操作工时） */
      const sd = (d && d.stageDurations) || null;
      if (!sd || !Array.isArray(sd.stages)) return '';
      const rows = sd.stages.filter((x) => x.count > 0).map((x) => `<tr><td>${esc(x.title)}</td><td>${esc(x.spanText)}</td><td>${x.done ? '✓ 已确认' : '进行中'}</td></tr>`).join('');
      if (!rows) return '';
      return `<div class="reveal"><h3 style="margin:14px 0 6px">各环节开发耗时</h3>
        <p class="cap" style="margin:0 0 8px">口径：该环节首次产出 → 全部确认的日历跨度（含中途休息，非纯操作工时）；全程总跨度 <b>${esc(sd.totalSpanText)}</b>。</p>
        <div style="overflow-x:auto"><table><thead><tr><th>环节</th><th>耗时</th><th>状态</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    })()}
    <p class="lede reveal">老师实测数据是教学效果的唯一来源：已填 ${implFilled}/8 项；未填处标"待补"，系统不编造。</p>
    <div class="impl reveal">${implRows.map(([l, v]) => `<div class="row ${v ? '' : 'empty'}"><span>${esc(l)}</span><b>${esc(v || '待补')}</b></div>`).join('')}</div>
    ${(() => {
      // 2026-08-21 实证附件：截图画廊 + 文本摘录卡（老师上传，报告教学效果的证据）
      const atts = arr(impl.attachments);
      if (!atts.length) return '';
      const imgs = atts.filter((a) => a.kind === 'image');
      const txts = atts.filter((a) => a.kind === 'text');
      return `<h3 class="reveal" style="margin-top:18px">实证材料（老师上传 · ${atts.length} 份）</h3>
      ${imgs.length ? `<div class="gallery reveal">${imgs.map((a) => { const src = embed(a.filePath); return src ? `<figure><img src="${src}" loading="lazy" alt="${esc(a.name)}"><figcaption>${esc(a.name)}${a.note ? ' · ' + esc(a.note) : ''}</figcaption></figure>` : ''; }).join('')}</div>` : ''}
      ${txts.length ? `<div class="cards3 reveal">${txts.map((a) => `<div class="card"><b>${esc(a.name)}</b>${a.note ? `<p class="cap">${esc(a.note)}</p>` : ''}<p class="quote">${esc(String(a.excerpt || '').slice(0, 600))}${String(a.excerpt || '').length > 600 ? '…' : ''}</p></div>`).join('')}</div>` : ''}`;
    })()}
    <div class="reveal" style="margin-top:16px">${Object.keys(OUTCOME_LABELS).map((k) => { const o = outcomes[k] || {}; return (o.achieved || o.evidence || EDIT) ? `<div class="outcome-card"><h4>${esc(OUTCOME_LABELS[k])}</h4><p>${edText(o.achieved, `implementationOutcomes.${k}.achieved`, '（达成情况：点此填写）')}</p><p class="cap">${edText(o.evidence, `implementationOutcomes.${k}.evidence`, '（佐证：点此填写）')}</p></div>` : ''; }).join('') || '<p class="hint">实施成效五项待老师课后填写。</p>'}</div>

    <h2 class="sec reveal" id="features">五、特色与反思</h2>
    <p class="lede reveal">这份报告与"汇总报告"的本质区别：可追溯、可检索、可复用——每条特色后面都有能点开核对的证据。</p>
    <div class="feat reveal">
      <div class="hl">${edList(fr.highlights, 'featuresAndReflection.highlights', '（生成报告后由 AI 基于真实指标撰写）')}${(arr(fr.evidence).length || EDIT) ? `<p class="cap">证据</p>${edList(fr.evidence, 'featuresAndReflection.evidence')}` : ''}</div>
      <div class="box">${EDIT ? `<b>开发方法论</b>${edList(arr(fr.methodology).length ? fr.methodology : ['按节单一事实链：课标→进度表→设计→课件→讲稿→测验/作业→微课', '素材直连与引用锚点：具体性只来自素材，引用可逐段核对', '机器先修、老师批：确定性质检 → AI 修复 → 老师确认，全程留痕'], 'featuresAndReflection.methodology')}` : `<b>开发方法论</b>${arr(fr.methodology).length ? `<ul>${fr.methodology.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<ul><li>按节单一事实链：课标→进度表→设计→课件→讲稿→测验/作业→微课</li><li>素材直连与引用锚点：具体性只来自素材，引用可逐段核对</li><li>机器先修、老师批：确定性质检 → AI 修复 → 老师确认，全程留痕</li></ul>'}`}</div>
    </div>
    ${qualityHtml ? `<h3 class="reveal" style="margin-top:22px">质量与过程留痕</h3><div class="reveal">${qualityHtml}</div>` : ''}

    <h2 class="sec reveal" id="reflection">六、反思与改进</h2>
    <div class="cards3 reveal" style="grid-template-columns:1fr 1fr">${Object.keys(REFLECTION_LABELS).map((k) => `<div class="card"><b>${esc(REFLECTION_LABELS[k])}</b>${edList(refl[k], `reflectionAndImprovement.${k}`, '（老师课后填写）')}</div>`).join('')}</div>

    <h2 class="sec reveal" id="appendix">七、附录</h2>
    <div class="reveal">${appendixHtml || '<p class="hint">（未附产物清单）</p>'}</div>
    <footer>生成时间：${esc(report._stats?.generatedAt || d?.generatedAt || '')} · 驭课 Agent 教学实施报告 2.0 · 本文件自包含，可离线打开；按 Ctrl+P 即得 PDF 版式。</footer>
  </main>
</div>
<div class="modal" id="modal" role="dialog"><div class="box"><button class="close" id="modal-close">关闭 ✕</button><h4 id="modal-title"></h4><div id="modal-body"></div></div></div>
<button class="printbar" onclick="window.print()">🖨 打印 / 存为 PDF</button>
<script>
(function(){
  // 章节渐入
  var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target);} }); }, { threshold: .08 });
  document.querySelectorAll('.reveal').forEach(function(el){ io.observe(el); });
  // 指标滚动计数
  function countUp(el){ var target = Number(el.getAttribute('data-count'))||0; var start=null; var dur=1100; function step(ts){ if(!start) start=ts; var p=Math.min(1,(ts-start)/dur); var v=Math.round(target*(1-Math.pow(1-p,3))); el.textContent = v.toLocaleString('zh-CN'); if(p<1) requestAnimationFrame(step); } requestAnimationFrame(step); }
  var kio = new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ countUp(e.target); kio.unobserve(e.target);} }); }, { threshold: .5 });
  document.querySelectorAll('.kpi .v').forEach(function(el){ kio.observe(el); });
  // 导航高亮
  var links = Array.prototype.slice.call(document.querySelectorAll('nav.toc a'));
  var secs = links.map(function(a){ return document.getElementById(a.getAttribute('data-for')); }).filter(Boolean);
  var nio = new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ links.forEach(function(a){ a.classList.toggle('active', a.getAttribute('data-for')===e.target.id); }); } }); }, { rootMargin: '-30% 0px -60% 0px' });
  secs.forEach(function(s){ nio.observe(s); });
  // 矩阵格子 → 示例弹层
  var tpl = document.getElementById('cell-samples');
  var modal = document.getElementById('modal'), mb = document.getElementById('modal-body'), mt = document.getElementById('modal-title');
  document.querySelectorAll('.cell:not(.m)').forEach(function(btn){
    btn.addEventListener('click', function(){
      var key = btn.getAttribute('data-stage') + ':' + btn.getAttribute('data-ln');
      var node = tpl && tpl.content ? tpl.content.querySelector('[data-key="' + key + '"]') : null;
      mt.textContent = btn.getAttribute('title') || key;
      mb.innerHTML = node ? node.innerHTML : '<p class="hint">暂无示例</p>';
      modal.classList.add('open');
    });
  });
  document.getElementById('modal-close').addEventListener('click', function(){ modal.classList.remove('open'); });
  modal.addEventListener('click', function(e){ if(e.target===modal) modal.classList.remove('open'); });
  document.addEventListener('keydown', function(e){ if(e.key==='Escape') modal.classList.remove('open'); });
})();
// ── F87（2026-08-29 老师「点主页竟然跳转至驭课的页面上」）─────────────────────
//   版式预览用的是 <iframe srcDoc>，而 srcDoc 文档的 base URL 继承父页面。
//   于是目录里的 <a href="#cover"> 不会在 iframe 内滚动，而是被解析成
//   https://<站点>/yuke/#cover 并真的导航过去——iframe 里就变成了驭课应用本身，
//   老师看到报告区域"跳到驭课页面"，且从此改不了也存不了（里面已经不是报告了）。
//   修法：拦截站内锚点，改为 iframe 内部滚动。对导出的独立 HTML 同样无害（更平滑）。
(function () {
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
    if (!a) return;
    var id = a.getAttribute('href').slice(1);
    if (!id) return;
    e.preventDefault();
    var el = document.getElementById(id);
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
})();
</script>
${EDIT ? `
<div class="yk-editbar">✏️ 版式预览可直接改：点虚线处编辑 · 回车加一条 · 清空即删 · 改完点左侧「<b>💾 保存并刷新</b>」</div>
<script>
(function () {
  // 就地编辑回传：blur 时把 { field, kind, value } postMessage 给应用（父窗口），
  //   由 ReportStage 走 updatePath 写进报告对象 → 保存 → 重新渲染预览。
  var send = function (field, kind, value) {
    try { parent.postMessage({ type: 'yk-report-edit', field: field, kind: kind, value: value }, '*'); } catch (e) {}
  };
  document.addEventListener('blur', function (ev) {
    var el = ev.target;
    if (!el || !el.isContentEditable) return;
    var host = el.closest('[data-field]');
    if (!host) return;
    var field = host.getAttribute('data-field');
    var kind = host.getAttribute('data-kind');
    if (kind === 'list') {
      var items = [].slice.call(host.querySelectorAll('li'))
        .map(function (li) { return (li.innerText || '').replace(/\\u00a0/g, ' ').trim(); })
        .filter(function (t) { return t.length > 0; });
      send(field, 'list', items);
    } else {
      send(field, 'text', (host.innerText || '').replace(/\\u00a0/g, ' ').trim());
    }
  }, true);
  // 列表里回车 = 新增一条（而不是插入 <div>）
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    var el = ev.target;
    if (!el || !el.isContentEditable || el.tagName !== 'LI') return;
    ev.preventDefault();
    var li = document.createElement('li');
    li.setAttribute('contenteditable', 'true');
    el.parentNode.insertBefore(li, el.nextSibling);
    li.focus();
  });
  // 粘贴只取纯文本（防止把外部样式带进报告）
  document.addEventListener('paste', function (ev) {
    var el = ev.target;
    if (!el || !el.isContentEditable) return;
    ev.preventDefault();
    var t = (ev.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, t);
  });
}());
</script>
` : ''}
</body>
</html>`;
}

module.exports = { buildReportHtml2 };
