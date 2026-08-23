/**
 * quiz-classroom-html.js — 在线测验「课堂互动」单文件 HTML 导出（v4.3.3 老师反馈 2026-05-31）
 *
 * 老师诉求：在线测试题要做成 HTML 互动页面，方便课堂上投影展示。
 *   产出一个自包含 .html（无任何外部依赖，U 盘拷走也能用），老师用 Chrome/Edge 打开 → F11 全屏投影。
 *
 * 两种模式，右上角一键切换：
 *   ① 讲台展示模式（课堂主用 · 老师驱动）
 *      - 一屏一题、特大字号（教室后排可见）
 *      - 学生先思考/口头作答 → 老师按【空格】或点「显示答案」→ 高亮正确项 + 浮出解析（含来源页/讲稿）
 *      - 【← →】方向键切上一/下一题；可选每题倒计时（思考/抢答时间）
 *   ② 学生自测模式（课后自练）
 *      - 点选项即时判对错 + 计分；填空/简答看参考答案后自评；错题统计
 *
 * 技术约束（同 knowledge-cards-interactive.js）：
 *   - 纯单 HTML 文件，仅 HTML5 + 内联 CSS + 内联 JS，无网络/外部依赖
 *   - 兼容 Chrome / Edge / Firefox 现代浏览器
 *   - 单文件控制在 ~600 行以内
 */
'use strict';

const fs = require('fs');
const { writeFileSafe } = require('./write-safe');

/** HTML 文本转义 */
function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const TYPE_LABEL = {
  single: '单选题', multiple: '多选题', judge: '判断题', fill: '填空题', short_answer: '简答题',
};

/**
 * 把 quizSet 规范成内联 JS 用的精简题目数组（只保留展示/判分必要字段）。
 */
function normalizeForHtml(quizSet = {}) {
  const questions = Array.isArray(quizSet.questions) ? quizSet.questions : [];
  return questions.map((q, i) => ({
    n: i + 1,
    type: ['single', 'multiple', 'judge', 'fill', 'short_answer'].includes(q.type) ? q.type : 'single',
    stem: String(q.stem || '').trim(),
    options: Array.isArray(q.options)
      ? q.options.map((o) => ({ key: String(o.key || '').trim(), text: String(o.text || '').trim() })).filter((o) => o.text)
      : [],
    correctAnswer: String(q.correctAnswer || '').trim(),
    explanation: String(q.explanation || '').trim(),
    difficulty: Math.max(1, Math.min(5, Number(q.difficulty) || 2)),
    knowledgePoint: String(q.knowledgePoint || '').trim(),
    sourcePageNumber: Number(q.sourcePageNumber) || 0,
  })).filter((q) => q.stem.length > 0);
}

/**
 * 生成课堂互动测验 HTML 字符串
 * @param {Object} params
 * @param {string} params.courseName
 * @param {number|string} params.lessonNumber
 * @param {string} params.topic
 * @param {Object} params.quizSet   - { metadata, questions }
 * @returns {string} 完整 HTML
 */
function buildQuizClassroomHtml({ courseName = '课程', lessonNumber = '', topic = '', quizSet = {} } = {}) {
  const questions = normalizeForHtml(quizSet);
  const title = `${courseName}${lessonNumber ? ` · 第${lessonNumber}节` : ''}${topic ? `·${topic}` : ''} 课堂测验`;
  // 题目数据内联为 JSON（已转义到安全字面量；</script> 防注入处理）
  const dataJson = JSON.stringify(questions).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(title)}</title>
<style>
  :root { --accent:#2563eb; --ok:#16a34a; --bad:#dc2626; --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; }
  * { box-sizing: border-box; }
  html, body { margin:0; padding:0; height:100%; font-family:"Microsoft YaHei","PingFang SC",sans-serif; color:var(--ink); background:#f1f5f9; }
  #app { display:flex; flex-direction:column; height:100vh; }
  /* 顶栏 */
  .topbar { display:flex; align-items:center; gap:14px; padding:10px 18px; background:#fff; border-bottom:1px solid var(--line); flex:0 0 auto; }
  .topbar .ttl { font-weight:700; font-size:16px; color:var(--ink); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .topbar .spacer { flex:1; }
  .seg { display:inline-flex; border:1px solid var(--accent); border-radius:8px; overflow:hidden; }
  .seg button { border:none; background:#fff; color:var(--accent); padding:7px 14px; font-size:13px; cursor:pointer; }
  .seg button.on { background:var(--accent); color:#fff; }
  .pill { font-size:12px; color:var(--muted); white-space:nowrap; }
  .tbtn { border:1px solid var(--line); background:#fff; border-radius:6px; padding:6px 10px; font-size:13px; cursor:pointer; color:var(--ink); }
  .tbtn.on { background:#dbeafe; border-color:#93c5fd; color:#1e40af; }
  /* 舞台 */
  .stage { flex:1 1 auto; display:flex; align-items:center; justify-content:center; padding:24px; overflow:auto; }
  .card { width:min(1100px,94vw); background:#fff; border-radius:18px; box-shadow:0 10px 40px rgba(15,23,42,.10); padding:clamp(20px,3.2vw,44px); }
  .meta { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:10px; }
  .badge { font-size:14px; font-weight:700; color:#fff; background:var(--accent); border-radius:999px; padding:4px 14px; }
  .badge.judge{background:#7c3aed;} .badge.fill{background:#0891b2;} .badge.short_answer{background:#b45309;} .badge.multiple{background:#db2777;}
  .src { font-size:13px; color:var(--muted); }
  .stars { color:#f59e0b; font-size:13px; }
  .stem { font-size:clamp(22px,3.0vw,40px); font-weight:700; line-height:1.45; margin:6px 0 22px; }
  .opts { display:flex; flex-direction:column; gap:12px; }
  .opt { display:flex; align-items:flex-start; gap:14px; border:2px solid var(--line); border-radius:12px; padding:clamp(12px,1.4vw,18px) clamp(14px,1.6vw,22px); font-size:clamp(17px,2.0vw,26px); cursor:pointer; transition:all .12s; background:#fff; }
  .opt:hover { border-color:#93c5fd; background:#f8fafc; }
  .opt .k { font-weight:800; color:var(--accent); min-width:1.4em; }
  .opt.correct { border-color:var(--ok); background:#ecfdf5; }
  .opt.correct .k { color:var(--ok); }
  .opt.wrong { border-color:var(--bad); background:#fef2f2; }
  .opt.wrong .k { color:var(--bad); }
  .opt.picked { box-shadow:0 0 0 3px #bfdbfe inset; }
  .opt.disabled { cursor:default; }
  .fillbox { width:100%; font-size:clamp(18px,2vw,24px); padding:12px 14px; border:2px solid var(--line); border-radius:10px; font-family:inherit; }
  .answer { margin-top:22px; padding:18px 20px; border-radius:12px; background:#f0f9ff; border:1px solid #bae6fd; font-size:clamp(16px,1.7vw,22px); line-height:1.6; }
  .answer .lab { font-weight:800; color:#0369a1; margin-right:8px; }
  .answer .exp { margin-top:8px; color:#334155; font-size:.92em; }
  .hidden { display:none !important; }
  /* 底栏 */
  .bottombar { flex:0 0 auto; display:flex; align-items:center; gap:14px; padding:12px 18px; background:#fff; border-top:1px solid var(--line); }
  .nav { border:none; border-radius:10px; padding:12px 22px; font-size:16px; font-weight:700; cursor:pointer; }
  .nav.prev { background:#f1f5f9; color:#334155; }
  .nav.next { background:var(--accent); color:#fff; }
  .nav.reveal { background:var(--ok); color:#fff; }
  .nav:disabled { opacity:.4; cursor:not-allowed; }
  .counter { font-size:15px; color:var(--muted); }
  .progress { flex:1; height:8px; background:#e2e8f0; border-radius:999px; overflow:hidden; }
  .progress > i { display:block; height:100%; width:0; background:var(--accent); transition:width .2s; }
  .timer { font-variant-numeric:tabular-nums; font-weight:800; font-size:18px; color:#0f172a; min-width:46px; text-align:center; }
  .timer.warn { color:var(--bad); }
  .score { font-weight:800; color:var(--accent); }
  .tip { text-align:center; color:var(--muted); font-size:12px; padding:4px 0 0; }
  .done { text-align:center; }
  .done h2 { font-size:clamp(26px,3vw,40px); margin:0 0 10px; }
  .done .big { font-size:clamp(40px,6vw,72px); font-weight:800; color:var(--accent); }
  @media print { .topbar,.bottombar{display:none;} }
</style>
</head>
<body>
<div id="app">
  <div class="topbar">
    <div class="ttl">${esc(title)}</div>
    <div class="spacer"></div>
    <div class="seg" id="modeSeg">
      <button data-mode="present" class="on">🖥 讲台展示</button>
      <button data-mode="selftest">✏ 学生自测</button>
    </div>
    <button class="tbtn" id="timerToggle" title="开启/关闭每题倒计时（讲台模式）">⏱ 计时:关</button>
    <span class="pill" id="hintPill">空格=显示答案 · ← → 切题 · F11 全屏</span>
  </div>

  <div class="stage"><div class="card" id="card"></div></div>

  <div class="bottombar">
    <button class="nav prev" id="btnPrev">← 上一题</button>
    <span class="counter" id="counter"></span>
    <div class="progress"><i id="progressBar"></i></div>
    <span class="score hidden" id="scoreBox"></span>
    <span class="timer hidden" id="timerBox">30</span>
    <button class="nav reveal" id="btnReveal">显示答案（空格）</button>
    <button class="nav next" id="btnNext">下一题 →</button>
  </div>
  <div class="tip" id="tip"></div>
</div>

<script>
"use strict";
var QUESTIONS = ${dataJson};
var TYPE_LABEL = ${JSON.stringify(TYPE_LABEL)};

var state = {
  mode: 'present',     // present | selftest
  i: 0,
  revealed: false,     // 讲台模式：本题是否已揭晓
  timerOn: false,
  timerLeft: 0,
  timerId: null,
  picked: {},          // selftest：题号 -> 选中的 key 数组 / 文本
  judged: {},          // selftest：题号 -> 'right' | 'wrong'
};

var $ = function (id) { return document.getElementById(id); };
function letters(s){ return String(s||'').toUpperCase().replace(/[^A-Z]/g,'').split('').sort().join(''); }
// 判断题专用归一化（Codex 审计 2026-05-31：letters() 会把"对/错"都滤成空串→恒判正确）
// 把 对/正确/true/T/✓/是 → 'T'；错/错误/false/F/✗/否 → 'F'，其余原样大写比较
function judgeNorm(s){
  var t = String(s==null?'':s).trim().toUpperCase();
  if (t==='对'||t==='正确'||t==='对的'||t==='TRUE'||t==='T'||t==='YES'||t==='Y'||t==='✓'||t==='√'||t==='是') return 'T';
  if (t==='错'||t==='错误'||t==='错的'||t==='FALSE'||t==='F'||t==='NO'||t==='N'||t==='✗'||t==='×'||t==='否') return 'F';
  return t;
}

// 判分（single/multiple/judge 自动；fill/short 由学生自评）
function gradeAuto(q, picked){
  if (q.type === 'judge') {
    return judgeNorm(picked && picked[0]) === judgeNorm(q.correctAnswer);
  }
  if (q.type === 'single') {
    return letters(picked && picked[0]) === letters(q.correctAnswer);
  }
  if (q.type === 'multiple') {
    var p = (picked || []).map(function(k){return k;}).sort().join('');
    return letters(p) === letters(q.correctAnswer);
  }
  return null; // fill/short：无法自动判
}

function renderStars(d){ var s=''; for(var i=1;i<=5;i++){ s+= i<=d?'★':'☆'; } return s; }

function render(){
  var q = QUESTIONS[state.i];
  if (!q) { renderDone(); return; }
  var c = $('card');
  var srcTxt = q.sourcePageNumber > 0 ? ('来源：PPT P' + q.sourcePageNumber + ' / 讲稿') : '来源：讲稿（跨页综合）';
  var html = ''
    + '<div class="meta">'
    +   '<span class="badge '+q.type+'">'+ (TYPE_LABEL[q.type]||q.type) +'</span>'
    +   '<span class="src">'+ esc(srcTxt) + (q.knowledgePoint ? ' · '+esc(q.knowledgePoint) : '') +'</span>'
    +   '<span class="stars" title="难度">'+ renderStars(q.difficulty) +'</span>'
    + '</div>'
    + '<div class="stem">'+ esc(q.stem) +'</div>';

  // 选项 / 输入区
  if (q.type === 'single' || q.type === 'multiple') {
    html += '<div class="opts">';
    q.options.forEach(function(o){
      html += '<div class="opt" data-key="'+esc(o.key)+'"><span class="k">'+esc(o.key)+'</span><span class="t">'+esc(o.text)+'</span></div>';
    });
    html += '</div>';
  } else if (q.type === 'judge') {
    html += '<div class="opts">'
      + '<div class="opt" data-key="对"><span class="k">✓</span><span class="t">对 / 正确</span></div>'
      + '<div class="opt" data-key="错"><span class="k">✗</span><span class="t">错 / 错误</span></div>'
      + '</div>';
  } else {
    html += '<input class="fillbox" id="fillInput" placeholder="'+ (q.type==='fill'?'在此填写答案…':'在此作答…') +'" />';
  }

  html += '<div class="answer hidden" id="answerBox"></div>';
  c.innerHTML = html;

  // 绑定交互
  var opts = c.querySelectorAll('.opt');
  Array.prototype.forEach.call(opts, function(el){
    el.addEventListener('click', function(){ onPick(el.getAttribute('data-key')); });
  });

  // 还原本题已有作答/揭晓状态
  state.revealed = (state.mode === 'selftest') ? !!state.judged[q.n] : false;
  if (state.mode === 'selftest' && state.picked[q.n] != null) restoreSelftest(q);
  if (state.revealed) showAnswer(true);

  updateChrome();
  if (state.mode === 'present' && state.timerOn) startTimer();
}

function onPick(key){
  var q = QUESTIONS[state.i];
  if (state.mode === 'present') return;          // 讲台模式不计分，靠"显示答案"
  if (state.judged[q.n]) return;                 // 已判过本题
  if (q.type === 'multiple') {
    var arr = state.picked[q.n] || [];
    var k = arr.indexOf(key);
    if (k >= 0) arr.splice(k,1); else arr.push(key);
    state.picked[q.n] = arr;
    paintPicked(q);
    return; // 多选需点"显示答案/提交"才判
  }
  state.picked[q.n] = [key];
  judgeSelftest(q);
}

function paintPicked(q){
  var arr = state.picked[q.n] || [];
  var opts = $('card').querySelectorAll('.opt');
  Array.prototype.forEach.call(opts, function(el){
    el.classList.toggle('picked', arr.indexOf(el.getAttribute('data-key')) >= 0);
  });
}

function restoreSelftest(q){
  if (q.type === 'fill' || q.type === 'short_answer') {
    var inp = $('fillInput'); if (inp) inp.value = state.picked[q.n] || '';
  } else { paintPicked(q); }
}

function judgeSelftest(q){
  var res = gradeAuto(q, state.picked[q.n]);
  if (res === null) { showAnswer(false); return; }   // fill/short 走自评
  state.judged[q.n] = res ? 'right' : 'wrong';
  showAnswer(true);
}

// 显示答案（两模式共用）。markOptions=是否在选项上标对错
function showAnswer(markOptions){
  var q = QUESTIONS[state.i];
  state.revealed = true;
  stopTimer();
  var box = $('answerBox');
  var ansText = q.correctAnswer || '（参考讲稿）';
  var inner = '<span class="lab">正确答案</span>'+ esc(ansText);
  if (q.explanation) inner += '<div class="exp">💡 解析：'+ esc(q.explanation) +'</div>';
  // fill/short 自测：给自评按钮
  if (state.mode === 'selftest' && (q.type === 'fill' || q.type === 'short_answer') && !state.judged[q.n]) {
    inner += '<div style="margin-top:12px;display:flex;gap:10px">'
      + '<button class="tbtn" onclick="selfMark(true)">✅ 我答对了</button>'
      + '<button class="tbtn" onclick="selfMark(false)">❌ 我答错了</button></div>';
  }
  box.innerHTML = inner;
  box.classList.remove('hidden');

  if (markOptions !== false && (q.type === 'single' || q.type === 'multiple' || q.type === 'judge')) {
    var isJudge = q.type === 'judge';
    var correct = isJudge ? judgeNorm(q.correctAnswer) : letters(q.correctAnswer);
    var picked = (state.picked[q.n] || []);
    var opts = $('card').querySelectorAll('.opt');
    Array.prototype.forEach.call(opts, function(el){
      var key = el.getAttribute('data-key');
      // 判断题按 judgeNorm 精确比对（不再走 A-Z 字母过滤，避免"对/错"都标正确）
      var isCorrect = isJudge ? (judgeNorm(key) === correct) : (correct.indexOf(letters(key)) >= 0);
      el.classList.add('disabled');
      if (isCorrect) el.classList.add('correct');
      else if (picked.indexOf(key) >= 0) el.classList.add('wrong');
    });
  }
  updateChrome();
}

// 供 fill/short 自评按钮调用（挂全局）
window.selfMark = function(ok){
  var q = QUESTIONS[state.i];
  var inp = $('fillInput'); if (inp) state.picked[q.n] = inp.value;
  state.judged[q.n] = ok ? 'right' : 'wrong';
  updateChrome();
};

function reveal(){ // 讲台模式按钮/空格 或 多选提交
  var q = QUESTIONS[state.i];
  if (state.mode === 'selftest' && q.type === 'multiple' && !state.judged[q.n]) { judgeSelftest(q); return; }
  if (state.mode === 'selftest' && (q.type==='fill'||q.type==='short_answer')) { var inp=$('fillInput'); if(inp) state.picked[q.n]=inp.value; }
  showAnswer(true);
}

function go(delta){
  var ni = state.i + delta;
  if (ni < 0 || ni > QUESTIONS.length) return;
  stopTimer();
  state.i = ni;
  render();
}

function setMode(m){
  state.mode = m;
  Array.prototype.forEach.call($('modeSeg').children, function(b){ b.classList.toggle('on', b.getAttribute('data-mode')===m); });
  $('hintPill').textContent = (m==='present') ? '空格=显示答案 · ← → 切题 · F11 全屏' : '点选项即时判分 · 填空/简答看答案后自评';
  $('scoreBox').classList.toggle('hidden', m!=='selftest');
  $('btnReveal').textContent = (m==='present') ? '显示答案（空格）' : '提交/看答案';
  stopTimer();
  render();
}

function updateChrome(){
  var total = QUESTIONS.length;
  $('counter').textContent = '第 ' + (state.i+1) + ' / ' + total + ' 题';
  $('progressBar').style.width = ((state.i+1)/total*100) + '%';
  $('btnPrev').disabled = state.i <= 0;
  $('btnNext').textContent = (state.i >= total-1) ? '完成 ✓' : '下一题 →';
  $('btnReveal').classList.toggle('hidden', state.revealed && state.mode==='present');
  if (state.mode === 'selftest') {
    var right=0, ans=0;
    Object.keys(state.judged).forEach(function(k){ ans++; if(state.judged[k]==='right') right++; });
    $('scoreBox').textContent = '已答 '+ans+'/'+total+' · 答对 '+right;
  }
}

function renderDone(){
  var total = QUESTIONS.length, right=0, ans=0;
  Object.keys(state.judged).forEach(function(k){ ans++; if(state.judged[k]==='right') right++; });
  var wrongs = QUESTIONS.filter(function(q){ return state.judged[q.n]==='wrong'; });
  var c = $('card');
  if (state.mode === 'present') {
    c.innerHTML = '<div class="done"><h2>🎉 本节测验讲解完毕</h2><p style="color:#64748b">共 '+total+' 题。可点「← 上一题」回看，或按 F11 退出全屏。</p></div>';
  } else {
    var pct = total ? Math.round(right/total*100) : 0;
    var wl = wrongs.length ? ('<div style="margin-top:16px;text-align:left"><b>错题：</b>'+ wrongs.map(function(q){return '第'+q.n+'题';}).join('、') +'</div>') : '<div style="margin-top:16px;color:#16a34a">全部答对，太棒了！</div>';
    c.innerHTML = '<div class="done"><h2>📊 自测完成</h2><div class="big">'+right+' / '+total+'</div><p style="color:#64748b">正确率 '+pct+'%（已作答 '+ans+' 题）</p>'+wl+'<div style="margin-top:18px"><button class="nav next" onclick="restart()">↺ 再做一遍</button></div></div>';
  }
  $('btnNext').disabled = true;
  $('counter').textContent = '已到末尾';
  $('progressBar').style.width = '100%';
  $('btnReveal').classList.add('hidden');
}

window.restart = function(){ state.i=0; state.picked={}; state.judged={}; $('btnNext').disabled=false; render(); };

// ── 计时器（讲台模式）──
function startTimer(){
  stopTimer();
  state.timerLeft = 30;
  $('timerBox').classList.remove('hidden','warn');
  $('timerBox').textContent = state.timerLeft;
  state.timerId = setInterval(function(){
    state.timerLeft--;
    $('timerBox').textContent = Math.max(0, state.timerLeft);
    if (state.timerLeft <= 5) $('timerBox').classList.add('warn');
    if (state.timerLeft <= 0) { stopTimer(); if(!state.revealed) reveal(); }
  }, 1000);
}
function stopTimer(){ if(state.timerId){ clearInterval(state.timerId); state.timerId=null; } if(!state.timerOn) $('timerBox').classList.add('hidden'); }

// ── 事件 ──
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

$('modeSeg').addEventListener('click', function(e){ var b=e.target.closest('button'); if(b) setMode(b.getAttribute('data-mode')); });
$('btnPrev').addEventListener('click', function(){ go(-1); });
$('btnNext').addEventListener('click', function(){ go(1); });
$('btnReveal').addEventListener('click', reveal);
$('timerToggle').addEventListener('click', function(){
  state.timerOn = !state.timerOn;
  this.classList.toggle('on', state.timerOn);
  this.textContent = '⏱ 计时:' + (state.timerOn?'开':'关');
  if (state.timerOn && state.mode==='present') startTimer(); else stopTimer();
});
document.addEventListener('keydown', function(e){
  if (e.target && (e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA') && e.key!=='Enter') return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if(!state.revealed) reveal(); else go(1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
});

// 初始
if (!QUESTIONS.length) {
  $('card').innerHTML = '<div class="done"><h2>本节暂无题目</h2><p style="color:#64748b">请先在测验阶段生成并保存题目后再导出。</p></div>';
  $('btnReveal').classList.add('hidden'); $('btnNext').disabled=true; $('btnPrev').disabled=true;
} else {
  render();
}
</script>
</body>
</html>`;
}

/**
 * 导出到文件
 * @returns {{outputPath:string, questionCount:number}}
 */
function exportQuizClassroomHtml({ quizSet = {}, meta = {}, outputPath }) {
  if (!outputPath) throw new Error('outputPath 必填');
  const html = buildQuizClassroomHtml({
    courseName: meta.courseName,
    lessonNumber: meta.lessonNumber,
    topic: meta.topic,
    quizSet,
  });
  const writtenPath = writeFileSafe(outputPath, html, 'utf8');   // 2026-08-22 目标被占用时自动改名另存
  return { outputPath: writtenPath, questionCount: normalizeForHtml(quizSet).length };
}

module.exports = { buildQuizClassroomHtml, exportQuizClassroomHtml, normalizeForHtml };
