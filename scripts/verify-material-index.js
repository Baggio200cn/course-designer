#!/usr/bin/env node
'use strict';
/**
 * verify-material-index.js — 素材段落向量索引 + 混合检索门禁（2026-09-08 老师拍板「向量检索开工」）
 *   ① 索引：段落按 sha1 存；再建一次不重嵌；账本回读 dims/vec
 *   ② 混合检索：关键词命不中但语义相近的段进结果（hits 带「语义相近」），关键词命中的仍在；receipt.mode=hybrid
 *   ③ 兜底：向量接口出错 / 安全阀 YUKE_VECTOR_RETRIEVAL=0 / JSON 账本 → 与关键词结果逐字一致，mode=keyword
 *   ④ 接线：11 处调用走 retrieveForLessonAsync；建索引单在 job-channels 与 ai-routing；素材保存后投单
 * 零外部依赖：pglite 内存库 + 假向量器（按概念词造向量，同义不同词也相近）。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 假向量器：概念词 → 维度（同义不同词落同一维）；查询与段落同一套
const CONCEPTS = [/光电|感光|光信号|光电效应/, /传感器|元件|器件/, /食堂|菜单|燃气/, /轴线|越轴|180/];
function fakeVec(text) { const v = CONCEPTS.map((re) => (re.test(text) ? 1 : 0)); v.push(0.01); return v; }
const calls = { embed: 0 };
const fakeEmbedder = { embedText: async (t) => { calls.embed += 1; return fakeVec(t); }, embedTexts: async function (texts) { return Promise.all(texts.map((t) => this.embedText(t))); } };

(async () => {
  console.log('\n═══ verify-material-index · 段落向量索引 + 混合检索 ═══\n');
  const { DatabaseManagerPg } = (() => { const m = require(path.join(ROOT, 'src/main/database/db-pg.js')); return { DatabaseManagerPg: m.DatabaseManagerPg || m }; })();
  const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  await client.ensureSchema();
  const db = DatabaseManagerPg.fromTenant('vec-test');
  const mi = require(path.join(ROOT, 'src/main/services/material-index.service.js'));
  const tr = require(path.join(ROOT, 'src/main/services/textbook-retrieval.service.js'));

  const A = '光电传感器的工作原理是光电效应：光照射到光电元件上产生电流。';
  const B = '感光器件把光信号变成电信号，这是整个测量链路的第一步。';   // 无「光电传感器」四字，语义相近
  const C = '食堂菜单：今天供应燃气烤鱼与酸菜鱼，价格不变。';
  const materials = [{ kind: '教材原文', fileName: '第03课_光电传感器.md', purposes: ['content'], text: [A, B, C].join('\n\n') }];
  const passages = mi.passagesOf(materials, tr.splitPassages);
  ok(passages.length === 3 && passages.every((p) => /^[0-9a-f]{40}$/.test(p.hash)), '① 素材切成 3 段，段落键 = sha1');

  // ①b 嵌入窗口（2026-09-19：整本语文教材切出 2 万多段、平均 40 字，7 天 7.1 万次嵌入调用 → 只在算向量这一层合并短段）
  {
    const embedCalls0 = calls.embed;   // 本块结束时还原计数，不干扰下面按总次数写的旧断言
    ok(passages.every((p) => p.vhash === p.hash && p.vtext === p.text), '①b 空行分隔的三段互不合并（空行 = 语义边界），单成员窗口 vhash = hash（旧向量原样复用）');
    const poem = Array.from({ length: 120 }, (_, i) => `第${i + 1}行诗句，明月松间照清泉石上流。`).join('\n');   // 逐行短文本，单换行
    const long = '长段落。'.repeat(80);                                                                             // 320 字，自己成窗
    const text = ['第三单元', poem, '', long, '', '单元小结', '本单元学习了山水田园诗的意象与情感。'].join('\n');
    const plain = tr.splitPassages(text);
    const ps = mi.passagesOf([{ fileName: '必修下.md', text }], tr.splitPassages);
    ok(ps.length === plain.length && ps.every((p, i) => p.text === plain[i] && p.index === i + 1), `①b 段落与段号一字不动：${ps.length} 段，index 仍是 splitPassages 的 1 起序号（引用段号契约）`);
    const nonblank = text.split(/\n/).filter((s) => s.trim());
    ok(plain.length === nonblank.length && plain.every((t, i) => t === nonblank[i].trim()), '①b 无超长行时「第 N 段」= 第 N 个非空行（与引用校验 CIT2 / CIT3 的口径一致）');
    const wins = new Set(ps.map((p) => p.vhash));
    ok(wins.size <= Math.ceil(ps.length / 5) && wins.size >= 10, `①b ${ps.length} 个短段 → ${wins.size} 个嵌入窗口（≥ 5 倍压缩）`);
    const winLens = [...new Map(ps.map((p) => [p.vhash, p.vtext])).values()].map((t) => t.length);
    ok(Math.max(...winLens) <= mi.WINDOW_MAX + 40, `①b 窗口不超过上限（最大 ${Math.max(...winLens)} 字）`);
    const head = ps.find((p) => p.text === '单元小结'); const body = ps.find((p) => /山水田园诗/.test(p.text));
    ok(head && body && head.vhash === body.vhash && ps.find((p) => p.text === long).vhash === mi.hashPassage(long), '①b 单独成块的小标题并进后一块；长段自己成窗');
    const before = calls.embed;
    const dbw = DatabaseManagerPg.fromTenant('vec-window');
    const rw = await mi.ensureIndex({ db: dbw, embed: fakeEmbedder, passages: ps });
    ok(rw.embedded === wins.size && calls.embed - before === wins.size, `①b 建索引按窗口嵌入：${calls.embed - before} 次调用（不是 ${ps.length} 次）`);
    const vs = await mi.vectorScores({ db: dbw, embed: fakeEmbedder, passages: ps, queryText: '明月松间照' });
    ok(vs.scores.size === ps.length && vs.stat.windows === wins.size && vs.stat.passages === ps.length, '①b 每个段落都拿得到分（共用所在窗口的余弦），对外仍按段落 hash 给分');
    const tied = new Map([[mi.hashPassage('a'), 0.9], [mi.hashPassage('b'), 0.9], [mi.hashPassage('c'), 0.9], [mi.hashPassage('d'), 0.8]]);
    const hyT = tr.retrieveForLesson([{ fileName: 't.md', purposes: ['content'], text: 'a\n\nb\n\nc\n\nd' }], { topic: 'zzz', keyPoints: [], difficulties: [], phaseName: '' }, { maxChars: 2000, purposes: ['content'], vectorScores: tied });
    const boostOf = (t) => { const p = (hyT.passages || []).find((x) => x.text === t); return p ? p.score : 0; };
    ok(boostOf('a') === boostOf('b') && boostOf('b') === boostOf('c') && boostOf('d') > 0 && boostOf('d') < boostOf('a'), '①b 同窗口（余弦相同）并列同一名次，不挤占后面窗口的名额');
    calls.embed = embedCalls0; mi._qCache.clear();
  }

  // ① 索引
  const r1 = await mi.ensureIndex({ db, embed: fakeEmbedder, passages });
  const r2 = await mi.ensureIndex({ db, embed: fakeEmbedder, passages });
  ok(r1.embedded === 3 && r1.existing === 0 && r2.embedded === 0 && r2.existing === 3 && calls.embed === 3, `① 首建嵌 3 段、再建不重嵌（embed 调用 ${calls.embed} 次）`);
  const rows = await db.listPassageVectors(passages.map((p) => p.hash));
  ok(rows.length === 3 && rows.every((r) => r.dims === 5 && Array.isArray(r.vec) && r.vec.length === 5), '① 账本回读 3 行，dims/vec 完整（jsonb）');
  const other = await DatabaseManagerPg.fromTenant('someone-else').listPassageVectors(passages.map((p) => p.hash));
  ok(other.length === 0, '① 向量按租户隔离');

  // ② 混合检索
  tr.configure({ getDb: () => db, getEmbedder: async () => fakeEmbedder });
  const q = { topic: '光电传感器', keyPoints: [], difficulties: [], phaseName: '' };
  const kw = tr.retrieveForLesson(materials, q, { maxChars: 2000, purposes: ['content'] });
  const hy = await tr.retrieveForLessonAsync(materials, q, { maxChars: 2000, purposes: ['content'] });
  const has = (r, t) => (r.passages || []).some((p) => p.text === t);
  ok(kw.ok && has(kw, A) && !has(kw, B) && !has(kw, C) && kw.receipt.mode === 'keyword', '② 关键词：只命中 A（B 没有关键词、C 无关）');
  ok(hy.ok && has(hy, A) && has(hy, B) && !has(hy, C) && hy.receipt.mode === 'hybrid' && hy.receipt.vectorHits >= 2, `② 混合：A、B 都进（B 靠语义），C 不进；receipt.mode=hybrid vectorHits=${hy.receipt.vectorHits}`);
  const pb = (hy.passages || []).find((p) => p.text === B);
  ok(pb && pb.hits.some((h) => /^语义相近 /.test(h)), '② 语义命中的段 hits 标「语义相近 0.xx」（老师能看到为什么选它）');
  ok(hy.receipt.vector && hy.receipt.vector.indexed === 3 && hy.receipt.vector.missing === 0, '② 回执带向量统计（indexed/missing）');

  // 当场补：新素材没索引 → 检索时补嵌（≤40 段）
  const D = '180 度轴线：机位不越轴，人物左右关系不翻转。';
  const materials2 = materials.concat([{ kind: '教材原文', fileName: '第05课_机位.md', purposes: ['content'], text: D }]);
  const before = calls.embed;
  const hy2 = await tr.retrieveForLessonAsync(materials2, { topic: '越轴', keyPoints: [], difficulties: [], phaseName: '' }, { maxChars: 2000, purposes: ['content'] });
  ok(has(hy2, D) && hy2.receipt.vector.inlineEmbedded === 1 && calls.embed === before + 2, '② 新素材没索引 → 检索时当场补 1 段（+1 次查询嵌入），语义命中');

  // ③ 兜底
  // Lecture preflight and generation consume the same actual hybrid evidence.
  const lp = require(path.join(ROOT, 'src/main/services/lecture-preparation.service'));
  const lectureNotebook = {id:901, courseMaterials:materials};
  const lectureArtifacts = [
    {id:902,type:'ppt_outline',status:'confirmed',confirmed:true,metadata:{lessonNumber:3},content:{pptPages:[{pageNumber:1,title:q.topic,keyContent:[]},{pageNumber:2,title:'NONMATCHING_KNOWLEDGE',keyContent:[]}]}},
    {id:903,type:'design_doc',status:'confirmed',confirmed:true,metadata:{lessonNumber:3},content:{}}
  ];
  const lectureArgs = {notebook:lectureNotebook,artifacts:lectureArtifacts,lessonNumber:3};
  const lectureKw = lp.prepare(lectureArgs);
  const lectureHy = await lp.prepareAsync(lectureArgs);
  ok(lectureHy.outline[0].sources.some(p=>p.text===B) && !lectureKw.outline[0].sources.some(p=>p.text===B), 'lecture actual async retrieval includes semantic-only evidence');
  ok(lp.render(lectureHy).includes(B) && !lp.render(lectureKw).includes(B), 'lecture prompt receives the selected semantic evidence');
  ok(lectureHy.gaps.some(p=>p.pageNumber===2), 'semantic retrieval preserves unresolved page gaps');
  const lectureLoaded = await lp.load({getNotebookById:async()=>lectureNotebook,listArtifacts:async()=>lectureArtifacts},901,3);
  ok(lectureLoaded.preparation.sourceFingerprint===lectureHy.sourceFingerprint, 'preflight load and generation preparation freeze identical evidence');
  ok(lectureHy.sourceFingerprint!==lectureKw.sourceFingerprint, 'changing selected evidence invalidates the preflight fingerprint');

  mi._qCache.clear();   // 查询向量有缓存时接口出错也能算语义分（正确行为）；这里要测的是"真的要调接口且接口挂了"
  tr.configure({ getDb: () => db, getEmbedder: async () => ({ embedText: async () => { throw new Error('上游 500'); }, embedTexts: async (ts) => ts.map(() => null) }) });
  const fb = await tr.retrieveForLessonAsync(materials, q, { maxChars: 2000, purposes: ['content'] });
  ok(fb.receipt.mode === 'keyword' && JSON.stringify(fb.passages.map((p) => p.text)) === JSON.stringify(kw.passages.map((p) => p.text)), '③ 向量接口出错 → 退回关键词，结果与关键词逐字一致');
  process.env.YUKE_VECTOR_RETRIEVAL = '0';
  tr.configure({ getDb: () => db, getEmbedder: async () => fakeEmbedder });
  const off = await tr.retrieveForLessonAsync(materials, q, { maxChars: 2000, purposes: ['content'] });
  ok(off.receipt.mode === 'keyword' && !has(off, B), '③ 安全阀 YUKE_VECTOR_RETRIEVAL=0 → 关键词');
  delete process.env.YUKE_VECTOR_RETRIEVAL;
  const DbSimple = require(path.join(ROOT, 'src/main/database/db-simple.js'));
  ok(typeof DbSimple.prototype.listPassageVectors === 'function' && (await DbSimple.prototype.listPassageVectors.call({})).length === 0, '③ JSON 账本：listPassageVectors 返回空（检索自动退回关键词）');
  tr.configure({ getDb: null, getEmbedder: null });
  const noDb = await tr.retrieveForLessonAsync(materials, q, { maxChars: 2000, purposes: ['content'] });
  ok(noDb.receipt.mode === 'keyword', '③ 没注入 db（桌面 / 测试）→ 关键词');

  // ④ 接线
  const embeddingClient = require(path.join(ROOT, 'src/main/api/ark-embedding-client'));
  const keyReads = [];
  const momaDb = {getApiKey:async key=>{keyReads.push(key);return key==='ai_provider'?'moma':'should-not-read';}};
  ok((await embeddingClient.createEmbeddingClient(momaDb))===null && keyReads.every(k=>k==='ai_provider'), 'MoMA disables Ark embeddings before reading any Ark key');

  const sites = [
    ['src/main/services/lecture-preparation.service.js', 1]   /* 2026-10-04 讲稿改专题讲义：只剩生成入口一处；逐页草稿 / 正式稿检索与 lecture-from-ppt-generator 已删 */, ['src/main/script/ppt-pipeline-v2.js', 2],
    ['src/main/services/design.service.js', 1], ['src/main/services/homework.service.js', 1], ['src/main/services/micro-video.service.js', 1], ['src/main/services/quiz.service.js', 1], ['src/main/services/report.service.js', 1],
  ];
  let total = 0; let stale = 0;
  for (const [f, n] of sites) { const s = read(f); total += (s.match(/await \w+\.retrieveForLessonAsync\(/g) || []).length; if (!f.endsWith('lecture-preparation.service.js')) stale += (s.match(/[^A-Za-z]retrieveForLesson\(/g) || []).length; if ((s.match(/await \w+\.retrieveForLessonAsync\(/g) || []).length !== n) console.log('    - ' + f + ' 期望 ' + n); }
  ok(total === 8 && stale === 0, `④ 8 处调用走 await retrieveForLessonAsync（同步旧入口剩 ${stale} 处）`);
  ok(/await preparationService\.prepareAsync\(/.test(read('src/main/ipc/v2/lesson.handlers.js')) && /preparation:await prepareAsync\(/.test(read('src/main/services/lecture-preparation.service.js')), 'lecture production generation and preflight both await the common async retrieval; sync prepare is diagnostics only');
  const jc = require(path.join(ROOT, 'src/main/jobs/job-channels.json')).channels;
  const routing = require(path.join(ROOT, 'src/main/api/ai-routing.json')).channels;
  ok(jc.includes('v2:buildMaterialIndex') && routing['v2:buildMaterialIndex'] === 'media', '④ 建索引单在 job-channels（Worker 跑）与 ai-routing（media，不发推理档位）');
  const mh = read('src/main/ipc/v2/material.handlers.js');
  // 2026-09-19 规则变更（事故：同一门课每传一份文件指纹就变 → 并行好几张索引单各自重嵌整本教材，填满全部执行槽）：
  //   幂等键由「课 + 素材指纹」改为「一门课一张」；单子收尾时自己复查指纹、期间素材变过就在同一张单里补一轮。
  ok((mh.match(/await scheduleIndexBuild\(notebookId, (materials|list)\)/g) || []).length === 2 && /idempotencyKey: 'mindex:' \+ notebookId,/.test(mh) && /materialsFingerprint\(/.test(mh) && /round <= 3/.test(mh),
    '④ 素材保存 / 网址素材采用后都投建索引单（幂等键 = 一门课一张；收尾复查指纹补轮）');
  ok(/configure\(\{ getDb: \(\) => db \}\)/.test(read('src/main/index.js')), '④ index.js 在 db 就绪后注入检索服务');
  const ec = read('src/main/api/ark-embedding-client.js');
  ok(/embeddings\/multimodal/.test(ec) && /DEFAULT_EMBED_ENDPOINT = 'ep-m-/.test(ec) && /YUKE_ARK_EMBED_ENDPOINT/.test(ec), '④ 向量客户端：多模态向量接口；端点全局默认（settings → env → 内置），老师不用配');

  await client.closeAll();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
