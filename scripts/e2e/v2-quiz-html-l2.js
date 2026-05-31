// L2 在线测验 → 交互翻卡式 HTML
'use strict';
const fs = require('fs');
const path = require('path');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20/05-在线测验-L2-v2.html';

function escapeHtml(s) {
  return String(s || '').replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
}

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const nb = db.notebooks.filter(n => n.name.includes('端到端 4 节并行测试')).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const quizArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'quiz_set' && a.metadata?.lessonNumber === 2);

  const questions = quizArt.content.questions || [];
  console.log(`L2 quiz：${questions.length} 题`);

  // 题型映射
  const TYPE_MAP = {
    single: '单选题', multiple: '多选题', judge: '判断题',
    fill: '填空题', short_answer: '简答题', comprehensive: '综合题'
  };
  // 题型分值（默认值）
  const POINTS_MAP = { single: 2, multiple: 3, judge: 1, fill: 2, short_answer: 5, comprehensive: 10 };

  // 按题型分组
  const byType = {};
  questions.forEach(q => {
    const t = TYPE_MAP[q.type] || q.type || '其他';
    if (!byType[t]) byType[t] = [];
    byType[t].push(q);
  });

  const totalPoints = questions.reduce((s, q) => s + (Number(q.points) || POINTS_MAP[q.type] || 2), 0);

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(quizArt.title || '在线测验')} · 翻卡互动版</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Microsoft YaHei', 'PingFang SC', sans-serif; background: linear-gradient(135deg, #f8f9fa 0%, #e9ecef 100%); min-height: 100vh; padding: 30px 20px; color: #1f2937; }
.container { max-width: 1200px; margin: 0 auto; }
.header { background: linear-gradient(135deg, #2D3A8C 0%, #4338CA 100%); color: white; padding: 30px 40px; border-radius: 12px; margin-bottom: 24px; box-shadow: 0 4px 12px rgba(45,58,140,0.2); }
.header h1 { font-size: 28px; margin-bottom: 8px; }
.header .meta { opacity: 0.9; font-size: 14px; }
.header .stats { display: flex; gap: 24px; margin-top: 16px; }
.header .stat { background: rgba(255,255,255,0.15); padding: 8px 16px; border-radius: 6px; }
.header .stat strong { display: block; font-size: 24px; }
.header .stat span { font-size: 12px; opacity: 0.9; }
.controls { display: flex; gap: 12px; margin-bottom: 24px; flex-wrap: wrap; }
.btn { padding: 10px 20px; border: 1px solid #d1d5db; background: white; border-radius: 8px; cursor: pointer; font-size: 14px; transition: all 0.15s; }
.btn:hover { background: #f3f4f6; }
.btn.primary { background: #E91E8C; color: white; border-color: #E91E8C; }
.btn.primary:hover { background: #d31980; }
.filter-chip { padding: 6px 14px; background: white; border: 1px solid #d1d5db; border-radius: 16px; cursor: pointer; font-size: 13px; }
.filter-chip.active { background: #2D3A8C; color: white; border-color: #2D3A8C; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 20px; }
.card { background: white; border-radius: 12px; padding: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); border-left: 4px solid #2D3A8C; cursor: pointer; transition: all 0.2s; }
.card:hover { transform: translateY(-2px); box-shadow: 0 4px 16px rgba(0,0,0,0.1); }
.card.flipped { border-left-color: #52A77E; background: #f0fdf4; }
.card-head { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 12px; }
.card-type { background: #E91E8C; color: white; padding: 3px 10px; border-radius: 10px; }
.card-points { color: #666; }
.card-stem { font-size: 14px; line-height: 1.7; margin-bottom: 10px; min-height: 60px; }
.card-options { font-size: 13px; line-height: 1.8; color: #444; }
.card-answer { margin-top: 14px; padding: 12px; background: #fef3c7; border-left: 3px solid #f59e0b; border-radius: 6px; font-size: 13px; display: none; }
.card.flipped .card-answer { display: block; }
.card-answer strong { color: #92400e; }
.card-flip-hint { color: #999; font-size: 11px; margin-top: 8px; text-align: right; }
.section-title { font-size: 20px; font-weight: 700; color: #2D3A8C; margin: 28px 0 12px; padding-left: 12px; border-left: 4px solid #2D3A8C; }
@media (max-width: 600px) { .grid { grid-template-columns: 1fr; } .header { padding: 20px; } .header h1 { font-size: 20px; } }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>${escapeHtml(quizArt.title || '在线测验')}</h1>
    <div class="meta">第 ${quizArt.metadata?.lessonNumber || 2} 节 · ${escapeHtml(quizArt.metadata?.topic || '服装产品传播的起源与发展历程')} · 4 学时</div>
    <div class="stats">
      <div class="stat"><strong>${questions.length}</strong><span>总题数</span></div>
      <div class="stat"><strong>${totalPoints}</strong><span>总分</span></div>
      <div class="stat"><strong>${Object.keys(byType).filter(t => byType[t].length > 0).length}</strong><span>题型数</span></div>
    </div>
  </div>

  <div class="controls">
    <button class="btn primary" onclick="flipAll(true)">📖 全部显示答案</button>
    <button class="btn" onclick="flipAll(false)">🔒 全部隐藏答案</button>
    <button class="btn" onclick="shuffleCards()">🔀 随机洗牌</button>
    <span style="margin-left:auto;color:#666;font-size:13px;align-self:center;">💡 点击卡片翻转查看答案</span>
  </div>

  ${Object.keys(byType).filter(t => byType[t].length > 0).map(type => `
    <h2 class="section-title">${type}题（${byType[type].length} 道）</h2>
    <div class="grid">
      ${byType[type].map((q, i) => `
        <div class="card" onclick="this.classList.toggle('flipped')">
          <div class="card-head">
            <span class="card-type">${escapeHtml(TYPE_MAP[q.type] || q.type || '题型')}</span>
            <span class="card-points">${POINTS_MAP[q.type] || 2} 分${q.difficulty ? ` · 难度 ${q.difficulty}/5` : ''}</span>
          </div>
          <div class="card-stem">${escapeHtml(q.stem || '')}</div>
          ${Array.isArray(q.options) ? `<div class="card-options">${q.options.map((opt) => {
            const k = typeof opt === 'object' ? opt.key : String.fromCharCode(65 + 0);
            const t = typeof opt === 'object' ? opt.text : opt;
            return `<div>${escapeHtml(k)}. ${escapeHtml(t)}</div>`;
          }).join('')}</div>` : ''}
          <div class="card-answer">
            <div><strong>✓ 答案：</strong>${escapeHtml(q.correctAnswer || q.answer || '（无答案）')}</div>
            ${q.explanation ? `<div style="margin-top:6px;color:#666;"><strong>解析：</strong>${escapeHtml(q.explanation)}</div>` : ''}
            ${q.knowledgePoint ? `<div style="margin-top:4px;color:#999;font-size:11px;">关联知识点：${escapeHtml(q.knowledgePoint)}</div>` : ''}
          </div>
          <div class="card-flip-hint">点击翻转 ↻</div>
        </div>
      `).join('')}
    </div>
  `).join('')}

  <div style="text-align:center;color:#999;font-size:12px;margin-top:40px;padding:20px;border-top:1px solid #e5e7eb;">
    驭课 Agent v4.3.3 · 端到端验收 · L2 在线测验 ${questions.length} 题 · 总分 ${totalPoints}
  </div>
</div>

<script>
function flipAll(show) {
  document.querySelectorAll('.card').forEach(c => {
    if (show) c.classList.add('flipped');
    else c.classList.remove('flipped');
  });
}
function shuffleCards() {
  document.querySelectorAll('.grid').forEach(grid => {
    const cards = Array.from(grid.children);
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      grid.appendChild(cards[j]);
    }
  });
}
</script>
</body>
</html>`;

  fs.writeFileSync(OUT, html);
  console.log(`✓ HTML 翻卡 → ${OUT}  (${(fs.statSync(OUT).size/1024).toFixed(1)} KB)`);
  console.log(`  ${questions.length} 题，总分 ${totalPoints}，${Object.keys(byType).filter(t => byType[t].length > 0).length} 个题型`);
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
