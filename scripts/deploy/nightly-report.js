#!/usr/bin/env node
'use strict';
/**
 * nightly-report.js — 夜跑合成考生 + 晨报生成（2026-08-24 老师拍板 ②）
 *
 * 理论落位（见 .claude/release-principles.md 第二部分）：
 *   A 合成监控——机器人考生走**真实 HTTP 生产路径**做一次生成（不是本机 shim，H9 精神）
 *   B 真实用户监控——汇总昨天所有用户的用量/花费/服务错误日志（免费的测试数据）
 *   C 环境体检——出图能力 selfTest（chromium + 中文字形），门禁快查
 *   产出 /opt/yuke/data/reports/morning-YYYY-MM-DD.{md,html}，网页 /yuke/morning 可看，
 *   应用右下角浮标亮红点提醒；Claude 会话开始时按 audit-morning-report 纪律审读。
 *
 * 成本护栏：合成考生用独立邀请码 YK-NIGHTLY（配额同样 ¥100 封顶），每晚 1 次进度表
 *   生成 ≈ ¥0.013；花费实时记入 usage.jsonl，晨报里逐日公示。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

const ROOT = '/opt/yuke/app';
const DATA = process.env.YUKE_DATA_ROOT || '/opt/yuke/data';
const PORT = Number(process.env.YUKE_PORT || 8300);
const BASE = `http://127.0.0.1:${PORT}/yuke`;
const TODAY = new Date().toISOString().slice(0, 10);
const REPORTS = path.join(DATA, 'reports');
fs.mkdirSync(REPORTS, { recursive: true });

const lines = [];
const add = (s) => { lines.push(s); console.log(s); };
let level = '🟢';   // 🟢 正常 / 🟡 有观察项 / 🔴 有稳定缺陷候选
const worse = (l) => { if (l === '🔴' || (l === '🟡' && level === '🟢')) level = l; };

function req(method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(`${BASE}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (_) { /* raw */ } resolve({ status: res.statusCode, json: j, text: t, headers: res.headers }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

const PAUSE_FLAG = path.join(DATA, 'nightly-paused.flag');

async function main() {
  // ── 暂停开关（2026-09-02 B7）───────────────────────────────────────────
  //   维护工程师 8-27 教训：停 YK-NIGHTLY 账号会被本脚本自愈重建，不是开关；
  //   ssh 密码登录被拒、HTTP 管理接口也没有停定时器的动作。正解＝flag 文件：
  //   定时器照常触发，但检到 flag 就整趟跳过（零 AI 花费、零晨报覆盖）。
  //   管理员手动补跑（POST /api/admin/nightly）带 YUKE_NIGHTLY_FORCE=1 绕过暂停。
  if (fs.existsSync(PAUSE_FLAG) && process.env.YUKE_NIGHTLY_FORCE !== '1') {
    let why = '';
    try { why = fs.readFileSync(PAUSE_FLAG, 'utf8').trim(); } catch (_) { /* ignore */ }
    console.log(`[nightly] 已暂停（${why || 'nightly-paused.flag 存在'}），跳过本次夜跑——不生成、不覆盖晨报。`);
    console.log('[nightly] 恢复：删除 ' + PAUSE_FLAG + ' 或 POST /api/admin/nightly/resume');
    process.exit(0);
  }

  add(`# 驭课夜跑晨报 · ${TODAY}`);
  add('');

  // ── 0. 确保合成考生邀请码在 ─────────────────────────────────────────────
  process.env.YUKE_DATA_ROOT = DATA;
  const ctx = require(path.join(ROOT, 'src/server/context.js'));
  if (!ctx.findInvite('YK-NIGHTLY')) { ctx.createInvite({ name: '夜跑合成考生', code: 'YK-NIGHTLY' }); add('（首次运行：已创建合成考生邀请码 YK-NIGHTLY）'); }

  // ── A. 合成考生：真实 HTTP 路径生成一次进度表 ───────────────────────────
  add('## A · 合成考生（真实 HTTP 生产路径）');
  try {
    const hz = await req('GET', '/healthz');
    add(`- healthz：${hz.json && hz.json.ok ? '✓' : '✗'} handlers=${hz.json && hz.json.handlers} 内存=${hz.json && hz.json.memoryMB}MB` commit=${hz.json && hz.json.commit} 平台基线=${hz.json && hz.json.platformBaseline === false ? '关' : '开'}`);   // 2026-09-06 老师拍板：基线开/关各跑一轮对照，晨报必须标明这一晚是哪种
    if (!(hz.json && hz.json.ok)) worse('🔴');

    const login = await req('POST', '/api/login', { body: { code: 'YK-NIGHTLY' } });
    const cookie = (login.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
    if (!(login.json && login.json.ok)) { add('- ✗ 合成考生登录失败'); worse('🔴'); }
    else {
      // 固定复用一个夜跑课程（避免每天堆一个新课）
      const all = await req('POST', '/api/ipc/notebook:getAll', { body: { args: [] }, cookie });
      let nb = ((all.json && all.json.__result && all.json.__result.data) || []).find((x) => x.name === '夜跑专用·整洁代码之道');
      if (!nb) {
        const cr = await req('POST', '/api/ipc/notebook:create', { body: { args: [{ name: '夜跑专用·整洁代码之道', totalHours: 8, hoursPerSession: 2, minutesPerHour: 45, theoryHours: 4, practiceHours: 4, school: '夜跑测试', className: '合成考生班' }] }, cookie });
        nb = cr.json && cr.json.__result && cr.json.__result.data;
      }
      if (!nb) { add('- ✗ 夜跑课程创建失败'); worse('🔴'); }
      else {
        const beforeUsed = (await req('GET', '/api/me', { cookie })).json.quota.used;
        const t0 = Date.now();
        const gen = await req('POST', '/api/ipc/v2:generateSchedule', { body: { args: [{ notebookId: nb.id, courseName: nb.name, school: '夜跑测试', totalHours: 8, hoursPerSession: 2 }] }, cookie });
        const ms = Date.now() - t0;
        const r = gen.json && gen.json.__result;
        const afterUsed = (await req('GET', '/api/me', { cookie })).json.quota.used;
        if (r && r.success) {
          const sch = r.data && r.data.schedule;
          // 课次数组在 schedule.schedule 嵌套字段（2026-08-24 首晚晨报误报"0 次课"的教训）
          const rows = (sch && (Array.isArray(sch.schedule) ? sch.schedule : (sch.sessions || sch.rows || []))).length;
          if (!rows) worse('🟡');
          add(`- ${rows ? '✓ 进度表真实生成成功' : '! 进度表生成返回成功但课次为 0（要人工看一眼）'}：${rows} 次课 · 耗时 ${(ms / 1000).toFixed(1)}s · 本次花费 ¥${(afterUsed - beforeUsed).toFixed(4)} · 累计 ¥${afterUsed.toFixed(2)}/100`);
        } else {
          add(`- ✗ 进度表生成失败：${(gen.json && (gen.json.__error || (r && r.error))) || '未知'}（耗时 ${(ms / 1000).toFixed(1)}s）`);
          worse('🔴');
        }
      }
    }
  } catch (e) { add(`- ✗ 合成考生环节异常：${e.message}`); worse('🔴'); }
  add('');

  // ── A2. 考卷（2026-08-27 B2，审计🔴④修复：晨报从"服务活着吗"回到"质量达标吗"）──
  try {
    const login2 = await req('POST', '/api/login', { body: { code: 'YK-NIGHTLY' } });
    const cookie2 = (login2.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
    if (login2.json && login2.json.ok) {
      const { runEval } = require('./nightly-eval');
      const ev = await runEval(req, cookie2);
      ev.lines.forEach((l) => add(l));
      worse(ev.level);
    } else { add('### A2 · 考卷'); add('- ✗ 考卷登录失败，本晚跳过'); worse('🔴'); }
  } catch (e) { add('### A2 · 考卷'); add(`- ✗ 考卷引擎异常：${e.message}`); worse('🔴'); }
  add('');

  // ── B. 真实用户监控：昨天大家用得怎么样 ────────────────────────────────
  add('## B · 真实用户昨日用量（免费的测试数据）');
  try {
    const yday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const usersDir = path.join(DATA, 'users');
    const rows = [];
    for (const uid of (fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : [])) {
      const uf = path.join(usersDir, uid, 'usage.jsonl');
      if (!fs.existsSync(uf)) continue;
      let calls = 0, cny = 0, tin = 0, tout = 0;
      for (const line of fs.readFileSync(uf, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { const j = JSON.parse(line); if (String(j.at || '').slice(0, 10) === yday) { calls++; cny += Number(j.cny) || 0; tin += Number(j.tokensIn) || 0; tout += Number(j.tokensOut) || 0; } } catch (_) { /* ignore */ }
      }
      if (calls) rows.push(`  - ${uid}：${calls} 次调用 · tokens ${tin}/${tout} · ¥${cny.toFixed(3)}`);
    }
    add(rows.length ? `- ${yday} 有 ${rows.length} 位用户在用：` : `- ${yday} 无真实使用记录`);
    rows.forEach((r) => add(r));
    // 2026-08-27 B5（审计🟡分诊）：昨日 AI 调用失败按四分类聚合——限流/预审/网络看
    //   基础设施趋势，生成质量类才逐条追 promptHash；SPC：连续两日复现的类才立项。
    const { classifyFailure } = require(path.join(ROOT, 'src/main/api/trace.js'));
    const byClass = {}; let failTotal = 0;
    for (const uid of (fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : [])) {
      const tf = path.join(usersDir, uid, 'userData', 'trace.jsonl');
      const tf2 = fs.existsSync(tf) ? tf : path.join(usersDir, uid, 'trace.jsonl');
      if (!fs.existsSync(tf2)) continue;
      for (const line of fs.readFileSync(tf2, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let j; try { j = JSON.parse(line); } catch (_) { continue; }
        if (j.ok !== false || String(j.at || '').slice(0, 10) !== yday) continue;
        failTotal += 1;
        const c = j.failClass || classifyFailure(j.errorMsg);
        byClass[c] = (byClass[c] || 0) + 1;
      }
    }
    if (failTotal) {
      const CLS = { ratelimit: '限流', censor: '平台预审', network: '网络/超时', quality: '生成质量', other: '其他' };
      add(`- 昨日失败调用 ${failTotal} 次，归因：${Object.entries(byClass).map(([k, v]) => `${CLS[k] || k} ${v}`).join(' · ')}`);
      if (byClass.quality) { add('  - ⚠ 有「生成质量」类失败——用 /api/admin/trace?failed=1 逐条看 promptHash 是否同源'); worse('🟡'); }
    } else add('- 昨日无失败的 AI 调用');
  } catch (e) { add(`- ! 用量汇总异常：${e.message}`); worse('🟡'); }
  try {
    const out = execFileSync('journalctl', ['-u', 'yuke-web', '--since', 'yesterday', '--no-pager', '-o', 'cat'], { maxBuffer: 16 * 1024 * 1024 }).toString();
    // 降噪（2026-08-24 首晚教训：1166 条里绝大多数是当天崩溃循环的历史残留 + "失败 0" 这类无害行）
    const errs = out.split('\n').filter((l) => /error|Error|失败|✗/.test(l) && !/verify|门禁|失败[：: ]*0|failed["\s:]*0|migrations|provider-config/.test(l));
    add(`- 服务错误日志：${errs.length} 条${errs.length ? '，最近 3 条：' : ''}`);
    errs.slice(-3).forEach((l) => add('  - `' + l.slice(0, 160) + '`'));
    if (errs.length > 10) worse('🟡');
  } catch (_) { add('- 服务日志读取不可用'); }
  add('');

  // ── C. 环境体检 ────────────────────────────────────────────────────────
  add('## C · 出图环境体检');
  try {
    const bs = require(path.join(ROOT, 'src/server/browser-shim'));
    const st = await bs.selfTest();
    add(`- chromium + 中文字形：${st.ok && st.cjkFontsOk ? '✓ 正常' : '✗ ' + JSON.stringify(st).slice(0, 200)}`);
    if (!(st.ok && st.cjkFontsOk)) worse('🔴');
    await bs.shutdown();
  } catch (e) { add(`- ✗ 出图体检异常：${e.message}`); worse('🔴'); }
  add('');
  add(`---`);
  add(`**总评：${level}**（🟢 正常 / 🟡 有观察项 / 🔴 有稳定缺陷候选——按 SPC 分诊：连续 2 晚同一 🔴 才立项修，单晚波动先观察）`);
  add('');
  add(`> 生成于 ${new Date().toLocaleString('zh-CN')} · 合成考生 YK-NIGHTLY · 阅后请让 Claude 按 audit-morning-report 纪律复核`);

  // ── 防覆盖归档（2026-09-02 B7）─────────────────────────────────────────
  //   维护工程师 8-27 教训：手动首验晨报被 03:30 定时跑同名覆盖，burst 证据丢失、
  //   SPC「连续 2 晚」计数失真。落盘前若今天已有同名晨报，先把旧的按其生成时间
  //   归档成 morning-YYYY-MM-DD.T<HHMMSS>.{md,html}（不匹配 /morning 列表正则，
  //   不污染列表；直连静态路径可取回）。
  for (const ext of ['md', 'html']) {
    const cur = path.join(REPORTS, `morning-${TODAY}.${ext}`);
    if (fs.existsSync(cur)) {
      try {
        const t = fs.statSync(cur).mtime;
        const hhmmss = `${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;
        fs.renameSync(cur, path.join(REPORTS, `morning-${TODAY}.T${hhmmss}.${ext}`));
      } catch (e) { console.warn(`[nightly] 旧晨报归档失败（继续覆盖）：${e.message}`); }
    }
  }

  // ── 落盘 md + html ─────────────────────────────────────────────────────
  const md = lines.join('\n');
  fs.writeFileSync(path.join(REPORTS, `morning-${TODAY}.md`), md);
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const htmlBody = lines.map((l) => {
    if (l.startsWith('# ')) return `<h1>${esc(l.slice(2))}</h1>`;
    if (l.startsWith('## ')) return `<h2>${esc(l.slice(3))}</h2>`;
    if (l.startsWith('> ')) return `<blockquote>${esc(l.slice(2))}</blockquote>`;
    if (l === '---') return '<hr>';
    if (l.startsWith('- ') || l.startsWith('  - ')) return `<div style="margin-left:${l.startsWith('  ') ? 24 : 0}px">• ${esc(l.replace(/^ *- /, ''))}</div>`;
    return l.trim() ? `<p>${esc(l)}</p>` : '';
  }).join('\n');
  fs.writeFileSync(path.join(REPORTS, `morning-${TODAY}.html`),
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>晨报 ${TODAY}</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:36px auto;padding:0 16px;color:#222;line-height:1.7}blockquote{color:#666;border-left:3px solid #ccc;padding-left:10px}</style></head><body>${htmlBody}<p><a href="/yuke/morning">← 全部晨报</a></p></body></html>`);
  console.log(`\n[nightly] 晨报已写入 ${REPORTS}/morning-${TODAY}.{md,html}`);
  process.exit(level === '🔴' ? 1 : 0);
}
main().catch((e) => { console.error('[nightly] 致命异常：', e); process.exit(1); });
