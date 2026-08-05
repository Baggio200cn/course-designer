#!/usr/bin/env node
/**
 * export-stress-23-word.js — 把 23 节压测产物导出成 Word，供老师/项目方审内容质量
 *
 * 老师定的验收流程：「每个阶段测试完，要把真实的内容下载，我们进行审核修改，
 *                    没问题后再进行下一阶段」——这一步就是"下载"。
 *
 * 输出到课程工作目录（workspace-dir.service 的标准结构），文件名带补零序号，
 * 文件管理器里按名称排序即按课次顺序。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '../..');
const ws = require(path.join(ROOT, 'src/main/services/workspace-dir.service.js'));
const { exportDesignWord } = require(path.join(ROOT, 'src/main/export/design-word.js'));

const DESIGNS = path.join(ROOT, '.vid-analysis/stress-23/designs.json');
const COURSE = '服装产品传播';

// 脚本环境无 Electron/db：把工作根目录固定到桌面，方便项目方直接打开
const fakeDb = {
  _s: { workspace_root: path.join(process.env.USERPROFILE || 'C:/Users/Zhaol', 'Desktop', '驭课课程') },
  getApiKey(k) { return this._s[k] || ''; },
  saveApiKey(k, v) { this._s[k] = v; },
};

(async () => {
  const data = JSON.parse(fs.readFileSync(DESIGNS, 'utf8'));
  const items = data.filter((d) => d.ok && d.design);
  console.log(`═══ 导出 ${items.length} 节教学设计 Word ═══\n`);

  const dir = ws.ensureStageDir({ db: fakeDb, courseName: COURSE, stage: 'design' });
  console.log('输出目录：', dir, '\n');

  let done = 0, failed = 0;
  for (const it of items.sort((a, b) => a.session - b.session)) {
    const fileName = ws.lessonFileName({ lessonNumber: it.session, topic: it.topic });
    const outputPath = path.join(dir, fileName);
    try {
      await exportDesignWord({
        courseName: COURSE,
        design: it.design,
        outputPath,
        infographicPath: null,          // 压测未生成信息图
      });
      const kb = Math.round(fs.statSync(outputPath).size / 1024);
      console.log(`  ✅ ${fileName}（${kb} KB）`);
      done++;
    } catch (e) {
      console.log(`  ❌ ${fileName}：${e.message}`);
      failed++;
    }
  }

  // 附一份总览，方便通读比对（老师说过"合并文件方便通读和比对一致性"）
  const overview = ['# 服装产品传播 · 23 节教学设计总览', '',
    `> 生成于 ${new Date().toISOString().slice(0, 10)} · 压测产物 · 供内容质量审核`, ''];
  items.sort((a, b) => a.session - b.session).forEach((it) => {
    const d = it.design;
    const m = d.lessonMeta || {};
    overview.push(`## 第 ${m.lessonNumber} 次课 · ${m.topic}`);
    overview.push(`**篇章**：${m.chapter} ｜ **周次**：${m.weekRange} ｜ **学时**：${m.totalHours}（理论 ${m.theoryHours} / 实践 ${m.practiceHours}）`);
    overview.push('');
    const o = d.teachingObjectives || {};
    ['knowledge', 'skill', 'emotion', 'quality'].forEach((k) => {
      const v = o[k];
      if (!v) return;
      const label = { knowledge: '知识目标', skill: '技能目标', emotion: '素养目标', quality: '素养目标' }[k];
      overview.push(`**${label}**：` + (Array.isArray(v) ? v.join('；') : v));
    });
    overview.push('');
    overview.push('**五段教学法**：');
    (d.inClass?.phases || []).forEach((p) => {
      overview.push(`- **${p.phase}**（${p.duration}）`);
      overview.push(`  - 教师：${String(p.teacherActions || '').slice(0, 160)}`);
      overview.push(`  - 学生：${String(p.studentActions || '').slice(0, 160)}`);
    });
    const ideo = d.ideologicalElements;
    if (Array.isArray(ideo) && ideo.length) {
      overview.push('');
      overview.push('**思政元素**：' + ideo.map((x) => (typeof x === 'string' ? x : (x.point || x.element || JSON.stringify(x)))).join('；'));
    }
    overview.push('');
    overview.push('---');
    overview.push('');
  });
  const mdPath = path.join(dir, '_23节总览（通读用）.md');
  fs.writeFileSync(mdPath, overview.join('\n'), 'utf8');
  console.log(`\n  📄 _23节总览（通读用）.md（${Math.round(fs.statSync(mdPath).size / 1024)} KB）`);

  console.log(`\n═══ 完成：${done} 份成功${failed ? ` / ${failed} 份失败` : ''} ═══`);
  console.log(`打开：${dir}`);
})().catch((e) => { console.error('异常：', e); process.exit(1); });
