#!/usr/bin/env node
/**
 * verify-image-text-check.js — 配图「图里画出字」出图后检测 + 自动重画一次（2026-10-02 老师拍板「要做」；零真实 AI）
 *
 *   ① 解析：视觉模型回答 → { hasText, texts }；合规水印「AI生成」不算字；看不懂 → null（当作没查）
 *   ② 查图：没配视觉模型 / 文件不在 / 调用失败 → checked:false，不抛错
 *   ③ 编排 checkAndRedraw（假 check / redraw）：干净不重画；有字重画后干净用新图；重画还有字选字少的并标 stillText；
 *      查不成用原图；流程图（isDiagram）不查；重画失败用原图
 *   ④ 接线（静态）：服务端出图卡点在选优之后、抠图之前调用；重画沿用实际提示词；结果回传 textCheck；批量运行单记提醒；只读体检通道
 *   ⑤ 唯一实现 + 开关
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const itc = require(path.join(ROOT, 'src/main/services/image-text-check.service.js'));

function partParse() {
  console.log('\n① 解析视觉模型回答');
  ok(JSON.stringify(itc.parseTextCheck('好的：{"hasText":true,"texts":["WONT"]}')) === JSON.stringify({ hasText: true, texts: ['WONT'] }), 'JSON 前后夹杂说明文字也能取出');
  ok(itc.parseTextCheck('{"hasText":true,"texts":["AI生成"]}').hasText === false, '只看到「AI生成」合规水印 → 不算有字');
  ok(itc.parseTextCheck('{"hasText":false,"texts":[]}').hasText === false, '干净图 → hasText false');
  ok(itc.parseTextCheck('我看不清') === null && itc.parseTextCheck('{"foo":1}') === null, '看不懂的回答 → null（当作没查，不误判）');
  ok(itc.parseTextCheck('{"hasText":true,"texts":["a","b","c","d","e","f","g"]}').texts.length === 5, '最多保留 5 条');
  ok(/「WONT、Skill」/.test(itc.redrawHint(['WONT', 'Skill'])) && /标牌、卡片、便签、气泡、屏幕、纸张一律画成空白/.test(itc.redrawHint([])), '重画要求点名上一张画出的字，并要求标牌 / 卡片 / 屏幕画成空白');
}

async function partCheck() {
  console.log('\n② 查一张图（best-effort）');
  const tmp = path.join(os.tmpdir(), `itc-${process.pid}.png`); fs.writeFileSync(tmp, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  let seen = null;
  const ai = { chatVision: async (a) => { seen = a; return '{"hasText":true,"texts":["PFITRIIII"]}'; } };
  const r = await itc.checkImageForText(tmp, { aiClient: ai });
  ok(r.checked && r.hasText && r.texts[0] === 'PFITRIIII' && seen.imageFormat === 'png' && seen.temperature === 0 && /不算文字/.test(seen.systemPrompt), '正常：读图 base64 → 视觉模型（温度 0）→ 有字');
  ok((await itc.checkImageForText(tmp, {})).checked === false, '没配视觉模型 → checked:false');
  ok((await itc.checkImageForText(path.join(os.tmpdir(), 'nope-404.png'), { aiClient: ai })).checked === false, '图片文件不在 → checked:false');
  ok((await itc.checkImageForText(tmp, { aiClient: { chatVision: async () => { throw new Error('429 too many'); } } })).checked === false, '调用失败 → checked:false，不抛错');
  fs.unlinkSync(tmp);
}

async function partOrchestrate() {
  console.log('\n③ 编排 checkAndRedraw');
  const A = { id: 'A', imagePath: 'a' }; const B = { id: 'B', imagePath: 'b' };
  const mk = (map) => async (img) => map[img.id];
  let redraws = 0; const redrawTo = (img) => async (hint) => { redraws += 1; redrawTo.hint = hint; return img; };
  let r = await itc.checkAndRedraw({ selected: A, check: mk({ A: { checked: true, hasText: false, texts: [] } }), redraw: redrawTo(B) });
  ok(r.selected === A && redraws === 0 && r.textCheck.checked && !r.textCheck.hadText, '干净图：不重画（不多花出图钱）');
  r = await itc.checkAndRedraw({ selected: A, check: mk({ A: { checked: true, hasText: true, texts: ['WONT'] }, B: { checked: true, hasText: false, texts: [] } }), redraw: redrawTo(B) });
  ok(r.selected === B && redraws === 1 && r.textCheck.hadText && r.textCheck.retried && !r.textCheck.stillText && /WONT/.test(redrawTo.hint), '有字：带去字要求重画一次，新图干净 → 用新图');
  r = await itc.checkAndRedraw({ selected: A, check: mk({ A: { checked: true, hasText: true, texts: ['WOCK'] }, B: { checked: true, hasText: true, texts: ['WOCK', 'PREET'] } }), redraw: redrawTo(B) });
  ok(r.selected === A && r.textCheck.stillText && redraws === 2, '重画后字更多 → 留原图，标 stillText（只重画一次，不无限烧钱）');
  r = await itc.checkAndRedraw({ selected: A, check: mk({ A: { checked: true, hasText: true, texts: ['WOCK', 'X'] }, B: { checked: true, hasText: true, texts: ['WOCK'] } }), redraw: redrawTo(B) });
  ok(r.selected === B && r.textCheck.stillText, '重画后字少了但仍有 → 用新图，标 stillText');
  const before5 = redraws;
  r = await itc.checkAndRedraw({ selected: A, check: mk({ A: { checked: false } }), redraw: redrawTo(B) });
  ok(r.selected === A && !r.textCheck.checked && redraws === before5, '查不成 → 用原图，不重画');
  let called = false;
  r = await itc.checkAndRedraw({ selected: { ...A, isDiagram: true }, check: async () => { called = true; return { checked: true, hasText: true, texts: ['步骤'] }; }, redraw: redrawTo(B) });
  ok(!called && !r.textCheck.checked, '代码渲染的流程图（本来就有中文字）不查');
  r = await itc.checkAndRedraw({ selected: A, check: mk({ A: { checked: true, hasText: true, texts: ['技能'] } }), redraw: async () => { throw new Error('出图失败'); } });
  ok(r.selected === A && r.textCheck.stillText && !r.textCheck.retried, '重画失败 → 用原图，标 stillText');
}

function partWiring() {
  console.log('\n④ 接线');
  const rt = read('src/main/v2/runtime.js');
  const iSel = rt.indexOf("const candSelector = require('../services/image-candidate-selector.service');");
  const iTc = rt.indexOf('itc.checkAndRedraw({');
  const iCut = rt.indexOf('if (page.cutoutMode && selected.imagePath)');
  ok(iSel > 0 && iTc > iSel && iCut > iTc, '服务端出图卡点：候选选优之后、抠图之前检测（抠图用的是最终那张）');
  ok(/if \(itc\.enabled\(\) && !selected\.isDiagram\)/.test(rt) && /runCandidateLoop\(`\$\{usedLockedPrompt\}\\n\$\{hint\}`, '去字重画'\)/.test(rt), '只查文生图；重画沿用这张图实际用的提示词（被预审拦截后的兜底提示词也算）');
  ok(/usedLockedPrompt = fallbackLocked;/.test(rt) && /\r?\n\s*textCheck,\r?\n/.test(rt), '兜底提示词同步给重画；结果 textCheck 回传');
  ok(/catch \(e\) \{ console\.warn\('\[image-text-check\] 检测异常（用原图）：'/.test(rt), '检测整体异常 → 用原图，绝不阻断出图');
  const br = read('src/main/ipc/v2/image-batch-run.handlers.js');
  ok(/tc && tc\.stillText\) ev\('note', page,/.test(br), '批量运行单：重画后仍有字 → 记一条提醒（图照常写回）');
  ok(/ipcMain\.handle\('v2:imageTextCheckLesson'/.test(br) && !/patchPptPage[\s\S]{0,40}imageTextCheckLesson/.test(br), '只读体检通道 v2:imageTextCheckLesson（不重画、不写库）');
}

function partSingle() {
  console.log('\n⑤ 唯一实现 + 开关');
  ok(itc.enabled({}) === true && itc.enabled({ YUKE_IMAGE_TEXT_CHECK: '0' }) === false, '默认开；YUKE_IMAGE_TEXT_CHECK=0 关闭');
  const hits = ['src/main', 'src/shared'].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => /\.js$/.test(f) && /只检查一件事：画面里有没有被画出来的文字/.test(fs.readFileSync(f, 'utf8')));
  ok(hits.length === 1 && /image-text-check\.service\.js$/.test(hits[0]), '检测提示词只有一份（image-text-check.service）');
  ok(/verify-image-text-check\.js/.test(read('package.json').split('"verify:gate"')[1] || ''), '本门禁已串进 verify:gate');
}
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}

(async () => {
  console.log('\n═══ verify-image-text-check · 配图图内文字检测 + 自动重画一次 ═══');
  partParse();
  await partCheck();
  await partOrchestrate();
  partWiring();
  partSingle();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
