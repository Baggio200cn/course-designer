#!/usr/bin/env node
'use strict';
/**
 * verify-db-async.js — 静态门禁：db 调用必须 await；async 函数的调用结果不能当同步值用（批 1 · 2026-09-07）
 *
 * 为什么要有它：数据层从同步 JSON 换成异步 Postgres 后，漏一个 await 不会报错，只会拿到一个 Promise
 *   当真值用——`if (await db.getNotebookById(id))` 漏了 await 就永远为真。codemod 第一轮就漏了
 *   14 处（runtime.js 里的 taskRuntime.listStageOperations 等），全靠第二轮的规则才抓到。
 *   静态断言只能证明"规则写了"——这条规则本身就是"每个调用点都写了 await"，所以静态检查正好对口。
 *
 * 断言：
 *   ① src/main、src/server 里所有 `db.<db-simple 公共方法>(...)`（receiver：db / database / this.db / *.db）
 *      的直接父节点必须是 AwaitExpression（允许 `return db.x()` 之外的例外：作为 .then/.catch 的对象）。
 *   ② 同文件内声明为 async 的函数（含 codemod 清单里的），其调用若把结果当值用
 *      （赋值 / 条件 / 参数 / 成员访问 / 模板）必须 await；作为 ExpressionStatement 直接丢弃的
 *      必须显式 `void` 或跟 .catch（有意的后台任务），否则报错。
 *   ③ 经 require 解析到的模块导出 async 函数，调用规则同 ②。
 *   ④ src 里不许再出现 `db._readData(` / `db._writeData(`（migrations/ 目录除外——JSON 时代的迁移脚本）。
 *
 * 用法：node scripts/verify-db-async.js
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');

const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0; const problems = [];
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
const FILES = [...walk(path.join(ROOT, 'src/main')), ...walk(path.join(ROOT, 'src/server'))]
  .filter((f) => !/[\\/]database[\\/](db-simple|db-pg)\.js$/.test(f) && !/[\\/]database[\\/]pg[\\/]/.test(f));

// db 方法名：从 db-simple 类扫（唯一真源）
const DB_METHODS = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'src/main/database/db-simple.js'), 'utf8');
  const ast = parser.parse(src, { sourceType: 'script' });
  const names = new Set();
  traverse(ast, { ClassMethod(p) { const k = p.node.key; if (t.isIdentifier(k) && !k.name.startsWith('_') && !['constructor', 'close', 'transaction'].includes(k.name)) names.add(k.name); } });
  return names;
})();

const parsed = new Map();
for (const f of FILES) {
  const src = fs.readFileSync(f, 'utf8');
  parsed.set(f, { src, ast: parser.parse(src, { sourceType: 'unambiguous', allowReturnOutsideFunction: true }), asyncTop: new Set(), asyncMember: new Set(), imports: new Map() });
}
function resolveReq(fromAbs, spec) {
  if (!spec || !spec.startsWith('.')) return null;
  let p = path.resolve(path.dirname(fromAbs), spec);
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.js');
  else if (!p.endsWith('.js')) p += '.js';
  return fs.existsSync(p) ? p : null;
}
function fnName(p) {
  const n = p.node; const par = p.parentPath;
  if (t.isFunctionDeclaration(n) && n.id) return { kind: 'top', name: n.id.name };
  if (par.isVariableDeclarator() && t.isIdentifier(par.node.id)) return { kind: 'top', name: par.node.id.name };
  if (par.isObjectProperty() && t.isIdentifier(par.node.key)) return { kind: 'member', name: par.node.key.name };
  if ((p.isObjectMethod() || p.isClassMethod()) && t.isIdentifier(n.key)) return { kind: 'member', name: n.key.name };
  if (par.isAssignmentExpression() && t.isMemberExpression(par.node.left) && t.isIdentifier(par.node.left.property)) return { kind: 'member', name: par.node.left.property.name };
  return null;
}
// 第一遍：收集每个文件的 async 函数名与 require 绑定
for (const [f, st] of parsed) {
  traverse(st.ast, {
    Function(p) { if (!p.node.async) return; const i = fnName(p); if (!i) return; (i.kind === 'top' ? st.asyncTop : st.asyncMember).add(i.name); },
    VariableDeclarator(p) {
      const init = p.node.init;
      if (!init || !t.isCallExpression(init) || !t.isIdentifier(init.callee, { name: 'require' }) || !t.isStringLiteral(init.arguments[0] || {})) return;
      const mod = resolveReq(f, init.arguments[0].value); if (!mod) return;
      if (t.isIdentifier(p.node.id)) st.imports.set(p.node.id.name, { mod, key: null });
      else if (t.isObjectPattern(p.node.id)) for (const pr of p.node.id.properties) if (t.isObjectProperty(pr) && t.isIdentifier(pr.key) && t.isIdentifier(pr.value)) st.imports.set(pr.value.name, { mod, key: pr.key.name });
    },
  });
}
const isDbReceiver = (o) => (t.isIdentifier(o) && (o.name === 'db' || o.name === 'database')) || (t.isMemberExpression(o) && t.isIdentifier(o.property, { name: 'db' }));
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/');

// 结果被"当值用"还是"被丢弃"
function usage(p) {
  const par = p.parentPath;
  if (par.isAwaitExpression()) return 'awaited';
  if (par.isExpressionStatement()) return 'discarded';
  if (par.isUnaryExpression({ operator: 'void' })) return 'void';
  if ((par.isMemberExpression() || par.isOptionalMemberExpression()) && par.node.object === p.node && t.isIdentifier(par.node.property) && /^(then|catch|finally)$/.test(par.node.property.name)) return 'chained';
  if (par.isReturnStatement()) return 'returned';
  if (par.isArrowFunctionExpression() && par.node.body === p.node) return 'returned';
  if (par.isArrayExpression() && par.parentPath.isCallExpression() && t.isMemberExpression(par.parentPath.node.callee) && t.isIdentifier(par.parentPath.node.callee.object, { name: 'Promise' })) return 'promise-all';
  return 'used';
}

let dbCalls = 0; let dbBad = 0; let asyncCalls = 0; let asyncBad = 0; let leaks = 0;
for (const [f, st] of parsed) {
  const visit = (p) => {
      const c = p.node.callee;
      const isMem = t.isMemberExpression(c) || t.isOptionalMemberExpression(c);   // 可选链 db?.x?.() 同样要 await（2026-09-07 线上 401 教训）
      // ④ 泄漏
      if (isMem && t.isIdentifier(c.property) && /^_(readData|writeData)$/.test(c.property.name) && isDbReceiver(c.object) && !/[\\/]migrations[\\/]/.test(f)) {
        leaks++; problems.push(`${rel(f)}:${p.node.loc.start.line} 直翻 db.${c.property.name}()`);
      }
      // ① db 调用
      if (isMem && !c.computed && t.isIdentifier(c.property) && isDbReceiver(c.object) && DB_METHODS.has(c.property.name)) {
        dbCalls++;
        const u = usage(p);
        if (u !== 'awaited' && u !== 'chained') { dbBad++; problems.push(`${rel(f)}:${p.node.loc.start.line} db.${c.property.name}() 未 await（${u}）`); }
        return;
      }
      // ②③ async 函数调用
      let name = null; let src = null;
      if (t.isIdentifier(c)) {
        if (st.asyncTop.has(c.name)) { name = c.name; src = 'local'; }
        else if (st.imports.has(c.name)) { const im = st.imports.get(c.name); const ms = parsed.get(im.mod); if (ms && ms.asyncTop.has(im.key || c.name)) { name = c.name; src = rel(im.mod); } }
      } else if (isMem && !c.computed && t.isIdentifier(c.property)) {
        if (t.isIdentifier(c.object) && st.imports.has(c.object.name)) { const im = st.imports.get(c.object.name); const ms = parsed.get(im.mod); if (ms && (ms.asyncTop.has(c.property.name) || ms.asyncMember.has(c.property.name))) { name = c.object.name + '.' + c.property.name; src = rel(im.mod); } }
        else if (t.isThisExpression(c.object) && st.asyncMember.has(c.property.name)) { name = 'this.' + c.property.name; src = 'local'; }
      }
      if (!name) return;
      asyncCalls++;
      const u = usage(p);
      if (u === 'used') { asyncBad++; problems.push(`${rel(f)}:${p.node.loc.start.line} ${name}() 是 async（${src}），结果当同步值用却没 await`); }
      else if (u === 'discarded') { asyncBad++; problems.push(`${rel(f)}:${p.node.loc.start.line} ${name}() 是 async（${src}），结果被丢弃——要么 await，要么 void（有意后台）或 .catch`); }
  };
  traverse(st.ast, { CallExpression: visit, OptionalCallExpression: visit });
}

console.log('\n═══ verify-db-async · db 调用必须 await / async 结果不能当同步值 ═══\n');
ok(dbBad === 0, `① ${dbCalls} 处 db.* 调用全部 await（漏 ${dbBad}）`);
ok(asyncBad === 0, `②③ ${asyncCalls} 处 async 函数调用没有当同步值用 / 静默丢弃（问题 ${asyncBad}）`);
ok(leaks === 0, `④ src 里没有直翻 db._readData/_writeData（migrations/ 除外；发现 ${leaks}）`);
ok(DB_METHODS.size >= 60, `db 方法集从 db-simple 类声明扫出 ${DB_METHODS.size} 个（≥60）`);
for (const m of problems.slice(0, 80)) console.log('    · ' + m);
if (problems.length > 80) console.log(`    · …还有 ${problems.length - 80} 条`);
console.log(`\n[verify-db-async] ${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);
