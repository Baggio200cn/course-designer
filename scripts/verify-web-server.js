#!/usr/bin/env node
'use strict';
/**
 * verify-web-server.js — Phase-11 Web 版骨架真实路径门禁（2026-08-23）
 *
 * 不 mock：真的 spawn `src/server/server.js`（临时数据根 + 临时端口），用 HTTP 打：
 *   1. /healthz 有 handler（>200）
 *   2. 未登录打 IPC → 401；错误邀请码 → 401
 *   3. 邀请码登录 → cookie → /api/me 配额 100
 *   4. notebook:create（中文名）→ getAll 看得见；第二个邀请码 getAll 看不见（多租户隔离）
 *   5. v2:getWorkspaceRoot 落在本用户目录
 *   6. system:readDocxContent（base64 走 IPC，零 AI）解析出文字
 *   7. /api/events SSE：setWorkflowStage 触发 v2:invalidate 推到本用户
 *   8. /files?p= 越权路径 → 403
 *   9. api-bridge.js 可被 new Function 编译（作用域不与 preload 冲突）
 * 不跑 AI（不花钱）；AI 路径由手工冒烟 + usage.jsonl 证据覆盖。
 */
// 批 1（2026-09-07）：账本目标后端是 Postgres——没显式指定时用进程内 pglite 起服务，让门禁验的是新数据层
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
let BASE;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-web-verify-'));
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } }

function req(method, p, { body, cookie, raw } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)));
    const r = http.request(`${BASE}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) { /* raw */ }
        resolve({ status: res.statusCode, headers: res.headers, json, buf });
      });
    });
    r.on('error', reject);
    r.setTimeout(15000,()=>r.destroy(new Error('本地 HTTP 测试请求超时')));
    if (data) r.write(data);
    r.end();
  });
}
function cookieOf(res) { const sc = res.headers['set-cookie'] || []; return sc.map((s) => s.split(';')[0]).join('; '); }
async function ipc(channel, args, cookie) { return req('POST', `/api/ipc/${encodeURIComponent(channel)}`, { body: { args }, cookie }); }

async function verifyWorkbenchInBrowser() {
  const { chromium } = require('playwright-core');
  const { findChromium } = require('../src/server/browser-shim');
  const browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    const capture=async name=>{
      if (!process.env.YUKE_VERIFY_SCREEN_DIR) return;
      const folder=process.env.YUKE_VERIFY_SCREEN_DIR;
      fs.mkdirSync(folder,{recursive:true});
      await page.screenshot({path:path.join(folder,name+'.png')});
      ok((await page.title()).includes('驭课 Harness 课研 2.0'),'产品标题 '+name);
    };
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
    async function checkBrand(selector) {
      const logo = page.locator(selector);
      await logo.waitFor({state:'visible'});
      const intact = await logo.evaluate(async img => {
        await img.decode();
        const rect = img.getBoundingClientRect();
        return rect.width > 90 && Math.abs(rect.width / rect.height - img.naturalWidth / img.naturalHeight) < .08;
      });
      ok(intact, '品牌横标已加载且保留原始比例 ' + selector);
    }
    await checkBrand('h1 img[alt="驭课 Harness 课研 2.0"]');
    await capture('login');
    await page.locator('#code').fill('YK-VERIFY-A');
    await page.locator('#go').click();
    // Single tenant sessions can restore the last opened course at login.
    const course = page.getByRole('button', { name: /门禁·广播专用课/ });
    const back = page.getByRole('button', { name: /我的课程/ });
    try {
      await course.or(back).first().waitFor({ state: 'visible', timeout: 18000 });
      if (await back.isVisible()) await back.click();
      await checkBrand('.yk-home-top .yk-brand-lockup');
      await capture('home');
      await course.click();
      await checkBrand('.v2-brand .yk-brand-lockup');
    } catch (error) {
      throw new Error(`课程列表未打开：${page.url()} · ${(await page.locator('body').innerText()).slice(0, 600)} · ${errors.join(' | ')}`, { cause: error });
    }
    await page.getByRole('button', { name: '课次制作', exact: true }).or(page.getByTestId('wb-tab-lesson')).first().click();
    await page.getByText('教学设计 · 按节课', { exact: true }).waitFor({ state: 'visible' });
    await capture('lesson');
    if(process.env.YUKE_VERIFY_SCREEN_DIR){
      await page.setViewportSize({width:390,height:844});
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('.yk-brand-lockup').first().waitFor();
      await page.getByText('正在加载课程资料与确认状态…',{exact:true}).waitFor({state:'hidden'});
      await page.getByRole('button',{name:'课次制作',exact:true}).or(page.getByTestId('wb-tab-lesson')).first().waitFor({state:'visible'});
      await page.getByTestId('wb-title').waitFor({state:'visible'});
      const bar=await page.locator('.wb-bar').boundingBox();
      const title=await page.getByTestId('wb-title').boundingBox();
      const area=await page.locator('.wb-work').boundingBox();
      const sizes=await page.getByText('教学设计 · 按节课',{exact:true}).evaluate(el=>{
        const chain=[];
        for(let n=el;n&&!n.matches('.wb-work');n=n.parentElement){
          const {x,width}=n.getBoundingClientRect();
          chain.push([n.className,x,width,getComputedStyle(n).minWidth,getComputedStyle(n).display]);
        }
        return chain;
      });
      console.log('Geometry',JSON.stringify(sizes));
      await capture('mobile-reopen');
      if(sizes.some(([,x,width])=>x+width>391)||!bar||!title||!area||bar.y+bar.height>title.y+1||area.width<350||area.x+area.width>391)
        throw Error('Mobile toolbar overlaps title or lesson is clipped '+JSON.stringify({bar,title,area}));
    }
    if (errors.length) throw new Error(errors.join(' | '));
    ok(true, 'Chromium 登录、打开已有课程并进入课次制作，正文可见且无未捕获异常');
  } finally {
    await browser.close();
  }
}

function msSrc0() { return fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/MaterialStage.jsx'), 'utf8'); }
async function main() {
  const PORT=await new Promise((resolve,reject)=>{
    const probe=require('node:net').createServer();
    probe.once('error',reject).listen(0,'127.0.0.1',()=>{
      const port=probe.address().port;
      probe.close(err=>err?reject(err):resolve(port));
    });
  });
  BASE=`http://127.0.0.1:${PORT}/yuke`;
  console.log(`[verify-web-server] data=${DATA} port=${PORT}`);
  // 预置两个邀请码
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT), YUKE_ADMIN_CODES: 'YK-VERIFY-ADMIN' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  const deadline = Date.now() + 60000;
  let health = null;
  while (Date.now() < deadline && child.exitCode===null) {
    try { const r = await req('GET', '/healthz'); if (r.status === 200) { health = r.json; break; } } catch (_) { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  try {
    if (!health) throw new Error(`测试服务未启动（exit=${child.exitCode}）：${logs.slice(-3000)}`);
    ok(health && health.ok, `healthz ok（${health ? health.handlers : '-'} handlers）`);
    ok(health && health.handlers > 200, 'handler 数 > 200（224 个 IPC 全部收进 map）');
    ok(health && /^[0-9a-f]{7,12}$/.test(String(health.commit || '')) && typeof health.startedAt === 'string', `healthz 带 commit（线上 SHA 证据，Codex P0-1；实际 ${health && health.commit}）与 startedAt`);
    ok(health && health.db === (process.env.YUKE_PG_URL ? 'pg' : 'json'), `healthz 带账本后端标识（批 1；期望 ${process.env.YUKE_PG_URL ? 'pg' : 'json'}，实际 ${health && health.db}）`);

    // 邀请码：直接写 invites.json（格式 { code: { name, quotaCNY, createdAt, disabled } }，与 server 同一数据根）
    const invPath = path.join(DATA, 'invites.json');
    const inv = fs.existsSync(invPath) ? JSON.parse(fs.readFileSync(invPath, 'utf8')) : {};
    const now = new Date().toISOString();
    inv['YK-VERIFY-A'] = { name: '甲', quotaCNY: 100, createdAt: now, disabled: false };
    inv['YK-VERIFY-B'] = { name: '乙', quotaCNY: 100, createdAt: now, disabled: false };
    fs.writeFileSync(invPath, JSON.stringify(inv, null, 2));

    const r401 = await ipc('notebook:getAll', [], '');
    ok(r401.status === 401, '未登录打 IPC → 401');
    const bad = await req('POST', '/api/login', { body: { code: 'YK-NOPE' } });
    ok(bad.status === 401 || (bad.json && bad.json.ok === false), '错误邀请码 → 拒绝');

    const la = await req('POST', '/api/login', { body: { code: 'YK-VERIFY-A' } });
    const ca = cookieOf(la);
    ok(la.status === 200 && la.json && la.json.ok && ca, '邀请码 A 登录成功，拿到 cookie');
    const me = await req('GET', '/api/me', { cookie: ca });
    ok(me.json && me.json.quota && me.json.quota.quota === 100 && me.json.quota.used === 0, '/api/me 配额 100 / 已用 0');

    const cr = await ipc('notebook:create', [{ name: '门禁·整洁代码之道', totalHours: 8, hoursPerSession: 2, school: '火炬职院', className: '光电2025' }], ca);
    const nbId = cr.json && cr.json.__result && cr.json.__result.data && cr.json.__result.data.id;
    ok(cr.json && cr.json.__result && cr.json.__result.success && nbId, 'notebook:create 成功（中文名走 JSON body）');
    const ga = await ipc('notebook:getAll', [], ca);
    const names = ((ga.json && ga.json.__result && ga.json.__result.data) || []).map((n) => n.name);
    ok(names.includes('门禁·整洁代码之道'), 'A 的 getAll 能看到自己的课（中文未乱码）');

    const lb = await req('POST', '/api/login', { body: { code: 'YK-VERIFY-B' } });
    const cb = cookieOf(lb);
    const gb = await ipc('notebook:getAll', [], cb);
    ok(gb.json && gb.json.__result && Array.isArray(gb.json.__result.data) && gb.json.__result.data.length === 0, 'B 的 getAll 为空（多租户隔离）');

    // 2026-09-08 学校预设：建 → 删 → 列表里没了（预设是账号级，B 看不到 A 的）
    const spMk = await ipc('v2:saveSchoolPreset', [{ name: '门禁删除校', shortName: '删校', termsPerYear: 2, weeksPerTerm: 18, sessionsPerWeek: 2, hoursPerSession: 2, minutesPerHour: 45 }], ca);
    const spId = spMk.json && spMk.json.__result && spMk.json.__result.success && spMk.json.__result.data.preset.id;
    ok(Boolean(spId), 'v2:saveSchoolPreset 建预设成功');
    const spB = await ipc('v2:listSchoolPresets', [], cb);
    ok(spB.json && spB.json.__result && !(spB.json.__result.data.presets || []).some((p) => p.id === spId), 'B 看不到 A 的学校预设（账号级隔离）');
    const spDel = await ipc('v2:deleteSchoolPreset', [{ id: spId }], ca);
    const spLs = await ipc('v2:listSchoolPresets', [], ca);
    ok(spDel.json && spDel.json.__result && spDel.json.__result.success && !(spLs.json.__result.data.presets || []).some((p) => p.id === spId), 'v2:deleteSchoolPreset 删后列表里没了');
    const spDel2 = await ipc('v2:deleteSchoolPreset', [{ id: spId }], ca);
    ok(spDel2.json && spDel2.json.__result && spDel2.json.__result.success === false && /不存在/.test(spDel2.json.__result.error || ''), '再删一次 → 预设不存在');

    // 2026-09-08 课件参考单独落库（老师「历史记录为 0」：此前只确认参考不生成课件 → 刷新即丢）
    const spr = await ipc('v2:savePptReferences', [{ notebookId: nbId, externalReferences: [{ _rid: 'r1', kind: 'text', purpose: 'style', filename: 'a.txt', content: 'x', digest: 'y', confirmed: true }, { _rid: 'r2', kind: 'image', purpose: 'imageStyle', filename: 'b.png', imageBase64: 'AAAA', imageFilePath: '/tmp/b.png', confirmed: false }] }], ca);
    const wfs = await ipc('workflow:getState', [nbId], ca);
    const savedRefs = (wfs.json && wfs.json.__result && wfs.json.__result.data && wfs.json.__result.data.pptExternalReferences) || [];
    ok(spr.json && spr.json.__result && spr.json.__result.success && savedRefs.length === 2 && savedRefs[0].confirmed === true && !('imageBase64' in savedRefs[1]) && savedRefs[1].imageFilePath === '/tmp/b.png', `课件参考单独落库：2 条回读、confirmed 保留、imageBase64 不入库（回读 ${savedRefs.length} 条）`);
    const sprBad = await ipc('v2:savePptReferences', [{ notebookId: nbId, externalReferences: 'x' }], ca);
    // 2026-09-08 老师「刷新后延迟严重」：课程本体揣着素材全文（1.1 MB）随 4 个读接口原样出站 → 出口带宽拖垮全部请求。
    //   断言：存 26 万字素材后，getById / getAll / 三个 stage data 都不带 text，体积 < 60KB；备课资料页专用通道仍能拿到全文。
    {
      const big = '光电传感器响应时间约两毫秒，机器视觉由镜头光源相机算法协同。'.repeat(9000);
      const crS = await ipc('notebook:create', [{ name: '门禁·瘦身专用课', totalHours: 4, hoursPerSession: 2 }], ca);
      const nbSlim = crS.json && crS.json.__result && crS.json.__result.data && crS.json.__result.data.id;   // 单独一门课：素材索引单的用量不污染下面的用量汇总断言
      const sv = await ipc('v2:saveCourseMaterials', [{ notebookId: nbSlim, materials: [{ id: 'm1', name: '大纲.md', kind: '专业教学进程表', text: big.slice(0, 4554) }, { id: 'm2', name: '教材.md', kind: '其他', text: big, segments: Array.from({ length: 3000 }, (_, i) => ({ i, text: big.slice(i * 90, i * 90 + 90) })) }] }], ca);
      const sizes = {};
      for (const [k, ch, args] of [['getById', 'notebook:getById', [nbSlim]], ['getAll', 'notebook:getAll', []], ['lecture', 'v2:getLectureStageData', [nbSlim]], ['ppt', 'v2:getPptStageData', [nbSlim]], ['video', 'v2:getVideoStageData', [nbSlim]]]) { const r = await ipc(ch, args, ca); sizes[k] = r.buf.length; }
      const gb = await ipc('notebook:getById', [nbSlim], ca);
      const cm = gb.json && gb.json.__result && gb.json.__result.data && gb.json.__result.data.courseMaterials;
      ok(sv.json && sv.json.__result && sv.json.__result.success && Object.values(sizes).every((b) => b < 60 * 1024) && Array.isArray(cm) && cm.length === 2 && !('text' in cm[1]) && cm[1].chars === big.length && cm[1].textOmitted === true && !('segments' in cm[1]) && cm[1].segmentCount === 3000, `课程对象瘦身：存 ${big.length} 字素材后 5 个读接口都 < 60KB（${Object.entries(sizes).map(([k, b]) => k + '=' + Math.round(b / 1024) + 'KB').join(' ')}），courseMaterials 只留 chars`);
      const cc = await ipc('v2:getCourseContext', [{ notebookId: nbSlim }], ca);
      const mats = cc.json && cc.json.__result && cc.json.__result.data && cc.json.__result.data.materials;
      ok(Array.isArray(mats) && mats.length === 2 && String(mats[1].text || '').length === big.length && !('segments' in mats[1]) && cc.buf.length < 1024 * 1024, `备课资料页专用通道 v2:getCourseContext 仍返回全文（编辑用）但不带 segments（${Math.round(cc.buf.length / 1024)}KB）`);
    }
    ok(sprBad.json && sprBad.json.__result && sprBad.json.__result.success === false, '课件参考落库：非数组拒绝');

    const ws = await ipc('v2:getWorkspaceRoot', [], ca);
    const root = ws.json && ws.json.__result && ws.json.__result.data && ws.json.__result.data.root;
    ok(root && path.resolve(root).startsWith(path.resolve(DATA, 'users', 'YK-VERIFY-A')), `workspaceRoot 落在本用户目录（${root}）`);

    // docx：用 docx 库现场造一个最小文档，零外部依赖（docx 已是项目依赖）
    let b64 = '';
    try {
      const { Document, Packer, Paragraph } = require('docx');
      const paras = ['驭课门禁文档 · 整洁代码之道 课程标准', '课程目标：理解命名、函数、注释三条整洁原则，能对五十行以内的函数做重构。', '第一章 命名的艺术（2 学时）；第二章 函数要短小（2 学时）；第三章 注释与格式（2 学时）；第四章 综合重构实训（2 学时）。', '考核：平时 40% + 实训 30% + 期末 30%。'];
      const doc = new Document({ sections: [{ children: paras.map((t) => new Paragraph(t)) }] });
      b64 = (await Packer.toBuffer(doc)).toString('base64');
    } catch (e) { console.log('  (docx 库不可用，跳过解析用例)', e.message); }
    if (b64) {
      const rd = await ipc('system:readDocxContent', [{ base64: b64, filename: 't.docx', maxChars: 500 }], ca);
      const txt = rd.json && rd.json.__result && rd.json.__result.data && rd.json.__result.data.text; if (process.env.VERBOSE) console.log('    docx resp:', JSON.stringify(rd.json).slice(0, 300));
      ok(typeof txt === 'string' && txt.includes('整洁代码之道'), 'system:readDocxContent base64 → 文字（素材上传链路）');
    }

    // SSE
    const got = [];
    await new Promise((resolve) => {
      const r = http.request(`${BASE}/api/events`, { headers: { Cookie: ca } }, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (process.env.VERBOSE) console.log('    sse chunk:', JSON.stringify(chunk).slice(0, 200)); const m = chunk.match(/event: ([^\n]+)\ndata: ([^\n]+)/g); if (m) m.forEach((x) => got.push(x.split('\n')[0].slice(7))); });
        setTimeout(async () => { await ipc('workflow:setStage', [{ notebookId: nbId, stage: 'schedule' }], ca); setTimeout(() => { r.destroy(); resolve(); }, 800); }, 300);
      });
      r.on('error', () => resolve());
      r.end();
    });
    ok(got.includes('v2:invalidate'), `SSE 收到 v2:invalidate（${got.join(',') || '无'}）`);

    // 2026-09-30 桌面版删除第 2 批：index.js 的主窗口缩成"隐藏广播窗口"——它是 v2:invalidate 推到浏览器的唯一通路
    //   （shim 只把带 preload 的窗口放进广播名单）。以后谁删了它，推送会静默消失、页面不再自动刷新。
    //   真路径：A、B 两个租户各开一条 SSE → A 在单独一门课里保存并**确认**一份进度表产物 → A 收到带该课 notebookId 的
    //   v2:invalidate，B 一条都收不到。浏览器侧"收到后下游面板真的刷新"由 verify-ui-seeded-v49 真点覆盖。
    {
      const openSse = (cookie) => {
        const evs = [];
        const r = http.request(`${BASE}/api/events`, { headers: { Cookie: cookie } }, (res) => {
          res.setEncoding('utf8');
          let buf = '';
          res.on('data', (chunk) => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2);
              const ev = (block.match(/^event: (.+)$/m) || [])[1];
              const data = (block.match(/^data: (.+)$/m) || [])[1];
              if (ev) { let d = null; try { d = JSON.parse(data); } catch (_) { /* ignore */ } evs.push({ ev, d }); }
            }
          });
        });
        r.on('error', () => {});
        r.end();
        return { evs, close: () => r.destroy() };
      };
      const crI = await ipc('notebook:create', [{ name: '门禁·广播专用课', totalHours: 4, hoursPerSession: 2 }], ca);
      const nbInv = crI.json && crI.json.__result && crI.json.__result.data && crI.json.__result.data.id;
      const sch = await ipc('v2:saveSchedule', [{ notebookId: nbInv, schedule: { header: { totalHours: 4, hoursPerSession: 2, courseName: '门禁·广播专用课' }, schedule: [{ week: 1, session: 1, content: '命名的艺术', hours: 2, chapter: '1', chapterTitle: '第一章' }, { week: 2, session: 2, content: '函数要短小', hours: 2, chapter: '1', chapterTitle: '第一章' }] } }], ca);
      const schData = sch.json && sch.json.__result && sch.json.__result.data;
      const schArtId = Number((schData && (schData.artifactId || (schData.artifact && schData.artifact.id))) || 0);
      const sa = openSse(ca); const sb = openSse(cb);
      await new Promise((r) => setTimeout(r, 500));
      const cf = await ipc('v2:confirmSchedule', [{ notebookId: nbInv, artifactId: schArtId }], ca);
      await new Promise((r) => setTimeout(r, 1000));
      sa.close(); sb.close();
      const aInv = sa.evs.filter((e) => e.ev === 'v2:invalidate' && e.d && Number(e.d.notebookId) === Number(nbInv));
      ok(Boolean(nbInv) && schArtId > 0 && cf.json && cf.json.__result && cf.json.__result.success && aInv.length >= 1,
        `确认进度表产物 → 本租户 SSE 收到 v2:invalidate（notebookId=${nbInv}，${aInv.length} 条：${aInv.map((e) => e.d.type).join(',') || '无'}）——隐藏广播窗口在岗`);
      ok(!sb.evs.some((e) => e.ev === 'v2:invalidate'), `别的租户 SSE 收不到这次确认的失效事件（B 收到 ${sb.evs.filter((e) => e.ev === 'v2:invalidate').length} 条）`);
      const aConf1 = aInv.filter((e) => e.d.type === 'stage.confirmed');
      ok(aConf1.length === 1 && aConf1[0].d.stage === 'schedule', `首次确认进度表：「确认完成」失效事件恰好 1 条（stage.confirmed，实测 ${aConf1.length} 条），不随解锁环节数重复`);

      // 2026-09-30 存量缺陷修复：**重新**确认进度表（没有新解锁环节）以前一条 v2:invalidate 都不发——syncWorkflowStageAvailability
      //   只在新解锁时发事件，别的标签页 / 课程会话里下游「需重看」要手动刷新才出现。现在确认类 handler 落库完成后经
      //   v2/confirm-invalidate.js 恰好发一次 stage.confirmed。真路径：A、B 各开 SSE → A 重新确认同一份进度表 → A 收到
      //   带本课 notebookId 的 v2:invalidate（且不含 stage.unlocked——证明确实"无新解锁"），B 零条。
      const sa2 = openSse(ca); const sb2 = openSse(cb);
      await new Promise((r) => setTimeout(r, 500));
      const cf2 = await ipc('v2:confirmSchedule', [{ notebookId: nbInv, artifactId: schArtId }], ca);
      await new Promise((r) => setTimeout(r, 1000));
      sa2.close(); sb2.close();
      const aInv2 = sa2.evs.filter((e) => e.ev === 'v2:invalidate' && e.d && Number(e.d.notebookId) === Number(nbInv));
      const aConf2 = aInv2.filter((e) => e.d.type === 'stage.confirmed');
      ok(cf2.json && cf2.json.__result && cf2.json.__result.success && !aInv2.some((e) => e.d.type === 'stage.unlocked') && aConf2.length === 1,
        `重新确认进度表（无新解锁）→ 本租户 SSE 恰好收到 1 条 stage.confirmed 失效事件（notebookId=${nbInv}；全部：${aInv2.map((e) => e.d.type).join(',') || '无'}）`);
      ok(!sb2.evs.some((e) => e.ev === 'v2:invalidate'), `重新确认进度表 → 别的租户 SSE 收不到（B 收到 ${sb2.evs.filter((e) => e.ev === 'v2:invalidate').length} 条）`);
      await ipc('v2:saveDesign',[{notebookId:nbInv,design:{lessonMeta:{lessonNumber:1,topic:'命名的艺术'},keyPoints:['辨认命名约束与实际任务']}}],ca);
      const scoped=await ipc('v2:stageUnitRead',[{notebookId:nbInv,stage:'design',lessonNumber:1}],ca);
      const row=scoped.json?.__result?.data?.lessons?.[0];if(!row?.artifactId)throw Error('四环节测试缺教学设计');
      const scA=openSse(ca),scB=openSse(cb);await new Promise(r=>setTimeout(r,500));
      const confirmed=await ipc('v2:stageUnitConfirm',[{notebookId:nbInv,stage:'design',lessonNumber:1,artifactId:row.artifactId,version:row.version,sourceVersion:row.sourceVersion}],ca);
      await new Promise(r=>setTimeout(r,1000));scA.close();scB.close();
      const confirmedHere=scA.evs.filter(e=>e.ev==='v2:invalidate' && e.d?.type==='stage.confirmed' && e.d?.stage==='design' && Number(e.d.notebookId)===Number(nbInv));
      ok(confirmed.json?.__result?.success && confirmedHere.length===1 && !scB.evs.some(e=>e.ev==='v2:invalidate'),
        `逐节工作台委托原教学设计确认：本账号恰好发一条完成事件，其他账号零条；实测 ${confirmedHere.length} 条`);
    }

    // 静态：确认类 handler 全部挂上失效广播，且每个恰好一处（避免同一次确认重复发）
    //   runStageAction 包着的两个（confirmPptStage / confirmLectureStage）由 task-runtime 在动作体完成后发 operation.completed，不再重复发。
    {
      const ipcDir = path.join(ROOT, 'src', 'main', 'ipc');
      const files = [];
      const walkIpc = (d) => { for (const ent of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, ent.name); if (ent.isDirectory()) walkIpc(p); else if (ent.name.endsWith('.handlers.js')) files.push(p); } };
      walkIpc(ipcDir);
      const VIA_RUNTIME = new Set(['v2:confirmPptStage', 'v2:confirmLectureStage']);
      const bad = []; const covered = [];
      for (const f of files) {
        const src = fs.readFileSync(f, 'utf8');
        const re = /ipcMain\.handle\('([^']+)'/g; const marks = []; let m;
        while ((m = re.exec(src))) marks.push({ ch: m[1], at: m.index });
        marks.forEach((mk, i) => {
          if (!/^v2:(confirm[A-Z]\w*|\w+Confirm)$/.test(mk.ch)) return;   // 确认类：v2:confirmXxx / v2:xxxConfirm（listConfirmedXxx 等读接口不算）
          const body = src.slice(mk.at, i + 1 < marks.length ? marks[i + 1].at : src.length);
          const n = (body.match(/emitConfirmInvalidate\(/g) || []).length;
          if(mk.ch==='v2:stageUnitConfirm'){
            const delegated=fs.readFileSync(path.join(ROOT,'src/main/services/stage-unit-review.service.js'),'utf8');
            if(n!==0 || !body.includes('units.confirmStageUnit') || !['v2:confirmDesign','v2:lessonConfirm','v2:quizConfirm','v2:homeworkConfirm'].every(ch=>delegated.includes(ch)))
              bad.push(mk.ch+'(委托链异常)');
            else covered.push(mk.ch+'·delegated');
            return;
          }
          if (mk.ch === 'v2:confirmTeacherConversation') {
            const delegated = fs.readFileSync(path.join(ROOT, 'src/main/services/teacher-conversation.service.js'), 'utf8');
            const prep = /'prep\.confirm': async[\s\S]*?await call\('v2:confirmCourseContext'/.test(delegated);
            const blueprint = /'blueprint\.confirm': async[\s\S]*?await call\('v2:confirmSchedule'/.test(delegated);
            if (n !== 0 || !body.includes('wrap(conversation.confirm)') || !prep || !blueprint) bad.push(mk.ch + '(委托链异常)');
            else covered.push(mk.ch + '·delegated');
            return;
          }
          if (VIA_RUNTIME.has(mk.ch)) { if (n !== 0 || !/v2Runtime\.confirm/.test(body)) bad.push(`${mk.ch}(runtime:${n})`); else covered.push(mk.ch + '·runtime'); return; }
          if (n !== 1) bad.push(`${mk.ch}(${n})`); else covered.push(mk.ch);
        });
      }
      ok(covered.length >= 13 && bad.length === 0, `确认类 handler 都在落库后发一次失效事件（${covered.length} 个${bad.length ? '；不合格：' + bad.join('、') : ''}）`);
      const trSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'v2', 'task-runtime.js'), 'utf8');
      ok(/const value = await action\(operation\);[\s\S]*?publish\('operation\.completed'/.test(trSrc), 'runStageAction 白名单成立的前提：task-runtime 在动作体完成之后才发 operation.completed');
    }

    const forb = await req('GET', `/files?p=${encodeURIComponent(path.join(DATA, 'invites.json'))}`, { cookie: ca });
    ok(forb.status === 403, '/files 越权读用户目录外文件 → 403');

    // 大文件货运通道 + 路径越权闸（2026-08-24 W1）
    if (b64) {
      const upBuf = Buffer.from(b64, 'base64');
      const upRes = await req('POST', '/api/upload?name=' + encodeURIComponent('门禁大文件.docx'), { body: upBuf, cookie: ca });
      const upPath = upRes.json && upRes.json.path;
      ok(upRes.status === 200 && !!upPath, '/api/upload 流式上传成功（大文件货运通道）');
      const rdUp = await ipc('system:readDocxContent', [{ filePath: upPath, filename: '门禁大文件.docx', maxChars: 500 }], ca);
      ok(!!(rdUp.json && rdUp.json.__result && rdUp.json.__result.data && /整洁代码之道/.test(rdUp.json.__result.data.text || '')), '上传件按服务器路径解析成功（与桌面版同一条解析链）');
      const steal = await ipc('system:readDocxContent', [{ filePath: invPath, filename: 'x.docx' }], cb);
      const sr = steal.json && steal.json.__result;
      ok(!!(sr && sr.success === false && /越权/.test(sr.error || '')), '按路径越权读用户目录外文件 → 文件闸拦截（Web 独有安全闸）');
    }
    const help = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/HelpPanel.jsx'), 'utf8');
    ok(/IS_WEB/.test(help) && /邀请码/.test(help) && /备课空间/.test(help), '帮助中心双模式：Web 口径（邀请码/额度）+ 流程含 ⓪ 备课空间');
    const fing = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/file-ingest.js'), 'utf8');
    ok(/api\/upload/.test(fing) && /__YUKE_WEB__/.test(fing), '前端 >20MB 分支：Web 下自动走 /api/upload（桌面路径逻辑未动）');

    // 管理面（2026-08-24 拍板①）：普通邀请码 403；管理员码能拿 status；晨报状态所有登录用户可查
    const admA = await req('GET', '/api/admin/status', { cookie: ca });
    ok(admA.status === 403, '普通邀请码访问管理端点 → 403');
    // YK-VERIFY-ADMIN 在 spawn env 的 YUKE_ADMIN_CODES 里（见下方 spawn 处）
    const invAll = JSON.parse(fs.readFileSync(invPath, 'utf8'));
    invAll['YK-VERIFY-ADMIN'] = { name: '管理员', quotaCNY: 100, createdAt: now, disabled: false };
    fs.writeFileSync(invPath, JSON.stringify(invAll, null, 2));
    const lAdm = await req('POST', '/api/login', { body: { code: 'YK-VERIFY-ADMIN' } });
    const cAdm = cookieOf(lAdm);
    const admB = await req('GET', '/api/admin/status', { cookie: cAdm });
    ok(admB.status === 200 && admB.json && admB.json.healthz, '管理员码拿到 /api/admin/status（含 healthz/head/deploy 信息）');
    ok(admB.json.storage?.freshness === 'unknown', '管理员空间摘要：缺报告明确未知');
    const storageDir = path.join(DATA, 'reports', 'storage'); fs.mkdirSync(storageDir, { recursive: true });
    fs.writeFileSync(path.join(storageDir, 'guard-latest.json'), JSON.stringify({ at: new Date().toISOString(), status: 'blocked', freeAfterBytes: 6 * 1024 ** 3, protected: ['/secret/path'], reason: 'private reason' }));
    const storageAdm = await req('GET', '/api/admin/status', { cookie: cAdm });
    ok(storageAdm.json.storage?.level === 'danger' && storageAdm.json.storage?.belowReserve && !JSON.stringify(storageAdm.json.storage).includes('secret'), '管理员空间低于10GiB告警且不返回路径');
    const storagePublic = await req('GET', '/healthz');
    ok(!Object.hasOwn(storagePublic.json || {}, 'storage'), '公共healthz不暴露空间报告');
    const zero = await req('POST', '/api/admin/invite', { cookie: cAdm, body: { name: '独立计量测试', quotaCNY: 0 } });
    ok(zero.status === 200 && zero.json.quotaCNY === 0, '零余额建号不赠送默认额度');
    const zeroLogin = await req('POST', '/api/login', { body: { code: zero.json.code } });
    const zeroCookie = cookieOf(zeroLogin);
    const zeroMe = await req('GET', '/api/me', { cookie: zeroCookie });
    ok(zeroMe.json.quota.quota === 0 && zeroMe.json.quota.exceeded && !zeroMe.json.quota.unlimited, '零余额普通账号保持限额');
    const zeroAdmin = await req('GET', '/api/admin/status', { cookie: zeroCookie });
    ok(zeroAdmin.status === 403, '独立测试账号无管理员权限');
    const recharge = await req('POST', '/api/admin/invite', { cookie: cAdm, body: { name: '测试充值凭证', quotaCNY: 10, accountId: zero.json.code } });
    const chargedMe = await req('GET', '/api/me', { cookie: zeroCookie });
    ok(recharge.status === 200 && chargedMe.json.quota.quota === 10 && chargedMe.json.quota.used === 0, '充值仅增加目标账号额度，原登录即时生效');
    for (const invalid of [-1, 'not-a-number', null, '']) {
      const rejected = await req('POST', '/api/admin/invite', { cookie: cAdm, body: { name: '无效充值', quotaCNY: invalid } });
      ok(rejected.status === 400, `拒绝无效额度 ${String(invalid)}`);
    }
    const admLog = await req('GET', '/api/admin/logs?unit=caddy;rm -rf /', { cookie: cAdm });
    ok(admLog.status === 400, '日志单元名不在白名单（含注入尝试）→ 400');
    const status = await req('GET', '/api/morning/status', { cookie: ca });
    const seen = await req('POST', '/api/morning/seen', { cookie: ca });
    const legacy = await req('GET', '/morning', { cookie: ca });
    ok(status.status === 410 && status.json?.latest === null && seen.status === 410 && legacy.status === 410,
      '晨报状态、已读接口和列表均已退役');

    // P1 用量归因（2026-08-24）：伪造两笔带归因的账 → 汇总端点按课程过滤、按环节聚合
    const uFile = path.join(DATA, 'users', 'YK-VERIFY-A', 'usage.jsonl');
    fs.appendFileSync(uFile,
      JSON.stringify({ at: now, kind: 'text', channel: 'v2:generateSchedule', notebookId: nbId, tokensIn: 100, tokensOut: 50, cny: 0.01 }) + '\n'
      + JSON.stringify({ at: now, kind: 'text', channel: 'v2:lessonGenerateFormal', notebookId: 999999, tokensIn: 999, tokensOut: 999, cny: 9.99 }) + '\n');
    const sum = await req('GET', `/api/usage/summary?notebookId=${nbId}`, { cookie: ca });
    const sj = sum.json || {};
    ok(sum.status === 200 && sj.total && sj.total.calls === 1 && Math.abs(sj.total.cny - 0.01) < 1e-9, '用量汇总按课程过滤（别的课的 ¥9.99 没混进来）');
    // 2026-09-08 增量缓存：追加一行后再查，计数随之 +1（只读新追加的字节，不重读整本）；半行不算
    fs.appendFileSync(uFile, JSON.stringify({ at: now, kind: 'text', channel: 'v2:generateDesign', notebookId: nbId, tokensIn: 10, tokensOut: 5, cny: 0.02 }) + '\n' + '{"half":');
    const sum2 = await req('GET', `/api/usage/summary?notebookId=${nbId}`, { cookie: ca });
    const sj2 = sum2.json;
    ok(sj2 && sj2.total && sj2.total.calls === 2 && Math.abs(sj2.total.cny - 0.03) < 1e-9 && sj2.byStage['教学设计'] && sj2.byStage['教学设计'].calls === 1, `用量汇总增量读取：追加后 calls=${sj2 && sj2.total && sj2.total.calls}（半行不计）`);
    ok(/Promise\.race\(\[fetchUsageSummary\(notebookId\), new Promise\(\(r\) => setTimeout\(\(\) => r\(null\), 3000\)\)\]\)/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/BatchLessonPanel.jsx'), 'utf8')), '批量开始最多等用量基线 3 秒，等不到照跑（不再卡在起跑线）');
    ok(!!(sj.byStage && sj.byStage['进度表'] && sj.byStage['进度表'].tokensIn === 100), 'channel → 环节归因正确（v2:generateSchedule → 进度表）');
    ok(!!(sj.quota && sj.quota.quota === 100), '汇总带配额（账单条"余额"数据源）');
    // 管理员不限额（管理员用量照记、额度不拦）
    const meAdm = await req('GET', '/api/me', { cookie: cAdm });
    ok(!!(meAdm.json && meAdm.json.quota && meAdm.json.quota.unlimited === true && meAdm.json.quota.remaining === null), '管理员 /api/me 显示不限额（quota.unlimited）');
    const srv = fs.readFileSync(path.join(ROOT, 'src/server/server.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'src/server/boot.js'), 'utf8');   // 批 2：钩子段抽到 boot.js
    ok(/ADMIN_CODES\.has\(u\)\) return;/.test(srv) && /key4/.test(srv), '配额闸对管理员放行 + 记账不落明文 apiKey（只留末 4 位）');
    // ── 批 2 · 任务台走 HTTP 全链：登记即回单号 → 按单号轮询到终态 → 列表 → healthz 看得到 Worker ──
    {
      const t0 = Date.now();
      const enq = await req('POST', '/api/ipc/' + encodeURIComponent('v2:lessonGenerateDraft'), { body: { args: [{ notebookId: 0, lessonMeta: { lessonNumber: 1 } }] }, cookie: ca });
      const jb = enq.json && enq.json.__job;
      ok(enq.status === 200 && jb && jb.id > 0 && jb.status === 'queued' && Date.now() - t0 < 3000, `任务通道登记即回单号（#${jb && jb.id}，${Date.now() - t0}ms，不在请求里跑 AI）`);
      let fin = null;
      for (let i = 0; i < 80 && !fin; i++) { const g = await req('GET', '/api/jobs/' + (jb && jb.id), { cookie: ca }); const j = g.json && g.json.job; if (j && ['done', 'failed', 'cancelled'].includes(j.status)) fin = j; else await new Promise((r) => setTimeout(r, 250)); }
      ok(fin && fin.status === 'done' && fin.result && fin.result.success === false && /notebookId 无效/.test(fin.result.error || ''), `Worker 领单跑了真 handler，业务失败原样进 result（${fin && fin.result && fin.result.error}）`);
      const other = await req('GET', '/api/jobs/' + (jb && jb.id), { cookie: cAdm });
      ok(other.status === 404, '别的账号按单号看不到（租户隔离）');
      const lst = await req('GET', '/api/jobs?limit=10', { cookie: ca });
      ok(lst.json && Array.isArray(lst.json.jobs) && lst.json.jobs.some((j) => jb && j.id === jb.id), '任务列表里有这张单（刷新/重登后接着看的数据源）');
      // 2026-09-08 线上真凶：列表把完整 result / payload 带出（4.1 MB / 48 s 占满 0.5 Mbps 出口）。列表只给摘要，完整结果走单号
      const inList = lst.json.jobs.find((j) => jb && j.id === jb.id);
      ok(inList && inList.payload === null && inList.checkpoint === null && (inList.result === null || (inList.result._slim === true && inList.result.success === false && /notebookId 无效/.test(inList.result.error || '') && Object.keys(inList.result).length <= 3)), `任务列表只带摘要：payload/checkpoint 不出、result 只留 success/error（${JSON.stringify(inList && inList.result)}）`);
      ok(fin && fin.payload && typeof fin.payload === 'object' && fin.result && !('_slim' in fin.result), '按单号取仍是完整 result / payload（等单的人要用）');
      ok(/data-yk-shell'\)==='wb'\)\{clearTimeout\(timer\);timer=setTimeout\(tick,60000\);return;\}/.test(fs.readFileSync(path.join(ROOT, 'src/server/server.js'), 'utf8')), '旧壳浮标在新壳下不再轮询任务列表（藏起来也不该每 15 s 拉一次）');
      const hz = await req('GET', '/healthz');
      ok(hz.json && hz.json.jobs && hz.json.jobs.workerMode === 'inprocess' && Array.isArray(hz.json.jobs.workersAlive) && hz.json.jobs.workersAlive.length >= 1, `healthz 报任务台：workerMode=${hz.json && hz.json.jobs && hz.json.jobs.workerMode}，活 Worker ${hz.json && hz.json.jobs && hz.json.jobs.workersAlive ? hz.json.jobs.workersAlive.length : '-'}`);
      // 批 3：所有调 AI 的通道都进任务台（清单由脚本扫出）；目标直达在 handler 里自己登记单
      ok(hz.json && hz.json.jobs && Array.isArray(hz.json.jobs.channels) && hz.json.jobs.channels.length >= 40 && hz.json.jobs.channels.includes('v2:generatePptPageCandidates') && hz.json.jobs.channels.includes('v2:generateSchedule') && !hz.json.jobs.channels.includes('v2:autoPathStart'), `任务台通道 ${hz.json && hz.json.jobs && hz.json.jobs.channels ? hz.json.jobs.channels.length : '-'} 个（含配图/进度表；目标直达不经 HTTP 层）`);
      const sch = await req('POST', '/api/ipc/' + encodeURIComponent('v2:generateSchedule'), { body: { args: [{ notebookId: 0 }] }, cookie: ca });
      ok(sch.json && sch.json.__job && sch.json.__job.id > 0, '进度表生成也是登记即回单号');
      const apBad = await req('POST', '/api/ipc/' + encodeURIComponent('v2:autoPathStart'), { body: { args: [{ notebookId: 0, target: 'ppt' }] }, cookie: ca });
      ok(apBad.json && apBad.json.__result && apBad.json.__result.success === false && /notebookId 无效/.test(apBad.json.__result.error || ''), '目标直达前置检查仍在 API 进程内联完成（坏参数立刻回错，不占 Worker）');
      const apSt = await req('POST', '/api/ipc/' + encodeURIComponent('v2:autoPathStatus'), { body: { args: [{ notebookId: 424242 }] }, cookie: ca });
      ok(apSt.json && apSt.json.__result && apSt.json.__result.success && apSt.json.__result.data && apSt.json.__result.data.status === 'idle', '没有单的课，目标直达状态 = idle（从 jobs 表读）');
      // ── 批 5 · 账号：新码挂到已有账号 → 登录落同一租户、看到同一批课、额度累加；挂到不存在的账号 → 拒绝
      const mkB = await req('POST', '/api/admin/invite', { body: { name: '换码老师', quotaCNY: 50, accountId: 'YK-VERIFY-A' }, cookie: cAdm });
      ok(mkB.status === 200 && mkB.json && /^YK-/.test(mkB.json.code || '') && mkB.json.accountId === 'YK-VERIFY-A' && mkB.json.userId === 'YK-VERIFY-A', `管理面建码可挂账号（${mkB.json && mkB.json.code} → YK-VERIFY-A）`);
      const lB = await req('POST', '/api/login', { body: { code: mkB.json && mkB.json.code } });
      const cB = cookieOf(lB);
      ok(lB.status === 200 && lB.json && lB.json.userId === 'YK-VERIFY-A', '新码登录后 userId = 老账号（同一租户）');
      const meB = await req('GET', '/api/me', { cookie: cB });
      ok(meB.json && meB.json.userId === 'YK-VERIFY-A' && meB.json.quota && meB.json.quota.quota === 150 && Array.isArray(meB.json.codes) && meB.json.codes.length === 2, `额度累加：100 + 50 = ${meB.json && meB.json.quota && meB.json.quota.quota}，名下 ${meB.json && meB.json.codes && meB.json.codes.length} 个码`);
      const nbsB = await req('POST', '/api/ipc/' + encodeURIComponent('notebook:getAll'), { body: { args: [] }, cookie: cB });
      const listB = nbsB.json && nbsB.json.__result && (nbsB.json.__result.data || nbsB.json.__result);
      ok(Array.isArray(listB) && listB.some((n) => Number(n.id) === Number(nbId)), '换码后看到老账号的课（不丢课）');
      const mkBad = await req('POST', '/api/admin/invite', { body: { name: 'x', quotaCNY: 10, accountId: 'YK-NOBODY' }, cookie: cAdm });
      ok(mkBad.status === 400 && /不存在/.test((mkBad.json && mkBad.json.__error) || ''), '挂到不存在的账号 → 400 拒绝');
      const invs = await req('GET', '/api/admin/invites', { cookie: cAdm });
      ok(invs.json && Array.isArray(invs.json.invites || invs.json) && (invs.json.invites || invs.json).some((r) => r.accountId === 'YK-VERIFY-A'), '管理面码清单显示挂靠账号');
      const br = await req('GET', '/api-bridge.js');
      const brText = br.buf ? br.buf.toString('utf8') : '';
      ok(br.status === 200 && /function waitJob/.test(brText) && /__job/.test(brText), '浏览器桥会按单号轮询到终态（api.xxx() 返回形状不变）');
      ok(/__yukeJobPill/.test(brText) && /api\/jobs\?limit=20/.test(brText) && /job:update/.test(brText), '浏览器桥带后台任务浮标（切走/刷新后仍看得见在跑的单，跑完提示刷新；订阅 job:update）');
    }

    // trace 全链路追踪（2026-08-24 AI 工程上线检查第⑤条）
    {
      const trace = require(path.join(ROOT, 'src/main/api/trace'));
      // 纯函数：摘要与指纹
      const long = 'A'.repeat(1000);
      const dg = trace.digest(long);
      ok(dg.length < long.length && /省略 \d+ 字/.test(dg), 'trace 摘要：长文本取首尾 + 标注省略字数（不落全文）');
      ok(trace.digest('短文本') === '短文本', 'trace 摘要：短文本原样保留');
      ok(/^[0-9a-f]{8}$/.test(trace.sha8('x')) && trace.sha8('a') !== trace.sha8('b'), 'trace 指纹：8 位 sha256，内容不同则不同');
      // 咽喉接线：成功与失败都记 + 永不影响业务
      const ru = fs.readFileSync(path.join(ROOT, 'src/main/api/request-utils.js'), 'utf8');
      ok(/ok: true, kind: _kind/.test(ru) && /ok: false, kind: _kind/.test(ru), 'trace 接在 AI 调用单一咽喉上：成功与失败都记');
      ok((ru.match(/require\('\.\/trace'\)\.record/g) || []).length === 2 && /catch \(_\) \{ \/\* trace 永不影响业务/.test(ru), 'trace 调用被 try/catch 包裹（故障不影响生成）');
      const tr = fs.readFileSync(path.join(ROOT, 'src/main/api/trace.js'), 'utf8');
      ok(/app\.getPath\('userData'\)/.test(tr), 'trace 落盘走 app.getPath(userData)：Web 版经 shim 自动按用户隔离');
      ok(/MAX_BYTES/.test(tr) && /rotateIfNeeded/.test(tr), 'trace 文件有体积上限与轮转（防无限增长）');
    }
    // trace 管理端点：普通码 403、管理员可回放、非管理员拿不到别人数据
    const trA = await req('GET', '/api/admin/trace?n=5', { cookie: ca });
    ok(trA.status === 403, 'trace 回放端点对普通邀请码 403');
    const trB = await req('GET', '/api/admin/trace?n=5', { cookie: cAdm });
    ok(trB.status === 200 && Array.isArray(trB.json && trB.json.rows), '管理员可回放 trace（rows 数组）');

    for (const [method, route] of [['GET', '/state'], ['POST', '/pause'], ['POST', '/resume'], ['POST', '']]) {
      const retired = await req(method, '/api/admin/nightly' + route, { cookie: cAdm });
      ok(retired.status === 410, '旧夜巡入口已退役 ' + method + ' ' + route);
    }
    const evaluation = await req('GET', '/api/admin/evaluation/latest', { cookie: cAdm });
    ok(evaluation.status === 200, '评测记录入口可用');
    const nrSrc = fs.readFileSync(path.join(ROOT, 'scripts/deploy/nightly-report.js'), 'utf8');
    ok(/nightly-paused\.flag/.test(nrSrc) && !/process\.env\.YUKE_NIGHTLY_FORCE/.test(nrSrc), '定时入口遵守暂停，不允许环境变量强制绕过');
    ok(/morning-\$\{TODAY\}\.T\$\{?/.test(nrSrc) || /\.T\$\{hhmmss\}/.test(nrSrc), '晨报落盘前先归档同日旧报（防同名覆盖丢 SPC 证据）');

    // ── 2026-09-30 部署准备：课程会话试点开关网页化（照 credit-meter 先例）——真实 HTTP 往返 ──
    const fpA = await req('GET', '/api/admin/flow-pilot', { cookie: ca });
    const fpA2 = await req('POST', '/api/admin/flow-pilot', { cookie: ca, body: { all: true } });
    const pilotFile = path.join(DATA, 'flow-pilot.json');
    ok(fpA.status === 403 && fpA2.status === 403 && !fs.existsSync(pilotFile), '试点开关：普通邀请码 GET / POST /api/admin/flow-pilot → 403，且不写标记文件');
    const envPilotSet = Boolean(String(process.env.YUKE_FLOW_PILOT || '').trim());
    const fp0 = await req('GET', '/api/admin/flow-pilot', { cookie: cAdm });
    const fp1 = await req('POST', '/api/admin/flow-pilot', { cookie: cAdm, body: { tenants: ['YK-VERIFY-A', 'YK-VERIFY-A', ''] } });
    const fpDisk = fs.existsSync(pilotFile) ? JSON.parse(fs.readFileSync(pilotFile, 'utf8')) : null;
    ok(fp0.status === 200 && fp0.json && fp0.json.flag && fp0.json.flag.exists === false && fp1.status === 200 && fpDisk && JSON.stringify(fpDisk.tenants) === '["YK-VERIFY-A"]' && fpDisk.by === 'YK-VERIFY-ADMIN' && fp1.json.source === (envPilotSet ? 'env' : 'flag'),
      `试点开关：管理员 POST {tenants} → 数据目录写 flow-pilot.json（去重去空、记操作人），回状态（来源 ${fp1.json && fp1.json.source}）`);
    // 网页与 Worker 同读：另起进程（= yuke-worker，同 YUKE_DATA_ROOT、不带试点 env）判同一租户
    const wEnv = { ...process.env, YUKE_DATA_ROOT: DATA }; delete wEnv.YUKE_FLOW_PILOT;
    const pilotJs = JSON.stringify(path.join(ROOT, 'src/main/v2/flow-pilot.js'));
    const wRun = (code, env) => { const r = require('child_process').spawnSync(process.execPath, ['-e', `const p=require(${pilotJs});process.stdout.write(JSON.stringify(${code}))`], { env, encoding: 'utf8', timeout: 30000 }); try { return JSON.parse(r.stdout); } catch (_) { return {}; } };
    const wA = wRun("p.pilotOf('YK-VERIFY-A')", wEnv); const wB = wRun("p.pilotOf('YK-VERIFY-B')", wEnv);
    ok(wA.allowed === true && wA.source === 'flag' && wB.allowed === false, '试点开关：网页写的名单，另一个进程（模拟 Worker，同数据目录）立即读到——A 开、B 不开（免重启）');
    const fp2 = await req('POST', '/api/admin/flow-pilot', { cookie: cAdm, body: { all: true } });
    const wB2 = wRun("p.pilotOf('YK-VERIFY-B')", wEnv);
    const fp3 = await req('POST', '/api/admin/flow-pilot', { cookie: cAdm, body: {} });
    const fpBad = await req('POST', '/api/admin/flow-pilot', { cookie: cAdm, body: { tenants: ['x'.repeat(90)] } });
    ok(fp2.status === 200 && fp2.json.flag.all === true && wB2.allowed === true && fp3.status === 200 && !fs.existsSync(pilotFile) && fp3.json.flag.exists === false && fpBad.status === 400 && fpBad.json.code === 'BAD_TENANT',
      '试点开关：POST {all:true} → 全开（Worker 侧 B 也开）；POST {} → 关闭并删文件；租户 id 超长 → 400 BAD_TENANT');
    // env 优先：另起进程带 env，标记文件写了 A 也以 env 为准
    await req('POST', '/api/admin/flow-pilot', { cookie: cAdm, body: { tenants: ['YK-VERIFY-A'] } });
    const envRes = wRun("{a:p.pilotOf('YK-VERIFY-A'),b:p.pilotOf('YK-VERIFY-B'),s:p.pilotState()}", { ...wEnv, YUKE_FLOW_PILOT: 'YK-VERIFY-B' });
    ok(envRes.a && envRes.a.allowed === false && envRes.b.allowed === true && envRes.s.source === 'env' && envRes.s.flag.tenants.includes('YK-VERIFY-A'), '试点开关：服务器 env 设了就以 env 为准（标记文件里的 A 不生效，env 里的 B 生效），state 两边都如实列出');
    await req('POST', '/api/admin/flow-pilot', { cookie: cAdm, body: {} });
    // 旧反馈 JSONL 自动导入回执：普通码 403；管理员能看
    const fiA = await req('GET', '/api/admin/feedback-import', { cookie: ca });
    const fiAdm = await req('GET', '/api/admin/feedback-import', { cookie: cAdm });
    ok(fiA.status === 403 && fiAdm.status === 200 && fiAdm.json && ('ok' in fiAdm.json), `旧反馈导入回执：普通码 403；管理员 GET /api/admin/feedback-import → 200（${JSON.stringify(fiAdm.json || {}).slice(0, 60)}）`);

    // ── B7：图片通道 trace 补 prompt —— 图片是真实用户翻车最多的通道 ───────────
    //   T2I 走 images/generations，body 是 { model, prompt }（不是 chat 的 messages），
    //   旧 extractPrompt 只认 messages → 图片失败恒为 promptChars:0，查不到哪段词触发预审。
    const trSrc = fs.readFileSync(path.join(ROOT, 'src/main/api/trace.js'), 'utf8');
    ok(/body\.prompt === 'string'/.test(trSrc), 'trace 能提取图片文生图 prompt（不再是 0 字）');
    const evSrc = fs.readFileSync(path.join(ROOT, 'scripts/deploy/nightly-eval.js'), 'utf8');
    ok(/PROBE_PROMPT/.test(evSrc) && /generatePptPageCandidates/.test(evSrc), '夜跑考卷含图片通道探针（覆盖真实用户最常失败的通道）');
    ok(/图片探针·固定提示词/.test(evSrc), '探针把固定提示词写进晨报正文（每晚可核对送了什么）');

    // ── B8（2026-09-03）：只读目录浏览端点 —— 白名单选键 + 越权/软链接双闸，永不回内容 ──
    //   背景：维护工程师 ssh 密码被拒、管理接口没有文件视图，看不清服务器文件分布。
    //   开这扇窗的前提是把它锁死：每一道闸都用真实 HTTP 钉成回归考题（不是读源码）。
    const ls0 = await req('GET', '/api/admin/ls', { cookie: cAdm });
    ok(ls0.status === 200 && ls0.json && Array.isArray(ls0.json.roots) && ls0.json.roots.some((r) => r.root === 'data' && r.exists) && ls0.json.roots.some((r) => r.root === 'app'), '不带参数列出白名单根（data/app/backups 三个键，标明是否存在）');
    const lsA = await req('GET', '/api/admin/ls?root=data', { cookie: ca });
    ok(lsA.status === 403, '目录浏览对普通邀请码 403（管理员专属）');
    const ls1 = await req('GET', '/api/admin/ls?root=data', { cookie: cAdm });
    const ents1 = (ls1.json && ls1.json.entries) || [];
    ok(ls1.status === 200 && ents1.some((e) => e.name === 'invites.json' && e.type === 'file' && e.size > 0) && ents1.some((e) => e.name === 'users' && e.type === 'dir'), 'root=data 列出 invites.json（file，有大小）与 users（dir）');
    ok(!/quotaCNY/.test(ls1.buf.toString('utf8')), '列目录不泄露文件内容（invites.json 里的 quotaCNY 没出现在响应里）');
    const ls2 = await req('GET', '/api/admin/ls?root=data&p=users', { cookie: cAdm });
    ok(ls2.status === 200 && ls2.json && ls2.json.entries.some((e) => e.name === 'YK-VERIFY-A' && e.type === 'dir'), 'p=users 下钻一层看到每用户目录（单层不递归）');
    const ls3 = await req('GET', '/api/admin/ls?root=data&p=' + encodeURIComponent('../..'), { cookie: cAdm });
    ok(ls3.status === 403, '相对路径 ../.. 越权 → 403');
    const ls4 = await req('GET', '/api/admin/ls?root=data&p=' + encodeURIComponent(path.resolve(DATA, '..')), { cookie: cAdm });
    ok(ls4.status === 403, '塞绝对路径到 p → 403（resolve 后 inside 拦）');
    const ls5 = await req('GET', '/api/admin/ls?root=etc', { cookie: cAdm });
    ok(ls5.status === 400, 'root 不在白名单（如 etc）→ 400，不收任意根');
    const ls6 = await req('GET', '/api/admin/ls?root=data&p=invites.json', { cookie: cAdm });
    ok(ls6.status === 400, '指向文件而非目录 → 400（本端点只列目录，永不读文件）');
    // 软链接逃逸：data/ 里放一个指向数据根之外的软链接，列它必须 403（realpath 二次校验）
    let linkMade = false;
    try { fs.symlinkSync(path.resolve(DATA, '..'), path.join(DATA, 'escape-link'), 'dir'); linkMade = true; } catch (e) { console.log('  (本机无法建软链接，跳过逃逸用例——服务器门禁会真跑)', e.message); }
    if (linkMade) {
      const ls7 = await req('GET', '/api/admin/ls?root=data&p=escape-link', { cookie: cAdm });
      ok(ls7.status === 403, '软链接指向数据根之外 → 403（realpath 后再 inside，不被软链骗过）');
    }

    // Confirmation keeps the teacher on the adopted-input view. Navigation is explicit.
    const materialSource = msSrc0();
    const confirmAction = materialSource.slice(materialSource.indexOf('const onConfirm ='),
      materialSource.indexOf('const draftClassification ='));
    ok(confirmAction.includes('setConfirmed(true)') && !/onContextConfirmed\s*\(/.test(confirmAction) &&
      (materialSource.match(/onClick=\{onContextConfirmed\}/g) || []).length === 1 &&
      !/onGoNextStage=\{onContextConfirmed\}/.test(materialSource),
      '确认后留在原页；仅由明确的继续按钮进入教学进度表');

    // F11（2026-08-25 老师「批量未完成就弹下一阶段」）：生成/批量期间压制右下角浮标
    {
      const app11 = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/V2App.jsx'), 'utf8');
      const blp11 = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/BatchLessonPanel.jsx'), 'utf8');
      // v4.8 三栏归位（F101）：浮标退役，改为中栏底部栏 StageFooterBar——同一语义：生成/批量期间按钮禁用（busy prop）
      ok(app11.indexOf('busy={Boolean(busyKey) || panelBatchRunning}') >= 0 && /disabled=\{!canGoNext \|\| busy\}/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/StageFooterBar.jsx'), 'utf8')), '「进入下一环节」：单发生成与批量运行期间都被压制（v4.8 由浮标改为底部栏，语义不变）');
      ok((blp11.match(/yuke:batch-running/g) || []).length >= 2, '批量面板开跑/收尾都广播运行态（事件桥，父组件可感知）');
    }

    // F10（2026-08-25 老师「保存位置打不开」）：批量复核面板桌面遗留控件 Web 适配
    {
      const brp = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/BatchReviewPanel.jsx'), 'utf8');
      ok(brp.indexOf("openCourseFolderV2 === 'function' && !(typeof window") >= 0 && brp.indexOf("pickWorkspaceRootV2 === 'function' && !(typeof window") >= 0, 'Web 端隐藏「打开文件夹/存放位置」死按钮（桌面版保留）');
      // 2026-09-22 改：原钉「云端你的账号目录」字面——那句后面跟着服务器绝对路径 + 账号 ID（台账 B11），新文案改为不带路径的「云端课程库」
      ok(brp.indexOf('归档到云端课程库') >= 0 && brp.indexOf('云端你的账号目录') < 0, 'Web 端存放位置提示改云端口径（不再误导改 D 盘，也不再显示服务器路径）');
    }

    // F9（2026-08-25）：撤外部打开死按钮 + 信息图容器占位高度防抖动
    {
      const ds9 = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/DesignStage.jsx'), 'utf8');
      ok(ds9.indexOf('在外部打开</button>') < 0, '「在外部打开」按钮已撤（Web 端 openResource 是空操作的死按钮）');
      ok(ds9.indexOf('minHeight: 420') >= 0, '信息图容器有占位高度（img 重载不再塌陷引发页面抖动）');
    }

    // 教学设计卡片按产物版本打开只读预览。
    {
      const ds = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/DesignStage.jsx'), 'utf8');
      ok(ds.includes('previewDesignArtifact(item)') && ds.includes('artifactId: item.id') &&
        ds.includes('<DesignTextView design={artifactPreview.design} />'), '查看教学设计卡片按版本打开只读正文');
    }

    // F5 术语候选冷启动（2026-08-25 老师测试发现：新课在⓪标注时设计/进度表不存在→候选结构性为0）
    {
      const ann = require(path.join(ROOT, 'src/main/services/material-annotate.service'));
      const mined = ann.mineSegmentTerms([
        { text: '品牌调性是指品牌在传播中呈现的一致性格。' },
        { text: '所谓「橱窗陈列」，即临街面的商品展示。' },
        { text: '能够独立完成门店陈列方案设计。' },
        { text: '一、学习目标' },
      ]);
      const texts = mined.map((x) => x.text);
      ok(texts.includes('品牌调性') && texts.includes('橱窗陈列'), '素材正文规则挖掘：定义句/引号术语能挖出（冷启动来源）');
      ok(!texts.some((t) => /^能够/.test(t)) && !texts.includes('学习目标'), '技能句与文档结构词被排除');
      const cands = ann.buildGlossaryCandidates({ designs: [], scheduleRows: [], segments: [{ text: '品牌调性是指品牌在传播中呈现的一致性格与审美倾向。', numbers: [] }, { text: '所谓「弱传播理论」，指舆论世界的能量法则。', numbers: [] }] });
      ok(cands.length >= 1, '设计/进度表为空时候选不再为 0（冷启动打通）');
    }

    // F3 进度真实化（2026-08-25 老师测试中点名）：提取预计时长按素材字数动态估算
    const msSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/MaterialStage.jsx'), 'utf8');
    ok(!/约 20-60 秒/.test(msSrc) && /extractEta/.test(msSrc) && /extractSec/.test(msSrc), '提取按钮：写死的 20-60 秒已换成动态预计 + 真实已用秒数');
    // 2026-09-19 文案更新（事故：老师看着「仍在进行」干等 225 秒，其实单子在排队）：超时仍如实改口，并指向任务台的排队状态
    ok(/比预计久/.test(msSrc) && /「排队中」= 还没轮到执行/.test(msSrc), '超过预计时诚实改口（不假装仍在区间内），并指明「排队中」不是卡住');

    if (process.env.YUKE_VERIFY_WORKBENCH_BROWSER === '1') await verifyWorkbenchInBrowser();

    // 2026-09-19 退出登录（老师：登过管理员码之后打开地址直接进管理员页，回不到邀请码登录页——界面上从来没有退出入口）
    {
      const lo = await req('POST', '/api/logout', { cookie: ca });
      const cleared = (lo.headers['set-cookie'] || []).join(';');
      ok(lo.status === 200 && /yuke_session=;/.test(cleared) && /Max-Age=0/.test(cleared), '/api/logout 清掉登录 cookie（Max-Age=0）');
      const lp = await req('GET', '/login.html', { cookie: ca });
      ok(lp.status === 200 && /邀请码/.test(lp.buf.toString('utf8')), '已登录状态下也能打开 /login.html（换邀请码登录会覆盖旧登录态）');
      const chip = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/AccountChip.jsx'), 'utf8');
      const top = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/WorkspaceTopbar.jsx'), 'utf8');
      const app = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/V2App.jsx'), 'utf8');
      const homeActions = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/HomeActions.jsx'), 'utf8');
      ok(/api\/logout/.test(chip) && /login\.html/.test(chip) && /退出/.test(chip) && /<AccountChip \/>/.test(top) && /<HomeActions /.test(app) && /<AccountChip \/>/.test(homeActions),
        '界面有退出入口：课程列表页与工作台顶栏都挂了「👤 账号名 · 退出」（显示当前是谁 + 回登录页）');
    }

    // 启动闸：不显式指定数据根就必须拒绝启动（防止老师数据写进代码目录、被 git pull 冲掉）
    const guard = await new Promise((resolve) => {
      const env = { ...process.env };
      delete env.YUKE_DATA_ROOT;
      const c = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      c.stdout.on('data', (d) => { out += d; });
      c.stderr.on('data', (d) => { out += d; });
      const t = setTimeout(() => { c.kill(); resolve({ code: 'TIMEOUT', out }); }, 20000);
      c.on('exit', (code) => { clearTimeout(t); resolve({ code, out }); });
    });
    ok(guard.code === 1, `不设 YUKE_DATA_ROOT 时拒绝启动（退出码 ${guard.code}，期望 1）`);
    ok(/YUKE_DATA_ROOT/.test(guard.out) && /代码目录之外|拒绝启动/.test(guard.out), '拒绝启动的提示说清了原因和正确用法');

    const br = await req('GET', '/api-bridge.js');
    let compiled = false; try { new Function(br.buf.toString('utf8')); compiled = true; } catch (e) { console.log('    bridge 编译错误：', e.message); }
    ok(br.status === 200 && compiled, 'api-bridge.js 可编译（preload 包裹作用域无冲突）');
    ok(/__require,__module,__module\.exports/.test(br.buf.toString('utf8')), 'bridge 用内层函数隔离 preload 作用域');
  } finally {
    child.kill();
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
  console.log(`\n[verify-web-server] ${pass} 过 / ${fail} 败`);
  if (fail) { console.log('--- server log tail ---\n' + logs.split('\n').slice(-20).join('\n')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
