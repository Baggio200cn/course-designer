#!/usr/bin/env node
'use strict';
/**
 * add-invite.js — 在服务器上生成邀请码（2026-09-07）
 *
 * 用法（服务器）：YUKE_DATA_ROOT=/opt/yuke/data node scripts/deploy/add-invite.js <名字> [额度元=100] [<名字> [额度]...]
 *   例：YUKE_DATA_ROOT=/opt/yuke/data node scripts/deploy/add-invite.js 试用一 100 试用二 100
 * 走 src/server/context.createInvite（与管理面 POST /api/admin/invite 同一实现）；invites.json 每次登录即时读，无需重启。
 * 码格式 YK-XXXXXX（随机 6 位十六进制），只在终端打印一次——请当场记下。
 */
const path = require('path');
if (!process.env.YUKE_DATA_ROOT) { console.error('请设置 YUKE_DATA_ROOT（服务器为 /opt/yuke/data）'); process.exit(1); }
const ctx = require(path.resolve(__dirname, '../../src/server/context.js'));
const args = process.argv.slice(2);
if (!args.length) { console.error('用法：add-invite.js <名字> [额度元] [<名字> [额度]...]'); process.exit(1); }
const pairs = [];
for (let i = 0; i < args.length;) {
  const name = args[i++];
  const quota = /^\d+(\.\d+)?$/.test(args[i] || '') ? Number(args[i++]) : 100;
  pairs.push({ name, quotaCNY: quota });
}
pairs.forEach(({ name, quotaCNY }) => {
  const inv = ctx.createInvite({ name, quotaCNY });
  console.log(`${inv.code}\t${inv.name}\t¥${inv.quotaCNY}\t${inv.createdAt}`);
});
