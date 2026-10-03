#!/usr/bin/env node
/**
 * verify-library-cleanup.js — 课程库历史文件清理门禁（2026-10-04 老师选方案 A；规则 services/library-cleanup.service）
 *
 *   ① 清单：旧版本（同节同类型只留最新）+ 废图（不被任何现役记录引用、不在最近 2 个版本、超过 7 天）；
 *      保护：被引用的图、最近 2 个版本、7 天内的新图、00-课程资料、_回收站本身
 *   ② 移入回收站：只动「此刻仍可清理」且勾选的；伪造路径（00- / 课程目录外 / 回收站）不动；manifest 记录
 *   ③ 回收站：列批次、到期彻底删除；整批恢复（原位置已有同名 → 「（恢复）」）
 *   ④ 下载：任何 zip 都不打 _回收站
 *   ⑤ 接线：4 个通道注册 + preload + 课程库面板按钮
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const svc = require(path.join(ROOT, 'src/main/services/library-cleanup.service.js'));
const DAY = 86400000;
const NOW = Date.parse('2026-10-20T00:00:00Z');

function setup() {
  const course = fs.mkdtempSync(path.join(os.tmpdir(), 'yk-clean-'));
  const put = (rel, daysAgo, body = rel) => { const f = path.join(course, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); const t = new Date(NOW - daysAgo * DAY); fs.utimesSync(f, t, t); return f; };
  put('00-课程资料/第01次课-素材A.md', 30); put('00-课程资料/第01次课-素材B.md', 20);
  put('02-教学设计/第01次课-旧标题.docx', 15); put('02-教学设计/第01次课-新标题.docx', 2); put('02-教学设计/第02次课-第二节.docx', 10);
  put('03-教学课件/第01次课-旧标题.pptx', 12); put('03-教学课件/第01次课-新标题.pptx', 1);
  put('_生成图片/in-use.png', 30); put('_生成图片/ver-latest.png', 30); put('_生成图片/ver-prev.png', 30); put('_生成图片/ver-old3.png', 30);
  put('_生成图片/waste-old.png', 30); put('_生成图片/waste-young.png', 3);
  return { course, put };
}

(async () => {
  console.log('\n═══ verify-library-cleanup · 课程库历史文件清理（回收站 7 天）═══');
  const { course, put } = setup();
  const artifacts = [
    { id: 1, type: 'ppt_outline', status: 'confirmed', content: { pptPages: [{ id: 'ppt-page-1', imagePath: path.join(course, '_生成图片', 'in-use.png') }] } },
    { id: 2, type: 'ppt_outline', status: 'deleted', content: { pptPages: [{ imagePath: path.join(course, '_生成图片', 'waste-old.png') }] } },   // 已删除的记录不算引用
  ];
  const versionStore = { '7-ppt-ppt-page-2': [
    { version: 3, imagePath: path.join(course, '_生成图片', 'ver-latest.png') },
    { version: 2, imagePath: path.join(course, '_生成图片', 'ver-prev.png') },
    { version: 1, imagePath: path.join(course, '_生成图片', 'ver-old3.png') },
  ], '99-ppt-ppt-page-1': [{ version: 1, imagePath: path.join(course, '_生成图片', 'waste-old.png') }] };   // 别的课的版本不算保护

  console.log('\n① 清单');
  const scan = svc.scanCourse({ courseDir: course, artifacts, versionStore, notebookId: 7, now: NOW });
  const ov = scan.oldVersions.map((f) => f.rel).sort();
  ok(ov.join() === ['02-教学设计/第01次课-旧标题.docx', '03-教学课件/第01次课-旧标题.pptx'].join(), `课程库旧版本：同节同类型的旧标题文件（${ov.join('、')}）；最新版、别的节不算`);
  const ui = scan.unusedImages.map((f) => f.rel).sort();
  ok(ui.join() === ['_生成图片/ver-old3.png', '_生成图片/waste-old.png'].join(), `废图：只有「没人引用 + 不在最近 2 版 + 超 7 天」的（${ui.join('、')}）`);
  ok(!ui.includes('_生成图片/in-use.png') && !ui.includes('_生成图片/ver-latest.png') && !ui.includes('_生成图片/ver-prev.png') && !ui.includes('_生成图片/waste-young.png'),
    '保护：课件在用的图、该页最近 2 个版本、7 天内的新图；已删除记录与别的课的版本不算保护');
  ok(![...scan.oldVersions, ...scan.unusedImages].some((f) => /^00-/.test(f.rel)), '00-课程资料（老师自己的素材）永远不在清单里');
  ok(scan.count === 4 && scan.bytes > 0, `合计 ${scan.count} 个`);

  console.log('\n② 移入回收站');
  const r = svc.moveToRecycle({ courseDir: course, scan, rels: ['02-教学设计/第01次课-旧标题.docx', '_生成图片/waste-old.png', '00-课程资料/第01次课-素材A.md', '../外面.txt', '02-教学设计/第01次课-新标题.docx'], now: NOW });
  ok(r.moved === 2 && !fs.existsSync(path.join(course, '02-教学设计/第01次课-旧标题.docx')) && fs.existsSync(path.join(course, '_回收站', r.batch, '02-教学设计/第01次课-旧标题.docx')),
    '只移勾选且此刻仍可清理的 2 个（原相对路径不变）');
  ok(fs.existsSync(path.join(course, '00-课程资料/第01次课-素材A.md')) && fs.existsSync(path.join(course, '02-教学设计/第01次课-新标题.docx')), '伪造的 00-课程资料 / 最新版 / 课程目录外路径一律不动');
  const man = JSON.parse(fs.readFileSync(path.join(course, '_回收站', r.batch, 'manifest.json'), 'utf8'));
  ok(man.items.length === 2 && Date.parse(man.expiresAt) - Date.parse(man.at) === svc.KEEP_DAYS * DAY, 'manifest 记录条目与 7 天到期时间');
  const scan2 = svc.scanCourse({ courseDir: course, artifacts, versionStore, notebookId: 7, now: NOW });
  ok(!scan2.oldVersions.concat(scan2.unusedImages).some((f) => /^_回收站/.test(f.rel)), '回收站里的文件不会再出现在清单里');

  console.log('\n③ 回收站');
  let list = svc.listRecycle({ courseDir: course, now: NOW + DAY });
  ok(list.length === 1 && list[0].count === 2, '列出批次（数量 / 体量 / 到期日）');
  put('02-教学设计/第01次课-旧标题.docx', 0, '新放进来的同名文件');
  const rs = svc.restoreBatch({ courseDir: course, batch: r.batch });
  ok(rs.restored === 2 && fs.existsSync(path.join(course, '02-教学设计/第01次课-旧标题（恢复）.docx')) && fs.existsSync(path.join(course, '_生成图片/waste-old.png')) && !fs.existsSync(path.join(course, '_回收站', r.batch)),
    '整批恢复：回到原位置；原位置已有同名 → 「（恢复）」，不覆盖');
  ok(svc.restoreBatch({ courseDir: course, batch: '../../x' }).restored === 0, '伪造批次名不动');
  const scan3 = svc.scanCourse({ courseDir: course, artifacts, versionStore, notebookId: 7, now: NOW });
  const r3 = svc.moveToRecycle({ courseDir: course, scan: scan3, rels: scan3.unusedImages.map((f) => f.rel), now: NOW });
  list = svc.listRecycle({ courseDir: course, now: NOW + (svc.KEEP_DAYS + 1) * DAY });
  ok(list.length === 0 && !fs.existsSync(path.join(course, '_回收站', r3.batch)), `到期（${svc.KEEP_DAYS} 天后）的批次在列清单 / 打开回收站时彻底删除`);

  console.log('\n④ 下载不打回收站');
  svc.moveToRecycle({ courseDir: course, scan: svc.scanCourse({ courseDir: course, artifacts, versionStore, notebookId: 7, now: NOW }), rels: ['03-教学课件/第01次课-旧标题.pptx'], now: NOW });
  const ents = require(path.join(ROOT, 'src/server/export-pack.js')).stageZipEntries(course, '课').map((e) => e.name);
  ok(!ents.some((n) => /_回收站/.test(n)) && ents.includes('课/00-课程资料/第01次课-素材A.md'), '整个课程库 zip 不打 _回收站（其余照旧）');

  console.log('\n⑤ 接线');
  const reg = read('src/main/ipc/_registry.js'); const h = read('src/main/ipc/v2/library-cleanup.handlers.js'); const pre = read('src/preload/index.js');
  ok(/v2LibraryCleanupHandlers\.register\(ipcMain, getDeps\)/.test(reg) && ['v2:libraryCleanupScan', 'v2:libraryCleanupApply', 'v2:libraryRecycleList', 'v2:libraryRecycleRestore'].every((c) => h.includes(`'${c}'`) && pre.includes(`'${c}'`)), '4 个通道注册 + preload 暴露');
  ok(/const scan = await scanOf\(c\);   \/\/ 服务器重算/.test(h), '确认清理时服务器重算清单（页面那份过期也不会误删）');
  ok(/data-testid="library-cleanup-open"/.test(read('src/renderer/src/v2/shell/ContextDrawer.jsx')) && /library-cleanup-apply/.test(read('src/renderer/src/v2/shell/LibraryCleanup.jsx')), '课程库面板「🧹 清理历史文件」→ 确认弹窗');
  ok(/verify-library-cleanup\.js/.test(read('package.json').split('"verify:gate"')[1] || ''), '本门禁已串进 verify:gate');
  fs.rmSync(course, { recursive: true, force: true });
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
