#!/usr/bin/env node
'use strict';
/**
 * school.js — 学校额度池管理（服务器命令行 · 2026-09-11 商用计量）
 *
 * 前置（服务器，一次）：
 *   cd /opt/yuke/app && set -a && . /opt/yuke/pg.env && set +a && export YUKE_DATA_ROOT=/opt/yuke/data
 *
 * 命令：
 *   node scripts/deploy/school.js list
 *   node scripts/deploy/school.js create --name "某某职业技术学院" --tier 专业群版 [--from 2026-09-15] [--to 2027-09-14]
 *   node scripts/deploy/school.js admin --school SC-XXXXXX --name "张主任"            学校管理员账号（能开号、看用量）
 *   node scripts/deploy/school.js teachers --school SC-XXXXXX 王老师 李老师 …          批量开老师账号
 *   node scripts/deploy/school.js pack --school SC-XXXXXX --lessons 20|50|100          加油包（购买后一年有效）
 *   node scripts/deploy/school.js renew --school SC-XXXXXX [--from …] [--to …] [--tier 学院版]   续期（自动结转 ≤20%）
 *   node scripts/deploy/school.js adjust --school SC-XXXXXX --credits -100 --note "原因"   人工调整
 *   node scripts/deploy/school.js report --school SC-XXXXXX [--out 报表.csv]
 *
 * 档位：体验版 / 教研室版 / 专业群版 / 学院版 / 校级版（额度与账号上限见 src/server/credit.js TIERS）。
 * 邀请码只在终端打印一次，请当场记下；invites.json 即时生效，无需重启服务。
 * 与平台管理员接口 /api/admin/school* 是同一套实现（credit.js）。
 */
const fs = require('fs');
const path = require('path');

if (!process.env.YUKE_DATA_ROOT) { console.error('请先 export YUKE_DATA_ROOT=/opt/yuke/data'); process.exit(1); }
if (!process.env.YUKE_PG_URL) { console.error('请先加载数据库连接：set -a && . /opt/yuke/pg.env && set +a'); process.exit(1); }
const ROOT = path.resolve(__dirname, '../..');
const credit = require(path.join(ROOT, 'src/server/credit.js'));
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));

const argv = process.argv.slice(2);
const cmd = argv[0];
const flags = {}; const rest = [];
for (let i = 1; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { flags[argv[i].slice(2)] = argv[i + 1]; i++; } else rest.push(argv[i]);
}
const need = (k) => { if (!flags[k]) { console.error(`缺少 --${k}`); process.exit(2); } return flags[k]; };
const day = (d) => (d ? new Date(d).toLocaleDateString('zh-CN') : '—');
function show(b) {
  if (!b) return;
  console.log(`${b.schoolId}  ${b.name}  ${b.tier}  有效期 ${day(b.validFrom)} — ${day(b.validTo)}${b.expired ? '（已到期）' : ''}`);
  console.log(`  总额度 ${b.total}（年度 ${b.grant}${b.pack ? ' + 加油包 ' + b.pack : ''}${b.carry ? ' + 结转/调整 ' + b.carry : ''}）· 已用 ${b.used}${b.held ? ' · 生成中 ' + b.held : ''} · 剩余 ${b.remaining}（约 ${b.lessonsLeft} 节）· 账号上限 ${b.maxAccounts == null ? '不限' : b.maxAccounts}`);
}

(async () => {
  try {
    await client.ensureSchema();
    switch (cmd) {
      case 'list': {
        const all = await credit.listSchools();
        if (!all.length) console.log('还没有学校。用 create 新建。');
        for (const s of all) { show(s); console.log(`  在用老师账号 ${s.accounts}`); }
        break;
      }
      case 'create': {
        const b = await credit.createSchool({ name: need('name'), tier: need('tier'), validFrom: flags.from, validTo: flags.to });
        console.log('✓ 已建校：'); show(b);
        console.log(`下一步：node scripts/deploy/school.js admin --school ${b.schoolId} --name "学校管理员姓名"`);
        break;
      }
      case 'admin': {
        const r = await credit.createSchoolInvite(need('school'), { name: need('name'), role: 'school_admin' });
        console.log(`✓ 学校管理员账号：${r.code}\t${r.name}`);
        console.log('  登录后左下角「🏫 学校管理」，或直接打开 /yuke/school ——可以自己开老师账号、看用量、下载报表。');
        break;
      }
      case 'teachers': {
        const sid = need('school');
        if (!rest.length) { console.error('请在后面列出老师姓名'); process.exit(2); }
        for (const nm of rest) {
          try { const r = await credit.createSchoolInvite(sid, { name: nm }); console.log(`${r.code}\t${r.name}`); }
          catch (e) { console.error(`✗ ${nm}：${e.message}`); break; }
        }
        break;
      }
      case 'pack': { show(await credit.addPack(need('school'), { lessons: need('lessons') })); break; }
      case 'renew': {
        const r = await credit.renew(need('school'), { validFrom: flags.from, validTo: flags.to, tier: flags.tier });
        console.log(`✓ 已续期：结转 ${r.carry}、加油包带过去 ${r.packRemaining}`); show(r.balance);
        break;
      }
      case 'adjust': { show(await credit.adjust(need('school'), Number(need('credits')), flags.note || '')); break; }
      case 'report': {
        const csv = await credit.reportCsv(need('school'));
        if (flags.out) { fs.writeFileSync(flags.out, csv, 'utf8'); console.log('✓ 已写入 ' + flags.out); } else process.stdout.write(csv);
        break;
      }
      default:
        console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 22).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
        process.exitCode = cmd ? 2 : 0;
    }
  } catch (e) {
    console.error('✗ ' + (e && e.message || e));
    process.exitCode = 1;
  } finally {
    await client.closeAll().catch(() => {});
  }
})();
