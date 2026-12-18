'use strict';
/**
 * admin-console.js — 平台管理员「账号控制台」（2026-09-14 一期）
 *
 * 老师拍板（2026-09-14）：IP 保留 90 天；列表遮最后一段、详情可见全；学校管理员不能看 IP；一期显示城市。
 * 页面 GET /admin（ADMIN_CODES 闸）；接口：
 *   GET /api/admin/accounts?days=7                      总览：每账号一行（用量 / 失败 / 访问 / 标记）
 *   GET /api/admin/account/<tenant>/access?days=30      访问记录（完整 IP + 城市）
 *   GET /api/admin/account/<tenant>/usage?days=30       按天 × 环节的调用 / tokens / ¥
 *   GET /api/admin/account/<tenant>/failures?days=7     失败单 + trace 失败，按 通道×归因 聚类
 * 每次看某个账号都写 admin_audit（谁、看了谁、看了什么）。
 * 设计稿：.claude/notes/2026-09-13-admin-account-console-design.md
 */
const fs = require('fs');
const path = require('path');
const ctx = require('./context');
const access = require('./access-log');

function pgReady() { return Boolean(process.env.YUKE_PG_URL); }
function pg() { return require('../main/database/pg/client'); }
const ROOT = path.resolve(__dirname, '../..');

function stageOf(channel) {
  const c = String(channel || '').toLowerCase();
  if (/schedule/.test(c)) return 'schedule'; if (/design/.test(c)) return 'design'; if (/ppt/.test(c)) return 'ppt'; if (/lecture|lesson/.test(c)) return 'lecture';
  if (/quiz/.test(c)) return 'quiz'; if (/homework/.test(c)) return 'homework'; if (/video|micro/.test(c)) return 'video'; if (/report/.test(c)) return 'report';
  if (/material|coursecontext|courseinfo|knowledge|glossary|coursefacts|fetchurl|skeleton/.test(c)) return 'material';
  return 'other';
}

/** 账号清单：invites.json 里的码按账号归并 + users/ 目录里有数据的账号 */
function listAccounts() {
  const invites = ctx.loadInvites();
  const acc = new Map();
  for (const [code, inv] of Object.entries(invites)) {
    const tenant = ctx.accountIdOf(code, inv);
    const a = acc.get(tenant) || { tenant, name: '', codes: [], schoolId: '', role: '', disabled: true };
    a.codes.push({ code, name: inv.name || '', disabled: Boolean(inv.disabled), role: inv.role || '' });
    if (!a.name && inv.name) a.name = inv.name;
    if (inv.schoolId) a.schoolId = inv.schoolId;
    if (inv.role) a.role = inv.role;
    if (!inv.disabled) a.disabled = false;
    acc.set(tenant, a);
  }
  const usersDir = path.join(ctx.DATA_ROOT, 'users');
  if (fs.existsSync(usersDir)) for (const uid of fs.readdirSync(usersDir)) { if (!acc.has(uid) && uid !== '_system') acc.set(uid, { tenant: uid, name: '', codes: [], schoolId: '', role: '', disabled: true, orphan: true }); }
  return [...acc.values()];
}

function usageOf(tenant, days) {
  const f = path.join(ctx.DATA_ROOT, 'users', tenant, 'usage.jsonl');
  const out = { calls: 0, tokensIn: 0, tokensOut: 0, cny: 0, images: 0, byDay: {}, byStage: {} };
  if (!fs.existsSync(f)) return out;
  const since = Date.now() - days * 86400000;
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    let j; try { j = JSON.parse(l); } catch (_) { continue; }
    if (Date.parse(j.at) < since) continue;
    const day = String(j.at).slice(0, 10); const st = stageOf(j.channel);
    const tin = Number(j.tokensIn) || 0, tout = Number(j.tokensOut) || 0, cny = Number(j.cny) || 0;
    out.calls++; out.tokensIn += tin; out.tokensOut += tout; out.cny += cny; if (j.kind === 'image') out.images++;
    const d = out.byDay[day] = out.byDay[day] || { calls: 0, tokensIn: 0, tokensOut: 0, cny: 0 }; d.calls++; d.tokensIn += tin; d.tokensOut += tout; d.cny += cny;
    const s = out.byStage[st] = out.byStage[st] || { calls: 0, tokensIn: 0, tokensOut: 0, cny: 0 }; s.calls++; s.tokensIn += tin; s.tokensOut += tout; s.cny += cny;
  }
  out.cny = Math.round(out.cny * 1000) / 1000;
  return out;
}

async function failuresOf(tenant, days) {
  const since = new Date(Date.now() - days * 86400000);
  const clusters = new Map();
  const add = (k, sample, at) => { const c = clusters.get(k) || { key: k, n: 0, sample: '', last: '' }; c.n++; if (!c.sample) c.sample = String(sample || '').slice(0, 200); if (at > c.last) c.last = at; clusters.set(k, c); };
  let jobsFailed = 0;
  if (pgReady()) {
    try {
      const r = await pg().query(`SELECT channel, error, finished_at FROM jobs WHERE tenant = $1 AND status = 'failed' AND finished_at > $2 ORDER BY finished_at DESC LIMIT 500`, [tenant, since.toISOString()]);
      for (const j of r.rows) { jobsFailed++; add(`job|${j.channel}|${classify(j.error)}`, j.error, new Date(j.finished_at).toISOString()); }
    } catch (_) { /* 无 jobs 表 */ }
  }
  let traceFailed = 0;
  const tf0 = path.join(ctx.DATA_ROOT, 'users', tenant, 'userData', 'trace.jsonl');
  const tf = fs.existsSync(tf0) ? tf0 : path.join(ctx.DATA_ROOT, 'users', tenant, 'trace.jsonl');
  if (fs.existsSync(tf)) {
    for (const l of fs.readFileSync(tf, 'utf8').split('\n')) {
      if (!l.trim()) continue;
      let j; try { j = JSON.parse(l); } catch (_) { continue; }
      if (j.ok !== false || Date.parse(j.at) < since.getTime()) continue;
      traceFailed++; add(`ai|${j.channel || '?'}|${j.failClass || classify(j.errorMsg)}`, j.errorMsg, j.at);
    }
  }
  return { jobsFailed, traceFailed, clusters: [...clusters.values()].sort((a, b) => b.n - a.n) };
}
function classify(msg) { try { return require('../main/api/trace').classifyFailure(msg); } catch (_) { return 'other'; } }

async function overview(days) {
  const accounts = listAccounts();
  const agg = access.aggregate(await access.fetchEvents({ days }));
  const rows = [];
  for (const a of accounts) {
    const u = usageOf(a.tenant, days);
    const f = await failuresOf(a.tenant, days);
    const ac = agg.byTenant[a.tenant] || null;
    const flags = ac ? [...ac.flags] : [];
    const fails = f.jobsFailed + f.traceFailed;
    if (u.calls >= 5 && fails / Math.max(u.calls, 1) >= 0.3) flags.push({ level: 'yellow', code: 'bad-experience', text: `失败率 ${Math.round(100 * fails / u.calls)}%，建议回访` });
    rows.push({
      tenant: a.tenant, fp: access.fingerprint(a.tenant), name: a.name, schoolId: a.schoolId, role: a.role, disabled: a.disabled, orphan: Boolean(a.orphan),
      codes: a.codes.map((c) => ({ ...c, masked: maskCode(c.code) })),
      lastActive: ac ? ac.lastActive : '', lastIp: ac ? access.maskIp(ac.lastIp) : '', lastGeo: ac ? access.geoLabel(ac.lastIp) : '', lastUa: ac ? ac.lastUa : '',
      ips: ac ? ac.ips : 0, nets: ac ? ac.nets : 0, logins: ac ? ac.logins : 0, loginFails: ac ? ac.loginFails : 0,
      calls: u.calls, tokensIn: u.tokensIn, tokensOut: u.tokensOut, cny: u.cny, images: u.images, jobsFailed: f.jobsFailed, traceFailed: f.traceFailed, flags,
    });
  }
  rows.sort((a, b) => (b.lastActive || '').localeCompare(a.lastActive || '') || b.calls - a.calls);
  return { days, rows, bruteIps: agg.bruteIps.map((b) => ({ ip: access.maskIp(b.ip), fails: b.fails, geo: access.geoLabel(b.ip) })), retentionDays: access.RETENTION_DAYS };
}
function maskCode(code) { code = String(code || ''); return code.length > 7 ? code.slice(0, 5) + '••' + code.slice(-2) : code; }

// ── HTTP ─────────────────────────────────────────────────────────────────────
/** 返回 true 表示已处理。调用方已验证 sess 为管理员。 */
async function handleApi({ p, u, req, res, sess, json }) {
  const days = Math.min(365, Math.max(1, Number(u.searchParams.get('days')) || 7));
  const who = sess.userId; const ip = access.clientIp(req);
  if (p === '/api/admin/accounts') { json(res, 200, await overview(days)); return true; }
  const m = p.match(/^\/api\/admin\/account\/([^/]+)\/(access|usage|failures)$/);
  if (!m) return false;
  const tenant = decodeURIComponent(m[1]); const what = m[2];
  access.audit({ admin: who, target: tenant, what: `${what}?days=${days}`, ip });
  if (what === 'access') {
    const rows = (await access.fetchEvents({ tenant, days })).map((r) => ({ day: r.day, kind: r.kind, code: r.code, ip: r.ip, geo: access.geoLabel(r.ip), ua: access.uaBrief(r.ua), uaRaw: r.ua, first: r.first_at, last: r.last_at, hits: r.hits }));
    json(res, 200, { tenant, days, rows }); return true;
  }
  if (what === 'usage') { json(res, 200, { tenant, days, ...usageOf(tenant, days) }); return true; }
  json(res, 200, { tenant, days, ...(await failuresOf(tenant, days)) }); return true;
}

const ADMIN_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="./brand/yuke-symbol.png" type="image/png"><title>驭课 Harness 课研 2.0 · 账号控制台</title>
<style>
:root{--ink:#1B2430;--muted:#6B7280;--rule:#E5E7EB;--paper:#F7F8F5;--acc:#0E7C86;--acc2:#E4622A}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.6 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1240px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:20px;margin:0 0 4px}h1 small{font-weight:400;color:var(--muted);font-size:13px;margin-left:8px}
.bar{display:flex;gap:10px;align-items:center;margin:12px 0 14px;flex-wrap:wrap}
select,button{font:inherit;padding:6px 10px;border:1px solid var(--rule);border-radius:6px;background:#fff}button.p{background:var(--acc);color:#fff;border-color:var(--acc);cursor:pointer}
.note{font-size:12px;color:var(--muted)}
table{border-collapse:collapse;width:100%;background:#fff;font-variant-numeric:tabular-nums;font-size:13px}th,td{padding:7px 9px;border-bottom:1px solid var(--rule);text-align:left;white-space:nowrap}th{font-size:11px;letter-spacing:.06em;color:var(--muted);text-transform:uppercase;background:#fafaf8;position:sticky;top:0}
td.n{text-align:right;font-family:ui-monospace,Consolas,monospace}
.tw{overflow:auto;border:1px solid var(--rule);border-radius:8px}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;margin-right:4px}.tag.orange{background:#FDF0E1;color:#B54708}.tag.red{background:#FBE9E7;color:#B42318}.tag.yellow{background:#FEF9C3;color:#854D0E}.tag.gray{background:#EEF0EC;color:#555}
tr.row{cursor:pointer}tr.row:hover td{background:#F0F7F7}
#detail{margin-top:18px;background:#fff;border:1px solid var(--rule);border-radius:8px;padding:14px 16px;display:none}
#detail h2{font-size:16px;margin:0 0 6px}#detail h3{font-size:13px;margin:14px 0 6px;color:var(--muted);letter-spacing:.06em;text-transform:uppercase}
.tabs{display:flex;gap:6px;margin:8px 0}.tabs button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
.kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}.kv div{background:#fafaf8;border-radius:6px;padding:8px 10px}.kv b{display:block;font-size:18px}.kv span{font-size:11px;color:var(--muted)}
.err{color:#B42318}
</style></head><body><div class="wrap">
<img src="./brand/research20.svg" alt="驭课 Harness 课研 2.0" style="display:block;width:min(100%,170px);height:auto;margin-bottom:12px"><h1>账号控制台 <small>平台管理员 · 每个账号的访问、用量、失败</small></h1>
<div class="bar"><label>时间窗 <select id="days"><option value="1">1 天</option><option value="7" selected>7 天</option><option value="30">30 天</option><option value="90">90 天</option></select></label><button class="p" id="reload">刷新</button><span class="note" id="meta"></span></div>
<div class="note" style="margin-bottom:10px">IP 只用于账号安全与排障，列表遮最后一段，点开账号可见完整地址与城市（离线库，不外传）；保留 <span id="ret">90</span> 天；每次查看都会留痕。校园网常共用出口，IP ≠ 人。</div>
<div id="brute"></div>
<p id="evaluation" role="status">评测运行状态：加载中…</p>
<div id="storage" role="status" style="margin-bottom:16px;border:1px solid var(--rule);border-radius:8px;padding:12px 14px">服务器空间：加载中…</div>
<div id="queue" style="margin-bottom:16px;background:#fff;border:1px solid var(--rule);border-radius:8px;padding:12px 14px"><b>任务队列</b> <span class="note">加载中…</span></div>
<div class="tw"><table id="t"><thead><tr><th>账号</th><th>名称</th><th>学校</th><th>码</th><th>最后活跃</th><th>最近 IP</th><th>城市</th><th>设备</th><th class="n">IP 数</th><th class="n">登录</th><th class="n">失败登录</th><th class="n">调用</th><th class="n">tokens 入</th><th class="n">tokens 出</th><th class="n">¥</th><th class="n">失败</th><th>标记</th></tr></thead><tbody></tbody></table></div>
<div id="detail"></div>
${require('./teaching-authorization-ui').html}
<script>
var BASE=location.pathname.replace(/\\/admin\\/?$/,'');var cur=null;
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function fmt(t){return t?t.replace('T',' ').slice(0,16):'—'}
function tags(fl){return (fl||[]).map(function(f){return '<span class="tag '+esc(f.level)+'">'+esc(f.text)+'</span>'}).join('')}
function load(){var d=document.getElementById('days').value;fetch(BASE+'/api/admin/accounts?days='+d,{credentials:'include'}).then(function(r){return r.json()}).then(function(j){if(j.__error){document.getElementById('meta').textContent=j.__error;return}
 document.getElementById('ret').textContent=j.retentionDays;document.getElementById('meta').textContent=j.rows.length+' 个账号 · 近 '+j.days+' 天';
 document.getElementById('brute').innerHTML=j.bruteIps.length?'<div class="err">⚠ 1 小时内登录失败 ≥10 次的 IP：'+j.bruteIps.map(function(b){return esc(b.ip)+'（'+b.fails+' 次'+(b.geo?' · '+esc(b.geo):'')+'）'}).join('，')+'</div>':'';
 var tb=document.querySelector('#t tbody');tb.innerHTML=j.rows.map(function(r){return '<tr class="row" data-t="'+esc(r.tenant)+'"><td><code>'+esc(r.tenant)+'</code>'+(r.disabled?' <span class="tag gray">停用</span>':'')+'</td><td>'+esc(r.name||'—')+'</td><td>'+esc(r.schoolId||'—')+'</td><td>'+r.codes.map(function(c){return esc(c.masked)}).join('<br>')+'</td><td>'+fmt(r.lastActive)+'</td><td>'+esc(r.lastIp||'—')+'</td><td>'+esc(r.lastGeo||'')+'</td><td>'+esc(r.lastUa||'')+'</td><td class="n">'+r.ips+'</td><td class="n">'+r.logins+'</td><td class="n">'+r.loginFails+'</td><td class="n">'+r.calls+'</td><td class="n">'+r.tokensIn.toLocaleString()+'</td><td class="n">'+r.tokensOut.toLocaleString()+'</td><td class="n">'+r.cny.toFixed(2)+'</td><td class="n">'+(r.jobsFailed+r.traceFailed)+'</td><td>'+tags(r.flags)+'</td></tr>'}).join('');
 Array.prototype.forEach.call(tb.querySelectorAll('tr.row'),function(tr){tr.onclick=function(){open(tr.getAttribute('data-t'))}});
});}
function open(t){cur=t;var d=document.getElementById('detail');d.style.display='block';d.innerHTML='<h2>'+esc(t)+'</h2><div class="tabs"><button class="on" data-k="access">访问</button><button data-k="usage">用量</button><button data-k="failures">失败</button></div><div id="pane">加载中…</div>';
 Array.prototype.forEach.call(d.querySelectorAll('.tabs button'),function(b){b.onclick=function(){Array.prototype.forEach.call(d.querySelectorAll('.tabs button'),function(x){x.classList.remove('on')});b.classList.add('on');pane(b.getAttribute('data-k'))}});pane('access');d.scrollIntoView({behavior:'smooth'})}
function pane(k){var d=document.getElementById('days').value;fetch(BASE+'/api/admin/account/'+encodeURIComponent(cur)+'/'+k+'?days='+(k==='failures'?d:30),{credentials:'include'}).then(function(r){return r.json()}).then(function(j){var el=document.getElementById('pane');if(j.__error){el.innerHTML='<span class="err">'+esc(j.__error)+'</span>';return}
 if(k==='access'){el.innerHTML='<h3>访问记录（近 30 天 · 完整 IP）</h3><div class="tw"><table><thead><tr><th>日期</th><th>类型</th><th>码</th><th>IP</th><th>城市 / 运营商</th><th>设备</th><th>首次</th><th>最近</th><th class="n">次数</th></tr></thead><tbody>'+(j.rows.length?j.rows.map(function(r){return '<tr><td>'+esc(r.day)+'</td><td>'+esc(r.kind)+'</td><td>'+esc(r.code||'—')+'</td><td><code>'+esc(r.ip)+'</code></td><td>'+esc(r.geo)+'</td><td title="'+esc(r.uaRaw)+'">'+esc(r.ua)+'</td><td>'+fmt(r.first)+'</td><td>'+fmt(r.last)+'</td><td class="n">'+r.hits+'</td></tr>'}).join(''):'<tr><td colspan="9">无记录</td></tr>')+'</tbody></table></div>'}
 else if(k==='usage'){var days=Object.keys(j.byDay).sort().reverse();var st=Object.keys(j.byStage);el.innerHTML='<h3>近 30 天</h3><div class="kv"><div><b>'+j.calls+'</b><span>调用</span></div><div><b>'+j.tokensIn.toLocaleString()+'</b><span>tokens 入</span></div><div><b>'+j.tokensOut.toLocaleString()+'</b><span>tokens 出</span></div><div><b>'+j.images+'</b><span>生图</span></div><div><b>¥'+j.cny.toFixed(2)+'</b><span>估算成本</span></div></div><h3>按环节</h3><div class="tw"><table><thead><tr><th>环节</th><th class="n">调用</th><th class="n">tokens 入</th><th class="n">tokens 出</th><th class="n">¥</th></tr></thead><tbody>'+st.map(function(s){var v=j.byStage[s];return '<tr><td>'+esc(s)+'</td><td class="n">'+v.calls+'</td><td class="n">'+v.tokensIn.toLocaleString()+'</td><td class="n">'+v.tokensOut.toLocaleString()+'</td><td class="n">'+v.cny.toFixed(3)+'</td></tr>'}).join('')+'</tbody></table></div><h3>按天</h3><div class="tw"><table><thead><tr><th>日期</th><th class="n">调用</th><th class="n">tokens 入</th><th class="n">tokens 出</th><th class="n">¥</th></tr></thead><tbody>'+days.map(function(s){var v=j.byDay[s];return '<tr><td>'+esc(s)+'</td><td class="n">'+v.calls+'</td><td class="n">'+v.tokensIn.toLocaleString()+'</td><td class="n">'+v.tokensOut.toLocaleString()+'</td><td class="n">'+v.cny.toFixed(3)+'</td></tr>'}).join('')+'</tbody></table></div>'}
 else{el.innerHTML='<h3>失败（作业单 '+j.jobsFailed+' · AI 调用 '+j.traceFailed+'）</h3><div class="tw"><table><thead><tr><th>来源 | 通道 | 归因</th><th class="n">次数</th><th>最近</th><th>样例</th></tr></thead><tbody>'+(j.clusters.length?j.clusters.map(function(c){return '<tr><td><code>'+esc(c.key)+'</code></td><td class="n">'+c.n+'</td><td>'+fmt(c.last)+'</td><td style="white-space:normal">'+esc(c.sample)+'</td></tr>'}).join(''):'<tr><td colspan="4">无失败</td></tr>')+'</tbody></table></div>'}
});}
// 2026-09-19 任务队列面板：在跑逐张（跑了多久）/ 排队按账号×类型 / 近 24h 失败；批量取消与重启执行服务
function dur(s){s=Number(s)||0;return s<90?s+' 秒':(s<5400?Math.round(s/60)+' 分钟':(s/3600).toFixed(1)+' 小时')}
function post(p,b){return fetch(BASE+p,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(function(r){return r.json()})}
function loadQueue(){fetch(BASE+'/api/admin/jobs',{credentials:'include'}).then(function(r){return r.json()}).then(function(j){var el=document.getElementById('queue');if(j.__error){el.innerHTML='<b>任务队列</b> <span class="note">'+esc(j.__error)+'</span>';return}
 var s=j.stats||{};var w=(j.workers||[]).map(function(x){var i=x.info||{};return esc(x.name)+'（在跑 '+(i.running||0)+'/'+(i.concurrency||'?')+(i.heapMB?' · 堆 '+i.heapMB+' MB · 常驻 '+i.rssMB+' MB':'')+(i.leaked?' · 已弃用卡死单 '+i.leaked:'')+(i.draining?' · <span class="err">排空中：'+esc(i.draining)+'</span>':'')+'）'}).join('，')||'<span class="err">无心跳</span>';
 var h='<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>任务队列</b>'+(s.stalled?'<span class="tag red">停摆 · 最老排队 '+dur(s.oldestQueuedSec)+'</span>':'<span class="tag gray">流动正常</span>')+'<span class="note">排队 '+(s.queued||0)+' · 在跑 '+(s.running||0)+' · 近 24h 完成 '+(s.done||0)+' / 失败 '+(s.failed||0)+' / 取消 '+(s.cancelled||0)+'</span><span style="flex:1"></span><button id="qr">刷新</button><button id="qw">重启执行服务</button></div>';
 h+='<div class="note" style="margin:6px 0">执行服务：'+w+' · 自动解卡 '+(j.stallWatch&&j.stallWatch.auto?'开':'关')+(j.stallWatch&&j.stallWatch.restarts?'（网页服务本次启动以来已重启执行服务 '+j.stallWatch.restarts+' 次，含手动）':'')+'</div>';
 if((j.running||[]).length)h+='<h3 style="font-size:12px;color:var(--muted);margin:10px 0 4px">在跑</h3><div class="tw"><table><thead><tr><th>#</th><th>账号</th><th>类型</th><th>已跑</th><th>进度</th><th>第几次</th><th></th></tr></thead><tbody>'+j.running.map(function(r){var long=r.ageSec>1800;return '<tr><td>'+r.id+'</td><td><code>'+esc(r.tenant)+'</code></td><td>'+esc(r.channel)+'</td><td'+(long?' class="err"':'')+'>'+dur(r.ageSec)+'</td><td style="white-space:normal">'+esc(r.progress&&(r.progress.text||'')||'')+'</td><td class="n">'+r.attempt+'</td><td><button data-cancel-id="'+r.id+'">'+(r.cancelRequested?'已请求取消':'取消')+'</button></td></tr>'}).join('')+'</tbody></table></div>';
 if((j.queued||[]).length)h+='<h3 style="font-size:12px;color:var(--muted);margin:10px 0 4px">排队（按账号 × 类型）</h3><div class="tw"><table><thead><tr><th>账号</th><th>类型</th><th class="n">张数</th><th>最老已等</th><th></th></tr></thead><tbody>'+j.queued.map(function(r){return '<tr><td><code>'+esc(r.tenant)+'</code></td><td>'+esc(r.channel)+'</td><td class="n">'+r.n+'</td><td>'+dur(r.oldestSec)+'</td><td><button data-cancel-t="'+esc(r.tenant)+'" data-cancel-c="'+esc(r.channel)+'">取消这 '+r.n+' 张</button></td></tr>'}).join('')+'</tbody></table></div>';
 if((j.failed||[]).length)h+='<h3 style="font-size:12px;color:var(--muted);margin:10px 0 4px">近 24 小时失败</h3><div class="tw"><table><thead><tr><th>#</th><th>账号</th><th>类型</th><th>时间</th><th>原因</th></tr></thead><tbody>'+j.failed.map(function(r){return '<tr><td>'+r.id+'</td><td><code>'+esc(r.tenant)+'</code></td><td>'+esc(r.channel)+'</td><td>'+fmt(r.finishedAt)+'</td><td style="white-space:normal">'+esc(r.error)+'</td></tr>'}).join('')+'</tbody></table></div>';
 el.innerHTML=h;
 document.getElementById('qr').onclick=loadQueue;
 document.getElementById('qw').onclick=function(){if(!confirm('重启执行服务：正在跑的任务会在约 90 秒后由新进程接手重跑。确定？'))return;post('/api/admin/jobs/restart-worker').then(function(x){alert(x.ok?'已重启，约 10 秒后恢复领单':'失败：'+(x.error||x.__error||''));setTimeout(loadQueue,8000)})};
 Array.prototype.forEach.call(el.querySelectorAll('button[data-cancel-id]'),function(b){b.onclick=function(){post('/api/admin/jobs/cancel',{ids:[Number(b.getAttribute('data-cancel-id'))],includeRunning:true}).then(loadQueue)}});
 Array.prototype.forEach.call(el.querySelectorAll('button[data-cancel-t]'),function(b){b.onclick=function(){if(!confirm('取消该账号这一类排队中的任务？（老师需要的话要重新点生成）'))return;post('/api/admin/jobs/cancel',{tenant:b.getAttribute('data-cancel-t'),channel:b.getAttribute('data-cancel-c')}).then(loadQueue)}});
}).catch(function(e){document.getElementById('queue').innerHTML='<b>任务队列</b> <span class="err">'+esc(e.message)+'</span>'})}
function loadStorage(){fetch(BASE+'/api/admin/status',{credentials:'include'}).then(function(r){if(!r.ok)throw new Error('unavailable');return r.json()}).then(function(j){renderStorage(j.storage)}).catch(function(){renderStorage(null)})}
function renderStorage(s){var el=document.getElementById('storage');s=s||{};var stale=s.freshness==='stale';var names={healthy:'空间充足',cleaned:'已执行空间维护',blocked:'空间维护受阻',insufficient:'空间仍不足','dry-run':'仅检查'};
 var words='服务器空间：';if(!s.known){words+='未知，尚无有效空间巡检报告。'}else{words+=(names[s.status]||'未知')+' · '+(s.freeBytes==null?'可用空间未知':(s.freeBytes/1073741824).toFixed(1)+' GiB 可用');if(s.belowReserve)words+=' · 低于 10 GiB 预警线';if(stale)words+=' · 报告已过期，不能代表当前空间';words+=' · 巡检时间 '+fmt(s.at);}
 el.textContent=words;el.style.background=s.level==='danger'?'#fff0ed':'#fffaf0';el.style.color=s.level==='danger'?'#b42318':'#6c5233';el.style.fontWeight=s.level==='danger'?'bold':'normal';}
function loadEvaluation(){fetch(BASE+'/api/admin/evaluation/latest',{credentials:'include'}).then(function(r){
  if(!r.ok)throw new Error('unavailable');return r.json();
}).then(function(result){
  var item=result.latest, node=document.getElementById('evaluation');
  node.textContent='新版评测'+(result.active?'已接管':'待接管')+(item?' · 最近记录 '+item.day+' · 计划 '+item.expected+' 题 · 通过 '+(item.counts.passed||0)+' · 待人工 '+(item.counts.review||0)+' · 缺参考 '+(item.counts['fixture-blocked']||0)+' · '+(item.complete?'运行完整':'运行未验收')+(item.calls==null?'':' · 调用 '+item.calls):' · 暂无运行记录');
}).catch(function(){document.getElementById('evaluation').textContent='评测运行状态暂不可用';});}
loadStorage();setInterval(loadStorage,60000); loadEvaluation();
loadQueue();setInterval(loadQueue,30000);
document.getElementById('reload').onclick=function(){load();loadStorage();loadEvaluation();};document.getElementById('days').onchange=load;load();
${require('./teaching-authorization-ui').script}
</script></div></body></html>`;

const NOT_ADMIN_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><link rel="icon" href="./brand/yuke-symbol.png" type="image/png"><title>驭课 Harness 课研 2.0</title></head><body style="font-family:system-ui;max-width:520px;margin:80px auto;color:#333"><h2>需要平台管理员账号</h2><p>这个页面只对平台管理员开放。学校管理员请用 <code>/school</code>。</p></body></html>`;

module.exports = { handleApi, overview, usageOf, failuresOf, listAccounts, stageOf, maskCode, ADMIN_HTML, NOT_ADMIN_HTML };
