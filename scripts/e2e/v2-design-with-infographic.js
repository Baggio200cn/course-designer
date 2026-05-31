// 第 2 节教学设计 + 数据驱动信息图（v2 — 原生 SVG text）
'use strict';
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { exportDesignWord } = require('../../src/main/export/design-word');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20';
const PNG_OUT = path.join(OUT_DIR, '02-教学设计-L2-信息图.png');
const DOCX_OUT = path.join(OUT_DIR, '02-教学设计-L2-v2.docx');

const C = {
  bg: '#FAFAF8', primary: '#2D3A8C', accent: '#E91E8C',
  accentSoft: '#FFE5F2', amberSoft: '#FFF4E1',
  ink: '#1A1A1A', gray: '#666666', green: '#52A77E', amber: '#D4943E', purple: '#6B46C1'
};

function escapeXml(str) {
  return String(str || '').replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
}

// 简易中文按字符宽度估算 + 行包装
function wrapText(text, maxCharsPerLine) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const lines = [];
  for (let i = 0; i < t.length; i += maxCharsPerLine) {
    lines.push(t.slice(i, i + maxCharsPerLine));
  }
  return lines;
}

function tspanLines(text, x, startY, fontSize, lineHeight, maxChars, fill, maxLines = 99) {
  const lines = wrapText(text, maxChars).slice(0, maxLines);
  return lines.map((line, i) =>
    `<tspan x="${x}" y="${startY + i * lineHeight}" font-size="${fontSize}" fill="${fill}">${escapeXml(line)}</tspan>`
  ).join('');
}

// 把对象数组的 method 提取为字符串
function extractMethods(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(m => typeof m === 'object' ? (m.name || m.method || JSON.stringify(m).slice(0, 10)) : String(m));
}

function buildInfographicSvg(design) {
  const W = 1000, H = 1500;
  const lm = design.lessonMeta || {};
  const obj = design.teachingObjectives || {};
  const methods = extractMethods(design.teachingMethods);
  const keyPoints = Array.isArray(design.keyPoints) ? design.keyPoints : [];
  const difficulties = Array.isArray(design.difficulties) ? design.difficulties : [];
  // phases 在 inClass 内部
  const phases = Array.isArray(design.inClass?.phases) ? design.inClass.phases : [];

  const knowledge = Array.isArray(obj.knowledge) ? obj.knowledge : (obj.knowledge ? [obj.knowledge] : []);
  const skill = Array.isArray(obj.skill) ? obj.skill : (obj.skill ? [obj.skill] : []);
  const emotion = Array.isArray(obj.emotion) ? obj.emotion : (obj.emotion ? [obj.emotion] : []);

  // 用 tspan 在 SVG <text> 内多行
  function bulletList(items, x, y, maxChars, lineH = 20, perBulletMaxLines = 2, maxBullets = 4) {
    let curY = y;
    const out = [];
    items.slice(0, maxBullets).forEach((item, idx) => {
      const lines = wrapText(item, maxChars).slice(0, perBulletMaxLines);
      lines.forEach((line, li) => {
        const prefix = li === 0 ? '• ' : '   ';
        out.push(`<text x="${x}" y="${curY}" font-family="Microsoft YaHei" font-size="13" fill="#333">${escapeXml(prefix + line)}</text>`);
        curY += lineH;
      });
      curY += 4; // 项目间隔
    });
    return out.join('');
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="${C.bg}"/>

    <!-- 顶部标题区 -->
    <rect x="0" y="0" width="${W}" height="170" fill="${C.primary}"/>
    <text x="60" y="55" font-family="Microsoft YaHei" font-size="22" fill="white" font-weight="500">服装产品传播 · 教学设计信息卡</text>
    <text x="60" y="110" font-family="Microsoft YaHei" font-size="36" fill="white" font-weight="700">第 ${lm.lessonNumber || 2} 节 · ${escapeXml(lm.topic || '服装产品传播的起源与发展历程')}</text>
    <text x="60" y="148" font-family="Microsoft YaHei" font-size="17" fill="${C.accentSoft}">章节 ${lm.chapter || '一'} · ${lm.weekRange || '第 2 周'} · ${(lm.theoryHours||3)+(lm.practiceHours||1)} 学时（理论 ${lm.theoryHours || 3} + 实训 ${lm.practiceHours || 1}）</text>

    <!-- 教学目标 三柱 -->
    <text x="60" y="220" font-family="Microsoft YaHei" font-size="22" fill="${C.ink}" font-weight="700">教学目标（知识 / 技能 / 素养）</text>

    <!-- 知识 -->
    <rect x="60" y="235" width="290" height="210" rx="10" fill="white" stroke="#E5E7EB" stroke-width="1"/>
    <rect x="60" y="235" width="290" height="36" rx="10" fill="${C.primary}"/>
    <text x="80" y="260" font-family="Microsoft YaHei" font-size="17" fill="white" font-weight="700">📘 知识目标</text>
    ${bulletList(knowledge, 80, 295, 28, 20, 2, 3)}

    <!-- 技能 -->
    <rect x="365" y="235" width="290" height="210" rx="10" fill="white" stroke="#E5E7EB" stroke-width="1"/>
    <rect x="365" y="235" width="290" height="36" rx="10" fill="${C.green}"/>
    <text x="385" y="260" font-family="Microsoft YaHei" font-size="17" fill="white" font-weight="700">🛠️ 技能目标</text>
    ${bulletList(skill, 385, 295, 28, 20, 2, 3)}

    <!-- 素养 -->
    <rect x="670" y="235" width="270" height="210" rx="10" fill="white" stroke="#E5E7EB" stroke-width="1"/>
    <rect x="670" y="235" width="270" height="36" rx="10" fill="${C.amber}"/>
    <text x="690" y="260" font-family="Microsoft YaHei" font-size="17" fill="white" font-weight="700">💎 素养目标</text>
    ${bulletList(emotion, 690, 295, 26, 20, 2, 3)}

    <!-- 重点 / 难点 -->
    <text x="60" y="500" font-family="Microsoft YaHei" font-size="22" fill="${C.ink}" font-weight="700">教学重点 / 难点</text>

    <rect x="60" y="515" width="440" height="150" rx="10" fill="${C.accentSoft}" stroke="${C.accent}" stroke-width="2"/>
    <text x="80" y="543" font-family="Microsoft YaHei" font-size="15" fill="${C.accent}" font-weight="700">⭐ 教学重点</text>
    ${bulletList(keyPoints, 80, 568, 26, 19, 2, 3)}

    <rect x="515" y="515" width="425" height="150" rx="10" fill="${C.amberSoft}" stroke="${C.amber}" stroke-width="2"/>
    <text x="535" y="543" font-family="Microsoft YaHei" font-size="15" fill="${C.amber}" font-weight="700">🎯 教学难点</text>
    ${bulletList(difficulties, 535, 568, 25, 19, 2, 3)}

    <!-- 5 段法教学过程 -->
    <text x="60" y="710" font-family="Microsoft YaHei" font-size="22" fill="${C.ink}" font-weight="700">教学过程（5 段法）</text>
    <line x1="60" y1="728" x2="940" y2="728" stroke="${C.primary}" stroke-width="2"/>

    ${phases.slice(0, 5).map((phase, i) => {
      const y = 750 + i * 105;
      const colors = [C.green, C.primary, C.accent, C.amber, C.purple];
      const color = colors[i];
      const name = phase.phase || phase.name || `阶段 ${i+1}`;
      const duration = phase.duration || phase.time || '';
      // 取教师活动作为内容
      const content = phase.teacherActions || phase.activity || phase.content || '';
      const contentLines = wrapText(content, 60).slice(0, 3);
      return `
        <circle cx="100" cy="${y + 28}" r="26" fill="${color}"/>
        <text x="100" y="${y + 36}" font-family="Microsoft YaHei" font-size="22" fill="white" font-weight="700" text-anchor="middle">${i + 1}</text>
        <text x="148" y="${y + 22}" font-family="Microsoft YaHei" font-size="17" fill="${C.ink}" font-weight="700">${escapeXml(name)}</text>
        ${duration ? `<text x="148" y="${y + 41}" font-family="Microsoft YaHei" font-size="12" fill="${C.gray}">⏱ ${escapeXml(String(duration).slice(0, 30))}</text>` : ''}
        ${contentLines.map((line, li) =>
          `<text x="280" y="${y + 22 + li * 18}" font-family="Microsoft YaHei" font-size="12" fill="#444">${escapeXml(line)}</text>`
        ).join('')}
        <line x1="60" y1="${y + 95}" x2="940" y2="${y + 95}" stroke="#E5E7EB" stroke-width="1" stroke-dasharray="2,2"/>
      `;
    }).join('')}

    <!-- 教学方法标签 -->
    <text x="60" y="1380" font-family="Microsoft YaHei" font-size="18" fill="${C.ink}" font-weight="700">教学方法</text>
    ${methods.slice(0, 5).map((m, i) => {
      const x = 60 + i * 175;
      return `<rect x="${x}" y="1395" width="165" height="32" rx="16" fill="${C.primary}"/>
              <text x="${x + 82}" y="1416" font-family="Microsoft YaHei" font-size="13" fill="white" text-anchor="middle">${escapeXml(m.slice(0, 10))}</text>`;
    }).join('')}

    <text x="940" y="1480" font-family="Microsoft YaHei" font-size="11" fill="${C.gray}" text-anchor="end">驭课 Agent v4.3.3 · 端到端验收 · 第 2 节信息图</text>
  </svg>`;
}

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const nb = db.notebooks.filter(n => n.name.includes('端到端 4 节并行测试')).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const designArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'design_doc' && a.metadata?.lessonNumber === 2);

  const svg = buildInfographicSvg(designArt.content);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(PNG_OUT);
  console.log(`✓ PNG ${(fs.statSync(PNG_OUT).size / 1024).toFixed(1)} KB → ${PNG_OUT}`);

  await exportDesignWord({
    courseName: designArt.metadata?.topic || '服装产品传播',
    design: designArt.content,
    outputPath: DOCX_OUT,
    infographicPath: PNG_OUT,
  });
  console.log(`✓ docx ${(fs.statSync(DOCX_OUT).size / 1024).toFixed(1)} KB → ${DOCX_OUT}`);
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
